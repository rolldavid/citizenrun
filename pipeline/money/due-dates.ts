// First due dates of a two-year period (PIPE-money-status). The dates are the FEC's filing
// calendar as read on fec.gov on 2026-11-15: a period begins on 1 January of its odd year; monthly
// filers first report on 20 February; candidate committees filing quarterly on 15 April; other
// quarterly committees, which switch to twice a year in odd years, on 31 July (mid-year report).
import { cycleStart } from './period.ts';

/** `CMTE_FILING_FREQ` of a monthly filer. */
const MONTHLY = 'M';
/** `CMTE_TP` of House and Senate candidate committees. */
const CANDIDATE_TYPES: ReadonlySet<string> = new Set(['H', 'S']);

const MONTHLY_FIRST_DUE = '02-20';
const CANDIDATE_QUARTERLY_FIRST_DUE = '04-15';
const OTHER_QUARTERLY_FIRST_DUE = '07-31';

/** The date a committee's first report covering `cycle` is due, `YYYY-MM-DD`. Pure. */
export function firstDueDate(
  cycle: number,
  committee: { type: string | null; filingFrequency: string | null },
): string {
  const year = cycleStart(cycle).slice(0, 4);
  if (committee.filingFrequency === MONTHLY) {
    return `${year}-${MONTHLY_FIRST_DUE}`;
  }
  if (committee.type !== null && CANDIDATE_TYPES.has(committee.type)) {
    return `${year}-${CANDIDATE_QUARTERLY_FIRST_DUE}`;
  }
  return `${year}-${OTHER_QUARTERLY_FIRST_DUE}`;
}
