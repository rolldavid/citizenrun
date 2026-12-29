import { replaceEqualDeep, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Query, QueryClient, QueryFilters } from '@tanstack/react-query';
import { useCallback } from 'react';

import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import type { OptimisticAction } from '@/lib/optimistic-failures';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

export type CachePlace = {
  filters: QueryFilters;
  patch: (data: unknown) => unknown;
};
export type OptimisticToggleOptions<V> = {
  mutationFn: (vars: V) => Promise<unknown>;
  action: (vars: V) => OptimisticAction;
  /**
   * What the press sets, with the id of the thing it sets it on. Presses that set the same settle in
   * their order, on and off alike; two offices of one cached list never settle for each other.
   */
  field: (vars: V) => string;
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
  outcome?: { ok: boolean };
};

// Each entity field settles independently. A newer success supersedes older requests,
// even when a repeated press made no visible change.
const pending = new WeakMap<Query, Map<string, Change[]>>();
type Snapshot = { query: Query; field: string; change: Change }[];

/** A local edit is not a successful fetch. Keep the error, cursor and timestamps intact. */
function writeCachePatch(query: Query, value: unknown): void {
  const { data, dataUpdateCount } = query.state;
  const next = replaceEqualDeep(data, value);
  if (next !== data && next !== undefined) {
    query.setState({ data: next, dataUpdateCount: dataUpdateCount + 1 });
  }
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
  if (current.id !== after.id) return current;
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
      const field = options.field(vars);
      const snapshot: Snapshot = [];
      for (const place of places) {
        for (const query of client.getQueryCache().findAll(place.filters)) {
          const change: Change = { before: undefined, after: undefined };
          const apply = () => {
            change.before = query.state.data;
            writeCachePatch(query, place.patch(change.before));
            change.after = query.state.data;
          };
          if (query.state.data === undefined) {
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
              },
              () => undefined,
            );
          } else {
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
    onSettled: (_response, error, vars, snapshot) => {
      // Clearing the client also removes pending mutations. Ignore their later
      // notifications and invalidations, even if a new account uses the same keys.
      const mutations = client.getMutationCache().getAll();
      if (snapshot && !mutations.some((m) => m.state.context === snapshot)) return;
      if (error === null) {
        settle(client, snapshot ?? [], { ok: true });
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
