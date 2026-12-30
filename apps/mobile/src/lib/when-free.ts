import { ApiError } from '@citizenrun/shared';

const SECOND_MS = 1_000;
/** A wait longer than this is no crowd: the caller says what went wrong. */
const LONGEST_WAIT_MS = 30_000;
/** How often something is asked before the room counts as out of reach. */
const TURNS = 8;

/**
 * How long a room that many ask at once wants to be left alone; null for any other answer. The
 * server spreads the wait itself, so that all do not come back together.
 */
export function busyFor(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== 'unavailable') return null;
  const seconds = error.retryAfterSeconds;
  if (seconds === null || seconds * SECOND_MS > LONGEST_WAIT_MS) return null;
  return Math.max(1, seconds) * SECOND_MS;
}

/**
 * Asks until it is this one's turn. What asks sees one answer that takes a little longer, never the
 * refusals between. `isWanted` ends it: a screen that closed, or a person who signed out, asks no
 * more.
 */
export async function whenFree<T>(ask: () => Promise<T>, isWanted: () => boolean): Promise<T> {
  for (let turn = 1; ; turn += 1) {
    try {
      return await ask();
    } catch (error) {
      const wait = busyFor(error);
      if (wait === null || turn === TURNS) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!isWanted()) throw error;
    }
  }
}
