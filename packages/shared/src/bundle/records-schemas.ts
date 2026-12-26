import { z } from 'zod';
import {
  FieldMetaMapSchema,
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  RefIdSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from './common.ts';
import {
  BLabelChangeSchema,
  BOverrideResolutionSchema,
  BRecordReportResolutionSchema,
  BodyKeySchema,
  CountrySchema,
  FamilyIdSchema,
  HostPatternSchema,
  IssueIdSchema,
  LabelQuoteSchema,
  OfficeKeySchema,
  PersonKeySchema,
  RecordScopeSchema,
  RubricPhraseSchema,
  RubricVersionSchema,
  Sha256Schema,
} from './kinds-common.ts';
import {
  BExecutiveActionLabelSchema,
  BExecutiveActionSchema,
} from './records-executive-schemas.ts';
import {
  BCommitteeSeatSchema,
  BMemberAttendanceSchema,
  BRecordCommitteeSchema,
} from './records-service-schemas.ts';

// The row schemas of the records kind. Each refines, after its fields, every check constraint of
// its table that reads only the row; the issue message is the constraint's name. A key is compared
// here by plain string composition; the loader checks it with the key builders.

type Ctx = z.RefinementCtx;
function check(ctx: Ctx, ok: boolean, name: string): void {
  if (!ok) {
    ctx.addIssue({ code: 'custom', message: name });
  }
}

const MEASURE_SOURCE_KEY =
  /^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill\/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$/;
const ROLL_CALL_SOURCE_KEY =
  /^((house|senate):[0-9]{1,3}:[0-9]:[0-9]+|openstates:ocd-vote\/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$/;
const QUOTE_HASH_TAIL = /\|[0-9a-f]{16}$/;
const MEASURE_FIELD_META_KEYS: readonly string[] = ['title', 'identifier'];

const ROLL_CALL_KINDS = [
  'passage',
  'fast_track',
  'killing',
  'special_rule',
  'procedure',
  'amendment',
  'nomination',
  'committee',
  'unknown',
] as const;
const YES_RELATIONS = ['for_measure', 'stopped_measure', 'none'] as const;
const FAST_TRACK_STATUTES = ['aeca_36b', 'war_powers', 'nea', 'cra'] as const;
const VOTE_OPTIONS = [
  'yes',
  'no',
  'present',
  'abstain',
  'absent',
  'excused',
  'not_voting',
] as const;
const ABSENCE_OPTIONS: readonly string[] = [
  'present',
  'abstain',
  'absent',
  'excused',
  'not_voting',
];
const YES_MEANS = ['advances', 'reverses'] as const;

/** One row of a body's published motion-rule table. */
export const MotionRuleRowSchema = z.strictObject({
  kind: z.enum(ROLL_CALL_KINDS),
  yes_relation: z.enum(YES_RELATIONS),
  counted: z.boolean(),
  fast_track_statute: z.enum(FAST_TRACK_STATUTES).nullable(),
  examples: z.array(text(300)).max(10),
});

export const BRecordBodySchema = z
  .strictObject({
    source_key: BodyKeySchema,
    name: text(200),
    tier: z.enum(['congress', 'state', 'local']),
    scope: RecordScopeSchema,
    state: StateCodeSchema.nullable(),
    office_type_ids: z.array(RefIdSchema).min(1).max(10),
    jurisdiction_key: SourceKeySchema.nullable(),
    legistar_client: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .nullable(),
    coverage: z.enum(['votes', 'no_vote_data', 'documents_only', 'no_recorded_votes']),
    coverage_reason: text(300).nullable(),
    stage: z.enum(['off', 'listed', 'directed']),
    audit_status: z.enum(['none', 'in_progress', 'passed', 'failed']),
    audited_on: IsoDateSchema.nullable(),
    listed_on: IsoDateSchema.nullable(),
    directed_on: IsoDateSchema.nullable(),
    window_from: IsoDateSchema.nullable(),
    as_of: IsoDateSchema.nullable(),
    composition: z
      .strictObject({
        since_year: z.int().min(2000).max(2100),
        measures_counted: z.int().min(0),
        r_for_d_against: z.int().min(0),
        d_for_r_against: z.int().min(0),
        both_majorities: z.int().min(0),
        procedural_only: z.int().min(0),
        signed_on: IsoDateSchema.nullable(),
      })
      .nullable(),
    asymmetry: z
      .strictObject({
        as_of: IsoDateSchema,
        by_yes_majority: z
          .array(
            z.strictObject({
              majority: z.enum(['democratic', 'republican', 'both', 'neither']),
              labels: z.int().min(0),
              audit_errors: z.int().min(0),
              disputes_upheld: z.int().min(0),
            }),
          )
          .max(4),
      })
      .nullable(),
    motion_rules: z.array(MotionRuleRowSchema).max(20).nullable(),
    motion_rules_version: text(40).nullable(),
    minutes_url: SafeUrlSchema.nullable(),
    source_url: SafeUrlSchema.nullable(),
    official_hosts: z.array(HostPatternSchema).min(1).max(20),
    sort: z.int().min(0).max(100_000),
  })
  .superRefine((b, ctx) => {
    check(
      ctx,
      (b.tier === 'congress' &&
        b.scope === 'US' &&
        b.state === null &&
        b.jurisdiction_key === null &&
        (b.source_key === 'us-house' || b.source_key === 'us-senate')) ||
        (b.tier === 'state' &&
          b.state !== null &&
          b.scope === b.state &&
          b.jurisdiction_key === null &&
          b.source_key.startsWith(`${b.state.toLowerCase()}-`)) ||
        (b.tier === 'local' &&
          b.state !== null &&
          b.scope === b.state &&
          b.jurisdiction_key !== null &&
          b.legistar_client !== null &&
          b.source_key === `legistar:${b.legistar_client}`),
      'record_bodies_scope_check',
    );
    check(ctx, b.stage === 'off' || b.coverage === 'votes', 'record_bodies_stage_coverage_check');
    check(
      ctx,
      b.stage !== 'directed' || (b.audit_status === 'passed' && b.audited_on !== null),
      'record_bodies_directed_check',
    );
    check(ctx, b.tier !== 'local' || b.stage !== 'directed', 'record_bodies_local_check');
    check(
      ctx,
      (b.stage === 'off' || b.listed_on !== null) &&
        (b.stage !== 'directed' || b.directed_on !== null),
      'record_bodies_dates_check',
    );
  });

export const BIssueFamilySchema = z
  .strictObject({
    source_key: FamilyIdSchema,
    issue_id: IssueIdSchema,
    topic_name: text(120),
    issue_topic_name: text(120), // the issue's neutral topic name, equal on every family of the issue
    effect_phrase: RubricPhraseSchema, // no leading "would"; the template supplies "that would"
    reverse_phrase: RubricPhraseSchema,
    outcome_name: text(200),
    exclusions: z.array(text(300)).max(30),
    country: CountrySchema.nullable(),
    sort: z.int().min(1).max(100),
    version: RubricVersionSchema,
    topic_name_es: text(120).nullable(), // null until Spanish is supplied
    issue_topic_name_es: text(120).nullable(),
    effect_phrase_es: RubricPhraseSchema.nullable(),
    reverse_phrase_es: RubricPhraseSchema.nullable(),
    outcome_name_es: text(200).nullable(),
  })
  .superRefine((f, ctx) => {
    check(ctx, f.source_key.startsWith(`${f.issue_id}.`), 'issue_families_source_key_check');
  });

export const BMeasureSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    slug: SlugSchema,
    scope: RecordScopeSchema,
    body_key: BodyKeySchema.nullable(),
    session: text(40),
    identifier: text(80), // a longer one is cut at a space and ends with …
    measure_type: z.enum([
      'bill',
      'joint_resolution',
      'concurrent_resolution',
      'resolution',
      'local_matter',
      'other',
    ]),
    title: text(2000), // a longer one is cut at a space and ends with …
    source_url: SafeUrlSchema,
    field_meta: FieldMetaMapSchema,
  })
  .superRefine((m, ctx) => {
    check(ctx, MEASURE_SOURCE_KEY.test(m.source_key), 'measures_source_key_check');
    const scopeOk = m.source_key.startsWith('congress:') ? m.scope === 'US' : m.scope !== 'US';
    check(ctx, scopeOk, 'scope must be the measure key scope');
    // A proof is kept only for title and identifier, which are never null.
    check(
      ctx,
      Object.keys(m.field_meta).every((field) => MEASURE_FIELD_META_KEYS.includes(field)),
      'field_meta keys are title and identifier',
    );
  });

