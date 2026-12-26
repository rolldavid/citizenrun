import { sql } from 'drizzle-orm';
import {
  bigint,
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
  uuid,
} from 'drizzle-orm/pg-core';
import { elections, offices } from './civic.ts';
import { people } from './people.ts';
import { issues, officeTypes } from './reference.ts';

// The funding tables (T-entity_groups to T-issue_money_lists, T-state_lobbying_rows, T-donor_categories,
// T-money_category_breakdowns, T-money_win_benchmarks, T-money_spending_lines,
// T-money_spending_payees, T-money_reports and T-money_seat_cycles). Not re-exported by schema/index.ts:
// they are reached only through the records entry (CTL-109). Every table is loaded from a `money`
// bundle; ids are civicId(table, source_key), except the composite-key `donor_entity_names` and
// `money_filings`, keyed by the file number.

/** A parent group of committees, built from the committees' own records (T-entity_groups). */
export const entityGroups = pgTable(
  'entity_groups',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    name: text('name').notNull(),
    reviewedOn: date('reviewed_on', { mode: 'string' }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('entity_groups_source_key_key').on(table.sourceKey),
    check('entity_groups_source_key_check', sql`source_key ~ '^group:[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

export type EntityGroupRow = typeof entityGroups.$inferSelect;
export type NewEntityGroupRow = typeof entityGroups.$inferInsert;

/** A named committee, organisation or reviewed state donor (T-donor_entities). */
export const donorEntities = pgTable(
  'donor_entities',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    entityType: text('entity_type').notNull(),
    scope: text('scope').notNull(),
    fecCommitteeId: text('fec_committee_id'),
    nameAsFiled: text('name_as_filed').notNull(),
    displayName: text('display_name'),
    displayNameOn: date('display_name_on', { mode: 'string' }),
    fecCommitteeType: text('fec_committee_type'),
    fecDesignation: text('fec_designation'),
    fecOrgType: text('fec_org_type'),
    connectedOrgName: text('connected_org_name'),
    connectedOrgSource: text('connected_org_source'),
    connectedOrgRelationship: text('connected_org_relationship'),
    isLobbyistRegistrant: boolean('is_lobbyist_registrant'),
    isConduit: boolean('is_conduit'),
    conduitBasis: text('conduit_basis').array(),
    isPlatform: boolean('is_platform'),
    platformBasis: text('platform_basis'),
    isMajor: boolean('is_major'),
    majorChannel: text('major_channel'),
    majorCycle: integer('major_cycle'),
    majorAmountCents: bigint('major_amount_cents', { mode: 'number' }),
    groupId: uuid('group_id'),
    ldaRegistrantIds: text('lda_registrant_ids').array(),
    ldaRegistrantName: text('lda_registrant_name'),
    ldaIssueCodes: text('lda_issue_codes').array(),
    reviewedOn: date('reviewed_on', { mode: 'string' }),
    fieldMeta: jsonb('field_meta').notNull().default({}),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'donor_entities_group_id_fkey',
      columns: [table.groupId],
      foreignColumns: [entityGroups.id],
    }),
    unique('donor_entities_source_key_key').on(table.sourceKey),
    unique('donor_entities_fec_committee_id_key').on(table.fecCommitteeId),
    check(
      'donor_entities_entity_type_check',
      sql`entity_type in ('fec_committee', 'organisation', 'state_donor')`,
    ),
    check(
      'donor_entities_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'donor_entities_key_form_check',
      sql`(entity_type = 'fec_committee' and scope = 'federal' and fec_committee_id is not null
        and source_key = 'fec:' || fec_committee_id)
    or (entity_type = 'organisation' and scope = 'federal' and fec_committee_id is null
        and source_key ~ '^org:[a-z0-9]+(-[a-z0-9]+)*$')
    or (entity_type = 'state_donor' and scope <> 'federal' and fec_committee_id is null
        and source_key ~ ('^state:' || scope || ':[a-z0-9]+(-[a-z0-9]+)*$'))`,
    ),
    check('donor_entities_fec_committee_id_check', sql`fec_committee_id ~ '^C[0-9]{8}$'`),
    check(
      'donor_entities_fec_fields_check',
      sql`(entity_type = 'fec_committee'
      and fec_committee_type is not null and fec_designation is not null
      and is_lobbyist_registrant is not null and is_lobbyist_registrant = (fec_designation = 'B')
      and is_conduit is not null and is_platform is not null and is_major is not null)
    or (entity_type <> 'fec_committee'
      and fec_committee_type is null and fec_designation is null and fec_org_type is null
      and is_lobbyist_registrant is null and is_conduit is null and is_platform is null and is_major is null)`,
    ),
    check(
      'donor_entities_fec_committee_type_check',
      sql`fec_committee_type in ('C', 'D', 'E', 'H', 'I', 'N', 'O', 'P', 'Q', 'S', 'U', 'V', 'W', 'X', 'Y', 'Z')`,
    ),
    check(
      'donor_entities_fec_designation_check',
      sql`fec_designation in ('A', 'B', 'D', 'J', 'P', 'U')`,
    ),
    check('donor_entities_fec_org_type_check', sql`fec_org_type in ('C', 'L', 'M', 'T', 'V', 'W')`),
    check(
      'donor_entities_connected_org_check',
      sql`(connected_org_name is null) = (connected_org_source is null)`,
    ),
    check(
      'donor_entities_connected_org_source_check',
      sql`connected_org_source in ('bulk_cm', 'form1', 'api')`,
    ),
    check(
      'donor_entities_connected_org_relationship_check',
      sql`connected_org_relationship in (
    'connected_organization', 'affiliated_committee', 'joint_fundraising_representative', 'leadership_pac_sponsor')`,
    ),
    check(
      'donor_entities_conduit_check',
      sql`(is_conduit is true) = (conduit_basis is not null)
    and (conduit_basis is null or (cardinality(conduit_basis) > 0
      and conduit_basis <@ array['recipient_15e', 'conduit_24t_24i', 'bulk_earmark_text', 'line23_gap']::text[]))`,
    ),
    check(
      'donor_entities_platform_check',
      sql`(is_platform is true) = (platform_basis is not null)
    and (platform_basis is null or platform_basis in ('recipient_count', 'own_words'))`,
    ),
    check(
      'donor_entities_platform_not_conduit_lobby_check',
      sql`is_platform is not true or is_major is false`,
    ),
    check(
      'donor_entities_major_check',
      sql`(is_major is true and major_channel is not null and major_channel in ('direct', 'independent', 'earmarked')
      and major_cycle is not null and major_amount_cents is not null)
    or (is_major is not true and major_channel is null and major_cycle is null and major_amount_cents is null)`,
    ),
    check(
      'donor_entities_major_kind_check',
      sql`is_major is not true or (fec_committee_type not in ('H', 'S', 'P', 'X', 'Y', 'Z')
      and fec_designation not in ('P', 'A', 'D'))`,
    ),
    check(
      'donor_entities_major_cycle_check',
      sql`major_cycle between 1976 and 2100 and major_cycle % 2 = 0`,
    ),
    check(
      'donor_entities_display_name_check',
      sql`(display_name is null) = (display_name_on is null)`,
    ),
    check(
      'donor_entities_lda_check',
      sql`(lda_registrant_ids is null and lda_registrant_name is null and lda_issue_codes is null)
    or (lda_registrant_ids is not null and lda_registrant_name is not null)`,
    ),
    index('donor_entities_group')
      .on(table.groupId)
      .where(sql`group_id is not null`),
    index('donor_entities_major')
      .on(table.fecCommitteeId)
      .where(sql`is_major and retired_at is null`),
    index('donor_entities_platform')
      .on(table.id)
      .where(sql`is_platform`),
    index('donor_entities_scope')
      .on(table.scope, table.entityType)
      .where(sql`retired_at is null`),
  ],
);

export type DonorEntityRow = typeof donorEntities.$inferSelect;
export type NewDonorEntityRow = typeof donorEntities.$inferInsert;

/** Every filed spelling of a committee, organisation or state donor (T-donor_entity_names). */
export const donorEntityNames = pgTable(
  'donor_entity_names',
  {
    entityId: uuid('entity_id').notNull(),
    spelling: text('spelling').notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'donor_entity_names_pkey', columns: [table.entityId, table.spelling] }),
    foreignKey({
      name: 'donor_entity_names_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }).onDelete('cascade'),
    check(
      'donor_entity_names_source_check',
      sql`source in ('fec_master', 'fec_form3l', 'state_filed')`,
    ),
    index('donor_entity_names_spelling').on(sql`upper(spelling)`),
  ],
);

export type DonorEntityNameRow = typeof donorEntityNames.$inferSelect;
export type NewDonorEntityNameRow = typeof donorEntityNames.$inferInsert;

/** The group facts of a committee page: transfers, connections, funders, own words (T-entity_links). */
export const entityLinks = pgTable(
  'entity_links',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    linkType: text('link_type').notNull(),
    fromEntityId: uuid('from_entity_id').notNull(),
    toEntityId: uuid('to_entity_id'),
    toCommitteeId: text('to_committee_id'),
    toName: text('to_name'),
    cycle: integer('cycle'),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    shareBp: integer('share_bp'),
    quote: text('quote'),
    quoteUrl: text('quote_url'),
    quoteReadOn: date('quote_read_on', { mode: 'string' }),
    savedCopySha256: text('saved_copy_sha256'),
    sourceUrl: text('source_url').notNull(),
    reviewedOn: date('reviewed_on', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'entity_links_from_entity_id_fkey',
      columns: [table.fromEntityId],
      foreignColumns: [donorEntities.id],
    }),
    foreignKey({
      name: 'entity_links_to_entity_id_fkey',
      columns: [table.toEntityId],
      foreignColumns: [donorEntities.id],
    }),
    unique('entity_links_source_key_key').on(table.sourceKey),
    check(
      'entity_links_link_type_check',
      sql`link_type in (
    'affiliated_transfer', 'connected_org', 'own_words', 'funded_by', 'transfer_to')`,
    ),
    check(
      'entity_links_to_check',
      sql`(to_entity_id is not null and to_committee_id is null and to_name is null)
    or (link_type = 'transfer_to' and to_entity_id is null and to_committee_id is not null and to_name is not null)`,
    ),
    check('entity_links_not_self_check', sql`to_entity_id is distinct from from_entity_id`),
    check('entity_links_to_committee_id_check', sql`to_committee_id ~ '^C[0-9]{8}$'`),
    check('entity_links_cycle_check', sql`cycle between 1976 and 2100 and cycle % 2 = 0`),
    check('entity_links_share_bp_check', sql`share_bp between 0 and 10000`),
    check('entity_links_amount_cents_check', sql`amount_cents > 0`),
    check(
      'entity_links_shape_check',
      sql`(link_type = 'own_words' and quote is not null and quote_url is not null and quote_read_on is not null
      and saved_copy_sha256 is not null and amount_cents is null and share_bp is null)
    or (link_type = 'funded_by' and cycle is not null and amount_cents is not null and share_bp is not null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'transfer_to' and cycle is not null and amount_cents is not null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'affiliated_transfer' and cycle is not null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'connected_org' and cycle is null and amount_cents is null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)`,
    ),
    check('entity_links_saved_copy_sha256_check', sql`saved_copy_sha256 ~ '^[0-9a-f]{64}$'`),
    check('entity_links_quote_url_check', sql`quote_url like 'https://%'`),
    check('entity_links_source_url_check', sql`source_url like 'https://%'`),
    index('entity_links_from').on(table.fromEntityId, table.linkType),
    index('entity_links_to')
      .on(table.toEntityId)
      .where(sql`to_entity_id is not null`),
  ],
);

export type EntityLinkRow = typeof entityLinks.$inferSelect;
export type NewEntityLinkRow = typeof entityLinks.$inferInsert;

/** One row per money scope: its periods, through-dates and window rule (T-money_scopes). */
export const moneyScopes = pgTable(
  'money_scopes',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    topicLinesLive: boolean('topic_lines_live').notNull(),
    topicsMatchedOn: date('topics_matched_on', { mode: 'string' }),
    cycles: integer('cycles').array().notNull(),
    currentCycle: integer('current_cycle').notNull(),
    through: date('through', { mode: 'string' }),
    periods: jsonb('periods').notNull(),
    windowRule: text('window_rule').notNull(),
    ruleM: jsonb('rule_m'),
    officialHosts: text('official_hosts').array(),
    totalsAsFiled: boolean('totals_as_filed').notNull().default(false),
    stateSiteUrl: text('state_site_url'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    /** Per cycle and giver kind, the scope's rules, model, review, filed-code and not-classified shares (D-946); null before it. */
    categorySplit: jsonb('category_split'),
    /** The page of the law behind the scope's itemisation thresholds; null before it (D-1117). */
    itemisationRuleUrl: text('itemisation_rule_url'),
    /** The newest day the source itself changed one of the files read; null when it does not say. */
    sourceChangedOn: date('source_changed_on', { mode: 'string' }),
  },
  (table) => [
    unique('money_scopes_source_key_key').on(table.sourceKey),
    unique('money_scopes_scope_key').on(table.scope),
    check(
      'money_scopes_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check('money_scopes_key_check', sql`source_key = scope`),
    check(
      'money_scopes_window_rule_check',
      sql`window_rule in (
    'fec_period', 'latest_campaign', 'two_year_dated', 'election_cycle_by_chamber')`,
    ),
    check(
      'money_scopes_federal_check',
      sql`(scope = 'federal' and window_rule = 'fec_period' and rule_m is not null and topics_matched_on is null)
    or (scope <> 'federal' and window_rule <> 'fec_period' and rule_m is null)`,
    ),
    check(
      'money_scopes_state_fields_check',
      sql`(scope = 'federal' and official_hosts is null and totals_as_filed is false and state_site_url is null)
    or (scope <> 'federal' and official_hosts is not null and cardinality(official_hosts) >= 1
        and state_site_url is not null)`,
    ),
    check('money_scopes_state_site_url_check', sql`state_site_url like 'https://%'`),
    check('money_scopes_itemisation_rule_url_check', sql`itemisation_rule_url like 'https://%'`),
    check(
      'money_scopes_state_topics_check',
      sql`scope = 'federal' or topic_lines_live is false or topics_matched_on is not null`,
    ),
    check(
      'money_scopes_cycles_check',
      sql`cardinality(cycles) > 0 and current_cycle = any (cycles)`,
    ),
  ],
);

export type MoneyScopeRow = typeof moneyScopes.$inferSelect;
export type NewMoneyScopeRow = typeof moneyScopes.$inferInsert;

/** One row per committee and period: its own totals, statuses and the filings read (T-money_filers). */
export const moneyFilers = pgTable(
  'money_filers',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    entityId: uuid('entity_id').notNull(),
    cycle: integer('cycle').notNull(),
    line23SummaryCents: bigint('line23_summary_cents', { mode: 'number' }),
    line23SummaryThrough: date('line23_summary_through', { mode: 'string' }),
    line23ItemisedCents: bigint('line23_itemised_cents', { mode: 'number' }),
    itemisedFrom: text('itemised_from'),
    itemisedThrough: date('itemised_through', { mode: 'string' }),
    line23Status: text('line23_status').notNull(),
    ieSummaryCents: bigint('ie_summary_cents', { mode: 'number' }),
    ieSummaryThrough: date('ie_summary_through', { mode: 'string' }),
    ieItemisedCents: bigint('ie_itemised_cents', { mode: 'number' }),
    iePeriodicThrough: date('ie_periodic_through', { mode: 'string' }),
    ieNoticeCents: bigint('ie_notice_cents', { mode: 'number' }),
    ieCandidateCount: integer('ie_candidate_count'),
    spendStatus: text('spend_status'),
    refundsReportedCents: bigint('refunds_reported_cents', { mode: 'number' }),
    receiptsCents: bigint('receipts_cents', { mode: 'number' }),
    receiptsIndividualsCents: bigint('receipts_individuals_cents', { mode: 'number' }),
    receiptsOrgsCents: bigint('receipts_orgs_cents', { mode: 'number' }),
    receiptsIndividualContributors: integer('receipts_individual_contributors'),
    toleranceBp: integer('tolerance_bp'),
    rawFilings: jsonb('raw_filings'),
    fileNumbers: bigint('file_numbers', { mode: 'number' }).array().notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_filers_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    unique('money_filers_source_key_key').on(table.sourceKey),
    unique('money_filers_entity_cycle_key').on(table.entityId, table.cycle),
    check('money_filers_cycle_check', sql`cycle between 1976 and 2100 and cycle % 2 = 0`),
    check(
      'money_filers_line23_status_check',
      sql`line23_status in (
    'reconciled', 'complete', 'lagging', 'over_itemised', 'no_report', 'not_yet_due', 'unreconciled')`,
    ),
    check(
      'money_filers_spend_status_check',
      sql`spend_status in (
    'reconciled', 'complete', 'over_itemised', 'no_report', 'not_yet_due', 'unreconciled', 'held', 'partial')`,
    ),
    check('money_filers_itemised_from_check', sql`itemised_from in ('bulk', 'raw')`),
    check(
      'money_filers_status_source_check',
      sql`(line23_status in ('reconciled', 'unreconciled') and itemised_from is not distinct from 'raw'
      and raw_filings is not null)
    or (line23_status in ('complete', 'lagging', 'over_itemised') and itemised_from is not distinct from 'bulk')
    or (line23_status in ('no_report', 'not_yet_due'))`,
    ),
    check(
      'money_filers_receipts_mix_check',
      sql`(receipts_individuals_cents is null or receipts_individual_contributors is not null)
    and (receipts_individual_contributors is null or receipts_individual_contributors >= 5)`,
    ),
    check('money_filers_tolerance_bp_check', sql`tolerance_bp between 1 and 1000`),
    check(
      'money_filers_notice_check',
      sql`(ie_notice_cents is null) or (ie_periodic_through is not null)`,
    ),
    check(
      'money_filers_amounts_check',
      sql`coalesce(line23_itemised_cents, 0) >= 0 and coalesce(ie_itemised_cents, 0) >= 0
    and coalesce(ie_notice_cents, 0) >= 0 and coalesce(receipts_cents, 0) >= 0
    and coalesce(ie_candidate_count, 0) >= 0`,
    ),
    index('money_filers_status').on(table.cycle, table.line23Status),
    index('money_filers_spend_status')
      .on(table.cycle, table.spendStatus)
      .where(sql`spend_status is not null`),
  ],
);

export type MoneyFilerRow = typeof moneyFilers.$inferSelect;
export type NewMoneyFilerRow = typeof moneyFilers.$inferInsert;

/** One row per FEC filing a money row or a filer cites, keyed by its file number (T-money_filings). */
export const moneyFilings = pgTable(
  'money_filings',
  {
    fileNumber: bigint('file_number', { mode: 'number' }).primaryKey(),
    filerCommitteeId: text('filer_committee_id').notNull(),
    form: text('form').notNull(),
    reportCode: text('report_code'),
    reportName: text('report_name'),
    coverageFrom: date('coverage_from', { mode: 'string' }),
    coverageThrough: date('coverage_through', { mode: 'string' }),
    amends: bigint('amends', { mode: 'number' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('money_filings_file_number_check', sql`file_number between 1 and 99999999`),
    check('money_filings_filer_committee_id_check', sql`filer_committee_id ~ '^C[0-9]{8}$'`),
    check('money_filings_form_check', sql`form ~ '^F[0-9][0-9A-Z]{0,4}$'`),
    check('money_filings_report_code_check', sql`report_code ~ '^[0-9A-Z]{1,4}$'`),
    check('money_filings_report_name_check', sql`(report_code is null) = (report_name is null)`),
    check(
      'money_filings_coverage_check',
      sql`coverage_from is null or coverage_through is null or coverage_from <= coverage_through`,
    ),
    check(
      'money_filings_amends_check',
      sql`amends is null or (amends > 0 and amends <> file_number)`,
    ),
    index('money_filings_filer').on(
      table.filerCommitteeId,
      table.coverageThrough.desc().nullsFirst(),
    ),
  ],
);

export type MoneyFilingRow = typeof moneyFilings.$inferSelect;
export type NewMoneyFilingRow = typeof moneyFilings.$inferInsert;

/** Which filers are a person's, per period (T-finance_filer_links). */
export const financeFilerLinks = pgTable(
  'finance_filer_links',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    filerKind: text('filer_kind').notNull(),
    fecCandidateId: text('fec_candidate_id'),
    fecCommitteeId: text('fec_committee_id'),
    stateFilerId: text('state_filer_id'),
    committeeName: text('committee_name'),
    fecCommitteeType: text('fec_committee_type'),
    fecDesignation: text('fec_designation'),
    linkKind: text('link_kind'),
    campaignGroup: text('campaign_group'),
    method: text('method').notNull(),
    reviewedOn: date('reviewed_on', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'finance_filer_links_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    unique('finance_filer_links_source_key_key').on(table.sourceKey),
    check(
      'finance_filer_links_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'finance_filer_links_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)`,
    ),
    check(
      'finance_filer_links_filer_kind_check',
      sql`filer_kind in ('fec_candidate', 'fec_committee', 'state_filer')`,
    ),
    check(
      'finance_filer_links_shape_check',
      sql`(filer_kind = 'fec_candidate' and scope = 'federal' and fec_candidate_id is not null
      and fec_committee_id is null and state_filer_id is null and committee_name is null
      and fec_committee_type is null and fec_designation is null and link_kind is null and campaign_group is null)
    or (filer_kind = 'fec_committee' and scope = 'federal' and fec_candidate_id is not null
      and fec_committee_id is not null and state_filer_id is null and committee_name is not null
      and fec_committee_type is not null and fec_designation is not null and link_kind is not null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_candidate_id is null
      and fec_committee_id is null and state_filer_id is not null and committee_name is not null
      and fec_committee_type is null and fec_designation is null and link_kind is not distinct from 'campaign'
      and campaign_group is null)`,
    ),
    check(
      'finance_filer_links_fec_candidate_id_check',
      sql`fec_candidate_id ~ '^[HSP][0-9][A-Z0-9]{2}[0-9]{5}$'`,
    ),
    check('finance_filer_links_fec_committee_id_check', sql`fec_committee_id ~ '^C[0-9]{8}$'`),
    check(
      'finance_filer_links_state_filer_id_check',
      sql`state_filer_id ~ '^[A-Za-z0-9._:-]{1,64}$'`,
    ),
    check('finance_filer_links_designation_check', sql`fec_designation in ('P', 'A', 'D', 'J')`),
    check('finance_filer_links_no_party_check', sql`fec_committee_type not in ('X', 'Y', 'Z')`),
    check(
      'finance_filer_links_link_kind_check',
      sql`link_kind is null
    or (link_kind = 'campaign' and (fec_designation in ('P', 'A') or filer_kind = 'state_filer'))
    or (link_kind = 'leadership_pac' and fec_designation = 'D')
    or (link_kind = 'jfc' and fec_designation = 'J')`,
    ),
    check(
      'finance_filer_links_campaign_group_check',
      sql`campaign_group is null
    or (link_kind = 'campaign' and filer_kind = 'fec_committee'
        and campaign_group ~ '^(house|senate_[0-9]{4}|senate_later)$')`,
    ),
    check(
      'finance_filer_links_method_check',
      sql`method in (
    'congress_legislators', 'candidate_master_match', 'linked_committee_match', 'state_rule', 'name_match', 'admin',
    'auto_link')`,
    ),
    check(
      'finance_filer_links_name_match_check',
      sql`method <> 'name_match' or (filer_kind = 'state_filer' and scope = 'LA')`,
    ),
    check(
      'finance_filer_links_auto_link_check',
      sql`method <> 'auto_link' or (filer_kind = 'state_filer' and scope <> 'federal' and reviewed_on is null)`,
    ),
    check(
      'finance_filer_links_reviewed_check',
      sql`method not in ('candidate_master_match', 'linked_committee_match', 'state_rule', 'admin')
    or reviewed_on is not null`,
    ),
    index('finance_filer_links_person').on(table.personId, table.scope, table.cycle),
    index('finance_filer_links_committee')
      .on(table.fecCommitteeId, table.cycle)
      .where(sql`fec_committee_id is not null`),
    index('finance_filer_links_candidate')
      .on(table.fecCandidateId, table.cycle)
      .where(sql`filer_kind = 'fec_candidate'`),
    index('finance_filer_links_state_filer')
      .on(table.scope, table.stateFilerId, table.cycle)
      .where(sql`state_filer_id is not null`),
  ],
);

