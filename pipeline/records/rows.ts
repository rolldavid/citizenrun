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
  OfficeKeySchema,
  PartyTallySchema,
  PersonKeySchema,
  RecordScopeSchema,
  Sha256Schema,
  VOTE_BASIS,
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

// Keys: the bundle's grammar where it has one, and always the L-record-keys parser; a local key
// (L-record-keys local forms: `legistar:<client>`, `legistar:<client>:<matter id>`,
// `legistar:<client>:<event item id>`, a version `<measure key>@t<12 hex>`) by the local forms
// below, which the L-record-keys parsers do not read yet.

const CLIENT_SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const LOCAL_BODY_KEY = new RegExp(`^legistar:${CLIENT_SLUG}$`);
const LOCAL_ITEM_KEY = new RegExp(`^legistar:${CLIENT_SLUG}:[0-9]{1,15}$`);
const LOCAL_VERSION_KEY = new RegExp(`^legistar:${CLIENT_SLUG}:[0-9]{1,15}@t[0-9a-f]{12}$`);
const LOCAL_CLIENT = new RegExp(`^${CLIENT_SLUG}$`);
const LOCAL_ID = /^[0-9]{1,15}$/;
const LOCAL_KEY_MAX = 600;

export const BodyKeySchema = BundleBodyKeySchema.refine(
  (key) => parseBodyKey(key) !== null || LOCAL_BODY_KEY.test(key),
  'not a body key',
);
export const RollCallKeySchema = z
  .string()
  .max(600)
  .refine(
    (key) => parseRollCallKey(key) !== null || LOCAL_ITEM_KEY.test(key),
    'not a roll-call key',
  );
export const MeasureKeySchema = z
  .string()
  .max(600)
  .refine((key) => parseMeasureKey(key) !== null || LOCAL_ITEM_KEY.test(key), 'not a measure key');
export const MeasureVersionKeySchema = z
  .string()
  .max(600)
  .refine(
    (key) => parseMeasureVersionKey(key) !== null || LOCAL_VERSION_KEY.test(key),
    'not a measure-version key',
  );

function localKey(key: string, form: RegExp, what: string): string {
  if (key.length > LOCAL_KEY_MAX || !form.test(key)) {
    throw new RangeError(`not a local ${what} key`);
  }
  return key;
}

function localPart(value: string, form: RegExp, what: string): string {
  if (!form.test(value)) {
    throw new RangeError(`not a local ${what}`);
  }
  return value;
}

/** `legistar:<client>`: a local body (L-record-keys), whatever source reads it. */
export function localBodyKey(client: string): string {
  return localKey(
    `legistar:${localPart(client, LOCAL_CLIENT, 'client slug')}`,
    LOCAL_BODY_KEY,
    'body',
  );
}

/** `legistar:<client>:<matter id>`, the id digits only. */
export function localMeasureKey(client: string, matterId: string): string {
  return localKey(
    `${localBodyKey(client)}:${localPart(matterId, LOCAL_ID, 'matter id')}`,
    LOCAL_ITEM_KEY,
    'measure',
  );
}

/** `legistar:<client>:<event item id>`, the id digits only. */
export function localRollCallKey(client: string, itemId: string): string {
  return localKey(
    `${localBodyKey(client)}:${localPart(itemId, LOCAL_ID, 'item id')}`,
    LOCAL_ITEM_KEY,
    'roll-call',
  );
}

/** `<local measure key>@t<12 hex>`. */
export function localVersionKey(measureKey: string, versionCode: string): string {
  return localKey(`${measureKey}@${versionCode}`, LOCAL_VERSION_KEY, 'measure-version');
}

/** The item id a local roll-call key ends in; null for any other key. */
export function localItemIdOf(rollCallKey: string): string | null {
  return LOCAL_ITEM_KEY.test(rollCallKey) ? (rollCallKey.split(':')[2] ?? null) : null;
}

/** The matter id a local measure key ends in; null for any other key. */
export function localMatterIdOf(measureKey: string): string | null {
  return LOCAL_ITEM_KEY.test(measureKey) ? (measureKey.split(':')[2] ?? null) : null;
}

