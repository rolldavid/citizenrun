import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { holdLive } from './live-session';
import { readAgain } from './read-again';

// The list of chats and its counts are read at once for the first event, and once more for all that
// comes within a second of an answer or while a read is under way: that read began before the event,
// and is not started over. Whatever asked for a read, it counts: a page that opens, the return to a
// window, an event.

/** From an answer to the next read. */
export const CHATS_EVERY_MS = 1_000;
/** A page that opens within this time of the last count does not ask, unless something has come. */
export const COUNTS_FRESH_MS = 5_000;
/** How often a read that waits looks whether the one before it is done, and for how long. */
const LOOK_MS = 200;
const HUNG_MS = 10_000;

/** What waits, by its key, and the session it is for. */
const waiting = new WeakMap<QueryClient, Map<string, () => boolean>>();

/** How long ago what is on screen of a key was answered; 0 while it is being read. */
function sinceRead(client: QueryClient, queryKey: QueryKey): number {
  const now = Date.now();
  const ages = client
    .getQueryCache()
    .findAll({ queryKey, type: 'active' })
    .map(({ state }) =>
      state.fetchStatus === 'fetching'
        ? 0
        : // A clock that was set back delays nothing for long.
          Math.abs(now - Math.max(state.dataUpdatedAt, state.errorUpdatedAt)),
    );
  return Math.min(Infinity, ...ages);
}

/** Reads what is on screen of a key, in `wait` at the earliest; one that waits already is that read. */
export function readChats(client: QueryClient, queryKey: QueryKey, wait: number): void {
  const held = waiting.get(client) ?? new Map<string, () => boolean>();
  waiting.set(client, held);
  const name = String(queryKey);
  // What waited for another session is not read in this one.
  if (held.get(name)?.() === true) return;
  const pause = Math.max(wait, CHATS_EVERY_MS - sinceRead(client, queryKey));
  if (pause <= 0) {
    readAgain(client, queryKey);
    return;
  }
  const isLive = holdLive(client);
  held.set(name, isLive);
  const until = Date.now() + HUNG_MS;
  const look = (): void => {
    if (!isLive() || held.get(name) !== isLive) return;
    if (sinceRead(client, queryKey) === 0 && Date.now() < until) {
      setTimeout(look, LOOK_MS);
      return;
    }
    held.delete(name);
    readAgain(client, queryKey);
  };
  setTimeout(look, pause);
}
