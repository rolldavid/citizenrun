// The shared intermediate rows of the money stages: one strict schema per file they pass between
// them, and the types of the bundle rows they build. The parsed bulk rows carry ids, codes,
// amounts and dates only: no text field of an individual survives a line (INV-75).
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { CycleSchema, FecCandidateIdSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import type {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityGroupSchema,
  BEntityLinkSchema,
  BFinanceFilerLinkSchema,
  BLabelChangeSchema,
  BMoneyComparisonSchema,
  BMoneyFilerSchema,
  BMoneyFilingSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  BOverrideResolutionSchema,
  BRecordReportResolutionSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';

const Cycle = CycleSchema;
const CommitteeId = FecCommitteeIdSchema;
const CandidateId = FecCandidateIdSchema;
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const FileNumber = z.int().min(1).max(99_999_999);
const Code = z.string().min(1).max(20);
const Year = z.int().min(1976).max(2100);
const Date_ = IsoDateSchema;
const Instant = IsoInstantSchema;
const Name = z.string().min(1).max(300);

// --- parsed bulk rows ---

export const CmRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  name: Name, // CMTE_NM: a committee's name as filed
  designation: z.enum(['A', 'B', 'D', 'J', 'P', 'U']).nullable(),
  type: Code.nullable(),
  filingFrequency: Code.nullable(),
  orgType: Code.nullable(),
  connectedOrgName: Name.nullable(),
  candidateId: CandidateId.nullable(),
});
export type CmRow = z.infer<typeof CmRowSchema>;

export const CnRowSchema = z.strictObject({
  cycle: Cycle,
  candidateId: CandidateId,
  name: Name, // CAND_NAME: link matching only, never written to a bundle
  electionYear: Year.nullable(),
  officeState: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  office: z.enum(['H', 'S', 'P']),
  district: z
    .string()
    .regex(/^\d{2}$/)
    .nullable(),
  incumbentChallenger: Code.nullable(),
  status: Code.nullable(),
  principalCommitteeId: CommitteeId.nullable(),
});
export type CnRow = z.infer<typeof CnRowSchema>;

export const CclRowSchema = z.strictObject({
  cycle: Cycle,
  candidateId: CandidateId,
  candidateElectionYear: Year.nullable(),
  fecElectionYear: Year.nullable(),
  committeeId: CommitteeId,
  committeeType: Code.nullable(),
  designation: Code.nullable(),
  linkageId: z.string().regex(/^\d{1,20}$/),
});
export type CclRow = z.infer<typeof CclRowSchema>;

export const CommitteeTxnRowSchema = z.strictObject({
  source: z.enum(['pas2', 'oth']),
  cycle: Cycle,
  committeeId: CommitteeId,
  reportType: Code.nullable(),
  amendment: z.enum(['N', 'A', 'T']).nullable(),
  electionCode: Code.nullable(),
  transactionType: Code,
  entityType: Code.nullable(),
  date: Date_.nullable(),
  amountCents: Cents,
  otherId: z
    .string()
    .regex(/^[A-Z0-9]{9}$/)
    .nullable(),
  candidateId: CandidateId.nullable(),
  fileNumber: FileNumber,
  memo: z.boolean(),
  earmark: z.boolean(), // isEarmarkText(MEMO_TEXT, null), computed at parse
  transactionId: z.string().min(1).max(40).nullable(), // kept only on non-earmark rows of types 24E, 24A, 24F, 24N
});
export type CommitteeTxnRow = z.infer<typeof CommitteeTxnRowSchema>;

export const CommitteeSummaryRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  line23Cents: Cents.nullable(),
  coverageEnd: Date_.nullable(),
  totalReceiptsCents: Cents.nullable(),
  individualContributionsCents: Cents.nullable(),
  otherCommitteeContributionsCents: Cents.nullable(),
  partyContributionsCents: Cents.nullable(),
  totalDisbursementsCents: Cents.nullable(),
});
export type CommitteeSummaryRow = z.infer<typeof CommitteeSummaryRowSchema>;