// The value lists of T-roll_calls.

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
  sourceItems: 'source_items',
  sourceVotes: 'source_votes',
  sourceMatters: 'source_matters',
  bodyStatus: 'body_status',
  personMatches: 'person_matches',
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
  /** What match.statute and match.measure_title_pattern read. */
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
  cross_check: z.enum([
    'clerk',
    'senate_lis',
    'voteview_only',
    'openstates',
    'legistar',
    'civicclerk',
    'socrata',
    'chicago-elms',
    'montgomery-md-votes',
  ]),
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
  /** True when the roll call is stored for review/retry but withheld from publication. */
  held_back: z.boolean().optional(),
  /** Reason the roll call is held back (for example, listed member names do not match the stated tally). */
  held_back_reason: z.enum(['tally_mismatch']).nullable().optional(),
  /** Whether member votes on this roll call were printed by name or worked out from a tally. */
  vote_basis: z.enum(VOTE_BASIS).optional(),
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
  basis: z.enum([
    'voteview_membership',
    'chamber_membership',
    'linked_roll_calls',
    'office_records',
  ]),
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
  /** Official latest action description verbatim from the source (never synthesized). */
  latest_action_description: text(2000).nullable().optional(),
  /** Official date (YYYY-MM-DD) of the latest action. */
  latest_action_date: IsoDateSchema.nullable().optional(),
  /** Official date (YYYY-MM-DD) of the latest passage action (Open States). */
  latest_passage_date: IsoDateSchema.nullable().optional(),
  /** Official date (YYYY-MM-DD) the measure was introduced (GovInfo BILLSTATUS). */
  introduced_date: IsoDateSchema.nullable().optional(),
  /** Committee names assigned to the measure (GovInfo BILLSTATUS). */
  committees: z.array(text(200)).max(50).optional(),
  /** Enacted law numbers as written (GovInfo BILLSTATUS). */
  laws: z.array(text(100)).max(20).optional(),
});
export type RecordsMeasureRow = z.infer<typeof RecordsMeasureRowSchema>;

export const DatedVersionSchema = z.strictObject({
  /** A full YYYY-MM-DD date of an `opencivicdata_billversion` row. */
  date: IsoDateSchema,
  /** That row's note as the dump gives it (NFC, trimmed, cut to 200); null when empty. */
  note: text(200).nullable(),
});

/**
 * The most division texts one version keeps (PIPE-version-match rule 5: one unit per division,
 * title part or cut part). The contract sets no number; the largest bill read, H.R. 2617 of the
 * 117th Congress (divisions A to MM), splits into 42 units with the division headings of its
 * quoted blocks, and the drafting sequence A to Z, AA to ZZ, AAA to ZZZ names 78 divisions. A
 * version past this keeps no text and is counted, never cut short (records-congress
 * `version_invalid`).
 */
export const DIVISION_TEXTS_MAX = 200;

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
  division_text_sha256: z.array(Sha256Schema).max(DIVISION_TEXTS_MAX),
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
    division_text_sha256: z.array(Sha256Schema).max(DIVISION_TEXTS_MAX),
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
  basis: z
    .enum([
      'non_unanimous_deciding',
      'procedural_only',
      'contested_floor',
      'local_dissent',
      'local_salience',
      'sponsorship',
      'executive',
    ])
    .nullable(),
  /**
   * PIPE-records-select: the first rule that selected the measure (`vote` for rules 1 to 5, then
   * rules 6 and 7); absent on a row written before rules 6 and 7, which reads as `vote`.
   */
  reason: z.enum(['vote', 'sponsorship', 'executive']).optional(),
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
  congress: z.int().min(115).max(200),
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
      window_from: IsoDateSchema.optional(),
    }),
  ),
});
export type DumpCursor = z.infer<typeof DumpCursorSchema>;

const CODE = /^[a-z0-9_]+$/;