export const BMeasureVersionSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <measure key>@<version code>
    measure_key: SourceKeySchema,
    version_code: z
      .string()
      .max(40)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    version_date: IsoDateSchema.nullable(),
    text_basis: z.enum(['whole', 'abstract', 'capped', 'title']),
    text_sha256: Sha256Schema.nullable(),
    text_chars: z.int().min(1).max(50_000_000).nullable(),
    source_url: SafeUrlSchema.nullable(),
  })
  .superRefine((v, ctx) => {
    check(
      ctx,
      v.source_key === `${v.measure_key}@${v.version_code}`,
      'source_key must be the measure key and version code',
    );
    check(
      ctx,
      (v.text_basis === 'title' && v.text_sha256 === null && v.text_chars === null) ||
        (v.text_basis !== 'title' && v.text_sha256 !== null && v.text_chars !== null),
      'measure_versions_text_check',
    );
  });

export const BMeasureLabelSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <version key>|<issue id>|<family id or empty>
    version_key: SourceKeySchema,
    measure_key: SourceKeySchema,
    issue_id: IssueIdSchema,
    family_id: FamilyIdSchema.nullable(),
    country: CountrySchema.nullable(),
    yes_means: z.enum(YES_MEANS).nullable(), // an unclear direction is stored as null
    clean: z.enum(['clean', 'mixed']).nullable(),
    clean_quote: LabelQuoteSchema.nullable(),
    binding: z.boolean().nullable(),
    quote: LabelQuoteSchema,
    quote_source: z.enum(['text', 'abstract', 'summary', 'title']),
    method: z.enum(['two_pass', 'tag_only', 'title_only']),
    status: z.enum(['tagged', 'audited', 'withdrawn']),
    rubric_version: RubricVersionSchema.nullable(),
    model: text(60).nullable(),
    audited_on: IsoDateSchema.nullable(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((l, ctx) => {
    check(
      ctx,
      l.source_key === `${l.version_key}|${l.issue_id}|${l.family_id ?? ''}`,
      'source_key must be the label key',
    );
    check(
      ctx,
      l.version_key.startsWith(`${l.measure_key}@`),
      'version_key must be a version of measure_key',
    );
    check(
      ctx,
      l.family_id === null || l.family_id.startsWith(`${l.issue_id}.`),
      'family_id must be a family of issue_id',
    );
    check(
      ctx,
      (l.method === 'two_pass' &&
        l.family_id !== null &&
        l.clean !== null &&
        l.binding !== null &&
        l.rubric_version !== null &&
        l.model !== null &&
        l.quote_source !== 'title') ||
        (l.method === 'tag_only' &&
          l.family_id === null &&
          l.yes_means === null &&
          l.clean === null &&
          l.country === null &&
          l.model !== null &&
          l.quote_source !== 'title') ||
        (l.method === 'title_only' &&
          l.family_id === null &&
          l.yes_means === null &&
          l.clean === null &&
          l.country === null &&
          l.quote_source === 'title'),
      'measure_labels_method_shape_check',
    );
    check(ctx, l.clean !== 'mixed' || l.clean_quote !== null, 'measure_labels_mixed_check');
    check(
      ctx,
      (l.status === 'audited' && l.method === 'two_pass' && l.audited_on !== null) ||
        (l.status !== 'audited' && l.audited_on === null),
      'measure_labels_audited_check',
    );
  });

export const BMeasureSponsorSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <measure key>|<person key>
    measure_key: SourceKeySchema,
    person_key: PersonKeySchema,
    role: z.enum(['primary', 'co']),
  })
  .superRefine((s, ctx) => {
    check(
      ctx,
      s.source_key === `${s.measure_key}|${s.person_key}`,
      'source_key must be the sponsor key',
    );
  });

