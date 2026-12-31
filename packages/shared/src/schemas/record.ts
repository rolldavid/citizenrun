import { z } from 'zod';
import { RecordTargetTypeSchema } from '../bundle/kinds-common.ts';
import {
  COMMITTEE_CHAMBERS,
  COMMITTEE_ROLES,
  COMMITTEE_SIDES,
} from '../bundle/records-service-schemas.ts';
import { ISSUE_IDS } from '../design/issues.ts';
import {
  AGREEMENT_287G_MODELS,
  EXECUTIVE_ACTION_KINDS,
  EXECUTIVE_HOLDER_BASES,
} from '../bundle/records-executive-schemas.ts';
import { codePointCount } from '../policy/code-points.ts';
import {
  CLAIM_CATEGORIES,
  CLAIM_KINDS,
  CONTESTS,
  LABEL_STATUSES,
  NOT_COUNTED_REASONS,
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  TEXT_BASES,
  YES_MEANS,
  YES_RELATIONS,
} from '../record/vocab.ts';
import { InstantSchema, pageSchema } from './common.ts';
import { PersonRecordCoverageSchema } from './record-coverage.ts';
import { MemberVoteOptionSchema, RenderedLineSchema } from './record-line.ts';
import { VoteBasisSchema } from './vote-basis.ts';

// The dispute and correction shapes of the records and funding feature (REC), the line every
// record or funding route sends, and the override value the read-time layer applies.

export type { RenderedLine, TemplateId } from '../record/templates.ts';
export type {
  RollCallKind,
  YesRelation,
  Contest,
  RollCallNotCountedReason,
  NotCountedReason,
  MemberVoteOption,
  TextBasis,
  YesMeans,
  LabelStatus,
  ClaimKind,
  ClaimCategory,
} from '../record/vocab.ts';

// The vocabularies the pure logic uses, built from its arrays and never restated.
export const RollCallKindSchema = z.enum(ROLL_CALL_KINDS).meta({ id: 'RollCallKind' });
export const YesRelationSchema = z.enum(YES_RELATIONS).meta({ id: 'YesRelation' });
export const ContestSchema = z.enum(CONTESTS).meta({ id: 'Contest' });
export const RollCallNotCountedReasonSchema = z
  .enum(ROLL_CALL_NOT_COUNTED_REASONS)
  .meta({ id: 'RollCallNotCountedReason' });
export const NotCountedReasonSchema = z.enum(NOT_COUNTED_REASONS).meta({ id: 'NotCountedReason' });
export const TextBasisSchema = z.enum(TEXT_BASES).meta({ id: 'TextBasis' });
export const YesMeansSchema = z.enum(YES_MEANS).meta({ id: 'YesMeans' });
export const LabelStatusSchema = z.enum(LABEL_STATUSES).meta({ id: 'LabelStatus' });
export const ClaimKindSchema = z.enum(CLAIM_KINDS).meta({ id: 'ClaimKind' });
export const ClaimCategorySchema = z.enum(CLAIM_CATEGORIES).meta({ id: 'ClaimCategory' });

// The other record vocabularies, defined here.
export const RecordTierSchema = z.enum(['congress', 'state', 'local']).meta({ id: 'RecordTier' });
export type RecordTier = z.infer<typeof RecordTierSchema>;

export const RecordBodyCoverageSchema = z
  .enum(['votes', 'no_vote_data', 'documents_only', 'no_recorded_votes'])
  .meta({ id: 'RecordBodyCoverage' });
export type RecordBodyCoverage = z.infer<typeof RecordBodyCoverageSchema>;

export const RecordStageSchema = z.enum(['off', 'listed', 'directed']).meta({ id: 'RecordStage' });
export type RecordStage = z.infer<typeof RecordStageSchema>;

export { PersonRecordCoverageSchema } from './record-coverage.ts';
export { VoteBasisSchema } from './vote-basis.ts';
export type { PersonRecordCoverage } from './record-coverage.ts';

export const LabelMethodSchema = z
  .enum(['two_pass', 'tag_only', 'title_only'])
  .meta({ id: 'LabelMethod' });
export type LabelMethod = z.infer<typeof LabelMethodSchema>;

export const QuoteSourceKindSchema = z
  .enum(['official_site', 'campaign_site', 'filed_questionnaire', 'official_statement'])
  .meta({ id: 'QuoteSourceKind' });
export type QuoteSourceKind = z.infer<typeof QuoteSourceKindSchema>;

export const TopicMoneyLineStatusSchema = z
  .enum(['names', 'none', 'under_review', 'not_live', 'no_link', 'window_gap', 'race_pending'])
  .meta({ id: 'TopicMoneyLineStatus' });
export type TopicMoneyLineStatus = z.infer<typeof TopicMoneyLineStatusSchema>;

/** Every record target type; the bundle's one list, named for the API. */
export const RecordTargetTypeApiSchema = RecordTargetTypeSchema.meta({ id: 'RecordTargetType' });
export type RecordTargetType = z.infer<typeof RecordTargetTypeApiSchema>;

/** The targets built for the money part of the feature (E-REC-05). */
export const MoneyTargetTypeSchema = z
  .enum(['money_row', 'entity_link', 'entity_platform', 'finance_link', 'funding_none'])
  .meta({ id: 'MoneyTargetType' });
export type MoneyTargetType = z.infer<typeof MoneyTargetTypeSchema>;
export const MONEY_TARGET_TYPES = MoneyTargetTypeSchema.options;

