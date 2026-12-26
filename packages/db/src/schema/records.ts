import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';
import { offices } from './civic.ts';
import { jurisdictions } from './geo.ts';
import { moneyReceipts } from './money.ts';
import { people } from './people.ts';
import { issues } from './reference.ts';

// The record tables (T-record_bodies to T-position_claim_evidence). Not re-exported by
// schema/index.ts: they are reached only through the records entry (CTL-109). Every table but
// `person_replies` and `record_scope_rules` is loaded from a `records` bundle; ids are
// civicId(table, source_key), except the composite-key `measure_sponsors`, `member_votes` and
// `position_claim_evidence`.

/** A voting body the Record covers or names a coverage gap for (T-record_bodies). */
export const recordBodies = pgTable(
  'record_bodies',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    name: text('name').notNull(),
    tier: text('tier').notNull(),
    scope: text('scope').notNull(),
    state: char('state', { length: 2 }),
    officeTypeIds: text('office_type_ids').array().notNull(),
    jurisdictionId: uuid('jurisdiction_id'),
    legistarClient: text('legistar_client'),
    coverage: text('coverage').notNull(),
    coverageReason: text('coverage_reason'),
    stage: text('stage').notNull(),
    auditStatus: text('audit_status').notNull(),
    auditedOn: date('audited_on', { mode: 'string' }),
    listedOn: date('listed_on', { mode: 'string' }),
    directedOn: date('directed_on', { mode: 'string' }),
    windowFrom: date('window_from', { mode: 'string' }),
    asOf: date('as_of', { mode: 'string' }),
    composition: jsonb('composition'),
    asymmetry: jsonb('asymmetry'),
    motionRules: jsonb('motion_rules'),
    motionRulesVersion: text('motion_rules_version'),
    minutesUrl: text('minutes_url'),
    sourceUrl: text('source_url'),
    officialHosts: text('official_hosts').array().notNull(),
    sort: integer('sort').notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_bodies_jurisdiction_id_fkey',
      columns: [table.jurisdictionId],
      foreignColumns: [jurisdictions.id],
    }),
    unique('record_bodies_source_key_key').on(table.sourceKey),
    check('record_bodies_official_hosts_check', sql`cardinality(official_hosts) >= 1`),
    check(
      'record_bodies_source_key_check',
      sql`source_key ~ '^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*|legistar:[a-z0-9]+(-[a-z0-9]+)*)$'`,
    ),
    check('record_bodies_tier_check', sql`tier in ('congress', 'state', 'local')`),
    check(
      'record_bodies_scope_check',
      sql`(tier = 'congress' and scope = 'US' and state is null and jurisdiction_id is null
      and source_key in ('us-house', 'us-senate'))
    or (tier = 'state' and state is not null and scope = state and jurisdiction_id is null
      and source_key like lower(state) || '-%')
    or (tier = 'local' and state is not null and scope = state and jurisdiction_id is not null
      and legistar_client is not null and source_key = 'legistar:' || legistar_client)`,
    ),
    check('record_bodies_state_check', sql`state ~ '^[A-Z]{2}$'`),
    check('record_bodies_office_type_ids_check', sql`cardinality(office_type_ids) > 0`),
    check(
      'record_bodies_coverage_check',
      sql`coverage in (
    'votes', 'no_vote_data', 'documents_only', 'no_recorded_votes')`,
    ),
    check('record_bodies_stage_check', sql`stage in ('off', 'listed', 'directed')`),
    check(
      'record_bodies_audit_status_check',
      sql`audit_status in ('none', 'in_progress', 'passed', 'failed')`,
    ),
    check('record_bodies_stage_coverage_check', sql`stage = 'off' or coverage = 'votes'`),
    check(
      'record_bodies_directed_check',
      sql`stage <> 'directed' or (audit_status = 'passed' and audited_on is not null)`,
    ),
    check('record_bodies_local_check', sql`tier <> 'local' or stage <> 'directed'`),
    check(
      'record_bodies_dates_check',
      sql`(stage = 'off' or listed_on is not null) and (stage <> 'directed' or directed_on is not null)`,
    ),
    check('record_bodies_minutes_url_check', sql`minutes_url like 'https://%'`),
    check('record_bodies_source_url_check', sql`source_url like 'https://%'`),
    check('record_bodies_legistar_client_check', sql`legistar_client ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    index('record_bodies_scope')
      .on(table.scope, table.sort)
      .where(sql`retired_at is null`),
  ],
);

export type RecordBodyRow = typeof recordBodies.$inferSelect;
export type NewRecordBodyRow = typeof recordBodies.$inferInsert;

/** A measure family of the published rubric, with its phrases and version (T-issue_families). */
export const issueFamilies = pgTable(
  'issue_families',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    issueId: text('issue_id').notNull(),
    topicName: text('topic_name').notNull(),
    issueTopicName: text('issue_topic_name').notNull(),
    effectPhrase: text('effect_phrase').notNull(),
    reversePhrase: text('reverse_phrase').notNull(),
    outcomeName: text('outcome_name').notNull(),
    topicNameEs: text('topic_name_es'),
    issueTopicNameEs: text('issue_topic_name_es'),
    effectPhraseEs: text('effect_phrase_es'),
    reversePhraseEs: text('reverse_phrase_es'),
    outcomeNameEs: text('outcome_name_es'),
    exclusions: text('exclusions').array().notNull(),
    country: char('country', { length: 2 }),
    sort: integer('sort').notNull(),
    version: text('version').notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'issue_families_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    unique('issue_families_source_key_key').on(table.sourceKey),
    check(
      'issue_families_source_key_check',
      sql`source_key ~ '^[a-z0-9]+(-[a-z0-9]+)*\\.[a-z0-9]+(-[a-z0-9]+)*$' and source_key like issue_id || '.%'`,
    ),
    check('issue_families_country_check', sql`country ~ '^[A-Z]{2}$'`),
    check('issue_families_version_check', sql`version ~ '^[0-9]{4}\\.[0-9]+$'`),
    unique('issue_families_sort_key').on(table.issueId, table.sort),
  ],
);

export type IssueFamilyRow = typeof issueFamilies.$inferSelect;
export type NewIssueFamilyRow = typeof issueFamilies.$inferInsert;

/** A bill, resolution, ordinance or agenda matter (T-measures). */
export const measures = pgTable(
  'measures',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    slug: text('slug').notNull(),
    scope: text('scope').notNull(),
    bodyId: uuid('body_id'),
    session: text('session').notNull(),
    identifier: text('identifier').notNull(),
    measureType: text('measure_type').notNull(),
    title: text('title').notNull(),
    sourceUrl: text('source_url').notNull(),
    fieldMeta: jsonb('field_meta').notNull().default({}),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'measures_body_id_fkey',
      columns: [table.bodyId],
      foreignColumns: [recordBodies.id],
    }),
    unique('measures_source_key_key').on(table.sourceKey),
    unique('measures_slug_key').on(table.slug),
    check(
      'measures_source_key_check',
      sql`source_key ~ '^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$'`,
    ),
    check(
      'measures_slug_check',
      sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120`,
    ),
    check('measures_scope_check', sql`scope ~ '^(US|[A-Z]{2})$'`),
    check(
      'measures_measure_type_check',
      sql`measure_type in (
    'bill', 'joint_resolution', 'concurrent_resolution', 'resolution', 'local_matter', 'other')`,
    ),
    check('measures_source_url_check', sql`source_url like 'https://%'`),
    index('measures_body')
      .on(table.bodyId)
      .where(sql`body_id is not null`),
  ],
);

