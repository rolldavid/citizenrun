// How long a holder whose term end has passed is still named while no successor is read: one rule for
// the rows of a run and for those taken back from an older edition.

/** Days to hold a listed local holder past a printed or statutory term end until superseded. */
export const LOCAL_TERM_END_HOLD_DAYS = 60;

export type LocalTermHoldResult =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

function normalizeTermEndIso(termEnd: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(termEnd)) return termEnd;
  const ym = /^(\d{4})-(\d{2})$/u.exec(termEnd);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(termEnd)) return `${termEnd}-12-31`;
  return null;
}

/**
 * Evaluates whether a local holder's printed or statutory term end is still current,
 * within the shared 60-day turnover hold (setting `termEndedOn`), or expired.
 */
export function evaluateLocalTermHold(
  termEnd: string | null,
  today: string,
  holdDays: number = LOCAL_TERM_END_HOLD_DAYS,
): LocalTermHoldResult {
  if (termEnd === null) return { status: 'current' };
  const endedOn = normalizeTermEndIso(termEnd);
  if (endedOn === null) {
    return termEnd < today.slice(0, termEnd.length) ? { status: 'expired' } : { status: 'current' };
  }
  if (endedOn >= today) return { status: 'current' };
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) / 86_400_000;
  if (elapsed <= holdDays) {
    return { status: 'held', termEndedOn: endedOn };
  }
  return { status: 'expired' };
}
