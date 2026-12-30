// Shared types for state and local campaign-finance summary readers. Every summary row carries
// optional cycle totals (raised, spent) and an optional filed closing cash balance that MUST be
// paired with an explicit ISO report date. Personal contact details (emails, phone numbers, street
// addresses) are never part of this contract.
import type { StateCode } from '@citizenrun/shared';
import type { FinanceBalance } from '../finance.ts';

export type FinanceSummaryScope = 'state' | 'local';

/** One campaign-finance filer summary row with optional cycle totals and dated closing cash. */
export type FinanceSummaryRow = {
  readonly state: StateCode;
  readonly sourceId: string;
  readonly scope: FinanceSummaryScope;
  readonly filerId: string;
  readonly filerName: string;
  readonly officeText: string;
  readonly district: string | null;
  readonly jurisdictionText: string | null;
  /** Real election cycle year, or null when the source does not state a real election cycle. */
  readonly electionYear: number | null;
  /** Cycle receipts (including in-kind) in integer cents; null when unavailable, period-only, or withheld. */
  readonly raisedCents: number | null;
  /** Cycle expenditures in integer cents; null when unavailable, period-only, or withheld. */
  readonly spentCents: number | null;
  /** Filed closing cash on hand in integer cents; null when computed-only, undated, or negative. */
  readonly cashOnHandCents: number | null;
  /** Explicit ISO YYYY-MM-DD report end/filing date; required whenever cashOnHandCents is non-null. */
  readonly reportDate: string | null;
  readonly sourceUrl: string;
};

/** Counters emitted by summary parsers (counts only, never names or amounts). */
export type FinanceSummaryCounts = {
  rowsRead: number;
  rowsEmitted: number;
  transfersDropped: number;
  negativeWithheld: number;
  undatedCashHeld: number;
  personalDataRejected: number;
  incompleteSkipped: number;
  duplicatesRemoved: number;
  scansSkipped: number;
  unbalancedSkipped: number;
};

export function emptySummaryCounts(): FinanceSummaryCounts {
  return {
    rowsRead: 0,
    rowsEmitted: 0,
    transfersDropped: 0,
    negativeWithheld: 0,
    undatedCashHeld: 0,
    personalDataRejected: 0,
    incompleteSkipped: 0,
    duplicatesRemoved: 0,
    scansSkipped: 0,
    unbalancedSkipped: 0,
  };
}

/** Stored summary edition payload persisted to the dataset bucket so last good editions are kept. */
export type StoredSummaryPayload = {
  readonly sourceId: string;
  readonly state: StateCode;
  readonly fetchedOn: string;
  readonly balances: readonly FinanceBalance[];
  readonly summaries: readonly FinanceSummaryRow[];
  /** Optional parser counters to detect all-skipped finance files. */
  readonly counts?: FinanceSummaryCounts;
};