export const RecordReportReasonSchema = z
  .enum([
    'wrong_value',
    'wrong_person',
    'wrong_placement',
    'not_netted',
    'not_theirs',
    'newer_statement',
    'missing',
  ])
  .meta({ id: 'RecordReportReason' });
export type RecordReportReason = z.infer<typeof RecordReportReasonSchema>;

export const RecordReportStatusSchema = z
  .enum(['open', 'upheld', 'rejected'])
  .meta({ id: 'RecordReportStatus' });
export type RecordReportStatus = z.infer<typeof RecordReportStatusSchema>;

export const RecordReportChannelSchema = z
  .enum(['app', 'support_form'])
  .meta({ id: 'RecordReportChannel' });
export type RecordReportChannel = z.infer<typeof RecordReportChannelSchema>;

export const RecordHoldStatusSchema = z
  .enum(['active', 'released'])
  .meta({ id: 'RecordHoldStatus' });
export type RecordHoldStatus = z.infer<typeof RecordHoldStatusSchema>;

export const RecordOverrideStatusSchema = z
  .enum(['active', 'retired'])
  .meta({ id: 'RecordOverrideStatus' });
export type RecordOverrideStatus = z.infer<typeof RecordOverrideStatusSchema>;

export const RecordReportResolutionSchema = z
  .enum(['pending', 'fixed', 'not_supported'])
  .meta({ id: 'RecordReportResolution' });
export type RecordReportResolution = z.infer<typeof RecordReportResolutionSchema>;

export const RecordSourceCheckSchema = z
  .enum(['supported', 'source_differs', 'not_supported', 'host_not_allowed', 'unreachable'])
  .meta({ id: 'RecordSourceCheck' });
export type RecordSourceCheck = z.infer<typeof RecordSourceCheckSchema>;

export const HoldReleaseReasonSchema = z
  .enum(['upheld', 'rejected', 'fixed', 'admin', 'recomputed', 'target_gone'])
  .meta({ id: 'HoldReleaseReason' });
export type HoldReleaseReason = z.infer<typeof HoldReleaseReasonSchema>;

export const HoldPlacedBySchema = z.enum(['report', 'admin', 'split']).meta({ id: 'HoldPlacedBy' });
export type HoldPlacedBy = z.infer<typeof HoldPlacedBySchema>;

export const LabelChangeReasonSchema = z
  .enum([
    'rubric_edit',
    'new_text_version',
    'audit_correction',
    'dispute_upheld',
    'source_correction',
    'owner_review',
  ])
  .meta({ id: 'LabelChangeReason' });
export type LabelChangeReason = z.infer<typeof LabelChangeReasonSchema>;

// The rendered line and the recorded vote option are defined alone in their module so the civic
// shapes can embed them (D-974).
export { MemberVoteOptionSchema, RenderedLineSchema } from './record-line.ts';

/** An official link built from stored ids (L-money-links), with its label and host. */
export const ReceiptLinkSchema = z
  .object({
    label: RenderedLineSchema,
    url: z.url().startsWith('https://'),
    host: z.string(),
  })
  .meta({ id: 'ReceiptLink' });
export type ReceiptLink = z.infer<typeof ReceiptLinkSchema>;

/** What a reportable item carries, sent back as received in a report. */
export const ReportTargetSchema = z
  .object({
    targetType: RecordTargetTypeApiSchema,
    targetKey: z.string().min(1).max(300),
  })
  .meta({ id: 'ReportTarget' });
export type ReportTarget = z.infer<typeof ReportTargetSchema>;

/** A measure's source key: Congress, Open States or Legistar (12a `measures_source_key_check`). */
const MeasureKeySchema = z
  .string()
  .max(200)
  .regex(
    /^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill\/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$/,
  );

/** The body of `POST /v1/record-reports` (E-REC-05); `measureKey` belongs to a claim only (the route's rule). */
export const RecordReportInputSchema = z
  .object({
    targetType: RecordTargetTypeApiSchema,
    targetKey: z.string().min(1).max(300),
    measureKey: MeasureKeySchema.nullable().optional(),
    sourceUrl: z.string().min(1).max(2048),
    reason: RecordReportReasonSchema,
    note: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .meta({ id: 'RecordReportInput' });
export type RecordReportInput = z.infer<typeof RecordReportInputSchema>;

export const RecordReportCreatedSchema = z
  .object({
    id: z.uuid(),
    held: z.boolean(),
    dueAt: z.iso.datetime(),
  })
  .meta({ id: 'RecordReportCreated' });
export type RecordReportCreated = z.infer<typeof RecordReportCreatedSchema>;

const CorrectionTargetTypeSchema = z.union([
  RecordTargetTypeApiSchema,
  z.literal('entity_display_name'),
]);

/** One entry of the public change log (E-REC-06). */
export const CorrectionItemSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['label_change', 'correction']),
    date: z.iso.date(),
    targetType: CorrectionTargetTypeSchema,
    subject: z.object({
      kind: z.enum(['measure', 'committee', 'person']),
      key: z.string(),
      name: z.string(),
      href: z.string(),
    }),
    line: RenderedLineSchema,
  })
  .meta({ id: 'CorrectionItem' });
export type CorrectionItem = z.infer<typeof CorrectionItemSchema>;

