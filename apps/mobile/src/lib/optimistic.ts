import { replaceEqualDeep, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Query, QueryClient, QueryFilters } from '@tanstack/react-query';
import { useCallback } from 'react';

import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import type { OptimisticAction } from '@/lib/optimistic-failures';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

export type CachePlace = {
  filters: QueryFilters;
  patch: (data: unknown) => unknown;
  field?: string;
  // Paginated places reapply pending changes as each read lands, including the initial read.
  replayOnRead?: boolean;
  confirm?: (query: Query, data: unknown, response: unknown) => unknown;
};
export type OptimisticToggleOptions<V> = {
  mutationFn: (vars: V) => Promise<unknown>;
  action: (vars: V) => OptimisticAction;
  places: (vars: V) => readonly CachePlace[];
  invalidate: (vars: V) => readonly QueryFilters[];
  /** False when the caller shows the refusal itself: a failure restores every place with no toast and no haptic. */
  errorToast?: boolean;
  /**
   * Runs once the server has answered with success, before the places settle. It is the mutation's own
   * option, so it still runs when the component that pressed has unmounted.
   */
  onSuccess?: (response: unknown, vars: V) => void;
};

type Change = {
  before: unknown;
  after: unknown;
  place: CachePlace;
  outcome?: { ok: false } | { ok: true; response: unknown };
};

// Each entity field settles independently. A newer success supersedes older requests,
// even when a repeated press made no visible change.
const pending = new WeakMap<Query, Map<string, Change[]>>();
type Snapshot = { query: Query; field: string; change: Change }[];

/** A local edit is not a successful fetch. Keep the error, cursor and timestamps intact. */
export function writeCachePatch(query: Query, value: unknown): void {
  const { data, dataUpdateCount } = query.state;
  const next = replaceEqualDeep(data, value);
  if (next !== data && next !== undefined) {
    query.setState({ data: next, dataUpdateCount: dataUpdateCount + 1 });
  }
}