export type FinanceFilerLinkRow = typeof financeFilerLinks.$inferSelect;
export type NewFinanceFilerLinkRow = typeof financeFilerLinks.$inferInsert;

/** The Funding ledger: one row per giver, recipient, period and channel (T-money_receipts). */
export const moneyReceipts = pgTable(
  'money_receipts',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    channel: text('channel').notNull(),
    election: text('election'),
    electionYear: smallint('election_year'),
    position: text('position'),
    entityId: uuid('entity_id').notNull(),
    committeeId: text('committee_id'),
    recipientCommitteeId: text('recipient_committee_id'),
    candidateId: text('candidate_id'),
    stateFilerId: text('state_filer_id'),
    recipientKind: text('recipient_kind'),
    viaCommitteeId: text('via_committee_id'),
    viaCommitteeName: text('via_committee_name'),
    jfcOwnCents: bigint('jfc_own_cents', { mode: 'number' }),
    amountNetCents: bigint('amount_net_cents', { mode: 'number' }),
    grossCents: bigint('gross_cents', { mode: 'number' }),
    voidsCents: bigint('voids_cents', { mode: 'number' }),
    refundsCents: bigint('refunds_cents', { mode: 'number' }),
    refundSource: text('refund_source'),
    voidsUnloadedCents: bigint('voids_unloaded_cents', { mode: 'number' }),
    count: integer('count'),
    countKind: text('count_kind').notNull(),
    smallGroup: boolean('small_group').notNull(),
    builtFrom: text('built_from').notNull(),
    earmarkText: boolean('earmark_text').notNull(),
    noticeCents: bigint('notice_cents', { mode: 'number' }),
    noticesFrom: date('notices_from', { mode: 'string' }),
    maxSingleCents: bigint('max_single_cents', { mode: 'number' }),
    matchedByName: boolean('matched_by_name').notNull().default(false),
    through: date('through', { mode: 'string' }).notNull(),
    sourceFiles: bigint('source_files', { mode: 'number' }).array(),
    sourceUrl: text('source_url').notNull(),
    filerStatus: text('filer_status').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_receipts_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    unique('money_receipts_source_key_key').on(table.sourceKey),
    unique('money_receipts_row_key')
      .on(
        table.scope,
        table.cycle,
        table.recipientCommitteeId,
        table.candidateId,
        table.stateFilerId,
        table.entityId,
        table.channel,
        table.election,
        table.viaCommitteeId,
        table.position,
      )
      .nullsNotDistinct(),
    check(
      'money_receipts_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_receipts_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)`,
    ),
    check(
      'money_receipts_channel_check',
      sql`channel in (
    'direct', 'earmarked_through', 'ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec',
    'via_jfc', 'jfc_transfer', 'bundled_3l', 'state_direct', 'state_ie')`,
    ),
    check(
      'money_receipts_election_check',
      sql`election in (
    'primary', 'general', 'runoff', 'special', 'convention', 'other')`,
    ),
    check('money_receipts_position_check', sql`position in ('support', 'oppose')`),
    check(
      'money_receipts_channel_shape_check',
      sql`(channel in ('direct', 'earmarked_through', 'via_jfc', 'jfc_transfer', 'bundled_3l')
      and scope = 'federal' and committee_id is not null and recipient_committee_id is not null
      and recipient_kind is not null and candidate_id is null and state_filer_id is null
      and election is null and position is null)
    or (channel in ('ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec')
      and scope = 'federal' and committee_id is not null and candidate_id is not null
      and recipient_committee_id is null and recipient_kind is null and state_filer_id is null
      and election is not null and position is null)
    or (channel = 'state_direct' and scope <> 'federal' and committee_id is null and state_filer_id is not null
      and recipient_kind is not distinct from 'campaign' and recipient_committee_id is null and candidate_id is null
      and election is null and position is null)
    or (channel = 'state_ie' and scope <> 'federal' and committee_id is null and state_filer_id is not null
      and recipient_kind is null and recipient_committee_id is null and candidate_id is null
      and position is not null)`,
    ),
    check('money_receipts_committee_id_check', sql`committee_id ~ '^C[0-9]{8}$'`),
    check(
      'money_receipts_recipient_committee_id_check',
      sql`recipient_committee_id ~ '^C[0-9]{8}$'`,
    ),
    check(
      'money_receipts_candidate_id_check',
      sql`candidate_id ~ '^[HSP][0-9][A-Z0-9]{2}[0-9]{5}$'`,
    ),
    check(
      'money_receipts_recipient_kind_check',
      sql`recipient_kind in ('campaign', 'leadership_pac', 'jfc')`,
    ),
    check(
      'money_receipts_jfc_transfer_check',
      sql`channel <> 'jfc_transfer' or recipient_kind = 'campaign'`,
    ),
    check(
      'money_receipts_via_check',
      sql`(channel = 'via_jfc' and via_committee_id is not null and via_committee_id ~ '^C[0-9]{8}$'
      and via_committee_name is not null and jfc_own_cents is not null and jfc_own_cents > 0)
    or (channel <> 'via_jfc' and via_committee_id is null and via_committee_name is null and jfc_own_cents is null)`,
    ),
    check('money_receipts_count_kind_check', sql`count_kind in ('contributions', 'none')`),
    check(
      'money_receipts_count_check',
      sql`(count is not null) = (count_kind = 'contributions') and count >= 0`,
    ),
    check(
      'money_receipts_small_group_check',
      sql`(small_group and channel = 'earmarked_through'
      and amount_net_cents is null and gross_cents is null and voids_cents is null and refunds_cents is null
      and refund_source is null and voids_unloaded_cents is null and count is null and count_kind = 'none'
      and source_files is null)
    or (not small_group and amount_net_cents is not null and gross_cents is not null
      and voids_cents is not null and refunds_cents is not null
      and ((channel not in ('state_direct', 'state_ie') and source_files is not null and cardinality(source_files) > 0)
        or (channel in ('state_direct', 'state_ie') and source_files is null)))`,
    ),
    check(
      'money_receipts_individuals_count_check',
      sql`channel <> 'earmarked_through' or count is null or count >= 5`,
    ),
    check(
      'money_receipts_net_check',
      sql`small_group or amount_net_cents = gross_cents - voids_cents - refunds_cents`,
    ),
    check(
      'money_receipts_parts_check',
      sql`coalesce(gross_cents, 0) >= 0 and coalesce(voids_cents, 0) >= 0 and coalesce(refunds_cents, 0) >= 0
    and coalesce(voids_unloaded_cents, 0) >= 0`,
    ),
    check(
      'money_receipts_refund_source_check',
      sql`(refund_source is not null and refund_source in ('giver_line16', 'recipient_22z') and refunds_cents > 0)
    or (refund_source is null and coalesce(refunds_cents, 0) = 0)`,
    ),
    check(
      'money_receipts_built_from_check',
      sql`built_from in (
    'raw_filing', 'bulk_pas2', 'bulk_oth', 'ie_file', 'comm_cost_file', 'ec_file', 'raw_form3l', 'state_file')`,
    ),
    check(
      'money_receipts_source_rules_check',
      sql`(channel = 'earmarked_through' and built_from = 'raw_filing' and earmark_text)
    or (channel in ('direct', 'via_jfc') and built_from in ('raw_filing', 'bulk_pas2', 'bulk_oth') and not earmark_text)
    or (channel = 'jfc_transfer' and built_from = 'bulk_oth' and not earmark_text)
    or (channel in ('ie_support', 'ie_oppose') and built_from in ('bulk_pas2', 'ie_file', 'raw_filing') and not earmark_text)
    or (channel in ('comm_cost_support', 'comm_cost_oppose') and built_from in ('comm_cost_file', 'bulk_pas2')
        and not earmark_text)
    or (channel = 'ec' and built_from = 'ec_file' and not earmark_text)
    or (channel = 'bundled_3l' and built_from = 'raw_form3l' and not earmark_text)
    or (channel in ('state_direct', 'state_ie') and built_from = 'state_file' and not earmark_text)`,
    ),
    check(
      'money_receipts_notice_check',
      sql`((notice_cents is null) = (notices_from is null))
    and (notice_cents is null or (channel in ('ie_support', 'ie_oppose') and notice_cents >= 0))`,
    ),
    check('money_receipts_max_single_check', sql`max_single_cents between 0 and 5000000000`),
    check(
      'money_receipts_election_year_check',
      sql`(channel in ('ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec', 'state_ie'))
      = (election_year is not null)
    and (election_year is null or election_year between 1976 and 2100)`,
    ),
    check(
      'money_receipts_matched_by_name_check',
      sql`not matched_by_name or (scope = 'LA' and channel in ('state_direct', 'state_ie'))`,
    ),
    check(
      'money_receipts_filer_status_check',
      sql`filer_status in (
    'reconciled', 'complete', 'lagging', 'over_itemised', 'no_report', 'not_yet_due', 'partial')`,
    ),
    check('money_receipts_source_url_check', sql`source_url like 'https://%'`),
    index('money_receipts_recipient')
      .on(table.recipientCommitteeId, table.cycle, table.channel, table.committeeId)
      .where(sql`recipient_committee_id is not null`),
    index('money_receipts_candidate')
      .on(table.candidateId, table.cycle, table.channel, table.committeeId)
      .where(sql`candidate_id is not null`),
    index('money_receipts_state_filer')
      .on(table.scope, table.stateFilerId, table.cycle, table.channel)
      .where(sql`state_filer_id is not null`),
    index('money_receipts_entity').on(table.entityId, table.cycle, table.channel),
  ],
);