/** The query of `GET /v1/corrections` (E-REC-06). */
export const ListCorrectionsQuerySchema = z.object({
  targetType: CorrectionTargetTypeSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListCorrectionsQuery = z.infer<typeof ListCorrectionsQuerySchema>;

export const CorrectionsPageSchema = pageSchema(CorrectionItemSchema, 'CorrectionsPage');
export type CorrectionsPage = z.infer<typeof CorrectionsPageSchema>;

/** The correction an override applies at read time, by target type; no value holds typed text. */
export const OverrideValueSchema = z
  .union([
    z.strictObject({ targetType: z.literal('money_row'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('money_row'),
      action: z.literal('set'),
      amountNetCents: z.number().int().min(0),
      count: z.number().int().min(0).nullable(),
    }),
    z.strictObject({ targetType: z.literal('funding_none'), action: z.literal('under_review') }),
    z.strictObject({ targetType: z.literal('entity_link'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('entity_platform'),
      action: z.literal('set_platform'),
    }),
    z.strictObject({ targetType: z.literal('finance_link'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('measure_label'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('measure_label'),
      action: z.literal('set'),
      yesMeans: YesMeansSchema.nullable(),
      familyId: z
        .string()
        .max(120)
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+(-[a-z0-9]+)*$/)
        .nullable(),
      clean: z.enum(['clean', 'mixed']),
    }),
    z.strictObject({
      targetType: z.literal('member_vote'),
      action: z.literal('set'),
      option: MemberVoteOptionSchema,
    }),
    z.strictObject({ targetType: z.literal('member_vote'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('person_quote'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('person_document'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('committee_assignment'),
      action: z.literal('withdraw'),
    }),
    z.strictObject({ targetType: z.literal('executive_action'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('topic_line'), action: z.literal('under_review') }),
    z.strictObject({ targetType: z.literal('entity_topic_link'), action: z.literal('withdraw') }),
  ])
  .meta({ id: 'OverrideValue' });
export type OverrideValue = z.infer<typeof OverrideValueSchema>;

// ---------------------------------------------------------------------------------------------------
// The record shapes (REC reads).

const DateSchema = z.iso.date();
const CountSchema = z.number().int().min(0);
const LinesSchema = z.array(RenderedLineSchema);
const YearsSchema = z.object({ from: z.number().int(), to: z.number().int() }).nullable();
const NamedKeySchema = z.object({ key: z.string(), name: z.string() });
const CycleSchema = z.number().int().min(1976).max(2100);

/** The longest reply, in characters (code points). */
const REPLY_MAX = 500;
/** The most line breaks a reply may hold. */
const REPLY_MAX_BREAKS = 5;

/** A current or earlier "has said" quote of a person, with its source and dates (E-REC-08). */
export const PersonQuoteSchema = z
  .object({
    id: z.uuid(),
    issueId: z.string(),
    topicName: z.string(),
    quote: z.string(),
    sourceKind: QuoteSourceKindSchema,
    sourceUrl: z.string(),
    sourceDomain: z.string(),
    pageDate: DateSchema,
    checkedOn: DateSchema,
    current: z.boolean(),
    line: RenderedLineSchema,
    underReview: z.boolean(),
    itemUrl: z.string(),
    reportTarget: ReportTargetSchema,
  })
  .meta({ id: 'PersonQuote' });
export type PersonQuote = z.infer<typeof PersonQuoteSchema>;

export const PersonQuotePageSchema = pageSchema(PersonQuoteSchema, 'PersonQuotePage');
export type PersonQuotePage = z.infer<typeof PersonQuotePageSchema>;

/** The two families of a person's documents (T-person_documents `family`). */
export const PersonDocumentFamilySchema = z
  .enum(['financial_disclosure', 'ethics'])
  .meta({ id: 'PersonDocumentFamily' });
export type PersonDocumentFamily = z.infer<typeof PersonDocumentFamilySchema>;

/**
 * An official document about a person (E-REC-11): a financial disclosure filing (a link) or an
 * ethics document (a link with the document's own sentence naming the person). Every text is the
 * source's own, verbatim; nothing here is a score, a count or a model's sentence (D-942).
 */
export const PersonDocumentSchema = z
  .object({
    key: z.string().min(1).max(200),
    family: PersonDocumentFamilySchema,
    kind: z.string().min(1).max(60),
    publisher: z.object({ sourceId: z.string().min(1).max(100), name: z.string().min(1).max(400) }),
    title: z.string().min(1).max(400),
    quote: z.string().min(1).max(600).nullable(),
    year: z.number().int().nullable(),
    date: DateSchema.nullable(),
    disposition: z.string().min(1).max(200).nullable(),
    documentUrl: z.url().startsWith('https://'),
    sourceUrl: z.url().startsWith('https://'),
    checkedAt: InstantSchema,
    underReview: z.boolean(),
    reportTarget: ReportTargetSchema,
  })
  .meta({ id: 'PersonDocument' });
export type PersonDocument = z.infer<typeof PersonDocumentSchema>;

/** A person's documents by family, newest first in each, and the newest check (E-REC-11). */
export const PersonDocumentsSchema = z
  .object({
    personId: z.uuid(),
    financialDisclosures: z.array(PersonDocumentSchema),
    ethics: z.array(PersonDocumentSchema),
    asOf: InstantSchema.nullable(),
  })
  .meta({ id: 'PersonDocuments' });
export type PersonDocuments = z.infer<typeof PersonDocumentsSchema>;

const CommitteeKeyTextSchema = z.string().min(1).max(200);
const HttpsUrlSchema = z.url().startsWith('https://');

/**
 * A person's seat on a legislative committee or subcommittee: the committee's name as its source
 * writes it, the seat's role, side and rank, and every source that lists the seat. A seat a second
 * source disagrees on is sent with `conflict` true and both sources (D-944).
 */
export const CommitteeSeatViewSchema = z
  .strictObject({
    committeeKey: CommitteeKeyTextSchema,
    scope: z.string().regex(/^(US|[A-Z]{2})$/),
    chamber: z.enum(COMMITTEE_CHAMBERS),
    name: z.string().min(1).max(300),
    parent: z
      .strictObject({ committeeKey: CommitteeKeyTextSchema, name: z.string().min(1).max(300) })
      .nullable(),
    role: z.enum(COMMITTEE_ROLES),
    roleAsWritten: z.string().min(1).max(120).nullable(),
    side: z.enum(COMMITTEE_SIDES).nullable(),
    rank: z.number().int().min(1).nullable(),
    url: HttpsUrlSchema.nullable(),
    sources: z.array(z.strictObject({ sourceId: z.string().min(1).max(60), url: HttpsUrlSchema })),
    conflict: z.boolean(),
    checkedAt: InstantSchema,
    // The seat as a sentence: one `record.committee_*` line by its role; `record.under_review`
    // while the seat is held.
    line: RenderedLineSchema,
    underReview: z.boolean(),
    reportTarget: ReportTargetSchema,
  })
  .meta({ id: 'CommitteeSeatView' });
export type CommitteeSeatView = z.infer<typeof CommitteeSeatViewSchema>;

/**
 * A member's attendance in one body and period (D-942): roll calls held during the member's
 * service, those with a recorded row, present and missed, and excused where the source records it.
 */
export const AttendancePeriodSchema = z
  .strictObject({
    bodyKey: z.string().min(1).max(80),
    bodyName: z.string().min(1).max(300),
    period: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('congress'), congress: z.number().int().min(1).max(999) }),
      z.strictObject({ kind: z.literal('session'), session: z.string().min(1).max(60) }),
      z.strictObject({ kind: z.literal('term') }),
    ]),
    from: DateSchema,
    to: DateSchema,
    rollCallsHeld: CountSchema,
    recorded: CountSchema,
    present: CountSchema,
    missed: CountSchema,
    excused: CountSchema.nullable(),
    complete: z.boolean(),
    sourceUrl: HttpsUrlSchema,
    asOf: DateSchema,
    // `record.attendance` (present out of held, O-N), then `record.attendance_excused` when the
    // source records excused absences.
    lines: LinesSchema,
  })
  .meta({ id: 'AttendancePeriod' });
export type AttendancePeriod = z.infer<typeof AttendancePeriodSchema>;

/** A person's committee seats and attendance per body and period (`GET /v1/people/:id/service`). */
export const PersonServiceSchema = z
  .strictObject({
    personId: z.uuid(),
    committees: z.array(CommitteeSeatViewSchema),
    attendance: z.array(AttendancePeriodSchema),
  })
  .meta({ id: 'PersonService' });
export type PersonService = z.infer<typeof PersonServiceSchema>;

/**
 * One executive act of an office (E-REC-12, E-REC-13): a bill signed or vetoed, an order, a
 * tie-breaking vote, a 287(g) agreement or a mayoral veto, in the source's own words, with the
 * holder on its date when the officeholder rows place one there (`person` null otherwise). A fact
 * with its source, never a count, a score or a direction (D-943).
 */
export const ExecutiveActionRowSchema = z
  .object({
    key: z.string(),
    kind: z.enum(EXECUTIVE_ACTION_KINDS),
    scope: z.string(),
    office: z.object({ id: z.uuid(), title: z.string() }),
    person: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    holderBasis: z.enum(EXECUTIVE_HOLDER_BASES).nullable(),
    holderConflict: z.boolean(),
    date: DateSchema,
    actionText: z.string(),
    identifier: z.string().nullable(),
    title: z.string(),
    number: z.string().nullable(),
    agreementModel: z.enum(AGREEMENT_287G_MODELS).nullable(),
    measure: z.object({ key: z.string(), slug: z.string() }).nullable(),
    links: z.array(
      z.object({ kind: z.enum(['source', 'document']), url: z.string(), host: z.string() }),
    ),
    checkedAt: InstantSchema,
    // The act as a sentence: one `record.exec_*` line by its kind; `record.under_review` while the
    // act is held.
    line: RenderedLineSchema,
    underReview: z.boolean(),
    reportTarget: ReportTargetSchema,
  })
  .meta({ id: 'ExecutiveActionRow' });
export type ExecutiveActionRow = z.infer<typeof ExecutiveActionRowSchema>;

export const ExecutiveActionRowPageSchema = pageSchema(
  ExecutiveActionRowSchema,
  'ExecutiveActionRowPage',
);
export type ExecutiveActionRowPage = z.infer<typeof ExecutiveActionRowPageSchema>;

/**
 * The executive block of a person's Record section: `record.exec_summary` per year, newest first,
 * the latest acts, the count of every act shown, and the app path of the whole list.
 */
export const PersonExecutiveSchema = z
  .object({
    summary: LinesSchema,
    latest: z.array(ExecutiveActionRowSchema).max(3),
    total: CountSchema,
    href: z.string(),
  })
  .meta({ id: 'PersonExecutive' });
export type PersonExecutive = z.infer<typeof PersonExecutiveSchema>;

/** The claimed owner's reply on one topic, plain text. */
export const PersonReplySchema = z
  .object({
    issueId: z.string(),
    text: z
      .string()
      .min(1)
      .refine((text) => codePointCount(text) <= REPLY_MAX, {
        params: { code: 'too_long' },
        message: 'The reply is too long.',
      }),
    updatedAt: InstantSchema,
  })
  .meta({ id: 'PersonReply' });
export type PersonReply = z.infer<typeof PersonReplySchema>;

const ForOfSchema = z.object({ for: CountSchema, of: CountSchema });
const DirectionCountsSchema = z.object({ advances: CountSchema, reverses: CountSchema });

/** One family's line for a person in one body, recomputed after holds and overrides. */
export const FamilyClaimSchema = z
  .object({
    claimKey: z.string(),
    reportTarget: ReportTargetSchema,
    bodyKey: z.string(),
    familyId: z.string(),
    kind: ClaimKindSchema,
    outcomeName: z.string(),
    effectPhrase: z.string(),
    reversePhrase: z.string(),
    advances: ForOfSchema,
    reverses: ForOfSchema,
    kSide: CountSchema,
    mCounted: CountSchema,
    notVoting: CountSchema,
    fastTrack: DirectionCountsSchema,
    bodyPassed: DirectionCountsSchema,
    category: ClaimCategorySchema.nullable(),
    years: YearsSchema,
    heldCount: CountSchema,
    ruleVersion: z.string(),
    rubricVersion: z.string(),
    lines: LinesSchema,
    sideRule: RenderedLineSchema.nullable(),
  })
  .meta({ id: 'FamilyClaim' });
export type FamilyClaim = z.infer<typeof FamilyClaimSchema>;

/** The topic line of L-money-topic-line: names only, or none with its counts, or a state. */
export const TopicMoneyLineSchema = z
  .object({
    status: TopicMoneyLineStatusSchema,
    committees: z.array(NamedKeySchema),
    window: z.object({ fromCycle: CycleSchema, toCycle: CycleSchema }).nullable(),
    through: DateSchema.nullable(),
    checked: CountSchema.nullable(),
    unchecked: CountSchema.nullable(),
    uncheckedCommittees: z.array(NamedKeySchema),
  })
  .meta({ id: 'TopicMoneyLine' });
export type TopicMoneyLine = z.infer<typeof TopicMoneyLineSchema>;

/** One topic of a person's Record section. */
export const RecordTopicSchema = z
  .object({
    issueId: z.string(),
    reportTarget: ReportTargetSchema.nullable(),
    topicName: z.string(),
    families: z.array(FamilyClaimSchema),
    listedCount: CountSchema,
    largerCount: CountSchema,
    lines: LinesSchema,
    ownWords: PersonQuoteSchema.nullable(),
    reply: PersonReplySchema.nullable(),
    moneyLine: TopicMoneyLineSchema,
    votesHref: z.string(),
  })
  .meta({ id: 'RecordTopic' });
export type RecordTopic = z.infer<typeof RecordTopicSchema>;

/** A body shown for a person, at its stage as shown. */
export const RecordBodyViewSchema = z
  .object({
    bodyKey: z.string(),
    name: z.string(),
    tier: RecordTierSchema,
    scope: z.string(),
    relation: z.enum(['current', 'prior_office']),
    stage: z.enum(['listed', 'directed']),
    memberCoverage: z.enum(['covered', 'no_votes_yet', 'incomplete']),
    asOf: DateSchema,
    years: YearsSchema,
    lines: LinesSchema,
    summary: LinesSchema.nullable(),
    composition: LinesSchema.nullable(),
  })
  .meta({ id: 'RecordBodyView' });
export type RecordBodyView = z.infer<typeof RecordBodyViewSchema>;

/** The Record section of one person (E-REC-01). */
export const PersonRecordSchema = z
  .object({
    personId: z.uuid(),
    coverage: PersonRecordCoverageSchema,
    coverageLine: RenderedLineSchema.nullable(),
    minutesUrl: HttpsUrlSchema.nullable(),
    bodies: z.array(RecordBodyViewSchema),
    topics: z.array(RecordTopicSchema),
    // Null for a person with no executive act shown.
    executive: PersonExecutiveSchema.nullable(),
    footers: LinesSchema,
    itemUrl: z.string(),
  })
  .meta({ id: 'PersonRecord' });
export type PersonRecord = z.infer<typeof PersonRecordSchema>;

/** One measure the person sponsored as primary, with its label on the issue (the issue lens). */
const IssueLensSponsoredSchema = z.object({
  measureKey: z.string(),
  slug: z.string(),
  identifier: z.string(),
  title: z.string(),
  introducedOn: DateSchema.nullable(),
  quote: z.string(),
  method: z.enum(['two_pass', 'tag_only']),
  status: z.enum(['tagged', 'audited']),
});

/** One executive action of the person tied to the issue, and how it is tied (the issue lens). */
const IssueLensExecutiveSchema = z.object({
  action: ExecutiveActionRowSchema,
  via: z.enum(['measure_label', 'document_label', 'rule']),
  quote: z.string().nullable(),
});

/**
 * The holder's record on one issue (`GET /v1/people/:id/issues`): the office's relevance, the votes
 * as the Record section counts them, sponsored measures, the current statement, executive actions
 * and the money topic line. No direction is sent for an executive document.
 */
export const IssueLensLineSchema = z
  .object({
    issueId: z.string(),
    topicName: z.string(),
    officeRelevance: z.array(
      z.object({
        officeId: z.uuid(),
        relevance: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      }),
    ),
    votes: z.object({
      listed: CountSchema,
      larger: CountSchema,
      counted: CountSchema.nullable(),
      familyLines: z.array(FamilyClaimSchema),
      votesHref: z.string().nullable(),
    }),
    sponsored: z.object({
      count: CountSchema,
      latest: z.array(IssueLensSponsoredSchema).max(3),
    }),
    statement: PersonQuoteSchema.nullable(),
    executive: z.object({
      count: CountSchema,
      latest: z.array(IssueLensExecutiveSchema).max(3),
    }),
    moneyLine: TopicMoneyLineSchema,
  })
  .meta({ id: 'IssueLensLine' });
export type IssueLensLine = z.infer<typeof IssueLensLineSchema>;

/** The issue lens of one person: one line per chosen issue, in the viewer's topic order. */
export const PersonIssueLensSchema = z
  .object({
    personId: z.uuid(),
    issues: z.array(IssueLensLineSchema),
  })
  .meta({ id: 'PersonIssueLens' });
export type PersonIssueLens = z.infer<typeof PersonIssueLensSchema>;

const TalliesSchema = z.object({
  yes: CountSchema,
  no: CountSchema,
  present: CountSchema.nullable(),
  notVoting: CountSchema.nullable(),
});

const PartyTalliesSchema = z
  .array(z.object({ party: z.string(), yes: CountSchema, no: CountSchema }))
  .nullable();

const RecordLinksSchema = z.array(
  z.object({
    kind: z.enum(['roll_call', 'measure']),
    url: z.url().startsWith('https://'),
    host: z.string(),
  }),
);

/**
 * Where a roll call was read from (`roll_calls.read_from`): a structured source or the minutes. The
 * values are the bundle's `ROLL_CALL_READ_FROM`, written out so the app's chunks need no bundle schema.
 */
const ReadFromSchema = z.enum(['structured', 'minutes']);

/** One roll call of a topic's receipts, with the person's vote (E-REC-02). */
export const RecordVoteRowSchema = z
  .object({
    rollCallKey: z.string(),
    reportTargets: z.array(ReportTargetSchema),
    bodyKey: z.string(),
    bodyName: z.string(),
    date: DateSchema,
    measure: z.object({
      key: z.string(),
      slug: z.string(),
      identifier: z.string(),
      title: z.string(),
    }),
    motion: z.string(),
    kind: RollCallKindSchema,
    plainWords: RenderedLineSchema.nullable(),
    option: MemberVoteOptionSchema.nullable(),
    /** `tally_derived`: the record does not say how each member voted, so the vote never reads as recorded. */
    voteBasis: VoteBasisSchema,
    /** The roll call's own basis. `tally_derived`: `tallies` are our arithmetic and are never shown, only `result`. */
    tallyBasis: VoteBasisSchema,
    tallies: TalliesSchema,
    partyTallies: PartyTalliesSchema,
    result: z.string().nullable(),
    contest: ContestSchema,
    label: z
      .object({
        status: z.enum(['tagged', 'audited']),
        issueId: z.string(),
        familyId: z.string().nullable(),
        quote: z.string(),
        quoteSource: z.string(),
        method: LabelMethodSchema,
        confidence: z.literal('medium'),
        effect: RenderedLineSchema.nullable(),
      })
      .nullable(),
    counted: z.boolean().nullable(),
    notCountedReason: NotCountedReasonSchema.nullable(),
    group: z.enum(['votes', 'larger']),
    textChanged: z.boolean(),
    localLine: RenderedLineSchema.nullable(),
    underReview: z.boolean(),
    links: RecordLinksSchema,
    readFrom: ReadFromSchema,
    // The minutes' vote sentence as printed (`roll_calls.source_quote`); null for a structured row
    // and while the vote or the measure is held.
    sourceQuote: z.string().nullable(),
    // `record.from_minutes` for a vote read from the minutes, `record.from_legistar` for a Legistar
    // record; null for any other source.
    sourceLine: RenderedLineSchema.nullable(),
    itemUrl: z.string(),
  })
  .meta({ id: 'RecordVoteRow' });
export type RecordVoteRow = z.infer<typeof RecordVoteRowSchema>;

export const RecordVoteRowPageSchema = pageSchema(RecordVoteRowSchema, 'RecordVoteRowPage');
export type RecordVoteRowPage = z.infer<typeof RecordVoteRowPageSchema>;

/**
 * One row of all of a person's votes (E-REC-16): the row the vote has in its topic, or one with no
 * label when its measure has none. `topic` is the topic the row's label puts it under.
 */
export const PersonVoteRowSchema = RecordVoteRowSchema.extend({
  topic: z.object({ issueId: z.string(), name: z.string() }).nullable(),
}).meta({ id: 'PersonVoteRow' });
export type PersonVoteRow = z.infer<typeof PersonVoteRowSchema>;

/** `olderUnlisted`: on the last page, whether the record holds older votes that are not listed. */
export const PersonVoteRowPageSchema = pageSchema(PersonVoteRowSchema, 'PersonVoteRowPage')
  .extend({ olderUnlisted: z.boolean().optional() })
  .meta({ id: 'PersonVoteRowPage' });
export type PersonVoteRowPage = z.infer<typeof PersonVoteRowPageSchema>;

/** The measure page (E-REC-03): versions, labels, roll calls and the change log; no member list. */
export const MeasureDetailSchema = z
  .object({
    key: z.string(),
    slug: z.string(),
    identifier: z.string(),
    title: z.string(),
    bodyKey: z.string(),
    bodyName: z.string(),
    session: z.string().nullable(),
    sourceUrl: z.string(),
    stage: z.enum(['listed', 'directed']),
    versions: z.array(
      z.object({
        code: z.string(),
        date: DateSchema.nullable(),
        textBasis: TextBasisSchema,
        sourceUrl: z.string(),
      }),
    ),
    // A held measure's labels, and a title-only label's stored nulls, send null (E-REC-03).
    labels: z.array(
      z.object({
        versionCode: z.string(),
        issueId: z.string(),
        topicName: z.string(),
        familyId: z.string().nullable(),
        country: z.string().nullable(),
        clean: z.enum(['clean', 'mixed']).nullable(),
        cleanQuote: z.string().nullable(),
        quote: z.string().nullable(),
        quoteSource: z.string().nullable(),
        method: LabelMethodSchema,
        status: z.enum(['tagged', 'audited']),
        rubricVersion: z.string().nullable(),
        model: z.string().nullable(),
        checkedAt: InstantSchema,
        effect: RenderedLineSchema.nullable(),
        underReview: z.boolean(),
        reportTarget: ReportTargetSchema,
      }),
    ),
    rollCalls: z.array(
      z.object({
        key: z.string(),
        date: DateSchema,
        motion: z.string(),
        kind: RollCallKindSchema,
        plainWords: RenderedLineSchema.nullable(),
        contest: ContestSchema,
        /** As on a vote row: `tally_derived` tallies are never shown, only `result`. */
        tallyBasis: VoteBasisSchema,
        tallies: TalliesSchema,
        partyTallies: PartyTalliesSchema,
        result: z.string().nullable(),
        versionCode: z.string().nullable(),
        counted: z.boolean().nullable(),
        notCountedReason: NotCountedReasonSchema.nullable(),
        textChanged: z.boolean(),
        links: RecordLinksSchema,
        readFrom: ReadFromSchema,
        sourceQuote: z.string().nullable(),
      }),
    ),
    changes: z.array(CorrectionItemSchema),
    itemUrl: z.string(),
  })
  .meta({ id: 'MeasureDetail' });
export type MeasureDetail = z.infer<typeof MeasureDetailSchema>;

/** The rubric and method numbers of `/how-we-count` (E-REC-04). */
export const RubricSchema = z
  .object({
    ruleVersion: z.string(),
    thresholds: z.object({
      directionLineMin: CountSchema,
      categoryMin: CountSchema,
      contestedShareBp: CountSchema,
      lopsidedBelowBp: CountSchema,
      completenessBp: CountSchema,
      wilsonZ: z.number(),
      smallestPassing: z.array(z.object({ of: CountSchema, for: CountSchema })),
    }),
    issues: z.array(
      z.object({
        issueId: z.string(),
        topicName: z.string(),
        version: z.string(),
        families: z.array(
          z.object({
            familyId: z.string(),
            outcomeName: z.string(),
            effectPhrase: z.string(),
            reversePhrase: z.string(),
            exclusions: z.array(z.string()),
            country: z.string().nullable(),
            sort: z.number().int(),
          }),
        ),
      }),
    ),
    motionRules: z.array(
      z.object({
        bodyKey: z.string(),
        bodyName: z.string(),
        version: z.string(),
        kinds: z.array(
          z.object({
            kind: RollCallKindSchema,
            examples: z.array(z.string()),
            yesRelation: YesRelationSchema,
            counted: z.enum([
              'counted',
              'counted_fast_track',
              'listed',
              'not_listed',
              'out_of_scope',
            ]),
          }),
        ),
      }),
    ),
    modelUse: z.object({
      labelPasses: z.literal(2),
      stateScreen: z.literal(true),
      ownWords: z.literal(true),
    }),
  })
  .meta({ id: 'Rubric' });
export type Rubric = z.infer<typeof RubricSchema>;

/** Every body with its stage as shown, `off` included (E-REC-07). */
export const RecordCoverageSchema = z
  .object({
    bodies: z.array(
      z.object({
        bodyKey: z.string(),
        name: z.string(),
        tier: RecordTierSchema,
        scope: z.string(),
        coverage: RecordBodyCoverageSchema,
        stage: RecordStageSchema,
        asOf: DateSchema.nullable(),
        minutesUrl: z.string().nullable(),
        reason: z.string().nullable(),
        composition: z
          .object({
            counted: CountSchema,
            rBackedDOpposed: CountSchema,
            dBackedROpposed: CountSchema,
            both: CountSchema,
            proceduralOnly: CountSchema,
            sinceYear: z.number().int(),
          })
          .nullable(),
        asymmetry: z
          .object({
            asOf: DateSchema,
            byMajority: z.array(
              z.object({
                majority: z.enum(['republican', 'democratic', 'both', 'neither']),
                labels: CountSchema,
                errors: CountSchema,
                upheldDisputes: CountSchema,
              }),
            ),
          })
          .nullable(),
      }),
    ),
  })
  .meta({ id: 'RecordCoverage' });
export type RecordCoverage = z.infer<typeof RecordCoverageSchema>;

// Request schemas. Unknown keys are dropped.

/** An issue id of the reference list, as the issue parameters of the civic routes take it. */
const IssueIdParamSchema = z.enum(ISSUE_IDS);

const BodyKeyQuerySchema = z
  .string()
  .max(80)
  .regex(/^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*|legistar:[a-z0-9]+(-[a-z0-9]+)*)$/);

const RecordLimitSchema = z.coerce.number().int().min(1).max(50).default(20);

export const PersonRecordParamsSchema = z.object({ id: z.uuid() });
export type PersonRecordParams = z.infer<typeof PersonRecordParamsSchema>;

export const PersonRecordVotesParamsSchema = z.object({
  id: z.uuid(),
  issueId: IssueIdParamSchema,
});
export type PersonRecordVotesParams = z.infer<typeof PersonRecordVotesParamsSchema>;

/** The query of `GET /v1/people/:id/record/:issueId/votes` (E-REC-02). */
export const PersonRecordVotesQuerySchema = z.object({
  bodyKey: BodyKeyQuerySchema.optional(),
  group: z.enum(['votes', 'larger']).default('votes'),
  cursor: z.string().max(512).optional(),
  limit: RecordLimitSchema,
});
export type PersonRecordVotesQuery = z.infer<typeof PersonRecordVotesQuerySchema>;

/**
 * The query of `GET /v1/people/:id/record/votes` (E-REC-16). `vote` is a roll-call key: the first
 * page starts at that vote when the list holds it.
 */
export const PersonVotesQuerySchema = z.object({
  vote: z
    .string()
    .min(1)
    .max(200)
    .refine((key) => !key.includes('\u0000'), 'no NUL character')
    .optional(),
  cursor: z.string().max(512).optional(),
  limit: RecordLimitSchema,
});
export type PersonVotesQuery = z.infer<typeof PersonVotesQuerySchema>;

/** The path of `GET /v1/measures/:idOrSlug` (E-REC-03): a uuid or a measure slug. */
export const MeasureParamsSchema = z.object({
  idOrSlug: z.union([
    z.uuid(),
    z
      .string()
      .max(160)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  ]),
});
export type MeasureParams = z.infer<typeof MeasureParamsSchema>;

/** The query of `GET /v1/records/coverage` (E-REC-07). */
export const RecordCoverageQuerySchema = z.object({
  scope: z
    .string()
    .regex(/^(US|[A-Z]{2})$/)
    .optional(),
});
export type RecordCoverageQuery = z.infer<typeof RecordCoverageQuerySchema>;

/** The query of `GET /v1/people/:id/quotes` (E-REC-08). */
export const PersonQuotesQuerySchema = z.object({
  issueId: IssueIdParamSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: RecordLimitSchema,
});
export type PersonQuotesQuery = z.infer<typeof PersonQuotesQuerySchema>;

/** The path of `GET /v1/offices/:id/executive-actions` (E-REC-13): the office's uuid. */
export const OfficeExecutiveActionsParamsSchema = z.object({ id: z.uuid() });
export type OfficeExecutiveActionsParams = z.infer<typeof OfficeExecutiveActionsParamsSchema>;

/** The query of E-REC-12 and E-REC-13: one kind or every kind, newest first, paged. */
export const ExecutiveActionsQuerySchema = z.object({
  kind: z.enum(EXECUTIVE_ACTION_KINDS).optional(),
  cursor: z.string().max(512).optional(),
  limit: RecordLimitSchema,
});
export type ExecutiveActionsQuery = z.infer<typeof ExecutiveActionsQuerySchema>;

/** The most issues one lens request names: every issue of the reference list. */
const LENS_ISSUES_MAX = ISSUE_IDS.length;

/**
 * The query of `GET /v1/people/:id/issues`: `issueIds`, a comma list of 1 to 19 ids of the
 * reference list; an unknown id is refused.
 */
export const PersonIssueLensQuerySchema = z.object({
  issueIds: z
    .string()
    .regex(
      new RegExp(
        `^[a-z0-9]+(-[a-z0-9]+)*(,[a-z0-9]+(-[a-z0-9]+)*){0,${String(LENS_ISSUES_MAX - 1)}}$`,
      ),
    )
    .refine((list) => list.split(',').every((id) => IssueIdParamSchema.safeParse(id).success), {
      params: { code: 'invalid_value' },
      message: 'An issue is not known.',
    })
    .optional(),
});
export type PersonIssueLensQuery = z.infer<typeof PersonIssueLensQuerySchema>;

export const PersonReplyParamsSchema = z.object({ id: z.uuid(), issueId: IssueIdParamSchema });
export type PersonReplyParams = z.infer<typeof PersonReplyParamsSchema>;

/**
 * The body of `PUT /v1/people/:id/replies/:issueId` (E-REC-09): line ends made `\n` and the text
 * trimmed, then 1 to 500 characters with at most 5 line breaks; the stored body is this text.
 */
export const PutPersonReplyBodySchema = z
  .object({
    text: z
      .string()
      .max(REPLY_MAX * 4)
      .transform((raw) => raw.replace(/\r\n?/g, '\n').trim())
      .superRefine((text, ctx) => {
        const length = codePointCount(text);
        if (length === 0) {
          ctx.addIssue({ code: 'custom', params: { code: 'too_short' }, message: 'Empty.' });
        } else if (length > REPLY_MAX) {
          ctx.addIssue({ code: 'custom', params: { code: 'too_long' }, message: 'Too long.' });
        } else if (text.split('\n').length - 1 > REPLY_MAX_BREAKS) {
          ctx.addIssue({
            code: 'custom',
            params: { code: 'too_many' },
            message: 'Too many line breaks.',
          });
        }
      }),
  })
  .meta({ id: 'PutPersonReplyBody' });
export type PutPersonReplyBody = z.infer<typeof PutPersonReplyBodySchema>;
