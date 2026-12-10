// The row schemas and file names of stage 13's two ingest outputs, the version map and the
// selection (PIPE-records-congress, PIPE-records-openstates, PIPE-version-match,
// PIPE-records-select). Every key is checked with L-record-keys; the member-vote and sponsor files
// are the bundle's row schemas unchanged. A report holds counts, rates, hosts and codes only.
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import {
  BMeasureSponsorSchema,
  BMemberVoteSchema,
  BodyKeySchema as BundleBodyKeySchema,
  PartyTallySchema,
  PersonKeySchema,
  RecordScopeSchema,
  Sha256Schema,
} from '@citizenrun/shared/kinds';
import {
  CONTESTS,
  FAST_TRACK_STATUTES,
  MEASURE_TYPES,
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  YES_RELATIONS,
  parseBodyKey,
  parseMeasureKey,
  parseMeasureVersionKey,
  parseRollCallKey,
} from '@citizenrun/shared/record';
import { z } from 'zod';

export { PartyTallySchema, PersonKeySchema, RecordScopeSchema, Sha256Schema };

// Keys: the bundle's grammar where it has one, and always the L-record-keys parser.

export const BodyKeySchema = BundleBodyKeySchema.refine(
  (key) => parseBodyKey(key) !== null,
  'not a body key',
);
export const RollCallKeySchema = z
  .string()
  .max(600)
  .refine((key) => parseRollCallKey(key) !== null, 'not a roll-call key');
export const MeasureKeySchema = z
  .string()
  .max(600)
  .refine((key) => parseMeasureKey(key) !== null, 'not a measure key');
export const MeasureVersionKeySchema = z
  .string()
  .max(600)
  .refine((key) => parseMeasureVersionKey(key) !== null, 'not a measure-version key');

// The value lists of 12a section 1.4 and T-roll_calls.

export const MotionKindSchema = z.enum(ROLL_CALL_KINDS);
export const YesRelationSchema = z.enum(YES_RELATIONS);
export const FastTrackStatuteSchema = z.enum(FAST_TRACK_STATUTES);
export const ContestSchema = z.enum(CONTESTS);
export const RollCallReasonSchema = z.enum(ROLL_CALL_NOT_COUNTED_REASONS);
export const MeasureTypeSchema = z.enum(MEASURE_TYPES);
export const TextBasisSchema = z.enum(['whole', 'abstract', 'capped', 'title']);

/** The ingest stages' files; each written as `<name>.ndjson.gz`, with `report.json` beside them. */
export const RECORDS_INGEST_FILES = {
  rollCalls: 'roll_calls',
  memberVotes: 'member_votes',
  members: 'members',
  measures: 'measures',
  versions: 'measure_versions',
  sponsors: 'measure_sponsors',
  recordedVotes: 'recorded_votes',
  selection: 'selection',
  clerkChecks: 'clerk_checks',
  congressCounts: 'congress_counts',
} as const;
export type RecordsIngestFile = (typeof RECORDS_INGEST_FILES)[keyof typeof RECORDS_INGEST_FILES];

export const RecordsRollCallRowSchema = z.strictObject({
  source_key: RollCallKeySchema,
  body_key: BodyKeySchema,
  /** Congress `<congress>-<session>` (`119-2`); states the Open States session identifier as given. */
  session: text(40),
  roll_number: text(40),
  vote_date: IsoDateSchema,
  /** As the source wrote it: the question, then `: ` and the source's description when it gives one. */
  motion_text: text(1000),
  /** The question alone; match.question reads it. */
  question: text(300),
  /** The procedure values match.procedure tests one by one; empty when the source gives none. */
  procedure: z.array(z.string().min(1)),
  /** Null for a quorum call, an adjournment or a nomination with no measure. */
  measure_key: MeasureKeySchema.nullable(),
  measure_type: MeasureTypeSchema.nullable(),
  /** What match.statute reads. */
  measure_title: text(2000).nullable(),
  yes_count: z.int().min(0),
  no_count: z.int().min(0),
  present_count: z.int().min(0).nullable(),
  not_voting_count: z.int().min(0).nullable(),
  party_tallies: z.array(PartyTallySchema).max(20).nullable(),
  /** The source holds no member-vote line for this roll call; Congress always false. */
  tally_only: z.boolean(),
  result: text(200),
  passed: z.boolean().nullable(),
  source_url: SafeUrlSchema,
  cross_check: z.enum(['clerk', 'senate_lis', 'voteview_only', 'openstates']),
  checked_at: IsoInstantSchema,
  // Set by the records method before the file is written.
  kind: MotionKindSchema,
  yes_relation: YesRelationSchema,
  fast_track_statute: FastTrackStatuteSchema.nullable(),
  /** The motion rule that matched; null for the default `unknown`. */
  rule_id: text(80).nullable(),
  contest: ContestSchema,
  version_key: MeasureVersionKeySchema.nullable(),
  not_counted_reason: RollCallReasonSchema.nullable(),
});
export type RecordsRollCallRow = z.infer<typeof RecordsRollCallRowSchema>;