export const WebkRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  independentExpendituresCents: Cents.nullable(),
  coverageEnd: Date_.nullable(),
});
export type WebkRow = z.infer<typeof WebkRowSchema>;

export const CandidateSummaryRowSchema = z.strictObject({
  cycle: Cycle,
  candidateId: CandidateId,
  totalReceiptsCents: Cents.nullable(),
  otherCommitteeContributionsCents: Cents.nullable(),
  partyContributionsCents: Cents.nullable(),
  committeeRefundsCents: Cents.nullable(),
  individualItemisedCents: Cents.nullable(),
  individualUnitemisedCents: Cents.nullable(),
  // D-943: Cand_Contribution and Cand_Loan; absent in an output written before they were read.
  candidateContributionsCents: Cents.nullable().optional(),
  candidateLoansCents: Cents.nullable().optional(),
  coverageEnd: Date_.nullable(),
});
export type CandidateSummaryRow = z.infer<typeof CandidateSummaryRowSchema>;

const Position = z.enum(['support', 'oppose']);

export const IeNoticeRowSchema = z.strictObject({
  cycle: Cycle,
  candidateId: CandidateId,
  spenderId: CommitteeId,
  position: Position,
  amountCents: Cents,
  expenditureDate: Date_.nullable(),
  disseminationDate: Date_.nullable(),
  fileNumber: FileNumber,
  amendment: Code.nullable(),
  transactionId: z.string().min(1).max(40),
  previousFileNumber: FileNumber.nullable(),
  electionCode: Code.nullable(),
});
export type IeNoticeRow = z.infer<typeof IeNoticeRowSchema>;

export const CommCostRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  candidateId: CandidateId,
  position: Position,
  amountCents: Cents,
  date: Date_.nullable(),
  fileNumber: FileNumber,
  transactionId: z.string().min(1).max(40).nullable(),
  electionCode: Code.nullable(),
});
export type CommCostRow = z.infer<typeof CommCostRowSchema>;

export const EcRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  candidateId: CandidateId,
  amountCents: Cents,
  date: Date_.nullable(),
  fileNumber: FileNumber,
  electionCode: Code.nullable(),
});
export type EcRow = z.infer<typeof EcRowSchema>;

export const LobbyistRowSchema = z.strictObject({
  committeeId: CommitteeId,
  isLobbyist: z.boolean(),
});
export type LobbyistRow = z.infer<typeof LobbyistRowSchema>;

export const LeadershipRowSchema = z.strictObject({
  cycle: Cycle,
  committeeId: CommitteeId,
  sponsorName: Name.nullable(), // Sponsor_Name: a candidate's name, link matching only, never written to a bundle
  sponsorCandidateId: CandidateId.nullable(), // the file has no such column: always null
});
export type LeadershipRow = z.infer<typeof LeadershipRowSchema>;

// --- filings ---

export const FilingLogEntrySchema = z.strictObject({
  committeeId: CommitteeId,
  fileNumber: FileNumber,
  form: Code,
  reportType: Code.nullable(),
  coverageFrom: Date_.nullable(),
  coverageThrough: Date_.nullable(),
  filedOn: Date_.nullable(),
  seenAt: Instant,
});
export type FilingLogEntry = z.infer<typeof FilingLogEntrySchema>;

export const FilingHeaderEntrySchema = z.strictObject({
  fileNumber: FileNumber,
  committeeId: CommitteeId,
  form: Code,
  reportCode: Code.nullable(),
  coverageFrom: Date_.nullable(),
  coverageThrough: Date_.nullable(),
  amends: FileNumber.nullable(),
  readAt: Instant,
});
export type FilingHeaderEntry = z.infer<typeof FilingHeaderEntrySchema>;

export const FilingFactSchema = z.strictObject({
  fileNumber: FileNumber,
  filerCommitteeId: CommitteeId,
  form: Code,
  reportType: Code.nullable(),
  coverageFrom: Date_.nullable(),
  coverageThrough: Date_.nullable(),
  amends: FileNumber.nullable(),
  source: z.enum(['header', 'log', 'notice', 'bulk']),
});
export type FilingFact = z.infer<typeof FilingFactSchema>;

