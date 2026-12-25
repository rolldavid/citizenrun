// Roster-anchored term expiration holds and printed-year calendar verification guards.
// Ensures expired holders never silently roll into a new term on January 1, and prevents
// publishing invalid printed term-end years from stale or uniform-year staggered rosters.
import { addDays } from './output.ts';

/** Default grace window (days) after term_end during which an incumbent stays visible on hold. */
export const DEFAULT_TERM_HOLD_DAYS = 60;

export type TermHoldEvaluation =
  | { readonly status: 'active'; readonly termEnd: string; readonly termEndedOn: null }
  | {
      readonly status: 'hold';
      readonly termEnd: null;
      readonly termEndedOn: string;
      readonly holdUntil: string;
    }
  | { readonly status: 'expired'; readonly termEnd: null; readonly termEndedOn: string };

/**
 * Evaluates whether a sourced officeholder whose term ends on `termEnd` is still active, in the
 * post-expiration hold window (keeping the name visible while blanking `term_end`), or expired.
 * Anchors expiration strictly to `termEnd` vs `today` and `checkedAt` so a stale roster read
 * before handover never silently rolls an incumbent into a new term.
 */
export function evaluateTermHold(input: {
  readonly termEnd: string;
  readonly checkedAt: string;
  readonly today: string;
  readonly hasCertifiedWinner?: boolean;
  readonly holdDays?: number;
}): TermHoldEvaluation {
  const { termEnd, today } = input;
  if (today < termEnd) {
    return { status: 'active', termEnd, termEndedOn: null };
  }
  const checkedDay = input.checkedAt.slice(0, 10);
  const holdDays = input.holdDays ?? DEFAULT_TERM_HOLD_DAYS;
  const holdUntil = addDays(termEnd, holdDays);

  // A read taken before the term ended cannot prove re-election; enter hold (blank end, keep name).
  // Even with a newer read after termEnd, without a new term end from a verified source/winner,
  // hold the incumbent rather than silently inventing a new cycle.
  if (input.hasCertifiedWinner === true) {
    return { status: 'expired', termEnd: null, termEndedOn: termEnd };
  }
  if (today <= holdUntil || checkedDay >= termEnd) {
    return { status: 'hold', termEnd: null, termEndedOn: termEnd, holdUntil };
  }
  return { status: 'expired', termEnd: null, termEndedOn: termEnd };
}

export type PrintedYearResolution =
  | { readonly kind: 'exact'; readonly date: string }
  | { readonly kind: 'year_only'; readonly year: number }
  | { readonly kind: 'reject'; readonly reason: 'misses_single_end_calendar' };

/**
 * Resolves a roster's printed term-end year `Y` against known statutory calendar ends for the
 * office. Accepts an exact day ONLY when `calendarEnds` contains exactly one end in year `Y` or
 * in January of `Y + 1` (covering Dec 31 / Jan 1 handovers). When `isSingleEndOffice` is true
 * and the printed year matches none of the office's calendar ends, rejects the printed year
 * instead of publishing a stale workbook error.
 */
export function resolvePrintedTermEndYear(input: {
  readonly printedYear: number;
  readonly calendarEnds: readonly string[];
  readonly isSingleEndOffice: boolean;
}): PrintedYearResolution {
  const { printedYear, calendarEnds, isSingleEndOffice } = input;
  const yearPrefix = `${String(printedYear)}-`;
  const nextJanPrefix = `${String(printedYear + 1)}-01-`;
  const uniqueEnds = [...new Set(calendarEnds)];
  const hits = uniqueEnds.filter(
    (date) => date.startsWith(yearPrefix) || date.startsWith(nextJanPrefix),
  );
  if (hits.length === 1 && hits[0] !== undefined) {
    return { kind: 'exact', date: hits[0] };
  }
  if (hits.length === 0 && isSingleEndOffice && uniqueEnds.length > 0) {
    return { kind: 'reject', reason: 'misses_single_end_calendar' };
  }
  return { kind: 'year_only', year: printedYear };
}

/**
 * Returns true when a staggered multi-seat body's roster prints the exact same term-end year for
 * every listed member (a common state workbook defect on borough/city councils), signaling that
 * the printed year should be withheld while keeping the member names.
 */
export function hasUniformStaggeredTermYear(input: {
  readonly seats: number;
  readonly isStaggered: boolean;
  readonly printedYears: readonly (number | null)[];
}): boolean {
  if (!input.isStaggered || input.seats <= 1) return false;
  const present = input.printedYears.filter((y): y is number => y !== null);
  if (present.length < 2) return false;
  return new Set(present).size === 1;
}
