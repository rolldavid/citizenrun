// Filer statuses per committee, cycle and channel (PIPE-money-status). Every rule is integer
// arithmetic on cents: "within 0.1%" is |a - b| x 1000 <= b, never a float. Pure.
import { cycleEnd, cycleStart } from './period.ts';
import type { CommitteeSummaryRow, FilingLogEntry, RawFilingCheck } from './types.ts';

export type Line23Status =
  | 'reconciled'
  | 'unreconciled'
  | 'complete'
  | 'lagging'
  | 'over_itemised'
  | 'no_report'
  | 'not_yet_due';

export type SpendStatus =
  'complete' | 'partial' | 'over_itemised' | 'held' | 'no_report' | 'not_yet_due';

/** The two due-date states, or null when the committee has a report covering the cycle. */
function dueState(input: {
  hasReportCoveringCycle: boolean;
  firstDue: string;
  today: string;
  terminated: boolean;
}): 'no_report' | 'not_yet_due' | null {
  if (input.hasReportCoveringCycle) {
    return null;
  }
  // A terminated committee with no report for the cycle has filed none (PIPE-money-status).
  if (input.terminated || input.today >= input.firstDue) {
    return 'no_report';
  }
  return 'not_yet_due';
}

/** |a - b| x 1000 <= b: within 0.1% of `b` either way. */
function withinOnePerMille(a: number, b: number): boolean {
  return Math.abs(a - b) * 1000 <= b;
}

/**
 * The line 23 status of a committee that is not raw-read. `codedCents` is the sum of its own
 * non-memo 24K and 24Z rows in `oth` (giver side, every recipient) for the cycle; `summaryCents`
 * the committee summary's line 23, or null when the committee is not in the summary file.
 */
export function line23FromBulk(input: {
  summaryCents: number | null;
  codedCents: number;
  codedRows: number;
  hasReportCoveringCycle: boolean;
  firstDue: string;
  today: string;
  terminated: boolean;
}): Line23Status {
  const due = dueState(input);
  if (due !== null) {
    return due;
  }
  if ((input.summaryCents === null || input.summaryCents === 0) && input.codedRows > 0) {
    return 'over_itemised';
  }
  if (input.summaryCents === null) {
    // `complete` needs a summary to compare with.
    return 'lagging';
  }
  if (withinOnePerMille(input.codedCents, input.summaryCents)) {
    return 'complete';
  }
  return input.codedCents < input.summaryCents ? 'lagging' : 'over_itemised';
}

/**
 * The line 23 status of a raw-read committee: `reconciled` when every kept filing's rows equal
 * its own line 23 to the cent, or, with a tolerance recorded for the filer and cycle, when
 * |rows - line23| x 10000 <= line23 x toleranceBp; else `unreconciled`.
 */
export function line23FromRaw(
  filings: readonly RawFilingCheck[],
  toleranceBp: number | null,
): 'reconciled' | 'unreconciled' {
  const fits = (check: RawFilingCheck): boolean => {
    if (check.rowsCents === check.line23Cents) {
      return true;
    }
    if (toleranceBp === null) {
      return false;
    }
    return (
      Math.abs(check.rowsCents - check.line23Cents) * 10_000 <=
      Math.abs(check.line23Cents) * toleranceBp
    );
  };
  return filings.every(fits) ? 'reconciled' : 'unreconciled';
}

/**
 * The independent-expenditure status of a spender. `reportedCents` is `webk` `IND_EXP`;
 * `periodicCents` the spender's periodic Schedule E rows through its summary's coverage end.
 */
export function spendStatusOf(input: {
  held: boolean;
  reportedCents: number | null;
  periodicCents: number;
  holdsEveryPeriodicReportThroughSummary: boolean;
  hasReportCoveringCycle: boolean;
  firstDue: string;
  today: string;
  terminated: boolean;
}): SpendStatus {
  if (input.held) {
    return 'held';
  }
  const due = dueState(input);
  if (due !== null) {
    return due;
  }
  if ((input.reportedCents === null || input.reportedCents === 0) && input.periodicCents > 0) {
    return 'over_itemised';
  }
  if (input.reportedCents === null) {
    // `complete` needs a reported total to compare with.
    return 'partial';
  }
  if (
    withinOnePerMille(input.periodicCents, input.reportedCents) &&
    input.holdsEveryPeriodicReportThroughSummary
  ) {
    return 'complete';
  }
  if ((input.periodicCents - input.reportedCents) * 1000 > input.reportedCents) {
    return 'over_itemised';
  }
  return 'partial';
}

/** F3, F3X and F3P filings, original, amended or termination; never F3L. */
const PERIODIC_FORM = /^F3[XP]?[NAT]?$/;

/**
 * True when the cycle's committee summary has the committee with a coverage end on or after the
 * cycle's first day, or the filings log holds an F3, F3X or F3P filing of the committee whose
 * coverage end falls inside the cycle.
 */
export function hasReportCoveringCycle(
  committeeId: string,
  cycle: number,
  summary: CommitteeSummaryRow | undefined,
  log: readonly FilingLogEntry[],
): boolean {
  const start = cycleStart(cycle);
  const end = cycleEnd(cycle);
  if (
    summary !== undefined &&
    summary.committeeId === committeeId &&
    summary.cycle === cycle &&
    summary.coverageEnd !== null &&
    summary.coverageEnd >= start
  ) {
    return true;
  }
  return log.some(
    (entry) =>
      entry.committeeId === committeeId &&
      PERIODIC_FORM.test(entry.form.toUpperCase()) &&
      entry.coverageThrough !== null &&
      entry.coverageThrough >= start &&
      entry.coverageThrough <= end,
  );
}

/**
 * Whether a committee with `over_itemised` goes to the owner's review queue: a joint fundraising
 * filer (designation J) keeps the status and is never queued.
 */
export function queuesOverItemised(status: Line23Status, designation: string | null): boolean {
  return status === 'over_itemised' && designation !== 'J';
}