/** A party's tally on a roll call, where the source carries party. */
export const PartyTallySchema = z.strictObject({
  party: PartySchema,
  yes: z.int().min(0),
  no: z.int().min(0),
  other: z.int().min(0),
});

/** True when the parties are in byte order with none twice. */
function inPartyOrder(tallies: readonly { party: string }[]): boolean {
  for (let i = 1; i < tallies.length; i += 1) {
    const before = tallies[i - 1]?.party ?? '';
    const after = tallies[i]?.party ?? '';
    if (!(before < after)) {
      return false;
    }
  }
  return true;
}

/** Where a roll call was read from: a structured source, or a body's published minutes (D-942 O-Q). */
export const ROLL_CALL_READ_FROM = ['structured', 'minutes'] as const;
export type RollCallReadFrom = (typeof ROLL_CALL_READ_FROM)[number];
/**
 * Whether individual member votes were printed by name (`named`) or worked out from a stated
 * tally and attendance (`tally_derived`). Optional so rows from earlier revisions parse as `named`.
 */
export const VOTE_BASIS = ['named', 'tally_derived'] as const;
export type VoteBasis = (typeof VOTE_BASIS)[number];
/** The length bounds of a minutes roll call's vote sentence, in characters as Postgres counts them. */
export const ROLL_CALL_QUOTE_MIN = 20;
export const ROLL_CALL_QUOTE_MAX = 1200;