export type MeasureRow = typeof measures.$inferSelect;
export type NewMeasureRow = typeof measures.$inferInsert;

/** A text version of a measure, so a vote and a label are tied to their text (T-measure_versions). */
export const measureVersions = pgTable(
  'measure_versions',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    measureId: uuid('measure_id').notNull(),
    versionCode: text('version_code').notNull(),
    versionDate: date('version_date', { mode: 'string' }),
    textBasis: text('text_basis').notNull(),
    textSha256: text('text_sha256'),
    textChars: integer('text_chars'),
    sourceUrl: text('source_url'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'measure_versions_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }),
    unique('measure_versions_source_key_key').on(table.sourceKey),
    unique('measure_versions_measure_code_key').on(table.measureId, table.versionCode),
    check('measure_versions_version_code_check', sql`version_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      'measure_versions_text_basis_check',
      sql`text_basis in ('whole', 'abstract', 'capped', 'title')`,
    ),
    check(
      'measure_versions_text_check',
      sql`(text_basis = 'title' and text_sha256 is null and text_chars is null)
    or (text_basis <> 'title' and text_sha256 is not null and text_chars is not null and text_chars > 0)`,
    ),
    check('measure_versions_text_sha256_check', sql`text_sha256 ~ '^[0-9a-f]{64}$'`),
    check('measure_versions_source_url_check', sql`source_url like 'https://%'`),
  ],
);

export type MeasureVersionRow = typeof measureVersions.$inferSelect;
export type NewMeasureVersionRow = typeof measureVersions.$inferInsert;

/** A label on one measure version: issue, family, direction, clean flag and quote (T-measure_labels). */
export const measureLabels = pgTable(
  'measure_labels',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    measureVersionId: uuid('measure_version_id').notNull(),
    measureId: uuid('measure_id').notNull(),
    issueId: text('issue_id').notNull(),
    familyId: uuid('family_id'),
    country: char('country', { length: 2 }),
    yesMeans: text('yes_means'),
    clean: text('clean'),
    cleanQuote: text('clean_quote'),
    binding: boolean('binding'),
    quote: text('quote').notNull(),
    quoteSource: text('quote_source').notNull(),
    method: text('method').notNull(),
    status: text('status').notNull(),
    rubricVersion: text('rubric_version'),
    model: text('model'),
    auditedOn: date('audited_on', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'measure_labels_measure_version_id_fkey',
      columns: [table.measureVersionId],
      foreignColumns: [measureVersions.id],
    }),
    foreignKey({
      name: 'measure_labels_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }),
    foreignKey({
      name: 'measure_labels_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'measure_labels_family_id_fkey',
      columns: [table.familyId],
      foreignColumns: [issueFamilies.id],
    }),
    unique('measure_labels_source_key_key').on(table.sourceKey),
    unique('measure_labels_version_issue_family_key')
      .on(table.measureVersionId, table.issueId, table.familyId)
      .nullsNotDistinct(),
    check('measure_labels_country_check', sql`country ~ '^[A-Z]{2}$'`),
    check('measure_labels_yes_means_check', sql`yes_means in ('advances', 'reverses')`),
    check('measure_labels_clean_check', sql`clean in ('clean', 'mixed')`),
    check(
      'measure_labels_quote_source_check',
      sql`quote_source in ('text', 'abstract', 'summary', 'title')`,
    ),
    check('measure_labels_method_check', sql`method in ('two_pass', 'tag_only', 'title_only')`),
    check('measure_labels_status_check', sql`status in ('tagged', 'audited', 'withdrawn')`),
    check(
      'measure_labels_method_shape_check',
      sql`(method = 'two_pass' and family_id is not null and clean is not null and binding is not null
      and rubric_version is not null and model is not null and quote_source <> 'title')
    or (method = 'tag_only' and family_id is null and yes_means is null and clean is null and country is null
      and model is not null and quote_source <> 'title')
    or (method = 'title_only' and family_id is null and yes_means is null and clean is null and country is null
      and quote_source = 'title')`,
    ),
    check(
      'measure_labels_mixed_check',
      sql`clean is distinct from 'mixed' or clean_quote is not null`,
    ),
    check(
      'measure_labels_audited_check',
      sql`(status = 'audited' and method = 'two_pass' and audited_on is not null)
    or (status <> 'audited' and audited_on is null)`,
    ),
    check('measure_labels_rubric_version_check', sql`rubric_version ~ '^[0-9]{4}\\.[0-9]+$'`),
    index('measure_labels_measure').on(table.measureId, table.issueId),
    index('measure_labels_version').on(table.measureVersionId),
    index('measure_labels_family')
      .on(table.familyId, table.status)
      .where(sql`family_id is not null`),
  ],
);

export type MeasureLabelRow = typeof measureLabels.$inferSelect;
export type NewMeasureLabelRow = typeof measureLabels.$inferInsert;

/** Who sponsored a measure (T-measure_sponsors). */
export const measureSponsors = pgTable(
  'measure_sponsors',
  {
    measureId: uuid('measure_id').notNull(),
    personId: uuid('person_id').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'measure_sponsors_pkey', columns: [table.measureId, table.personId] }),
    foreignKey({
      name: 'measure_sponsors_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'measure_sponsors_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    check('measure_sponsors_role_check', sql`role in ('primary', 'co')`),
    index('measure_sponsors_person').on(table.personId),
  ],
);

export type MeasureSponsorRow = typeof measureSponsors.$inferSelect;
export type NewMeasureSponsorRow = typeof measureSponsors.$inferInsert;
/** One recorded vote of a body on a labelled measure (T-roll_calls). */
export const rollCalls = pgTable(
  'roll_calls',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    bodyId: uuid('body_id').notNull(),
    measureId: uuid('measure_id').notNull(),
    measureVersionId: uuid('measure_version_id'),
    voteDate: date('vote_date', { mode: 'string' }).notNull(),
    session: text('session').notNull(),
    rollNumber: text('roll_number').notNull(),
    motionText: text('motion_text').notNull(),
    kind: text('kind').notNull(),
    yesRelation: text('yes_relation').notNull(),
    fastTrackStatute: text('fast_track_statute'),
    contest: text('contest').notNull(),
    yesCount: integer('yes_count').notNull(),
    noCount: integer('no_count').notNull(),
    presentCount: integer('present_count'),
    notVotingCount: integer('not_voting_count'),
    partyTallies: jsonb('party_tallies'),
    result: text('result').notNull(),
    passed: boolean('passed'),
    notCountedReason: text('not_counted_reason'),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    // D-942 O-Q: where the roll call was read from, and for a minutes row its grounded vote sentence.
    readFrom: text('read_from').notNull().default('structured'),
    sourceQuote: text('source_quote'),
    /** Whether the record names who voted how; null reads as `named` (D-1138). */
    voteBasis: text('vote_basis').$type<'named' | 'tally_derived'>(),
  },
  (table) => [
    foreignKey({
      name: 'roll_calls_body_id_fkey',
      columns: [table.bodyId],
      foreignColumns: [recordBodies.id],
    }),
    foreignKey({
      name: 'roll_calls_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }),
    foreignKey({
      name: 'roll_calls_measure_version_id_fkey',
      columns: [table.measureVersionId],
      foreignColumns: [measureVersions.id],
    }),
    unique('roll_calls_source_key_key').on(table.sourceKey),
    check(
      'roll_calls_source_key_check',
      sql`source_key ~ '^((house|senate):[0-9]{1,3}:[0-9]:[0-9]+|openstates:ocd-vote/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$'`,
    ),
    check(
      'roll_calls_kind_check',
      sql`kind in (
    'passage', 'fast_track', 'killing', 'special_rule', 'procedure', 'amendment', 'nomination', 'committee', 'unknown')`,
    ),
    check(
      'roll_calls_yes_relation_check',
      sql`yes_relation in ('for_measure', 'stopped_measure', 'none')`,
    ),
    check(
      'roll_calls_kind_relation_check',
      sql`(kind in ('passage', 'fast_track') and yes_relation = 'for_measure')
    or (kind = 'killing' and yes_relation = 'stopped_measure')
    or (kind not in ('passage', 'fast_track', 'killing') and yes_relation = 'none')`,
    ),
    check(
      'roll_calls_fast_track_check',
      sql`(kind = 'fast_track') = (fast_track_statute is not null)
    and (fast_track_statute is null or fast_track_statute in ('aeca_36b', 'war_powers', 'nea', 'cra'))`,
    ),
    check('roll_calls_contest_check', sql`contest in ('contested', 'lopsided', 'unanimous')`),
    check(
      'roll_calls_counts_check',
      sql`yes_count >= 0 and no_count >= 0 and coalesce(present_count, 0) >= 0 and coalesce(not_voting_count, 0) >= 0`,
    ),
    check(
      'roll_calls_contest_rule_check',
      sql`(contest = 'unanimous') = (least(yes_count, no_count) = 0)
    and (contest <> 'contested' or least(yes_count, no_count) * 10 >= yes_count + no_count)
    and (contest <> 'lopsided' or least(yes_count, no_count) * 10 < yes_count + no_count)`,
    ),
    check(
      'roll_calls_not_counted_reason_check',
      sql`not_counted_reason in (
    'motion_kind', 'not_deciding', 'two_deciding_kinds', 'not_contested', 'text_changed', 'no_version')`,
    ),
    check(
      'roll_calls_reason_rule_check',
      sql`(kind in ('passage', 'fast_track') or not_counted_reason is not distinct from 'motion_kind')
    and (kind not in ('passage', 'fast_track') or contest = 'contested'
         or (not_counted_reason is not null
             and not_counted_reason in ('not_deciding', 'two_deciding_kinds', 'not_contested', 'text_changed',
                                        'no_version')))
    and (kind not in ('passage', 'fast_track') or measure_version_id is not null or not_counted_reason is not null)
    and (not_counted_reason is distinct from 'no_version' or measure_version_id is null)`,
    ),
    check('roll_calls_source_url_check', sql`source_url like 'https://%'`),
    check('roll_calls_vote_basis_check', sql`vote_basis in ('named', 'tally_derived')`),
    check('roll_calls_read_from_check', sql`read_from in ('structured', 'minutes')`),
    check(
      'roll_calls_source_quote_check',
      sql`(read_from = 'structured' and source_quote is null)
    or (read_from = 'minutes' and source_quote is not null and char_length(source_quote) between 20 and 1200)`,
    ),
    index('roll_calls_measure').on(table.measureId, table.voteDate),
    index('roll_calls_body').on(
      table.bodyId,
      table.voteDate.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
  ],
);

export type RollCallRow = typeof rollCalls.$inferSelect;
export type NewRollCallRow = typeof rollCalls.$inferInsert;

/** A member's recorded option on a stored roll call (T-member_votes). */
export const memberVotes = pgTable(
  'member_votes',
  {
    rollCallId: uuid('roll_call_id').notNull(),
    personId: uuid('person_id').notNull(),
    option: text('option').notNull(),
    /** Whether the record names the vote or it is worked out from the result; null: as the roll call. */
    voteBasis: text('vote_basis').$type<'named' | 'tally_derived'>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'member_votes_pkey', columns: [table.rollCallId, table.personId] }),
    foreignKey({
      name: 'member_votes_roll_call_id_fkey',
      columns: [table.rollCallId],
      foreignColumns: [rollCalls.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'member_votes_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    check(
      'member_votes_option_check',
      sql`option in (
    'yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting')`,
    ),
    check('member_votes_vote_basis_check', sql`vote_basis in ('named', 'tally_derived')`),
    index('member_votes_person').on(table.personId, table.rollCallId),
  ],
);

export type MemberVoteRow = typeof memberVotes.$inferSelect;
export type NewMemberVoteRow = typeof memberVotes.$inferInsert;

/** One person, one body, one family, one kind, with the numbers the lines need (T-position_claims). */
export const positionClaims = pgTable(
  'position_claims',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    bodyId: uuid('body_id').notNull(),
    officeId: uuid('office_id'),
    issueId: text('issue_id').notNull(),
    familyId: uuid('family_id').notNull(),
    kind: text('kind').notNull(),
    advancesFor: integer('advances_for').notNull(),
    advancesOf: integer('advances_of').notNull(),
    reversesFor: integer('reverses_for').notNull(),
    reversesOf: integer('reverses_of').notNull(),
    advancesPassed: integer('advances_passed').notNull(),
    reversesPassed: integer('reverses_passed').notNull(),
    kSide: integer('k_side').notNull(),
    mCounted: integer('m_counted').notNull(),
    notVoting: integer('not_voting').notNull(),
    fastTrack: integer('fast_track').notNull(),
    category: text('category'),
    windowFrom: date('window_from', { mode: 'string' }).notNull(),
    windowTo: date('window_to', { mode: 'string' }).notNull(),
    ruleVersion: text('rule_version').notNull(),
    rubricVersion: text('rubric_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'position_claims_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'position_claims_body_id_fkey',
      columns: [table.bodyId],
      foreignColumns: [recordBodies.id],
    }),
    foreignKey({
      name: 'position_claims_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'position_claims_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'position_claims_family_id_fkey',
      columns: [table.familyId],
      foreignColumns: [issueFamilies.id],
    }),
    unique('position_claims_source_key_key').on(table.sourceKey),
    unique('position_claims_person_body_family_kind_key').on(
      table.personId,
      table.bodyId,
      table.familyId,
      table.kind,
    ),
    check(
      'position_claims_kind_check',
      sql`kind in ('votes', 'prior_office_votes', 'sponsorship')`,
    ),
    check(
      'position_claims_counts_check',
      sql`advances_for between 0 and advances_of and reverses_for between 0 and reverses_of
    and advances_passed between 0 and advances_of and reverses_passed between 0 and reverses_of
    and not_voting >= 0 and fast_track between 0 and m_counted`,
    ),
    check('position_claims_m_check', sql`m_counted = advances_of + reverses_of`),
    check('position_claims_k_check', sql`k_side = advances_for + (reverses_of - reverses_for)`),
    check('position_claims_evidence_floor_check', sql`m_counted + not_voting > 0`),
    check('position_claims_category_check', sql`category in ('mostly_for', 'mostly_against')`),
    check(
      'position_claims_category_rule_check',
      sql`category is null
    or (m_counted >= 5 and kind in ('votes', 'prior_office_votes')
        and ((category = 'mostly_for' and k_side * 2 > m_counted)
          or (category = 'mostly_against' and k_side * 2 < m_counted)))`,
    ),
    check(
      'position_claims_sponsorship_check',
      sql`kind <> 'sponsorship'
    or (category is null and not_voting = 0 and fast_track = 0
        and advances_for = advances_of and reverses_for = reverses_of)`,
    ),
    check('position_claims_window_check', sql`window_from <= window_to`),
    check('position_claims_rule_version_check', sql`rule_version ~ '^r[0-9]+$'`),
    check('position_claims_rubric_version_check', sql`rubric_version ~ '^[0-9]{4}\\.[0-9]+$'`),
    index('position_claims_person').on(table.personId, table.bodyId, table.issueId),
  ],
);

export type PositionClaimRow = typeof positionClaims.$inferSelect;
export type NewPositionClaimRow = typeof positionClaims.$inferInsert;
/**
 * A verbatim quote from a person's own pages that states a position on a topic (T-person_quotes).
 * `replaced_by` references this table, deferrable initially deferred, in SQL only (sql-only.ts).
 */
export const personQuotes = pgTable(
  'person_quotes',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    issueId: text('issue_id').notNull(),
    rollCallId: uuid('roll_call_id'),
    quote: text('quote').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceUrl: text('source_url').notNull(),
    pageDate: date('page_date', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    replacedBy: uuid('replaced_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'person_quotes_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'person_quotes_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'person_quotes_roll_call_id_fkey',
      columns: [table.rollCallId],
      foreignColumns: [rollCalls.id],
    }),
    unique('person_quotes_source_key_key').on(table.sourceKey),
    check(
      'person_quotes_source_kind_check',
      sql`source_kind in (
    'official_site', 'campaign_site', 'filed_questionnaire', 'official_statement')`,
    ),
    check('person_quotes_replaced_check', sql`replaced_by is distinct from id`),
    check('person_quotes_source_url_check', sql`source_url like 'https://%'`),
    uniqueIndex('person_quotes_one_current')
      .on(table.personId, table.issueId)
      .where(sql`replaced_by is null and roll_call_id is null`),
    index('person_quotes_person').on(
      table.personId,
      table.issueId,
      table.checkedAt.desc().nullsFirst(),
    ),
    index('person_quotes_roll_call')
      .on(table.rollCallId, table.personId)
      .where(sql`roll_call_id is not null`),
  ],
);

export type PersonQuoteRow = typeof personQuotes.$inferSelect;
export type NewPersonQuoteRow = typeof personQuotes.$inferInsert;

/** A claimed profile owner's reply on one topic of their record (T-person_replies). */
export const personReplies = pgTable(
  'person_replies',
  {
    id: uuid('id').primaryKey(),
    personId: uuid('person_id').notNull(),
    issueId: text('issue_id').notNull(),
    authorId: uuid('author_id').notNull(),
    body: text('body').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'person_replies_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'person_replies_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'person_replies_author_id_fkey',
      columns: [table.authorId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('person_replies_person_issue_key').on(table.personId, table.issueId),
    index('person_replies_author').on(table.authorId),
  ],
);

export type PersonReplyRow = typeof personReplies.$inferSelect;
export type NewPersonReplyRow = typeof personReplies.$inferInsert;
/** The per-scope rules: whether lists and directions may show (T-record_scope_rules). */
export const recordScopeRules = pgTable(
  'record_scope_rules',
  {
    scope: text('scope').primaryKey(),
    lists: text('lists').notNull().default('on'),
    directions: text('directions').notNull().default('off'),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_scope_rules_updated_by_fkey',
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('record_scope_rules_scope_check', sql`scope ~ '^(US|[A-Z]{2})$'`),
    check('record_scope_rules_lists_check', sql`lists in ('on', 'off')`),
    check('record_scope_rules_directions_check', sql`directions in ('on', 'off')`),
    check('record_scope_rules_order_check', sql`directions = 'off' or lists = 'on'`),
  ],
);

export type RecordScopeRuleRow = typeof recordScopeRules.$inferSelect;
export type NewRecordScopeRuleRow = typeof recordScopeRules.$inferInsert;
/** A member of a body in the window, with the completeness check (T-record_body_members). */
export const recordBodyMembers = pgTable(
  'record_body_members',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    bodyId: uuid('body_id').notNull(),
    personId: uuid('person_id').notNull(),
    officeId: uuid('office_id'),
    firstDay: date('first_day', { mode: 'string' }).notNull(),
    lastDay: date('last_day', { mode: 'string' }),
    isCurrent: boolean('is_current').notNull(),
    rollCallsInService: integer('roll_calls_in_service').notNull(),
    rollCallsLinked: integer('roll_calls_linked').notNull(),
    complete: boolean('complete').notNull(),
    votesCast: integer('votes_cast').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_body_members_body_id_fkey',
      columns: [table.bodyId],
      foreignColumns: [recordBodies.id],
    }),
    foreignKey({
      name: 'record_body_members_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'record_body_members_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    unique('record_body_members_source_key_key').on(table.sourceKey),
    unique('record_body_members_body_person_key').on(table.bodyId, table.personId),
    check('record_body_members_days_check', sql`last_day is null or first_day <= last_day`),
    check('record_body_members_current_check', sql`is_current = (last_day is null)`),
    check(
      'record_body_members_counts_check',
      sql`roll_calls_linked between 0 and roll_calls_in_service and votes_cast between 0 and roll_calls_linked`,
    ),
    check(
      'record_body_members_complete_check',
      sql`complete = (roll_calls_linked * 20 >= roll_calls_in_service * 19)`,
    ),
    index('record_body_members_person').on(table.personId),
  ],
);

export type RecordBodyMemberRow = typeof recordBodyMembers.$inferSelect;
export type NewRecordBodyMemberRow = typeof recordBodyMembers.$inferInsert;

/** One receipt of a claim, pointing by foreign key at the record it rests on (T-position_claim_evidence). */
export const positionClaimEvidence = pgTable(
  'position_claim_evidence',
  {
    claimId: uuid('claim_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    type: text('type').notNull(),
    rollCallId: uuid('roll_call_id'),
    personId: uuid('person_id'),
    measureId: uuid('measure_id'),
    measureLabelId: uuid('measure_label_id'),
    moneyReceiptId: uuid('money_receipt_id'),
    personQuoteId: uuid('person_quote_id'),
    vote: text('vote'),
    yesMeans: text('yes_means'),
    counted: boolean('counted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'position_claim_evidence_pkey', columns: [table.claimId, table.ordinal] }),
    foreignKey({
      name: 'position_claim_evidence_claim_id_fkey',
      columns: [table.claimId],
      foreignColumns: [positionClaims.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'position_claim_evidence_roll_call_id_fkey',
      columns: [table.rollCallId],
      foreignColumns: [rollCalls.id],
    }),
    foreignKey({
      name: 'position_claim_evidence_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }),
    foreignKey({
      name: 'position_claim_evidence_measure_label_id_fkey',
      columns: [table.measureLabelId],
      foreignColumns: [measureLabels.id],
    }),
    foreignKey({
      name: 'position_claim_evidence_money_receipt_id_fkey',
      columns: [table.moneyReceiptId],
      foreignColumns: [moneyReceipts.id],
    }),
    foreignKey({
      name: 'position_claim_evidence_person_quote_id_fkey',
      columns: [table.personQuoteId],
      foreignColumns: [personQuotes.id],
    }),
    foreignKey({
      name: 'position_claim_evidence_member_vote_fkey',
      columns: [table.rollCallId, table.personId],
      foreignColumns: [memberVotes.rollCallId, memberVotes.personId],
    }),
    check(
      'position_claim_evidence_type_check',
      sql`type in ('roll_call', 'measure', 'money', 'quote')`,
    ),
    check(
      'position_claim_evidence_shape_check',
      sql`(type = 'roll_call' and roll_call_id is not null and person_id is not null and measure_label_id is not null
      and vote is not null and measure_id is null and money_receipt_id is null and person_quote_id is null)
    or (type = 'measure' and measure_id is not null and measure_label_id is not null and roll_call_id is null
      and person_id is null and vote is null and money_receipt_id is null and person_quote_id is null)
    or (type = 'money' and money_receipt_id is not null and roll_call_id is null and person_id is null
      and measure_id is null and measure_label_id is null and person_quote_id is null and vote is null
      and yes_means is null and not counted)
    or (type = 'quote' and person_quote_id is not null and roll_call_id is null and person_id is null
      and measure_id is null and measure_label_id is null and money_receipt_id is null and vote is null
      and yes_means is null and not counted)`,
    ),
    check(
      'position_claim_evidence_vote_check',
      sql`vote in (
    'yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting')`,
    ),
    check('position_claim_evidence_yes_means_check', sql`yes_means in ('advances', 'reverses')`),
    check(
      'position_claim_evidence_counted_check',
      sql`not counted
    or (yes_means is not null and (type = 'measure' or vote in ('yes', 'no')))`,
    ),
    check(
      'position_claim_evidence_absence_check',
      sql`counted or type <> 'roll_call' or vote in ('present', 'abstain', 'absent', 'excused', 'not_voting')`,
    ),
    index('position_claim_evidence_roll_call')
      .on(table.rollCallId)
      .where(sql`roll_call_id is not null`),
    index('position_claim_evidence_label')
      .on(table.measureLabelId)
      .where(sql`measure_label_id is not null`),
    index('position_claim_evidence_money')
      .on(table.moneyReceiptId)
      .where(sql`money_receipt_id is not null`),
    index('position_claim_evidence_quote')
      .on(table.personQuoteId)
      .where(sql`person_quote_id is not null`),
  ],
);

export type PositionClaimEvidenceRow = typeof positionClaimEvidence.$inferSelect;
export type NewPositionClaimEvidenceRow = typeof positionClaimEvidence.$inferInsert;

/**
 * An official document about an officeholder or a filed candidate (T-person_documents): a
 * financial disclosure filing's link, or an ethics document's link with its grounded quote. No
 * column holds an amount, an asset, a transaction or a family member's name.
 */
export const personDocuments = pgTable(
  'person_documents',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    scope: text('scope').notNull(),
    family: text('family').notNull(),
    kind: text('kind').notNull(),
    publisher: text('publisher').notNull(),
    title: text('title').notNull(),
    quote: text('quote'),
    reportYear: integer('report_year'),
    filedOn: date('filed_on', { mode: 'string' }),
    publishedOn: date('published_on', { mode: 'string' }),
    disposition: text('disposition'),
    filingTypeCode: text('filing_type_code'),
    documentUrl: text('document_url').notNull(),
    sourceUrl: text('source_url').notNull(),
    matchBasis: text('match_basis').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'person_documents_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    unique('person_documents_source_key_key').on(table.sourceKey),
    check(
      'person_documents_source_key_check',
      sql`source_key ~ '^doc:[a-z0-9-]+:[A-Za-z0-9._-]{1,120}$'`,
    ),
    check('person_documents_family_check', sql`family in ('financial_disclosure', 'ethics')`),
    check(
      'person_documents_kind_check',
      sql`(family = 'financial_disclosure' and kind in ('annual_report', 'periodic_transaction_report', 'candidate_report',
        'new_member_report', 'termination_report', 'amendment', 'extension', 'statement_of_economic_interest'))
      or (family = 'ethics' and kind in ('committee_report', 'committee_statement', 'conduct_referral', 'public_letter',
        'state_final_order'))`,
    ),
    check(
      'person_documents_quote_check',
      sql`(family = 'ethics' and quote is not null and char_length(quote) between 20 and 600)
      or (family = 'financial_disclosure' and quote is null)`,
    ),
    check(
      'person_documents_disposition_check',
      sql`disposition is null or kind = 'state_final_order'`,
    ),
    check(
      'person_documents_urls_check',
      sql`document_url ~ '^https://' and source_url ~ '^https://'`,
    ),
    check('person_documents_scope_check', sql`scope = 'US' or scope ~ '^[A-Z]{2}$'`),
    check(
      'person_documents_basis_check',
      sql`match_basis in ('state_district_name', 'filing_name', 'title_name', 'reviewed_alias')`,
    ),
    index('person_documents_person').on(
      table.personId,
      table.family,
      sql`coalesce(published_on, filed_on) desc`,
    ),
  ],
);

export type PersonDocumentRow = typeof personDocuments.$inferSelect;
export type NewPersonDocumentRow = typeof personDocuments.$inferInsert;

/** One sentence of a position summary and the record keys (L-record-keys) it cites. */
export type PositionSummarySentence = { text: string; cites: string[] };

/**
 * A model-written summary of a person's record on one issue, every sentence citing the person's
 * record items (T-position_summaries, D-943). Replaced by each records bundle; the row follows the
 * person (on delete cascade).
 */
export const positionSummaries = pgTable(
  'position_summaries',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    issueId: text('issue_id').notNull(),
    inputHash: text('input_hash').notNull(),
    tier: smallint('tier').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true, mode: 'date' }).notNull(),
    sentences: jsonb('sentences').$type<PositionSummarySentence[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'position_summaries_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'position_summaries_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    unique('position_summaries_source_key_key').on(table.sourceKey),
    unique('position_summaries_pair_key').on(table.personId, table.issueId),
    check('position_summaries_tier_check', sql`tier between 1 and 4`),
    check('position_summaries_hash_check', sql`input_hash ~ '^[0-9a-f]{64}$'`),
    check(
      'position_summaries_sentences_check',
      sql`jsonb_typeof(sentences) = 'array' and jsonb_array_length(sentences) between 1 and 4`,
    ),
  ],
);

export type PositionSummaryRow = typeof positionSummaries.$inferSelect;
export type NewPositionSummaryRow = typeof positionSummaries.$inferInsert;
