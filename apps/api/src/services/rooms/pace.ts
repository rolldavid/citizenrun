import type { Db } from '@citizenrun/db';
import { CHATS_REFRESH_SECONDS } from '@citizenrun/shared';

// How often an open app asks for the list of chats and its badges. While this process answers few of
// those questions it is the least time; above that the time grows with their number, so the questions
// of many apps never add up to more than the server can take.

/** Questions a second one process answers at the least interval. */
const CALM_PER_SECOND = 20;
const WINDOW_MS = 60_000;

type Pace = { start: number; count: number; previous: number };

const paces = new WeakMap<Db, Pace>();

/** Counts one question and says in how many seconds the next one may come. */
export function refreshSecondsOf(db: Db, now: Date): number {
  const at = now.getTime();
  let pace = paces.get(db);
  if (pace === undefined || at - pace.start >= 2 * WINDOW_MS || at < pace.start) {
    pace = { start: at, count: 0, previous: 0 };
    paces.set(db, pace);
  } else if (at - pace.start >= WINDOW_MS) {
    pace.start += WINDOW_MS;
    pace.previous = pace.count;
    pace.count = 0;
  }
  pace.count += 1;
  const busiest = Math.max(pace.previous, pace.count) / (WINDOW_MS / 1000);
  const { least, most } = CHATS_REFRESH_SECONDS;
  return Math.min(most, Math.max(least, Math.ceil((least * busiest) / CALM_PER_SECOND)));
}