const SURROGATE_PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
/** Characters as Postgres' char_length counts them: code points, so a surrogate pair is one. */
function codePoints(value: string): number {
  return value.length - (value.match(SURROGATE_PAIR)?.length ?? 0);
}

/**
 * roll_calls_source_quote_check: a structured roll call has no quote; a minutes one has its vote
 * sentence of 20 to 1,200 characters. A row of a revision before ROLL_CALL_SOURCE_REVISION carries
 * neither field and reads as structured with no quote.
 */
export function rollCallSourceQuoteValid(row: {
  readonly read_from?: RollCallReadFrom | undefined;
  readonly source_quote?: string | null | undefined;
}): boolean {
  const readFrom = row.read_from ?? 'structured';
  const quote = row.source_quote ?? null;
  if (readFrom === 'structured') {
    return quote === null;
  }
  return (
    quote !== null &&
    codePoints(quote) >= ROLL_CALL_QUOTE_MIN &&
    codePoints(quote) <= ROLL_CALL_QUOTE_MAX
  );
}

export const BRollCallSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    body_key: BodyKeySchema,
    measure_key: SourceKeySchema,
    version_key: SourceKeySchema.nullable(),
    vote_date: IsoDateSchema,
    session: text(40),
    roll_number: text(40),
    motion_text: text(1000),
    kind: z.enum(ROLL_CALL_KINDS),
    yes_relation: z.enum(YES_RELATIONS),
    fast_track_statute: z.enum(FAST_TRACK_STATUTES).nullable(),
    contest: z.enum(['contested', 'lopsided', 'unanimous']),
    yes_count: z.int().min(0),
    no_count: z.int().min(0),
    present_count: z.int().min(0).nullable(),
    not_voting_count: z.int().min(0).nullable(),
    party_tallies: z.array(PartyTallySchema).max(20).nullable(),
    result: text(200),
    passed: z.boolean().nullable(),
    not_counted_reason: z
      .enum([
        'motion_kind',
        'not_deciding',
        'two_deciding_kinds',
        'not_contested',
        'text_changed',
        'no_version',
      ])
      .nullable(),
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
    // D-942 O-Q: optional, so a row of an earlier revision still parses and loads as structured.
    read_from: z.enum(ROLL_CALL_READ_FROM).optional(),
    source_quote: z
      .string()
      .min(ROLL_CALL_QUOTE_MIN)
      .max(ROLL_CALL_QUOTE_MAX)
      .refine((q) => !q.includes('\u0000'), 'no NUL character')
      .nullable()
      .optional(),
    /** Whether member votes on this roll call were printed by name or worked out from a tally. */
    vote_basis: z.enum(VOTE_BASIS).optional(),
  })
  .superRefine((r, ctx) => {
    check(ctx, ROLL_CALL_SOURCE_KEY.test(r.source_key), 'roll_calls_source_key_check');
    check(ctx, rollCallSourceQuoteValid(r), 'roll_calls_source_quote_check');
    const passage = r.kind === 'passage' || r.kind === 'fast_track';
    check(
      ctx,
      (passage && r.yes_relation === 'for_measure') ||
        (r.kind === 'killing' && r.yes_relation === 'stopped_measure') ||
        (!passage && r.kind !== 'killing' && r.yes_relation === 'none'),
      'roll_calls_kind_relation_check',
    );
    check(
      ctx,
      (r.kind === 'fast_track') === (r.fast_track_statute !== null),
      'roll_calls_fast_track_check',
    );
    const least = Math.min(r.yes_count, r.no_count);
    const total = r.yes_count + r.no_count;
    check(
      ctx,
      (r.contest === 'unanimous') === (least === 0) &&
        (r.contest !== 'contested' || least * 10 >= total) &&
        (r.contest !== 'lopsided' || least * 10 < total),
      'roll_calls_contest_rule_check',
    );
    const reason = r.not_counted_reason;
    check(
      ctx,
      (passage || reason === 'motion_kind') &&
        (!passage || r.contest === 'contested' || (reason !== null && reason !== 'motion_kind')) &&
        (!passage || r.version_key !== null || reason !== null) &&
        (reason !== 'no_version' || r.version_key === null),
      'roll_calls_reason_rule_check',
    );
    check(
      ctx,
      r.version_key === null || r.version_key.startsWith(`${r.measure_key}@`),
      'version_key must be a version of measure_key',
    );
    check(
      ctx,
      r.party_tallies === null || inPartyOrder(r.party_tallies),
      'party_tallies must be in party byte order with no party twice',
    );
  });