/** Rebase each rollback on the incoming data, in press order within each field. */
export function replayOptimisticChanges(
  query: Query,
  incoming: unknown,
  merge: (previous: unknown, received: unknown) => unknown,
): unknown {
  let data = incoming;
  for (const changes of pending.get(query)?.values() ?? []) {
    for (const change of changes) {
      if (!change.place.replayOnRead) continue;
      change.before = merge(change.before, data);
      if (change.outcome?.ok !== false) data = change.place.patch(data);
      change.after = merge(change.after, data);
    }
  }
  return data;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Undo only leaves changed by this toggle, keeping concurrent edits, appended pages
// and removals. Items with an id can move when an earlier item is hidden.
function undo(before: unknown, after: unknown, current: unknown): unknown {
  if (before === after) return current;
  if (current === after) return before;
  if (!record(before) || !record(after) || !record(current)) return current;
  if (Array.isArray(current) && Array.isArray(before) && Array.isArray(after)) {
    return (current as unknown[]).map((item, index) => {
      const id = record(item) ? item.id : undefined;
      const i =
        id === undefined ? index : after.findIndex((old: unknown) => record(old) && old.id === id);
      return undo(before[i], after[i], item);
    });
  }
  if (current.id !== after.id || current.snapshotId !== after.snapshotId) return current;
  const next = { ...current };
  for (const key of Object.keys(after)) {
    if (before[key] !== after[key] && key in current) {
      next[key] = undo(before[key], after[key], current[key]);
    }
  }
  return next;
}

function settle(
  client: QueryClient,
  snapshot: Snapshot,
  outcome: NonNullable<Change['outcome']>,
): void {
  for (const { query, field, change } of snapshot) {
    if (client.getQueryCache().get(query.queryHash) !== query) continue;
    const fields = pending.get(query);
    const changes = fields?.get(field);
    if (!changes?.includes(change)) continue;
    change.outcome = outcome;
    const current = query.state.data;
    let data = current;
    while (changes.length) {
      const last = changes.at(-1);
      if (!last?.outcome) break;
      if (last.outcome.ok) {
        data = last.place.confirm?.(query, data, last.outcome.response) ?? data;
        changes.length = 0;
      } else {
        data = undo(last.before, last.after, data);
        changes.pop();
      }
    }
    if (!changes.length) fields?.delete(field);
    if (data !== current) {
      void query.cancel({ revert: true });
      writeCachePatch(query, data);
    }
  }
}

/** The one helper for optimistic toggles: patch at once, put back on failure, re-read when settled. */
export function useOptimisticToggle<V>(options: OptimisticToggleOptions<V>): {
  toggle: (vars: V) => void;
  /** The same toggle, answering the response, or rejecting with the request's error after the places are restored. */
  toggleAsync: (vars: V) => Promise<unknown>;
  pending: boolean;
} {
  const client = useQueryClient();
  const mutation = useMutation<unknown, unknown, V, Snapshot>({
    // An offline press reaches fetch and fails at once, so the toggle is put back with its toast;
    // under the client's 'online' mode the mutation would pause with the toggle still flipped.
    networkMode: 'always',
    retry: 0,
    mutationFn: options.mutationFn,
    onMutate: (vars) => {
      const places = options.places(vars);
      const field = places.find((place) => place.field)?.field ?? options.action(vars);
      const snapshot: Snapshot = [];
      for (const place of places) {
        for (const query of client.getQueryCache().findAll(place.filters)) {
          const change: Change = { before: undefined, after: undefined, place };
          const apply = () => {
            change.before = query.state.data;
            writeCachePatch(query, place.patch(change.before));
            change.after = query.state.data;
          };
          if (query.state.data === undefined && !place.replayOnRead) {
            // The first read may already contain the entity selected in the aside.
            // Apply in press order when it arrives, unless the write already failed.
            const read = query.promise;
            if (!read || query.state.fetchStatus === 'idle') continue;
            void read.then(
              () => {
                if (
                  query.state.data === undefined ||
                  client.getQueryCache().get(query.queryHash) !== query ||
                  change.outcome?.ok === false
                ) {
                  return;
                }
                apply();
                if (change.outcome?.ok && place.confirm) {
                  const confirmed = place.confirm(query, change.after, change.outcome.response);
                  writeCachePatch(query, confirmed);
                }
              },
              () => undefined,
            );
          } else if (query.state.data !== undefined) {
            // Cancellation reverts synchronously. Patch before a cancelled cursor resumes.
            void query.cancel({ revert: true });
            apply();
          }
          const fields = pending.get(query) ?? new Map<string, Change[]>();
          pending.set(query, fields);
          const changes = fields.get(field) ?? [];
          changes.push(change);
          fields.set(field, changes);
          snapshot.push({ query, field, change });
        }
      }
      return snapshot;
    },
    onSuccess: (response, vars) => {
      options.onSuccess?.(response, vars);
    },
    onSettled: (response, error, vars, snapshot) => {
      // Clearing the client also removes pending mutations. Ignore their later
      // notifications and invalidations, even if a new account uses the same keys.
      const mutations = client.getMutationCache().getAll();
      if (snapshot && !mutations.some((m) => m.state.context === snapshot)) return;
      if (error === null) {
        settle(client, snapshot ?? [], { ok: true, response });
      } else {
        settle(client, snapshot ?? [], { ok: false });
        if (options.errorToast !== false) {
          reportOptimisticFailure({
            action: options.action(vars),
            code: failureCode(readApiFailure(error)),
          });
        }
      }
      for (const filters of options.invalidate(vars)) {
        void client.invalidateQueries(filters);
      }
    },
  });
  // The mutation's own functions keep their identity, so these do too.
  const { mutate, mutateAsync } = mutation;
  const toggle = useCallback(
    (vars: V) => {
      mutate(vars);
    },
    [mutate],
  );
  const toggleAsync = useCallback((vars: V) => mutateAsync(vars), [mutateAsync]);
  return { toggle, toggleAsync, pending: mutation.isPending };
}
