// The inputs of the money logic: stored rows and what the service reads beside them (L-money-lines,
// L-money-row-order, L-money-links). Nothing here reads a clock, a database or the network.
import type {
  CampaignGroup,
  ElectionCode,
  FilerStatus,
  MoneyChannel,
  MoneyCoverage,
  RecipientKind,
  RefundSource,
} from '../schemas/funding.ts';

/** One stored money row, as the service reads it for a person. */
export type MoneyRowInput = {
  key: string;
  entityKey: string;
  /** The finance link the row was found through (D-582 item 1). */
  financeLinkKey: string;
  channel: MoneyChannel;
  /** Null on spending rows. */
  recipientKind: RecipientKind | null;
  cycle: number;
  election: ElectionCode | null;
  electionYear: number | null;
  committee: {
    key: string;
    fecId: string | null;
    name: string;
    nameAsFiled: string;
    fecKind: string | null;
    designation: string | null;
    hasPage: boolean;
  };
  /** Null on spending rows. */
  recipientCommittee: { fecId: string; name: string } | null;
  viaCommitteeName: string | null;
  candidateFecId: string | null;
  amountNetCents: number | null;
  count: number | null;
  countKind: 'contributions' | 'none';
  smallGroup: boolean;
  voidsUnloadedCents: number | null;
  refundsCents: number | null;
  refundSource: RefundSource | null;
  builtFrom:
    | 'raw_filing'
    | 'bulk_pas2'
    | 'bulk_oth'
    | 'ie_file'
    | 'comm_cost_file'
    | 'ec_file'
    | 'raw_form3l'
    | 'state_file';
  sourceFiles: readonly number[] | null;
  through: string;
  filerStatus: FilerStatus;
  electionsInCycle: number | null;
  /** money_receipts.position: a state_ie row's side; absent reads null. */
  position?: 'support' | 'oppose' | null;
  /** money_receipts.source_url: a state row's stored report link; absent reads null. */
  sourceUrl?: string | null;
};

/** money.bundled's period and threshold, from the row's Form 3L filings (L-money-lines). */
export type Form3lFacts = { periodFrom: string; periodTo: string; thresholdCents: number };

/** What a row's lines need beside the row. */
export type RowContext = {
  personName: string;
  /** L-money-limit, from the giver's committee type. */
  isMulticandidate: boolean | null;
  /** The recipient campaign's finance link group (D-582 item 2). */
  campaignGroup: CampaignGroup | null;
  /** The money_comparisons row for the median. */
  comparison: { campaigns: number; medianCents: number | null } | null;
  /** The spender's money_filers spend columns and its group-`all` comparison. */
  spender: {
    status: FilerStatus | null;
    totalCents: number | null;
    candidateCount: number | null;
    through: string | null;
    noticeCents: number | null;
    noticesSince: string | null;
  } | null;
  /** The giver's money_filers when its rows were itemised from the bulk files. */
  bulkFiler: {
    status: 'complete' | 'lagging' | 'over_itemised';
    summaryCents: number | null;
    itemisedCents: number | null;
    summaryThrough: string | null;
  } | null;
  held: boolean;
  /** bundled_3l rows: form3lFacts of the row's filings; absent reads null. */
  form3l?: Form3lFacts | null;
  /** State rows: the days or the election year spending is kept by; absent reads null. */
  stateWindow?: StateSpan | null;
};

/**
 * What a state period's spending is kept by: the window's days, or the campaign's election year in
 * a scope whose rule is `latest_campaign`. There a stored window is the days of the campaign's own
 * contributions, which say nothing of when anybody else spent.
 */
export type StateSpan = { from: string; to: string } | { year: number };

/** A state money scope's official hosts and its agency (L-money-links). */
export type StateScopeFacts = { officialHosts: readonly string[]; agency: string | null };

/** One entry of money_person_cycles.platform_totals with its platform entity's names (L-money-lines periodLines). */
export type PlatformTotalInput = {
  entityKey: string;
  displayName: string | null;
  nameAsFiled: string;
  amountCents: number;
  contributionCount: number;
};

/** One period of a person's window, as the service reads it. */
export type PeriodInput = {
  cycle: number;
  soFar: boolean;
  coverage: MoneyCoverage;
  totalReceiptsCents: number | null;
  committeeMoneyCents: number | null;
  /** The P- and A-linked candidate ids the person-cycle sums (D-582 item 5). */
  campaignCandidateIds: number;
  typeBreakdown: ReadonlyArray<{ fecKind: string; cents: number }> | null;
  lobbyistPacCents: number | null;
  individualItemisedCents: number | null;
  individualUnitemisedCents: number | null;
  spendingThrough: string | null;
  /** The period's listed spending rows that are not held. */
  listedSpendingRows: number;
  /** The period's held spending rows. */
  heldSpendingRows: number;
  ieLineHeld: boolean;
  committeeMoneyLineHeld: boolean;
  /** The period's money scope; absent reads 'federal'. */
  scope?: string;
  /** The person-cycle's platform_totals in stored order; absent reads null. */
  platformTotals?: readonly PlatformTotalInput[] | null;
};

/** What the published order reads of a row. */
export type RowOrderKey = {
  channel: MoneyChannel;
  committeeFecId: string | null;
  election: ElectionCode | null;
  key: string;
  /** State rows: the reviewed donor name (L-money-row-order); absent reads null. */
  donorName?: string | null;
};

/** What the short list reads of a row. */
export type ShortListRow = RowOrderKey & {
  recipientKind: RecipientKind | null;
  amountNetCents: number | null;
  smallGroup: boolean;
};