export const BMemberVoteSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <roll call key>|<person key>
    roll_call_key: SourceKeySchema,
    person_key: PersonKeySchema,
    option: z.enum(VOTE_OPTIONS),
    /** Whether this member vote was printed by name or worked out from a tally/attendance. */
    vote_basis: z.enum(VOTE_BASIS).optional(),
  })
  .superRefine((v, ctx) => {
    check(
      ctx,
      v.source_key === `${v.roll_call_key}|${v.person_key}`,
      'source_key must be the member vote key',
    );
  });

export const BRecordBodyMemberSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <body key>|<person key>
    body_key: BodyKeySchema,
    person_key: PersonKeySchema,
    office_key: OfficeKeySchema.nullable(),
    first_day: IsoDateSchema,
    last_day: IsoDateSchema.nullable(),
    is_current: z.boolean(),
    roll_calls_in_service: z.int().min(0),
    roll_calls_linked: z.int().min(0),
    complete: z.boolean(),
    votes_cast: z.int().min(0),
  })
  .superRefine((m, ctx) => {
    check(
      ctx,
      m.source_key === `${m.body_key}|${m.person_key}`,
      'source_key must be the body member key',
    );
    check(ctx, m.last_day === null || m.first_day <= m.last_day, 'record_body_members_days_check');
    check(ctx, m.is_current === (m.last_day === null), 'record_body_members_current_check');
    check(
      ctx,
      m.roll_calls_linked <= m.roll_calls_in_service && m.votes_cast <= m.roll_calls_linked,
      'record_body_members_counts_check',
    );
    check(
      ctx,
      m.complete === m.roll_calls_linked * 20 >= m.roll_calls_in_service * 19,
      'record_body_members_complete_check',
    );
  });

/** One receipt of a claim: the roll call, measure, money row or quote it rests on. */
export const EvidenceSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('roll_call'),
    key: SourceKeySchema,
    label: SourceKeySchema,
    vote: z.enum(VOTE_OPTIONS),
    yes_means: z.enum(YES_MEANS).nullable(),
    counted: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('measure'),
    key: SourceKeySchema,
    label: SourceKeySchema,
    yes_means: z.enum(YES_MEANS),
    counted: z.literal(true),
  }),
  z.strictObject({ type: z.literal('money'), key: SourceKeySchema, counted: z.literal(false) }),
  z.strictObject({ type: z.literal('quote'), key: SourceKeySchema, counted: z.literal(false) }),
]);

const DIRECTION_COUNTS = z.strictObject({
  for: z.int().min(0),
  of: z.int().min(0),
  passed: z.int().min(0),
});