/** The member-vote file's rows: the bundle's member-vote schema object itself. */
export const RecordsMemberVoteRowSchema = BMemberVoteSchema;
/** The sponsor file's rows: the bundle's sponsor schema object itself. */
export const RecordsSponsorRowSchema = BMeasureSponsorSchema;

export const RecordsMemberServiceRowSchema = z.strictObject({
  body_key: BodyKeySchema,
  person_key: PersonKeySchema,
  first_day: IsoDateSchema,
  last_day: IsoDateSchema.nullable(),
  basis: z.enum(['voteview_membership', 'chamber_membership', 'linked_roll_calls']),
});
export type RecordsMemberServiceRow = z.infer<typeof RecordsMemberServiceRowSchema>;

export const RecordsMeasureRowSchema = z.strictObject({
  source_key: MeasureKeySchema,
  scope: RecordScopeSchema,
  body_key: BodyKeySchema.nullable(),
  session: text(40),
  identifier: text(80),
  measure_type: MeasureTypeSchema,
  title: text(2000),
  /** Null only when no https source exists; records-build leaves such a measure out. */
  source_url: SafeUrlSchema.nullable(),
  policy_area: text(200).nullable(),
  subjects: z.array(text(200)).max(300),
  summary_source: z.enum(['crs', 'abstract']).nullable(),
  /** The summary's text in `cache/text/<sha>.txt.gz`. */
  summary_sha256: Sha256Schema.nullable(),
  checked_at: IsoInstantSchema,
});
export type RecordsMeasureRow = z.infer<typeof RecordsMeasureRowSchema>;

export const DatedVersionSchema = z.strictObject({
  /** A full YYYY-MM-DD date of an `opencivicdata_billversion` row. */
  date: IsoDateSchema,
  /** That row's note as the dump gives it (NFC, trimmed, cut to 200); null when empty. */
  note: text(200).nullable(),
});

export const RecordsVersionRowSchema = z.strictObject({
  source_key: MeasureVersionKeySchema,
  measure_key: MeasureKeySchema,
  version_code: z
    .string()
    .max(40)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  version_date: IsoDateSchema.nullable(),
  /** States: every dated version of the bill, by date; Congress: []. */
  dated_versions: z.array(DatedVersionSchema).max(100),
  source_url: SafeUrlSchema.nullable(),
  /** The fetched body in `cache/raw/` (Congress BILLS XML); null for the dump. */
  raw_sha256: Sha256Schema.nullable(),
  full_text_sha256: Sha256Schema.nullable(),
  full_text_chars: z.int().min(1).nullable(),
  /** Null until the version is tied and selected. */
  text_basis: TextBasisSchema.nullable(),
  /** The exact text sent to the label call. */
  text_sha256: Sha256Schema.nullable(),
  text_chars: z.int().min(1).nullable(),
  /** A larger bill's division texts. */
  division_text_sha256: z.array(Sha256Schema).max(40),
  /** True when the units were cut from the CRS summary (PIPE-version-match rule 5). */
  units_from_summary: z.boolean(),
  /** PIPE-version-match rule 6, set with text_basis. */
  code_half: z.strictObject({ mixed: z.boolean(), quote: text(600).nullable() }).nullable(),
});

export const RecordsRecordedVoteRowSchema = z.strictObject({
  measure_key: MeasureKeySchema,
  roll_call_key: RollCallKeySchema,
  chamber: z.enum(['house', 'senate']),
  vote_date: IsoDateSchema,
});
export type RecordsRecordedVoteRow = z.infer<typeof RecordsRecordedVoteRowSchema>;