export const RecordsIngestReportSchema = z.strictObject({
  stage: z.enum(['s13-records-congress', 's13-records-openstates', 's13-records-local']),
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

// The local stage's files (PIPE-records-legistar): the cumulative snapshot of what each source
// published, each body's status and the person-match proposals. Names as the governments publish
// them are kept only here and in the review queues, never in a bundle.

export const ClientSlugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/); // record_bodies_legistar_client_check
export const DigitsSchema = z.string().regex(/^[0-9]{1,15}$/);
const LocalSourceSchema = z.enum([
  'legistar',
  'civicclerk',
  'socrata',
  'chicago-elms',
  'montgomery-md-votes',
]);

export const LocalSourceItemRowSchema = z.strictObject({
  client: ClientSlugSchema,
  source: LocalSourceSchema,
  item_id: DigitsSchema,
  event_id: DigitsSchema,
  event_date: IsoDateSchema,
  body_id: text(40).nullable(),
  action_name: text(500).nullable(),
  passed: z.boolean().nullable(),
  result_text: text(200).nullable(),
  matter_id: DigitsSchema.nullable(),
  matter_file: text(200).nullable(),
  matter_title: text(10_000).nullable(),
  matter_version: text(40).nullable(),
  agenda_number: text(80).nullable(),
  event_url: SafeUrlSchema.nullable(),
  last_modified: IsoInstantSchema.nullable(),
  fetched_at: IsoInstantSchema,
});
export type LocalSourceItemRow = z.infer<typeof LocalSourceItemRowSchema>;

export const LocalSourceVoteRowSchema = z.strictObject({
  client: ClientSlugSchema,
  item_id: DigitsSchema,
  person_id: text(40).nullable(),
  person_name: text(200),
  /** As written, trimmed; blank when the client left it blank (the item is then dropped). */
  value: z.union([z.literal(''), text(80)]),
});
export type LocalSourceVoteRow = z.infer<typeof LocalSourceVoteRowSchema>;

export const LocalSourceMatterRowSchema = z.strictObject({
  client: ClientSlugSchema,
  matter_id: DigitsSchema,
  version: text(40).nullable(),
  full_text_sha256: Sha256Schema.nullable(),
  full_text_chars: z.int().min(1).nullable(),
  source_url: SafeUrlSchema,
  fetched_at: IsoInstantSchema,
});
export type LocalSourceMatterRow = z.infer<typeof LocalSourceMatterRowSchema>;

export const LOCAL_FAILURE_REASONS = [
  'adapter_error',
  'token_required',
  'not_a_client',
  'events_not_public',
  'paging_ignored',
  'no_recent_events',
  'not_refreshed',
  'main_body_unknown',
] as const;

export const LocalBodyStatusRowSchema = z
  .strictObject({
    body_key: BodyKeySchema,
    client: ClientSlugSchema,
    source: LocalSourceSchema,
    status: z.enum(['ok', 'failed']),
    reason: z.enum(LOCAL_FAILURE_REASONS).nullable(),
    main_body_id: text(40).nullable(),
    last_event_on: IsoDateSchema.nullable(),
    processed_on: IsoDateSchema.nullable(),
    backfill_before: IsoDateSchema.nullable(),
    backfill_done: z.boolean(),
    counts: z.record(z.string().regex(/^[a-z0-9_]+$/), z.int().min(0)),
    /** Vote values the table does not know, as written; never a name. */
    unknown_values: z.array(z.union([z.literal(''), text(80)])).max(50),
  })
  .refine((row) => (row.status === 'ok') === (row.reason === null), {
    path: ['reason'],
    message: 'an ok status has no reason and a failed one has one',
  });
export type LocalBodyStatusRow = z.infer<typeof LocalBodyStatusRowSchema>;

export const PersonMatchProposalRowSchema = z.strictObject({
  body_key: BodyKeySchema,
  source_name: text(200),
  source_person_id: text(40).nullable(),
  service: z.strictObject({ from: IsoDateSchema.nullable(), to: IsoDateSchema.nullable() }),
  votes: z.int().min(0),
  candidates: z
    .array(
      z.strictObject({
        person: PersonKeySchema,
        office: OfficeKeySchema,
        shared_tokens: z.array(z.string().max(40)).max(10),
      }),
    )
    .max(10),
});
export type PersonMatchProposalRow = z.infer<typeof PersonMatchProposalRowSchema>;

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
  source_items: LocalSourceItemRowSchema,
  source_votes: LocalSourceVoteRowSchema,
  source_matters: LocalSourceMatterRowSchema,
  body_status: LocalBodyStatusRowSchema,
  person_matches: PersonMatchProposalRowSchema,
} as const satisfies { readonly [F in RecordsIngestFile]: z.ZodType };