export const BPositionClaimSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <person key>|<body key>|<family id>|<kind>
    person_key: PersonKeySchema,
    body_key: BodyKeySchema,
    office_key: OfficeKeySchema.nullable(),
    issue_id: IssueIdSchema,
    family_id: FamilyIdSchema,
    kind: z.enum(['votes', 'prior_office_votes', 'sponsorship']),
    advances: DIRECTION_COUNTS,
    reverses: DIRECTION_COUNTS,
    k_side: z.int().min(0),
    m_counted: z.int().min(0),
    not_voting: z.int().min(0),
    fast_track: z.int().min(0),
    category: z.enum(['mostly_for', 'mostly_against']).nullable(),
    window: z.strictObject({ from: IsoDateSchema, to: IsoDateSchema }),
    rule_version: z.string().regex(/^r\d+$/),
    rubric_version: RubricVersionSchema,
    evidence: z.array(EvidenceSchema).min(1).max(5000),
  })
  .superRefine((c, ctx) => {
    const { advances: a, reverses: r } = c;
    check(
      ctx,
      c.source_key === [c.person_key, c.body_key, c.family_id, c.kind].join('|'),
      'source_key must be the claim key',
    );
    check(ctx, c.family_id.startsWith(`${c.issue_id}.`), 'family_id must be a family of issue_id');
    check(
      ctx,
      a.for <= a.of &&
        r.for <= r.of &&
        a.passed <= a.of &&
        r.passed <= r.of &&
        c.fast_track <= c.m_counted,
      'position_claims_counts_check',
    );
    check(ctx, c.m_counted === a.of + r.of, 'position_claims_m_check');
    check(ctx, c.k_side === a.for + (r.of - r.for), 'position_claims_k_check');
    check(ctx, c.m_counted + c.not_voting > 0, 'position_claims_evidence_floor_check');
    check(
      ctx,
      c.category === null ||
        (c.m_counted >= 5 &&
          (c.kind === 'votes' || c.kind === 'prior_office_votes') &&
          ((c.category === 'mostly_for' && c.k_side * 2 > c.m_counted) ||
            (c.category === 'mostly_against' && c.k_side * 2 < c.m_counted))),
      'position_claims_category_rule_check',
    );
    check(
      ctx,
      c.kind !== 'sponsorship' ||
        (c.category === null &&
          c.not_voting === 0 &&
          c.fast_track === 0 &&
          a.for === a.of &&
          r.for === r.of),
      'position_claims_sponsorship_check',
    );
    check(ctx, c.window.from <= c.window.to, 'position_claims_window_check');
    for (const entry of c.evidence) {
      check(
        ctx,
        !entry.counted ||
          entry.type === 'measure' ||
          (entry.yes_means !== null && (entry.vote === 'yes' || entry.vote === 'no')),
        'position_claim_evidence_counted_check',
      );
      check(
        ctx,
        entry.counted || entry.type !== 'roll_call' || ABSENCE_OPTIONS.includes(entry.vote),
        'position_claim_evidence_absence_check',
      );
    }
  });

export const BPersonQuoteSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <person key>|<issue id>|<16 hex of the quote's SHA-256>
    person_key: PersonKeySchema,
    issue_id: IssueIdSchema,
    roll_call_key: SourceKeySchema.nullable(),
    quote: LabelQuoteSchema,
    source_kind: z.enum([
      'official_site',
      'campaign_site',
      'filed_questionnaire',
      'official_statement',
    ]),
    source_url: SafeUrlSchema,
    page_date: IsoDateSchema.nullable(),
    checked_at: IsoInstantSchema,
    replaced_by_key: SourceKeySchema.nullable(),
  })
  .superRefine((q, ctx) => {
    check(ctx, q.replaced_by_key !== q.source_key, 'person_quotes_replaced_check');
    check(
      ctx,
      q.source_key.startsWith(`${q.person_key}|${q.issue_id}|`) &&
        q.source_key.length === q.person_key.length + q.issue_id.length + 2 + 16 &&
        QUOTE_HASH_TAIL.test(q.source_key),
      'source_key must be the quote key',
    );
  });

/** A source id of data/sources.yaml: the publisher of a person document. */
export const DocumentPublisherSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const PERSON_DOCUMENT_KEY = /^doc:[a-z0-9-]+:[A-Za-z0-9._-]{1,120}$/; // person_documents_source_key_check
export const FINANCIAL_DISCLOSURE_KINDS = [
  'annual_report',
  'periodic_transaction_report',
  'candidate_report',
  'new_member_report',
  'termination_report',
  'amendment',
  'extension',
  'statement_of_economic_interest',
] as const;
export const ETHICS_DOCUMENT_KINDS = [
  'committee_report',
  'committee_statement',
  'conduct_referral',
  'public_letter',
  'state_final_order',
] as const;
const FD_KINDS: readonly string[] = FINANCIAL_DISCLOSURE_KINDS;
const ETHICS_KINDS: readonly string[] = ETHICS_DOCUMENT_KINDS;

/**
 * B-person_documents (T-person_documents): a financial disclosure filing's link, or an ethics
 * document's link with one grounded sentence of it. `quote_text_sha256` is bundle-only: the hash of
 * the fetched text the quote grounds in, listed in the manifest's `document_texts`.
 */