export const VersionMapRowSchema = z
  .strictObject({
    roll_call_key: RollCallKeySchema,
    measure_key: MeasureKeySchema.nullable(),
    version_key: MeasureVersionKeySchema.nullable(),
    text_basis: TextBasisSchema.nullable(),
    text_sha256: Sha256Schema.nullable(),
    division_text_sha256: z.array(Sha256Schema).max(40),
    full_text_sha256: Sha256Schema.nullable(),
    raw_sha256: Sha256Schema.nullable(),
    reason: z.enum(['no_version', 'awaiting_text', 'text_changed']).nullable(),
  })
  // A vote tied to no version is no_version, never text_changed (PIPE-records-select rule 5).
  .refine(
    (r) =>
      r.reason === 'text_changed'
        ? r.version_key !== null
        : r.reason === 'no_version' || r.reason === 'awaiting_text'
          ? r.version_key === null
          : true,
    {
      path: ['reason'],
      message: 'text_changed has a version_key; no_version and awaiting_text none',
    },
  );

export const SelectionRowSchema = z.strictObject({
  body_key: BodyKeySchema,
  measure_key: MeasureKeySchema,
  selected: z.boolean(),
  basis: z.enum(['non_unanimous_deciding', 'procedural_only', 'contested_floor']).nullable(),
  lopsided_only: z.boolean(),
  /** Null at ingest; records-build sets it. */
  screen: z.enum(['not_screened', 'pending', 'keyword', 'model', 'both', 'dropped']).nullable(),
});

export const ClerkCheckRowSchema = z.strictObject({
  roll_call_key: RollCallKeySchema,
  status: z.enum(['ok', 'not_yet', 'deferred', 'refused', 'fetch_error']),
  xml_sha256: Sha256Schema.nullable(),
  disagreements: z.int().min(0),
  missing_members: z.int().min(0),
  fetched_at: IsoInstantSchema.nullable(),
});
export type ClerkCheckRow = z.infer<typeof ClerkCheckRowSchema>;

export const CongressCountRowSchema = z.strictObject({
  congress: z.int().min(118).max(200),
  chamber: z.enum(['house', 'senate']),
  roll_calls: z.int().min(0),
});
export type CongressCountRow = z.infer<typeof CongressCountRowSchema>;

/** `pipeline-state/records/dump-cursor.json`: the dump month each state was last read from. */
export const DumpCursorSchema = z.strictObject({
  states: z.record(
    StateCodeSchema,
    z.strictObject({
      dump_month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      last_modified: z.string().max(64),
      finished_at: IsoInstantSchema,
    }),
  ),
});
export type DumpCursor = z.infer<typeof DumpCursorSchema>;

const CODE = /^[a-z0-9_]+$/;

export const RecordsIngestReportSchema = z.strictObject({
  stage: z.enum(['s13-records-congress', 's13-records-openstates']),
  scope: z.string().regex(/^(US|[A-Z]{2})$/),
  run_id: z.string().max(80),
  transport: z.enum(['fetch', 'restore']),
  counts: z.record(z.string().regex(CODE), z.int().min(0)),
  rates: z.record(z.string().regex(CODE), z.number().min(0).max(1)),
  /** Hosts of the source links written, for the host check: host names only, never a path. */
  source_hosts: z
    .array(
      z
        .string()
        .max(253)
        .regex(/^[a-z0-9.-]+$/),
    )
    .max(50),
  fallbacks: z.array(z.enum(['senate_voteview_only', 'clerk_deferred', 'not_modified'])).max(10),
  senate_lis: z
    .strictObject({
      status: z.enum(['ok', 'refused', 'unavailable', 'not_tried']),
      http_status: z.int().nullable(),
      /** The roll call the probe requested. */
      roll_call_key: RollCallKeySchema.nullable(),
      /** Status ok: the hash of the XML body the fetcher stored under `cache/raw/`; else null. */
      xml_sha256: Sha256Schema.nullable(),
    })
    .nullable(),
});
export type RecordsIngestReport = z.infer<typeof RecordsIngestReportSchema>;

/** Each ingest file's row schema. */
export const RECORDS_INGEST_ROW_SCHEMAS = {
  roll_calls: RecordsRollCallRowSchema,
  member_votes: RecordsMemberVoteRowSchema,
  members: RecordsMemberServiceRowSchema,
  measures: RecordsMeasureRowSchema,
  measure_versions: RecordsVersionRowSchema,
  measure_sponsors: RecordsSponsorRowSchema,
  recorded_votes: RecordsRecordedVoteRowSchema,
  selection: SelectionRowSchema,
  clerk_checks: ClerkCheckRowSchema,
  congress_counts: CongressCountRowSchema,
} as const satisfies { readonly [F in RecordsIngestFile]: z.ZodType };