// --- conduits and links ---

export const ConduitBasisSchema = z.enum([
  'recipient_15e',
  'conduit_24t_24i',
  'bulk_earmark_text',
  'line23_gap',
]);
export type ConduitBasis = z.infer<typeof ConduitBasisSchema>;

export const ConduitRecordSchema = z.strictObject({
  committeeId: CommitteeId,
  cycle: Cycle,
  basis: z.array(ConduitBasisSchema).min(1).max(4),
  recipientSideCents: Cents.nullable(),
  read: z.boolean(),
});
export type ConduitRecord = z.infer<typeof ConduitRecordSchema>;

export const LinkQueueKindSchema = z.enum([
  'u_link',
  'principal_not_pa',
  'recoded_committee',
  'new_candidate_id',
  'filed_candidate_proposal',
  'unmatched_filed_candidate',
  'missing_candidate_id',
  'via_jfc_ambiguous',
  'platform_candidate',
  'leadership_sponsor',
]);
export type LinkQueueKind = z.infer<typeof LinkQueueKindSchema>;

export const LinkQueueItemSchema = z.strictObject({
  kind: LinkQueueKindSchema,
  personKey: z.string().min(1).max(600).nullable(),
  cycle: Cycle,
  candidateId: CandidateId.nullable(),
  committeeId: CommitteeId.nullable(),
  // ids, codes and counts only
  evidence: z.record(
    z.string().min(1).max(60),
    z.union([z.string().max(200), z.number(), z.boolean(), z.null()]),
  ),
});
export type LinkQueueItem = z.infer<typeof LinkQueueItemSchema>;

// --- people, candidates and elections ---

const SenateClass = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const StateCode = z.string().regex(/^[A-Z]{2}$/);

export type CoveredPerson = {
  personKey: string;
  fecCandidateIds: string[];
  senateClass: 1 | 2 | 3 | null;
  state: string;
  district: string | null;
  officeKey: string | null;
  role: 'officeholder' | 'candidate' | 'both';
};

export type FiledCandidate = {
  personKey: string; // filing:<filing key>
  filingKey: string;
  officeKey: string;
  officeType: 'us-house' | 'us-senate';
  state: string;
  district: string | null;
  electionKey: string;
  source: string;
  fecCandidateId: string | null;
  nameTokens: string[];
};

export type FederalElection = {
  electionKey: string;
  officeKey: string;
  officeType: 'us-house' | 'us-senate';
  state: string;
  district: string | null;
  date: string;
  kind: string;
};

export const LegislatorSchema = z.strictObject({
  personKey: z.string().regex(/^bioguide:[A-Z]\d{6}$/),
  bioguideId: z.string().regex(/^[A-Z]\d{6}$/),
  fecIds: z.array(CandidateId),
  senateClass: SenateClass.nullable(),
  chamber: z.enum(['house', 'senate']),
  state: StateCode,
  district: z
    .string()
    .regex(/^\d{1,2}$/)
    .nullable(),
  nameTokens: z.array(z.string().min(1)),
});
export type Legislator = z.infer<typeof LegislatorSchema>;

// --- raw reads ---

export const RawFilingCheckSchema = z.strictObject({
  fileNumber: FileNumber,
  form: z.enum(['F3X', 'F3XN', 'F3XA', 'F3XT']),
  coverageFrom: Date_,
  coverageThrough: Date_,
  amends: FileNumber.nullable(),
  line23Cents: Cents,
  rowsCents: Cents,
  rows: z.int().min(0),
  ownCents: Cents,
  earmarkCents: Cents,
  line16Cents: Cents.nullable(),
  line16RowsCents: Cents.nullable(),
});
export type RawFilingCheck = z.infer<typeof RawFilingCheckSchema>;

export const RawCommitteeOutcomeSchema = z.enum([
  'reconciled',
  'unreconciled',
  'reader_error',
  'unfetched',
  'no_filings',
]);
export type RawCommitteeOutcome = z.infer<typeof RawCommitteeOutcomeSchema>;

