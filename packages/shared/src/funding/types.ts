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
  builtFrom: 'raw_filing' | 'bulk_pas2' | 'bulk_oth' | 'ie_file' | 'comm_cost_file' | 'ec_file';
  sourceFiles: readonly number[] | null;
  through: string;
  filerStatus: FilerStatus;
  electionsInCycle: number | null;
};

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
};

/** What the published order reads of a row. */
export type RowOrderKey = {
  channel: MoneyChannel;
  committeeFecId: string | null;
  election: ElectionCode | null;
  key: string;
};

/** What the short list reads of a row. */
export type ShortListRow = RowOrderKey & {
  recipientKind: RecipientKind | null;
  amountNetCents: number | null;
  smallGroup: boolean;
};
