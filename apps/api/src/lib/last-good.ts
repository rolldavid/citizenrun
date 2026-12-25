import type { Logger } from '@citizenrun/shared';
import { errorClassOf } from './process-errors.ts';
import { isDatabaseBusy } from './sql-state.ts';

// The last answer of a public read, given again while the database is too busy to answer (a
// nationwide load is the usual cause). Only for an answer that is the same for every visitor: what
// is kept here is never checked again against a block, a session or a removed post.

/** How old an answer given again may be. */
export const LAST_GOOD_KEEP_MS = 3_600_000;
/** Answers kept at once; the one read longest ago goes first. */
export const LAST_GOOD_MAX = 200;

export type LastGood<T> = {
  /**
   * `read()`'s answer; `keep` of it is kept under `key`. When the database is busy: the kept answer, if it is at
   * most LAST_GOOD_KEEP_MS old. Any other failure, and a busy one with nothing kept, is thrown.
   */
  get(key: string, now: Date, read: () => Promise<T>): Promise<T>;
};

/**
 * `name` is what the log calls the read; the key itself is never logged. `keep` leaves out of an
 * answer what a removal, a hold or a switch may take away before it is given again. `deps` is read
 * only when an answer is given again: routes are registered without any. `onLastGood` is told then too.
 */
export function createLastGood<T>(
  deps: { logger: Pick<Logger, 'warn'> },
  name: string,
  keep: (value: T) => T,
  onLastGood: (now: Date) => void,
): LastGood<T> {
  const kept = new Map<string, { value: T; at: number }>();
  return {
    async get(key, now, read) {
      try {
        const value = await read();
        kept.delete(key);
        kept.set(key, { value: keep(value), at: now.getTime() });
        const oldest = kept.keys().next();
        if (kept.size > LAST_GOOD_MAX && oldest.done !== true) {
          kept.delete(oldest.value);
        }
        return value;
      } catch (error) {
        const last = kept.get(key);
        if (!isDatabaseBusy(error) || last === undefined) {
          throw error;
        }
        const ageMs = now.getTime() - last.at;
        if (ageMs > LAST_GOOD_KEEP_MS) {
          kept.delete(key);
          throw error;
        }
        deps.logger.warn('read.last_good', { read: name, ageMs, errorClass: errorClassOf(error) });
        onLastGood(now);
        return last.value;
      }
    },
  };
}
