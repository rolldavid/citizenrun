import type { FieldMeta } from '../schemas/common.ts';
import { daysUntil } from './days-until.ts';

/**
 * Whether a term whose last day is `termEnd` is over: from the day after it, by the calendar of the
 * office's own zone (the fallback zone when null). It says nothing of who holds the office since.
 */
export function termHasRun(termEnd: string, zone: string | null, now: Date): boolean {
  return daysUntil(termEnd, zone, now) < 0;
}

/**
 * Whether a term end can be stated on this proof: worked out, with the words that say so, or read
 * from a source that has a page, however sure it is. The page may be kept back; a default that has
 * none is not stated.
 */
export function statesTermEnd(
  meta: Pick<FieldMeta, 'derived' | 'sourceUrl' | 'sourceWithheld'>,
): boolean {
  return (
    meta.derived !== undefined ||
    meta.sourceWithheld === true ||
    meta.sourceUrl?.startsWith('https://') === true
  );
}

/** The dates of a seat as an answer gives them; an older answer leaves some out. */
export type SeatTerm = {
  since?: string | null;
  termEnd?: string | null;
  termEndedOn?: string | null;
  fieldMeta?: { termEnd?: FieldMeta | undefined };
};

/**
 * The day a seat's term is to end, and whether it can be stated; null for none, and for a day before
 * the holder took the seat, which is another term's. A day sent with no proof is an older answer's.
 */
export function termEndOf(seat: SeatTerm): { day: string; stated: boolean } | null {
  const day = seat.termEnd ?? null;
  if (day === null || (typeof seat.since === 'string' && day < seat.since)) {
    return null;
  }
  const meta = seat.fieldMeta?.termEnd;
  return { day, stated: meta === undefined || statesTermEnd(meta) };
}

/**
 * A seat whose last day has passed without the mark of a term that ended (D-1111): nobody is said to
 * be in office in it, nor to have left it. `on` is that day, null where it cannot be stated. Null for
 * a term that has not run out or has the mark.
 */
export function termRunOut(
  seat: SeatTerm,
  zone: string | null,
  now: Date,
): { on: string | null } | null {
  const end = termEndOf(seat);
  if (end === null || typeof seat.termEndedOn === 'string' || !termHasRun(end.day, zone, now)) {
    return null;
  }
  return { on: end.stated ? end.day : null };
}