export type MoneyReceiptRow = typeof moneyReceipts.$inferSelect;
export type NewMoneyReceiptRow = typeof moneyReceipts.$inferInsert;

/** Per person, scope and period: role, window, totals and coverage (T-money_person_cycles). */
export const moneyPersonCycles = pgTable(
  'money_person_cycles',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    officeId: uuid('office_id'),
    electionId: uuid('election_id'),
    role: text('role').notNull(),
    seatClass: smallint('seat_class'),
    seatUpInCycle: boolean('seat_up_in_cycle'),
    nextElectionYear: integer('next_election_year'),
    windowFirstCycle: integer('window_first_cycle').notNull(),
    windowFrom: date('window_from', { mode: 'string' }),
    windowTo: date('window_to', { mode: 'string' }),
    linkedCommittees: jsonb('linked_committees').notNull(),
    candidateIds: text('candidate_ids').array().notNull(),
    candidateIdsChecked: boolean('candidate_ids_checked').notNull(),
    campaignReportFiled: boolean('campaign_report_filed').notNull(),
    electionsInCycle: smallint('elections_in_cycle'),
    totalReceiptsCents: bigint('total_receipts_cents', { mode: 'number' }),
    committeeMoneyCents: bigint('committee_money_cents', { mode: 'number' }),
    typeBreakdown: jsonb('type_breakdown'),
    lobbyistPacCents: bigint('lobbyist_pac_cents', { mode: 'number' }),
    individualItemisedCents: bigint('individual_itemised_cents', { mode: 'number' }),
    individualUnitemisedCents: bigint('individual_unitemised_cents', { mode: 'number' }),
    candidateContributionsCents: bigint('candidate_contributions_cents', { mode: 'number' }),
    candidateLoansCents: bigint('candidate_loans_cents', { mode: 'number' }),
    form3lLobbyistCount: integer('form3l_lobbyist_count'),
    form3lLobbyistCents: bigint('form3l_lobbyist_cents', { mode: 'number' }),
    platformTotals: jsonb('platform_totals').notNull().default([]),
    // D-944: the agency's own summary figure and whether the itemised receipts agree with it.
    secondSourceCents: bigint('second_source_cents', { mode: 'number' }),
    secondSourceUrl: text('second_source_url'),
    totalsAgreement: text('totals_agreement'),
    coverage: text('coverage').notNull(),
    through: date('through', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    // D-1117: the itemised gifts counted from individuals, set together and from five donors.
    giftDonorCount: integer('gift_donor_count'),
    giftCount: integer('gift_count'),
    giftCents: bigint('gift_cents', { mode: 'number' }),
    giftMedianCents: bigint('gift_median_cents', { mode: 'number' }),
    giftThrough: date('gift_through', { mode: 'string' }),
    /** Money from donors who gave $200 or less in total; never on a federal row (D-1117). */
    smallDonorCents: bigint('small_donor_cents', { mode: 'number' }),
    itemisationThresholdCents: bigint('itemisation_threshold_cents', { mode: 'number' }),
    // D-1110: why no report is on file, set exactly when coverage is `no_report`.
    noReportReason: text('no_report_reason'),
    noReportThresholdCents: bigint('no_report_threshold_cents', { mode: 'number' }),
    noReportUrl: text('no_report_url'),
    // The campaign's own spending less the money moved to its own other committees, loans paid back to
    // the candidate, and what it held and owed on one day, as filed: null is not given, zero is a filed
    // zero, and cash may be below zero.
    totalSpentCents: bigint('total_spent_cents', { mode: 'number' }),
    candidateLoansRepaidCents: bigint('candidate_loans_repaid_cents', { mode: 'number' }),
    cashOnHandCents: bigint('cash_on_hand_cents', { mode: 'number' }),
    debtsCents: bigint('debts_cents', { mode: 'number' }),
    balancesAsOf: date('balances_as_of', { mode: 'string' }),
    /** The first day the figures cover; `through` is the last. */
    coveredFrom: date('covered_from', { mode: 'string' }),
    // The named gifts by the giver's place, set together, from 100 gifts and from five donors behind
    // every part that holds money, the givers with no state on file being one (INV-75).
    placeBaseCents: bigint('place_base_cents', { mode: 'number' }),
    homeStateCents: bigint('home_state_cents', { mode: 'number' }),
    homeDistrictCents: bigint('home_district_cents', { mode: 'number' }),
    districtUnsureCents: bigint('district_unsure_cents', { mode: 'number' }),
    placeGiftCount: integer('place_gift_count'),
    placeMinDonors: integer('place_min_donors'),
  },
  (table) => [
    foreignKey({
      name: 'money_person_cycles_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'money_person_cycles_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'money_person_cycles_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }),
    unique('money_person_cycles_source_key_key').on(table.sourceKey),
    unique('money_person_cycles_person_key').on(table.personId, table.scope, table.cycle),
    check(
      'money_person_cycles_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_person_cycles_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)
    and window_first_cycle <= cycle`,
    ),
    check('money_person_cycles_role_check', sql`role in ('officeholder', 'candidate', 'both')`),
    check(
      'money_person_cycles_seat_check',
      sql`(seat_class is null and seat_up_in_cycle is null)
    or (seat_class is not null and seat_class between 1 and 3 and seat_up_in_cycle is not null
        and next_election_year is not null)`,
    ),
    check(
      'money_person_cycles_window_check',
      sql`(scope = 'federal' and window_from is null and window_to is null)
    or (scope <> 'federal' and window_from is not null and window_to is not null and window_from <= window_to)`,
    ),
    check(
      'money_person_cycles_coverage_check',
      sql`coverage in (
    'covered', 'no_committee_link', 'no_registration', 'race_pending', 'window_gap', 'not_covered', 'no_data_source',
    'no_report')`,
    ),
    check(
      'money_person_cycles_form3l_check',
      sql`(form3l_lobbyist_count is null and form3l_lobbyist_cents is null)
    or (form3l_lobbyist_count >= 5 and form3l_lobbyist_cents >= 0)`,
    ),
    check('money_person_cycles_elections_check', sql`elections_in_cycle between 1 and 4`),
    check(
      'money_person_cycles_candidate_ids_check',
      sql`candidate_ids <@ array[]::text[] or scope = 'federal'`,
    ),
    check(
      'money_person_cycles_own_check',
      sql`(candidate_contributions_cents is null or candidate_contributions_cents >= 0)
    and (candidate_loans_cents is null or candidate_loans_cents >= 0)`,
    ),
    check(
      'money_person_cycles_agreement_check',
      sql`(totals_agreement is null and second_source_cents is null and second_source_url is null)
    or (scope <> 'federal' and totals_agreement = 'no_second_source'
        and second_source_cents is null and second_source_url is null)
    or (scope <> 'federal' and totals_agreement is not null and totals_agreement in ('agrees', 'conflict')
        and second_source_cents is not null and second_source_url is not null
        and second_source_url like 'https://%')`,
    ),
    check(
      'money_person_cycles_gifts_check',
      sql`(gift_donor_count is null and gift_count is null and gift_cents is null
        and gift_median_cents is null and gift_through is null)
    or (gift_donor_count is not null and gift_count is not null and gift_cents is not null
        and gift_median_cents is not null and gift_through is not null
        and gift_donor_count >= 5 and gift_count >= gift_donor_count
        and gift_cents > 0 and gift_median_cents > 0)`,
    ),
    check(
      'money_person_cycles_small_donor_check',
      sql`small_donor_cents is null or (scope <> 'federal' and small_donor_cents >= 0)`,
    ),
    check('money_person_cycles_itemisation_check', sql`itemisation_threshold_cents >= 0`),
    check(
      'money_person_cycles_no_report_check',
      sql`(coverage <> 'no_report' and no_report_reason is null and no_report_threshold_cents is null
        and no_report_url is null)
    or (coverage = 'no_report' and no_report_reason is not null
        and no_report_reason in ('office_exempt', 'declared_under', 'none_listed', 'none_on_file')
        and no_report_url is not null and no_report_url like 'https://%'
        and (no_report_threshold_cents is null or no_report_threshold_cents > 0)
        and (no_report_reason not in ('declared_under', 'none_on_file') or no_report_threshold_cents is not null))`,
    ),
    check(
      'money_person_cycles_campaign_check',
      sql`total_spent_cents >= 0 and candidate_loans_repaid_cents >= 0 and debts_cents >= 0`,
    ),
    check(
      'money_person_cycles_balances_check',
      sql`(balances_as_of is null) = (cash_on_hand_cents is null and debts_cents is null)`,
    ),
    check(
      'money_person_cycles_place_check',
      sql`(num_nonnulls(place_base_cents, home_state_cents, home_district_cents, district_unsure_cents,
        place_gift_count, place_min_donors) = 0)
    or (num_nonnulls(place_base_cents, home_state_cents, place_gift_count, place_min_donors) = 4
        and num_nonnulls(home_district_cents, district_unsure_cents) in (0, 2)
        and place_base_cents > 0 and home_state_cents between 0 and place_base_cents
        and coalesce(home_district_cents, 0) >= 0 and coalesce(district_unsure_cents, 0) >= 0
        and coalesce(home_district_cents, 0) + coalesce(district_unsure_cents, 0) <= home_state_cents
        and place_gift_count >= 100 and place_min_donors >= 5 and place_gift_count >= place_min_donors)`,
    ),
    index('money_person_cycles_election')
      .on(table.electionId, table.cycle)
      .where(sql`election_id is not null`),
  ],
);

export type MoneyPersonCycleRow = typeof moneyPersonCycles.$inferSelect;
export type NewMoneyPersonCycleRow = typeof moneyPersonCycles.$inferInsert;

/** The comparison beside a figure: a median among campaigns, or a spender's totals (T-money_comparisons). */
export const moneyComparisons = pgTable(
  'money_comparisons',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    entityId: uuid('entity_id').notNull(),
    cycle: integer('cycle').notNull(),
    channel: text('channel').notNull(),
    campaignGroup: text('campaign_group').notNull(),
    campaignsCount: integer('campaigns_count'),
    medianCents: bigint('median_cents', { mode: 'number' }),
    officeholdersHouse: integer('officeholders_house'),
    officeholdersSenate: integer('officeholders_senate'),
    spenderTotalCents: bigint('spender_total_cents', { mode: 'number' }),
    spenderCandidateCount: integer('spender_candidate_count'),
    spenderThrough: date('spender_through', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_comparisons_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    unique('money_comparisons_source_key_key').on(table.sourceKey),
    unique('money_comparisons_row_key').on(
      table.entityId,
      table.cycle,
      table.channel,
      table.campaignGroup,
    ),
    check('money_comparisons_cycle_check', sql`cycle between 1976 and 2100 and cycle % 2 = 0`),
    check(
      'money_comparisons_channel_check',
      sql`channel in (
    'direct', 'earmarked_through', 'ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec',
    'via_jfc', 'jfc_transfer', 'bundled_3l')`,
    ),
    check(
      'money_comparisons_campaign_group_check',
      sql`campaign_group ~ '^(house|senate_[0-9]{4}|senate_later|all)$'`,
    ),
    check(
      'money_comparisons_shape_check',
      sql`(campaign_group <> 'all' and campaigns_count is not null and campaigns_count >= 0
      and officeholders_house is null and officeholders_senate is null
      and spender_total_cents is null and spender_candidate_count is null and spender_through is null)
    or (campaign_group = 'all' and campaigns_count is null and median_cents is null
      and officeholders_house is not null and officeholders_house >= 0
      and officeholders_senate is not null and officeholders_senate >= 0)`,
    ),
    check('money_comparisons_median_check', sql`median_cents is null or campaigns_count >= 10`),
    check(
      'money_comparisons_spender_check',
      sql`(spender_total_cents is null) = (spender_candidate_count is null)
    and (spender_total_cents is null or channel in ('ie_support', 'ie_oppose'))`,
    ),
  ],
);

export type MoneyComparisonRow = typeof moneyComparisons.$inferSelect;
export type NewMoneyComparisonRow = typeof moneyComparisons.$inferInsert;

/** A committee's place on an issue's list, by its name or its own published words (T-entity_topic_links). */
export const entityTopicLinks = pgTable(
  'entity_topic_links',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    entityId: uuid('entity_id').notNull(),
    issueId: text('issue_id').notNull(),
    basis: text('basis'),
    term: text('term'),
    quote: text('quote'),
    quoteUrl: text('quote_url'),
    quoteReadOn: date('quote_read_on', { mode: 'string' }),
    savedCopySha256: text('saved_copy_sha256'),
    connectedOrgName: text('connected_org_name'),
    connectedOrgSource: text('connected_org_source'),
    status: text('status').notNull(),
    method: text('method').notNull(),
    reviewedOn: date('reviewed_on', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'entity_topic_links_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    foreignKey({
      name: 'entity_topic_links_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    unique('entity_topic_links_source_key_key').on(table.sourceKey),
    unique('entity_topic_links_entity_issue_key').on(table.entityId, table.issueId),
    check(
      'entity_topic_links_basis_check',
      sql`basis in ('name', 'own_statement', 'connected_org_statement')`,
    ),
    check(
      'entity_topic_links_status_check',
      sql`status in ('queued', 'listed', 'rejected', 'withdrawn')`,
    ),
    check(
      'entity_topic_links_method_check',
      sql`method in ('term_scan', 'registration_queue', 'owner')`,
    ),
    check(
      'entity_topic_links_listed_check',
      sql`status <> 'listed' or (basis is not null and reviewed_on is not null)`,
    ),
    check(
      'entity_topic_links_basis_shape_check',
      sql`basis is null
    or (basis = 'name' and term is not null and quote is null and quote_url is null and quote_read_on is null
        and saved_copy_sha256 is null and connected_org_name is null and connected_org_source is null)
    or (basis = 'own_statement' and term is null and quote is not null and quote_url is not null
        and quote_read_on is not null and saved_copy_sha256 is not null
        and connected_org_name is null and connected_org_source is null)
    or (basis = 'connected_org_statement' and term is null and quote is not null and quote_url is not null
        and quote_read_on is not null and saved_copy_sha256 is not null
        and connected_org_name is not null and connected_org_source is not null)`,
    ),
    check(
      'entity_topic_links_connected_org_source_check',
      sql`connected_org_source in ('bulk_cm', 'form1', 'api')`,
    ),
    check('entity_topic_links_quote_url_check', sql`quote_url like 'https://%'`),
    check('entity_topic_links_saved_copy_sha256_check', sql`saved_copy_sha256 ~ '^[0-9a-f]{64}$'`),
    index('entity_topic_links_issue').on(table.issueId, table.status, table.entityId),
  ],
);

export type EntityTopicLinkRow = typeof entityTopicLinks.$inferSelect;
export type NewEntityTopicLinkRow = typeof entityTopicLinks.$inferInsert;

/** Each issue's money subject, scan terms, exclusions and queue counts (T-issue_money_lists). */
export const issueMoneyLists = pgTable(
  'issue_money_lists',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    issueId: text('issue_id').notNull(),
    subject: text('subject').notNull(),
    scanTerms: text('scan_terms').array().notNull(),
    exclusions: text('exclusions').array().notNull(),
    queuedCount: integer('queued_count').notNull(),
    listedCount: integer('listed_count').notNull(),
    rejectedCount: integer('rejected_count').notNull(),
    equalTreatment: jsonb('equal_treatment'),
    approvedOn: date('approved_on', { mode: 'string' }),
    rubricVersion: text('rubric_version').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'issue_money_lists_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    unique('issue_money_lists_source_key_key').on(table.sourceKey),
    unique('issue_money_lists_issue_key').on(table.issueId),
    check('issue_money_lists_key_check', sql`source_key = issue_id`),
    check(
      'issue_money_lists_counts_check',
      sql`queued_count >= 0 and listed_count >= 0 and rejected_count >= 0`,
    ),
    check('issue_money_lists_scan_terms_check', sql`cardinality(scan_terms) > 0`),
    check('issue_money_lists_rubric_version_check', sql`rubric_version ~ '^[0-9]{4}\\.[0-9]+$'`),
  ],
);

export type IssueMoneyListRow = typeof issueMoneyLists.$inferSelect;
export type NewIssueMoneyListRow = typeof issueMoneyLists.$inferInsert;

/** A state lobbying record, money-side only (T-state_lobbying_rows; D-942). */
export const stateLobbyingRows = pgTable(
  'state_lobbying_rows',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: char('scope', { length: 2 }).notNull(),
    kind: text('kind').notNull(),
    year: integer('year').notNull(),
    periodFrom: date('period_from', { mode: 'string' }),
    periodTo: date('period_to', { mode: 'string' }),
    employerDisplayName: text('employer_display_name').notNull(),
    employerNamesAsFiled: text('employer_names_as_filed').array().notNull(),
    entityId: uuid('entity_id'),
    personId: uuid('person_id'),
    officialRoleText: text('official_role_text'),
    compensationCents: bigint('compensation_cents', { mode: 'number' }),
    expensesCents: bigint('expenses_cents', { mode: 'number' }),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    amountText: text('amount_text'),
    benefitKind: text('benefit_kind'),
    crossCheck: text('cross_check').notNull(),
    crossCheckCents: bigint('cross_check_cents', { mode: 'number' }),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'state_lobbying_rows_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    foreignKey({
      name: 'state_lobbying_rows_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    unique('state_lobbying_rows_source_key_key').on(table.sourceKey),
    check(
      'state_lobbying_rows_source_key_check',
      sql`source_key ~ '^lobby:[A-Z]{2}:[a-z0-9-]+:[A-Za-z0-9._-]{1,80}$'`,
    ),
    check('state_lobbying_rows_scope_check', sql`scope ~ '^[A-Z]{2}$'`),
    check(
      'state_lobbying_rows_kind_check',
      sql`kind in ('employer_year', 'official_employment', 'official_benefit')`,
    ),
    check('state_lobbying_rows_person_check', sql`(kind = 'employer_year') = (person_id is null)`),
    check(
      'state_lobbying_rows_benefit_check',
      sql`(kind = 'employer_year' and benefit_kind is null and official_role_text is null and amount_cents is null and amount_text is null)
    or (kind <> 'employer_year' and benefit_kind in ('employment', 'entertainment', 'gift', 'travel', 'other'))`,
    ),
    check(
      'state_lobbying_rows_amounts_check',
      sql`coalesce(compensation_cents, 0) >= 0 and coalesce(expenses_cents, 0) >= 0 and coalesce(amount_cents, 0) >= 0
    and coalesce(cross_check_cents, 0) >= 0`,
    ),
    check(
      'state_lobbying_rows_cross_check',
      sql`(cross_check = 'single_source' and cross_check_cents is null)
    or (cross_check in ('agrees', 'conflict') and cross_check_cents is not null and kind = 'employer_year')`,
    ),
    check('state_lobbying_rows_source_url_check', sql`source_url ~ '^https://'`),
    check('state_lobbying_rows_year_check', sql`year between 2000 and 2100`),
    index('state_lobbying_rows_person')
      .on(table.personId, table.scope, table.year)
      .where(sql`person_id is not null`),
    index('state_lobbying_rows_entity')
      .on(table.entityId, table.scope, table.year)
      .where(sql`entity_id is not null`),
  ],
);

export type StateLobbyingRowRow = typeof stateLobbyingRows.$inferSelect;
export type NewStateLobbyingRowRow = typeof stateLobbyingRows.$inferInsert;

/** The published donor category scheme, keyed by its code (T-donor_categories; D-946). */
export const donorCategories = pgTable(
  'donor_categories',
  {
    code: text('code').primaryKey(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    sort: integer('sort').notNull(),
    basisSource: text('basis_source').notNull(),
    basisCode: text('basis_code').notNull(),
    basisUrl: text('basis_url').notNull(),
    schemeVersion: text('scheme_version').notNull(),
  },
  (table) => [
    check(
      'donor_categories_code_check',
      sql`code ~ '^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*|st-[a-z]+(-[a-z]+)*)$'`,
    ),
    check('donor_categories_kind_check', sql`kind in ('industry', 'interest_group', 'status')`),
    check('donor_categories_basis_url_check', sql`basis_url like 'https://%'`),
    unique('donor_categories_sort_key').on(table.sort),
  ],
);

export type DonorCategoryRow = typeof donorCategories.$inferSelect;
export type NewDonorCategoryRow = typeof donorCategories.$inferInsert;

/**
 * Where a person's or a committee's money comes from, by the givers' category (T-money_category_breakdowns;
 * D-946). No column holds an individual's name, employer, occupation, transaction, date or count
 * (F2, INV-75); `lines` is in donor_categories.sort order, never by amount (F5, INV-73).
 */
export const moneyCategoryBreakdowns = pgTable(
  'money_category_breakdowns',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    subjectKind: text('subject_kind').notNull(),
    personId: uuid('person_id'),
    entityId: uuid('entity_id'),
    givers: text('givers').notNull(),
    withheld: text('withheld'),
    baseCents: bigint('base_cents', { mode: 'number' }),
    lines: jsonb('lines').notNull(),
    smallerCents: bigint('smaller_cents', { mode: 'number' }),
    smallerIncludesNotClassified: boolean('smaller_includes_not_classified').notNull(),
    notClassifiedCents: bigint('not_classified_cents', { mode: 'number' }),
    agreement: text('agreement').notNull(),
    secondSourceCents: bigint('second_source_cents', { mode: 'number' }),
    schemeVersion: text('scheme_version').notNull(),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_category_breakdowns_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'money_category_breakdowns_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    unique('money_category_breakdowns_source_key_key').on(table.sourceKey),
    check(
      'money_category_breakdowns_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_category_breakdowns_subject_check',
      sql`(subject_kind = 'person' and person_id is not null and entity_id is null)
      or (subject_kind = 'committee' and entity_id is not null and person_id is null)`,
    ),
    check('money_category_breakdowns_givers_check', sql`givers in ('individuals', 'committees')`),
    check(
      'money_category_breakdowns_withheld_check',
      sql`(withheld is null and base_cents is not null and base_cents >= 0)
      or (withheld in ('few_contributors', 'no_count') and givers = 'individuals' and base_cents is null
          and lines = '[]'::jsonb and smaller_cents is null and not_classified_cents is null
          and not smaller_includes_not_classified)`,
    ),
    check(
      'money_category_breakdowns_amounts_check',
      sql`coalesce(smaller_cents, 0) >= 0 and coalesce(not_classified_cents, 0) >= 0 and coalesce(second_source_cents, 0) >= 0`,
    ),
    check(
      'money_category_breakdowns_smaller_check',
      sql`not smaller_includes_not_classified or (smaller_cents is not null and not_classified_cents is null)`,
    ),
    check(
      'money_category_breakdowns_agreement_check',
      sql`(agreement = 'no_second_source' and second_source_cents is null)
      or (agreement in ('agrees', 'conflict') and second_source_cents is not null)`,
    ),
    check(
      'money_category_breakdowns_lines_check',
      sql`jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 64`,
    ),
    check('money_category_breakdowns_source_url_check', sql`source_url like 'https://%'`),
    check('money_category_breakdowns_cycle_check', sql`cycle between 1976 and 2100`),
    index('money_category_breakdowns_person')
      .on(table.personId, table.scope, table.cycle)
      .where(sql`person_id is not null`),
    index('money_category_breakdowns_entity')
      .on(table.entityId, table.cycle)
      .where(sql`entity_id is not null`),
  ],
);

export type MoneyCategoryBreakdownRow = typeof moneyCategoryBreakdowns.$inferSelect;
export type NewMoneyCategoryBreakdownRow = typeof moneyCategoryBreakdowns.$inferInsert;

/**
 * What winners of an office type usually raise, per state or nationally (T-money_win_benchmarks,
 * D-943): the median of the winners' own summary totals over the group's two newest cycles. A
 * fact about many campaigns, never a rank (L-49); replaced by each money bundle.
 */
export const moneyWinBenchmarks = pgTable(
  'money_win_benchmarks',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    officeTypeId: text('office_type_id').notNull(),
    state: char('state', { length: 2 }),
    level: text('level').notNull(),
    cycles: integer('cycles').array().notNull(),
    sample: integer('sample').notNull(),
    medianReceiptsCents: bigint('median_receipts_cents', { mode: 'number' }),
    /** How many of the winners have a spending total, and its median; null when not looked at. */
    spentSample: integer('spent_sample'),
    medianSpentCents: bigint('median_spent_cents', { mode: 'number' }),
    groupLevel: text('group_level').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_win_benchmarks_office_type_id_fkey',
      columns: [table.officeTypeId],
      foreignColumns: [officeTypes.id],
    }),
    unique('money_win_benchmarks_source_key_key').on(table.sourceKey),
    unique('money_win_benchmarks_group_key').on(table.scope, table.officeTypeId, table.state),
    check(
      'money_win_benchmarks_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_win_benchmarks_group_check',
      sql`group_level in ('state', 'national') and ((group_level = 'national') = (state is null))`,
    ),
    check(
      'money_win_benchmarks_median_check',
      sql`(median_receipts_cents is null) = (sample < 5) and sample >= 0
    and (median_receipts_cents is null or median_receipts_cents >= 0)`,
    ),
    check(
      'money_win_benchmarks_spent_check',
      sql`(median_spent_cents is null) = (coalesce(spent_sample, 0) < 5)
    and coalesce(spent_sample, 0) >= 0 and coalesce(median_spent_cents, 0) >= 0`,
    ),
    check('money_win_benchmarks_cycles_check', sql`cardinality(cycles) between 1 and 2`),
  ],
);

export type MoneyWinBenchmarkRow = typeof moneyWinBenchmarks.$inferSelect;
export type NewMoneyWinBenchmarkRow = typeof moneyWinBenchmarks.$inferInsert;

/**
 * What a person's own campaign spent, per filer, period and purpose, as itemised, with the filer's
 * own summary figure beside it (T-money_spending_lines, D-942 O-O). No payee, purpose or memo text:
 * `purpose` is a code. Replaced by each money bundle.
 */
export const moneySpendingLines = pgTable(
  'money_spending_lines',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    filerKind: text('filer_kind').notNull(),
    fecCommitteeId: text('fec_committee_id'),
    stateFilerId: text('state_filer_id'),
    purpose: text('purpose').notNull(),
    basis: text('basis').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    count: integer('count').notNull(),
    filerItemisedCents: bigint('filer_itemised_cents', { mode: 'number' }).notNull(),
    secondSourceCents: bigint('second_source_cents', { mode: 'number' }),
    secondSourceUrl: text('second_source_url'),
    totalsAgreement: text('totals_agreement').notNull(),
    builtFrom: text('built_from').notNull(),
    through: date('through', { mode: 'string' }),
    sourceUrl: text('source_url').notNull(),
    sourceFiles: integer('source_files').array(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    individualPayeesCents: bigint('individual_payees_cents', { mode: 'number' }),
    individualPayeesFew: boolean('individual_payees_few').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('money_spending_lines_source_key_key').on(table.sourceKey),
    check(
      'money_spending_lines_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_spending_lines_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)`,
    ),
    check(
      'money_spending_lines_filer_check',
      sql`(filer_kind = 'fec_committee' and scope = 'federal' and fec_committee_id ~ '^C[0-9]{8}$' and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_committee_id is null and state_filer_id is not null)`,
    ),
    check(
      'money_spending_lines_purpose_check',
      sql`purpose in ('administrative', 'travel', 'fundraising', 'advertising',
    'polling', 'materials', 'events', 'transfers', 'loan_repayments', 'refunds', 'contributions', 'donations', 'not_categorised')`,
    ),
    check(
      'money_spending_lines_basis_check',
      sql`basis in ('filed_code', 'purpose_map', 'none')
    and ((purpose = 'not_categorised') = (basis = 'none'))`,
    ),
    check('money_spending_lines_count_check', sql`count >= 0`),
    check(
      'money_spending_lines_agreement_check',
      sql`(totals_agreement = 'no_second_source' and second_source_cents is null and second_source_url is null)
    or (totals_agreement in ('agrees', 'conflict') and second_source_cents is not null and second_source_url like 'https://%')`,
    ),
    check(
      'money_spending_lines_built_from_check',
      sql`(scope = 'federal' and built_from in ('bulk_oppexp', 'raw_filing') and source_files is not null)
    or (scope <> 'federal' and built_from = 'state_file' and source_files is null)`,
    ),
    check('money_spending_lines_source_url_check', sql`source_url like 'https://%'`),
    check(
      'money_spending_lines_individuals_check',
      sql`(individual_payees_cents is null or individual_payees_cents >= 0) and not (individual_payees_few and individual_payees_cents is not null)`,
    ),
    index('money_spending_lines_fec')
      .on(table.fecCommitteeId, table.cycle)
      .where(sql`fec_committee_id is not null`),
    index('money_spending_lines_state')
      .on(table.scope, table.stateFilerId, table.cycle)
      .where(sql`state_filer_id is not null`),
  ],
);

export type MoneySpendingLineRow = typeof moneySpendingLines.$inferSelect;
export type NewMoneySpendingLineRow = typeof moneySpendingLines.$inferInsert;

/**
 * An organisation a person's own campaign paid, per spending line, named as filed
 * (T-money_spending_payees, D-949). An individual payee is never named or stored. Replaced by each
 * money bundle.
 */
export const moneySpendingPayees = pgTable(
  'money_spending_payees',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    lineSourceKey: text('line_source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    purpose: text('purpose').notNull(),
    payeeName: text('payee_name').notNull(),
    payeeEntity: text('payee_entity').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    count: integer('count').notNull(),
    latestDate: date('latest_date', { mode: 'string' }).notNull(),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('money_spending_payees_source_key_key').on(table.sourceKey),
    check('money_spending_payees_count_check', sql`count >= 1 and amount_cents >= 0`),
    check('money_spending_payees_name_check', sql`char_length(payee_name) between 1 and 200`),
    check('money_spending_payees_source_url_check', sql`source_url like 'https://%'`),
    index('money_spending_payees_line').on(table.lineSourceKey),
  ],
);

export type MoneySpendingPayeeRow = typeof moneySpendingPayees.$inferSelect;
export type NewMoneySpendingPayeeRow = typeof moneySpendingPayees.$inferInsert;

/**
 * What one report of a person's own campaign says of the days it covers, per filer, from its newest
 * version (T-money_reports). As filed: an amount of a period may be below zero, and null is not given.
 * Replaced by each money bundle that lists the file.
 */
export const moneyReports = pgTable(
  'money_reports',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    filerKind: text('filer_kind').notNull(),
    fecCommitteeId: text('fec_committee_id'),
    stateFilerId: text('state_filer_id'),
    reportName: text('report_name'),
    coverageFrom: date('coverage_from', { mode: 'string' }).notNull(),
    coverageThrough: date('coverage_through', { mode: 'string' }).notNull(),
    filedOn: date('filed_on', { mode: 'string' }),
    receiptsCents: bigint('receipts_cents', { mode: 'number' }),
    /** All money paid out, as filed: transfers to the campaign's own other committees included. */
    spentCents: bigint('spent_cents', { mode: 'number' }),
    /** Cash and debts on the last day covered. */
    cashOnHandCents: bigint('cash_on_hand_cents', { mode: 'number' }),
    debtsCents: bigint('debts_cents', { mode: 'number' }),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('money_reports_source_key_key').on(table.sourceKey),
    check(
      'money_reports_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_reports_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)`,
    ),
    check(
      'money_reports_filer_check',
      sql`(filer_kind = 'fec_committee' and scope = 'federal' and fec_committee_id is not null
        and fec_committee_id ~ '^C[0-9]{8}$' and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_committee_id is null and state_filer_id is not null)`,
    ),
    check('money_reports_name_check', sql`char_length(report_name) between 1 and 80`),
    check('money_reports_days_check', sql`coverage_from <= coverage_through`),
    check(
      'money_reports_amounts_check',
      sql`num_nonnulls(receipts_cents, spent_cents, cash_on_hand_cents, debts_cents) > 0
    and coalesce(debts_cents, 0) >= 0`,
    ),
    check('money_reports_source_url_check', sql`source_url like 'https://%'`),
    index('money_reports_fec')
      .on(table.fecCommitteeId, table.cycle)
      .where(sql`fec_committee_id is not null`),
    index('money_reports_state')
      .on(table.scope, table.stateFilerId, table.cycle)
      .where(sql`state_filer_id is not null`),
  ],
);

export type MoneyReportRow = typeof moneyReports.$inferSelect;
export type NewMoneyReportRow = typeof moneyReports.$inferInsert;

/**
 * What each winner's and the runner-up's campaign raised and spent in the period of a decided election
 * of a seat (T-money_seat_cycles). The votes are the result's. No rank of people (L-49). Replaced by
 * each money bundle that lists the file.
 */
export const moneySeatCycles = pgTable(
  'money_seat_cycles',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(),
    cycle: integer('cycle').notNull(),
    officeId: uuid('office_id').notNull(),
    electionDate: date('election_date', { mode: 'string' }).notNull(),
    finish: text('finish').notNull(),
    /** Null for a campaign whose person is not in the data. */
    personId: uuid('person_id'),
    filerKind: text('filer_kind').notNull(),
    fecCandidateId: text('fec_candidate_id'),
    stateFilerId: text('state_filer_id'),
    totalReceiptsCents: bigint('total_receipts_cents', { mode: 'number' }),
    /** Less the money moved to the campaign's own other committees, as on a person cycle. */
    totalSpentCents: bigint('total_spent_cents', { mode: 'number' }),
    through: date('through', { mode: 'string' }),
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'money_seat_cycles_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'money_seat_cycles_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    unique('money_seat_cycles_source_key_key').on(table.sourceKey),
    check(
      'money_seat_cycles_scope_check',
      sql`scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'`,
    ),
    check(
      'money_seat_cycles_cycle_check',
      sql`cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)`,
    ),
    check('money_seat_cycles_finish_check', sql`finish in ('winner', 'runner_up')`),
    check(
      'money_seat_cycles_filer_check',
      sql`(filer_kind = 'fec_candidate' and scope = 'federal' and fec_candidate_id is not null and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_candidate_id is null and state_filer_id is not null)`,
    ),
    check(
      'money_seat_cycles_amounts_check',
      sql`num_nonnulls(total_receipts_cents, total_spent_cents) > 0
    and coalesce(total_receipts_cents, 0) >= 0 and coalesce(total_spent_cents, 0) >= 0`,
    ),
    check('money_seat_cycles_source_url_check', sql`source_url like 'https://%'`),
    index('money_seat_cycles_office').on(table.officeId, table.electionDate),
    index('money_seat_cycles_person')
      .on(table.personId)
      .where(sql`person_id is not null`),
  ],
);

export type MoneySeatCycleRow = typeof moneySeatCycles.$inferSelect;
export type NewMoneySeatCycleRow = typeof moneySeatCycles.$inferInsert;