export const BPersonDocumentSchema = z
  .strictObject({
    source_key: z.string().max(200), // doc:<source id>:<document id>
    person_key: PersonKeySchema,
    scope: RecordScopeSchema,
    family: z.enum(['financial_disclosure', 'ethics']),
    kind: z.enum([...FINANCIAL_DISCLOSURE_KINDS, ...ETHICS_DOCUMENT_KINDS]),
    publisher: DocumentPublisherSchema,
    title: text(400),
    quote: text(600).nullable(),
    report_year: z.int().min(1900).max(2100).nullable(),
    filed_on: IsoDateSchema.nullable(),
    published_on: IsoDateSchema.nullable(),
    disposition: text(200).nullable(),
    filing_type_code: text(40).nullable(),
    document_url: SafeUrlSchema,
    source_url: SafeUrlSchema,
    match_basis: z.enum(['state_district_name', 'filing_name', 'title_name', 'reviewed_alias']),
    checked_at: IsoInstantSchema,
    quote_text_sha256: Sha256Schema.nullable(),
  })
  .superRefine((d, ctx) => {
    check(ctx, PERSON_DOCUMENT_KEY.test(d.source_key), 'person_documents_source_key_check');
    check(
      ctx,
      d.source_key.startsWith(`doc:${d.publisher}:`),
      'source_key must be the document key of its publisher',
    );
    check(
      ctx,
      d.family === 'financial_disclosure'
        ? FD_KINDS.includes(d.kind)
        : ETHICS_KINDS.includes(d.kind),
      'person_documents_kind_check',
    );
    check(
      ctx,
      d.family === 'ethics'
        ? d.quote !== null && d.quote.length >= 20 && d.quote.length <= 600
        : d.quote === null,
      'person_documents_quote_check',
    );
    check(
      ctx,
      (d.quote === null) === (d.quote_text_sha256 === null),
      'quote_text_sha256 must name the text of a quote, and only then',
    );
    check(
      ctx,
      d.disposition === null || d.kind === 'state_final_order',
      'person_documents_disposition_check',
    );
  });

/** The longest sentence of a position summary, in characters (code points; D-943). records_gate_15 holds each stored sentence to it. */
export const POSITION_SUMMARY_SENTENCE_MAX = 240;
/** The most sentences a position summary keeps (T-position_summaries). */
export const POSITION_SUMMARY_SENTENCES_MAX = 4;

/** One sentence of a position summary and the record keys (L-record-keys) of the items it cites. */
export const PositionSummarySentenceSchema = z.strictObject({
  // The row bounds the text loosely; records_gate_15 refuses one over POSITION_SUMMARY_SENTENCE_MAX.
  text: text(2000),
  cites: z.array(SourceKeySchema).min(1).max(100),
});

/**
 * B-position_summaries (T-position_summaries, D-943): a model-written summary of a person's
 * record on one issue, each sentence citing the person's record items by their record keys. The
 * loader computes the row's id from its source key.
 */
export const BPositionSummarySchema = z
  .strictObject({
    source_key: SourceKeySchema, // <person key>|<issue id>
    person_key: PersonKeySchema,
    issue_id: IssueIdSchema,
    input_hash: Sha256Schema, // position_summaries_hash_check
    tier: z.int().min(1).max(4), // position_summaries_tier_check
    model: text(100),
    prompt_version: text(40),
    generated_at: IsoInstantSchema,
    sentences: z.array(PositionSummarySentenceSchema).min(1).max(POSITION_SUMMARY_SENTENCES_MAX), // position_summaries_sentences_check
  })
  .superRefine((p, ctx) => {
    check(
      ctx,
      p.source_key === `${p.person_key}|${p.issue_id}`,
      'source_key must be the person key and the issue id',
    );
  });

/** The files of a revision 7 records bundle, in load order. */
export const RECORDS_FILES_R7 = [
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
  'person_quotes',
  'label_changes',
  'override_resolutions',
  'record_report_resolutions',
] as const;
export type RecordsFileName = (typeof RECORDS_FILES_R7)[number];

