// The issues a person has liked, as they stand between a press and the server's answer. What was
// pressed is laid over the account's own list, one request is on its way at a time, and each one names
// only the issues that changed, so every other like and every star stays as the server has it. The
// store holds ids in memory for the person who pressed, and nothing of it is written down or logged.
import type { IssuePicks, Me } from '@citizenrun/shared';
import { changeIssues } from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { meQueryKey, readMeFromCache } from '@/features/system';
import { onIssuesSaved } from '@/lib/issues-saved';
import { getSessionPresence } from '@/lib/session-state';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

export type IssueHearts = {
  /** Whose presses these are; null while there is none. */
  viewerId: string | null;
  /** What the person wants of an issue and the server has not confirmed. */
  wishes: ReadonlyMap<string, boolean>;
  /** The issues whose last press could not be saved, with what was asked for. */
  failed: ReadonlyMap<string, boolean>;
};

/** How long the server may take to save a press. */
export const HEART_SAVE_LIMIT_MS = 10_000;

const NONE: ReadonlyMap<string, boolean> = new Map();
const EMPTY: IssueHearts = { viewerId: null, wishes: NONE, failed: NONE };

let hearts: IssueHearts = EMPTY;
let sending = false;
const listeners = new Set<() => void>();

function put(next: IssueHearts): void {
  hearts = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function current(): IssueHearts {
  return hearts;
}

export function useIssueHearts(): IssueHearts {
  return useSyncExternalStore(subscribe, current, current);
}

// An issue saved in the settings has the state the person gave it there: an older press of it that failed is
// not asked for again.
onIssuesSaved((viewerId, issueIds) => {
  if (hearts.viewerId !== viewerId || !issueIds.some((id) => hearts.failed.has(id))) return;
  put({
    ...hearts,
    failed: new Map([...hearts.failed].filter(([id]) => !issueIds.includes(id))),
  });
});

/** Saves the changes; one that takes too long is given up. */
async function save(
  sent: ReadonlyMap<string, boolean>,
): Promise<{ outcome: Outcome<IssuePicks>; tookTooLong: boolean }> {
  const stop = new AbortController();
  const timer = setTimeout(() => {
    stop.abort();
  }, HEART_SAVE_LIMIT_MS);
  try {
    const outcome = await attempt(() =>
      changeIssues(
        { changes: [...sent].map(([issueId, liked]) => ({ issueId, liked })) },
        { signal: stop.signal },
      ),
    );
    return { outcome, tookTooLong: !outcome.ok && stop.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the person who pressed is still the one who is signed in. */
function isStillHere(client: QueryClient, viewerId: string): boolean {
  return getSessionPresence() === 'present' && readMeFromCache(client)?.id === viewerId;
}

/** The map without the entries that still ask for what `sent` asked for. */
function without(
  map: ReadonlyMap<string, boolean>,
  sent: ReadonlyMap<string, boolean>,
): ReadonlyMap<string, boolean> {
  return new Map([...map].filter(([id, liked]) => sent.get(id) !== liked));
}

async function send(viewerId: string): Promise<void> {
  if (sending) return;
  sending = true;
  const client = queryClient.get();
  try {
    while (hearts.viewerId === viewerId && hearts.wishes.size > 0) {
      // Never under another account: a press belongs to the person who made it.
      if (!isStillHere(client, viewerId)) {
        put(EMPTY);
        break;
      }
      const sent = hearts.wishes;
      const { outcome, tookTooLong } = await save(sent);
      if (hearts.viewerId !== viewerId) break;
      if (!isStillHere(client, viewerId)) {
        put(EMPTY);
        break;
      }
      if (outcome.ok) {
        const { issues } = outcome.value;
        // An older read of the account that is still on its way must not bring the old list back.
        await client.cancelQueries({ queryKey: meQueryKey() });
        client.setQueryData<Me>(meQueryKey(), (cached) =>
          cached?.id === viewerId ? { ...cached, issues } : cached,
        );
      }
      if (tookTooLong) {
        // What was pressed while it was waited for goes back with it and is said as well. The server may
        // have saved it all the same, so the account is read again.
        put({ ...hearts, wishes: NONE, failed: new Map([...hearts.failed, ...hearts.wishes]) });
        void client.invalidateQueries({ queryKey: meQueryKey() });
        break;
      }
      // An issue pressed again meanwhile keeps its newer wish, which the next request sends.
      put({
        ...hearts,
        wishes: without(hearts.wishes, sent),
        failed: outcome.ok
          ? hearts.failed
          : new Map([
              ...hearts.failed,
              ...[...sent].filter(([id]) => hearts.wishes.get(id) === sent.get(id)),
            ]),
      });
    }
  } finally {
    sending = false;
  }
  // Someone else pressed while the last answer was on its way.
  if (hearts.viewerId !== null && hearts.wishes.size > 0) void send(hearts.viewerId);
}

/** Shows the change at once and saves it. */
export function setIssueLiked(viewerId: string, issueId: string, liked: boolean): void {
  const own = hearts.viewerId === viewerId ? hearts : { ...EMPTY, viewerId };
  const failed = new Map(own.failed);
  failed.delete(issueId);
  put({ viewerId, wishes: new Map([...own.wishes, [issueId, liked]]), failed });
  void send(viewerId);
}

/** Asks once more for what could not be saved. */
export function retryIssueHearts(viewerId: string): void {
  if (hearts.viewerId !== viewerId || hearts.failed.size === 0) return;
  put({ viewerId, wishes: new Map([...hearts.failed, ...hearts.wishes]), failed: NONE });
  void send(viewerId);
}

/** The person's issues with what they have pressed since. */
export function likedWith(
  saved: readonly string[],
  viewerId: string | null,
  state: IssueHearts,
): readonly string[] {
  if (viewerId === null || state.viewerId !== viewerId || state.wishes.size === 0) return saved;
  const liked = new Set(saved);
  for (const [id, wanted] of state.wishes) {
    if (wanted) liked.add(id);
    else liked.delete(id);
  }
  return [...liked];
}

/** The issues whose press failed and that still stand otherwise than the person asked for. */
export function failedWith(
  saved: readonly string[],
  viewerId: string,
  state: IssueHearts,
): readonly string[] {
  if (state.viewerId !== viewerId) return [];
  return [...state.failed].filter(([id, liked]) => saved.includes(id) !== liked).map(([id]) => id);
}

/** Restores the start. Called by tests. */
export function resetIssueHearts(): void {
  sending = false;
  put(EMPTY);
}