/** One committee's line of `checks-<cycle>.ndjson.gz` in the `s07-money-raw` output. */
export const RawCheckLineSchema = z.strictObject({
  committeeId: CommitteeId,
  cycle: Cycle,
  outcome: RawCommitteeOutcomeSchema,
  checks: z.array(RawFilingCheckSchema).max(500),
  through: Date_.nullable(),
  gapAfter: Date_.nullable(),
  fileNumbers: z.array(FileNumber).max(500),
  ownCents: Cents.nullable(),
  earmarkCents: Cents.nullable(),
  line16Cents: Cents.nullable(),
});
export type RawCheckLine = z.infer<typeof RawCheckLineSchema>;

export type CoverageEndFn = (
  fileNumber: number,
  reportType: string | null,
  transactionYear: number | null,
) => string | null;

// --- state files ---

/** `pipeline-state/funding/status-cache.json`. */
export const StatusCacheSchema = z.strictObject({
  version: z.literal(1),
  fec_status: z
    .strictObject({
      checked_at: Instant,
      kind: z.enum(['operational', 'outage', 'unreadable']),
      components: z.array(z.string().min(1).max(200)).max(50),
    })
    .nullable(),
  rss_read_at: Instant.nullable(),
  datasets: z.record(
    z.string().regex(/^[a-z0-9-]+@\d{4}$|^[a-z0-9-]+$/),
    z.strictObject({
      etag: z.string().max(1000).nullable(),
      last_modified: z.string().max(200).nullable(),
      edition: z.string().regex(/^\d{8}T\d{6}Z$/),
      downloaded_on: Date_,
      source_url: z.string().min(1).max(2048),
      rows: z.int().min(0),
      parsed_at: Instant,
    }),
  ),
});
export type StatusCache = z.infer<typeof StatusCacheSchema>;

export const DisputeFilingEntrySchema = z.strictObject({
  committeeId: CommitteeId,
  cycle: Cycle,
  fileNumber: FileNumber,
  addedAt: Instant, // ctx.now when added
});
export type DisputeFilingEntry = z.infer<typeof DisputeFilingEntrySchema>;

/** `pipeline-state/funding/dispute-filings.json`: one entry per committee and file number. */
export const DisputeFilingsStateSchema = z
  .strictObject({
    version: z.literal(1),
    entries: z.array(DisputeFilingEntrySchema).max(100_000),
  })
  .superRefine((state, ctx) => {
    const seen = new Set<string>();
    state.entries.forEach((entry, i) => {
      const key = `${entry.committeeId}|${String(entry.fileNumber)}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', i],
          message: 'one entry per committee and file number',
        });
      }
      seen.add(key);
    });
  });
export type DisputeFilingsState = z.infer<typeof DisputeFilingsStateSchema>;

// --- bundle rows: the shared money schemas' types, re-exported under these names and never redefined ---

export type BMoneyReceipt = z.infer<typeof BMoneyReceiptSchema>;
export type BDonorEntity = z.infer<typeof BDonorEntitySchema>;
export type BDonorEntityName = z.infer<typeof BDonorEntityNameSchema>;
export type BEntityGroup = z.infer<typeof BEntityGroupSchema>;
export type BEntityLink = z.infer<typeof BEntityLinkSchema>;
export type BMoneyScope = z.infer<typeof BMoneyScopeSchema>;
export type BMoneyFiler = z.infer<typeof BMoneyFilerSchema>;
export type BMoneyFiling = z.infer<typeof BMoneyFilingSchema>;
export type BFinanceFilerLink = z.infer<typeof BFinanceFilerLinkSchema>;
export type BMoneyPersonCycle = z.infer<typeof BMoneyPersonCycleSchema>;
export type BMoneyComparison = z.infer<typeof BMoneyComparisonSchema>;
export type BLabelChange = z.infer<typeof BLabelChangeSchema>;
export type BOverrideResolution = z.infer<typeof BOverrideResolutionSchema>;
export type BRecordReportResolution = z.infer<typeof BRecordReportResolutionSchema>;