/** The files of a revision 16 records bundle, in load order: revision 7's and the person documents. */
export const RECORDS_FILES_R16 = [...RECORDS_FILES_R7, 'person_documents'] as const;
/** The files of a revision 18 records bundle, in load order: revision 16's and the executive actions. */
export const RECORDS_FILES_R18 = [...RECORDS_FILES_R16, 'executive_actions'] as const;
/** The files of a revision 19 records bundle, in load order: revision 18's, the committees and their seats, and attendance (D-1014). */
export const RECORDS_FILES_R19 = [
  ...RECORDS_FILES_R18,
  'record_committees',
  'committee_seats',
  'member_attendance',
] as const;
/** The first revision of the committee and attendance files; a bundle below it has none of them. */
export const RECORDS_SERVICE_REVISION = 19;
/** The files of a revision 25 records bundle, in load order: revision 19's and the executive action labels, after their actions. */
export const RECORDS_FILES_R25 = [...RECORDS_FILES_R19, 'executive_action_labels'] as const;
/** The first revision of the executive action labels file; a bundle below it has none. */
export const EXECUTIVE_LABELS_REVISION = 25;
/** The first revision whose roll calls may carry read_from and source_quote (D-942 O-Q); no file is added. */
export const ROLL_CALL_SOURCE_REVISION = 27;
/** The files of a revision 29 records bundle, in load order: revision 25's and the position summaries, after every row they cite. */
export const RECORDS_FILES_R29 = [...RECORDS_FILES_R25, 'position_summaries'] as const;
/** Any file a records bundle may carry and the loader stages; a file a lower revision lacks leaves its table untouched, except position_summaries (T-position_summaries). */
export type RecordsLoadFileName = (typeof RECORDS_FILES_R29)[number];
/** The files the pipeline's records writer composes: every file but the executive actions and their labels, which the bundle adds itself. */
export type RecordsBundleFileName = Exclude<
  RecordsLoadFileName,
  'executive_actions' | 'executive_action_labels'
>;
/** How a records file is cut: unparted, by measure part, by body key, or by record scope (`US` or a state code). */
export type RecordsFilePart = 'none' | 'measure' | 'body' | 'scope';

/** Which part a file is cut by: none, the measure part, the body key, or the record scope (`US` or a state code). */
export const RECORDS_FILE_PART: { readonly [F in RecordsLoadFileName]: RecordsFilePart } = {
  record_bodies: 'none',
  issue_families: 'none',
  measures: 'measure',
  measure_versions: 'measure',
  measure_labels: 'measure',
  measure_sponsors: 'measure',
  roll_calls: 'body',
  member_votes: 'body',
  record_body_members: 'body',
  position_claims: 'body',
  person_quotes: 'none',
  label_changes: 'none',
  override_resolutions: 'none',
  record_report_resolutions: 'none',
  person_documents: 'none',
  executive_actions: 'scope',
  record_committees: 'scope',
  committee_seats: 'scope',
  member_attendance: 'body',
  executive_action_labels: 'scope',
  position_summaries: 'none',
};

/** The strict row schema of each records file. */
export const RECORDS_ROW_SCHEMAS: { readonly [F in RecordsLoadFileName]: z.ZodType } = {
  record_bodies: BRecordBodySchema,
  issue_families: BIssueFamilySchema,
  measures: BMeasureSchema,
  measure_versions: BMeasureVersionSchema,
  measure_labels: BMeasureLabelSchema,
  measure_sponsors: BMeasureSponsorSchema,
  roll_calls: BRollCallSchema,
  member_votes: BMemberVoteSchema,
  record_body_members: BRecordBodyMemberSchema,
  position_claims: BPositionClaimSchema,
  person_quotes: BPersonQuoteSchema,
  label_changes: BLabelChangeSchema,
  override_resolutions: BOverrideResolutionSchema,
  record_report_resolutions: BRecordReportResolutionSchema,
  person_documents: BPersonDocumentSchema,
  executive_actions: BExecutiveActionSchema,
  record_committees: BRecordCommitteeSchema,
  committee_seats: BCommitteeSeatSchema,
  member_attendance: BMemberAttendanceSchema,
  executive_action_labels: BExecutiveActionLabelSchema,
  position_summaries: BPositionSummarySchema,
};

export type BRecordBody = z.infer<typeof BRecordBodySchema>;
export type BIssueFamily = z.infer<typeof BIssueFamilySchema>;
export type BMeasure = z.infer<typeof BMeasureSchema>;
export type BMeasureVersion = z.infer<typeof BMeasureVersionSchema>;
export type BMeasureLabel = z.infer<typeof BMeasureLabelSchema>;
export type BMeasureSponsor = z.infer<typeof BMeasureSponsorSchema>;
export type BRollCall = z.infer<typeof BRollCallSchema>;
export type BMemberVote = z.infer<typeof BMemberVoteSchema>;
export type BRecordBodyMember = z.infer<typeof BRecordBodyMemberSchema>;
export type BPositionClaim = z.infer<typeof BPositionClaimSchema>;
export type BPersonQuote = z.infer<typeof BPersonQuoteSchema>;
export type BPersonDocument = z.infer<typeof BPersonDocumentSchema>;
export type BPositionSummary = z.infer<typeof BPositionSummarySchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
