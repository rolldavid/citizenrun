import { ApiError, apiResponseStatus } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';

const SECOND_MS = 1_000;
/** A wait longer than this is no crowd: the caller says what went wrong. */
const LONGEST_WAIT_MS = 30_000;
/** How often something is asked before the room counts as out of reach. */
const TURNS = 8;
/** A press that waits for its place is asked for this long, however full it is. */
export const PRESS_LASTS_MS = 5 * 60_000;
/** The longest pause between two tries of a press, before its random part. */
const PRESS_PAUSE_MAX_MS = 30_000;
/** How often in a row a press may stay without any answer, as while a server is replaced. */
const UNHEARD_TURNS = 6;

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

/**
 * What an error says of a press that may be sent again: come back later (`busy`, with the seconds it
 * names), or no answer of the server at all (`unheard`). Null when the answer is final.
 */
function comeBack(error: unknown): { why: 'busy' | 'unheard'; ms: number } | null {
  if (error instanceof ApiError) {
    if (error.code === 'unavailable') {
      return { why: 'busy', ms: (error.retryAfterSeconds ?? 1) * SECOND_MS };
    }
    // What stands in front of the server answers for one that is gone.
    const status = apiResponseStatus(error);
    return status === 502 || status === 504 ? { why: 'unheard', ms: 0 } : null;
  }
  const isOver = error instanceof Error && error.name === 'AbortError';
  return isOver || !onlineManager.isOnline() ? null : { why: 'unheard', ms: 0 };
}

/**
 * Sends a press until it is decided: that a place is full of people, or that a server was replaced
 * meanwhile, is never its answer. Only for a press that may be sent twice. The pauses grow and are never
 * the same for two people. After PRESS_LASTS_MS, or UNHEARD_TURNS without an answer, the last error is
 * thrown, and at once when `isWanted` has ended.
 */
export async function untilDecided<T>(ask: () => Promise<T>, isWanted: () => boolean): Promise<T> {
  const end = Date.now() + PRESS_LASTS_MS;
  let unheard = 0;
  for (let turn = 0; ; turn += 1) {
    try {
      return await ask();
    } catch (error) {
      const later = comeBack(error);
      unheard = later?.why === 'unheard' ? unheard + 1 : 0;
      if (later === null || unheard === UNHEARD_TURNS) throw error;
      const grown = Math.min(PRESS_PAUSE_MAX_MS, SECOND_MS * 2 ** turn);
      // The server has spread the first wait it names; every other pause is spread here.
      const spread = turn === 0 && later.why === 'busy' ? 0 : (grown / 2) * Math.random();
      const wait = Math.max(later.ms, grown) + spread;
      if (Date.now() + wait > end) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!isWanted()) throw error;
    }
  }
}
