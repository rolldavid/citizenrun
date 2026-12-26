import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CAMPAIGN_FIGURES_REVISION,
  DONOR_CATEGORIES_REVISION,
  LOADER_SCHEMA_REVISION,
  SPENDING_LINES_REVISION,
  STATE_LOBBYING_REVISION,
  WIN_BENCHMARKS_REVISION,
} from './common.ts';
import { medianCents } from '../funding/median.ts';
import { KindFileNameSchema } from './kind-manifest.ts';
import * as kindsCommon from './kinds-common.ts';
import {
  BLabelChangeSchema,
  BOverrideResolutionSchema,
  BRecordReportResolutionSchema,
} from './kinds-common.ts';
import * as moneySchemas from './money-schemas.ts';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityGroupSchema,
  BEntityLinkSchema,
  BFinanceFilerLinkSchema,
  BMoneyComparisonSchema,
  BMoneyFilerSchema,
  BMoneyFilingSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  BEntityTopicLinkSchema,
  BIssueMoneyListSchema,
  BStateLobbyingRowSchema,
  BDonorCategorySchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyWinBenchmarkSchema,
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
  BMoneyReportSchema,
  BMoneySeatCycleSchema,
  GIFT_DONOR_FLOOR,
  moneyReportKey,
  seatCycleKey,
  NO_REPORT_REASONS,
  spendingLineKey,
  WIN_BENCHMARK_SAMPLE_FLOOR,
  winBenchmarkKey,
  winBenchmarkMedianCents,
  MONEY_FILES_R6,
  MONEY_FILES_R7,
  MONEY_FILE_FIRST_REVISION,
  MONEY_KIND_FILES,
  MONEY_KIND_ROW_SCHEMAS,
  MONEY_ROW_SCHEMAS,
} from './money-schemas.ts';
import { RecordOverrideExportRowSchema } from './record-override-export.ts';
import { RecordReportExportRowSchema } from './record-report-export.ts';

// Fixture rows: committee ids C999999nn, candidate H0ZZ00000, state ZZ; no real person or committee.
const AT = '2026-11-16T12:00:00.000Z';
const DAY = '2026-11-01';
const FILING_URL = 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/';
const UUID_A = '0190f5c2-0000-7000-8000-000000000001';
const UUID_B = '0190f5c2-0000-7000-8000-000000000002';

const ENTITY_GROUP = { source_key: 'group:fixture-group', name: 'FIXTURE GROUP', reviewed_on: DAY };

const DONOR_ENTITY = {
  source_key: 'fec:C99999901',
  entity_type: 'fec_committee',
  scope: 'federal',
  fec_committee_id: 'C99999901',
  name_as_filed: 'FIXTURE PAC',
  display_name: null,
  display_name_on: null,
  fec_committee_type: 'Q',
  fec_designation: 'U',
  fec_org_type: 'C',
  connected_org_name: 'FIXTURE CORP',
  connected_org_source: 'bulk_cm',
  connected_org_relationship: 'connected_organization',
  is_lobbyist_registrant: false,
  is_conduit: false,
  conduit_basis: null,
  is_platform: false,
  platform_basis: null,
  is_major: true,
  major_channel: 'direct',
  major_cycle: 2026,
  major_amount_cents: 60_000_000,
  group_key: 'group:fixture-group',
  lda_registrant_ids: null,
  lda_registrant_name: null,
  lda_issue_codes: null,
  reviewed_on: DAY,
  field_meta: {
    name_as_filed: {
      source_url: 'https://www.fec.gov/data/committee/C99999901/',
      quote: 'C99999901 FIXTURE PAC',
      confidence: 'high',
      checked_at: AT,
    },
  },
};

const DONOR_NAME = {
  source_key: 'fec:C99999901|FIXTURE PAC',
  entity_key: 'fec:C99999901',
  spelling: 'FIXTURE PAC',
  source: 'fec_master',
};

const ENTITY_LINK = {
  source_key: 'fec:C99999902|funded_by|org:fixture-org|2026',
  link_type: 'funded_by',
  from_entity_key: 'fec:C99999902',
  to_entity_key: 'org:fixture-org',
  to_committee_id: null,
  to_name: null,
  cycle: 2026,
  amount_cents: 500_000,
  share_bp: 2500,
  quote: null,
  quote_url: null,
  quote_read_on: null,
  saved_copy_sha256: null,
  source_url: FILING_URL,
  reviewed_on: DAY,
};

const RULE_M = {
  direct_cents: 50_000_000,
  independent_cents: 100_000_000,
  earmarked_cents: 100_000_000,
  window: 'current_or_previous_cycle',
  kept_for: 'cycle_and_next',
  excluded: ['party', 'candidate', 'leadership_pac', 'platform'],
};
const FEDERAL_SCOPE = {
  source_key: 'federal',
  scope: 'federal',
  topic_lines_live: false,
  topics_matched_on: null,
  cycles: [2024, 2026],
  current_cycle: 2026,
  through: '2026-10-31',
  periods: [
    { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
    { cycle: 2026, summary_through: '2026-09-30', spending_through: '2026-10-31' },
  ],
  window_rule: 'fec_period',
  rule_m: RULE_M,
  official_hosts: null,
  totals_as_filed: false,
  state_site_url: null,
  checked_at: AT,
};
const STATE_SCOPE = {
  ...FEDERAL_SCOPE,
  source_key: 'ZZ',
  scope: 'ZZ',
  cycles: [2025],
  current_cycle: 2025,
  through: null,
  periods: [{ cycle: 2025, summary_through: null, spending_through: null }],
  window_rule: 'latest_campaign',
  rule_m: null,
  official_hosts: ['*.example.test'],
  totals_as_filed: true,
  state_site_url: 'https://money.example.test/search',
};

const RAW_FILING_1 = {
  file_number: 90_000_001,
  form: 'F3X',
  coverage_from: '2026-01-01',
  coverage_through: '2026-03-31',
  amends: null,
  line23_cents: 500_000,
  rows_cents: 500_000,
  rows: 3,
  own_cents: 300_000,
  earmark_cents: 200_000,
};
const RAW_FILING_2 = {
  ...RAW_FILING_1,
  file_number: 90_000_002,
  coverage_from: '2026-04-01',
  coverage_through: '2026-06-30',
};
const MONEY_FILER = {
  source_key: 'fec:C99999901|2026',
  entity_key: 'fec:C99999901',
  cycle: 2026,
  line23_summary_cents: 1_000_000,
  line23_summary_through: '2026-06-30',
  line23_itemised_cents: 1_000_000,
  itemised_from: 'raw',
  itemised_through: '2026-06-30',
  line23_status: 'reconciled',
  ie_summary_cents: null,
  ie_summary_through: null,
  ie_itemised_cents: null,
  ie_periodic_through: null,
  ie_notice_cents: null,
  ie_candidate_count: null,
  spend_status: null,
  refunds_reported_cents: null,
  receipts_cents: 2_000_000,
  receipts_individuals_cents: null,
  receipts_orgs_cents: null,
  receipts_individual_contributors: null,
  tolerance_bp: 50,
  raw_filings: [RAW_FILING_1, RAW_FILING_2],
  file_numbers: [90_000_001, 90_000_002],
  checked_at: AT,
};

const MONEY_FILING = {
  source_key: '90000001',
  file_number: 90_000_001,
  filer_committee_id: 'C99999901',
  form: 'F3X',
  report_code: 'Q1',
  report_name: 'APRIL QUARTERLY',
  coverage_from: '2026-01-01',
  coverage_through: '2026-03-31',
  amends: null,
  checked_at: AT,
};

const FINANCE_LINK = {
  source_key: 'bioguide:X000001|C99999903|2026',
  person_key: 'bioguide:X000001',
  scope: 'federal',
  cycle: 2026,
  filer_kind: 'fec_committee',
  fec_candidate_id: 'H0ZZ00000',
  fec_committee_id: 'C99999903',
  state_filer_id: null,
  committee_name: 'FIXTURE FOR CONGRESS',
  fec_committee_type: 'H',
  fec_designation: 'P',
  link_kind: 'campaign',
  campaign_group: 'house',
  method: 'candidate_master_match',
  reviewed_on: DAY,
  checked_at: AT,
};
const STATE_FINANCE_LINK = {
  ...FINANCE_LINK,
  source_key: 'bioguide:X000001|ZZ:FIX001|2025',
  scope: 'ZZ',
  cycle: 2025,
  filer_kind: 'state_filer',
  fec_candidate_id: null,
  fec_committee_id: null,
  state_filer_id: 'FIX001',
  fec_committee_type: null,
  fec_designation: null,
  campaign_group: null,
  method: 'state_rule',
};

const RECEIPT = {
  source_key: 'fec:2026:C99999903:C99999901:earmarked_through',
  scope: 'federal',
  cycle: 2026,
  channel: 'earmarked_through',
  election: null,
  election_year: null,
  position: null,
  entity_key: 'fec:C99999901',
  committee_id: 'C99999901',
  recipient_committee_id: 'C99999903',
  candidate_id: null,
  state_filer_id: null,
  recipient_kind: 'campaign',
  via_committee_id: null,
  via_committee_name: null,
  jfc_own_cents: null,
  amount_net_cents: 2_500_000,
  gross_cents: 2_600_000,
  voids_cents: 0,
  refunds_cents: 100_000,
  refund_source: 'recipient_22z',
  voids_unloaded_cents: 0,
  count: 41,
  count_kind: 'contributions',
  small_group: false,
  built_from: 'raw_filing',
  earmark_text: true,
  notice_cents: null,
  notices_from: null,
  max_single_cents: 330_000,
  matched_by_name: false,
  through: '2026-06-30',
  source_files: [90_000_001],
  source_url: FILING_URL,
  filer_status: 'reconciled',
  checked_at: AT,
};
const IE_RECEIPT = {
  ...RECEIPT,
  source_key: 'fec:2026:H0ZZ00000:C99999901:ie_support:general',
  channel: 'ie_support',
  election: 'general',
  election_year: 2026,
  recipient_committee_id: null,
  recipient_kind: null,
  candidate_id: 'H0ZZ00000',
  amount_net_cents: 100_000,
  gross_cents: 100_000,
  refunds_cents: 0,
  refund_source: null,
  count: null,
  count_kind: 'none',
  built_from: 'bulk_pas2',
  earmark_text: false,
};
const DIRECT_RECEIPT = {
  ...RECEIPT,
  source_key: 'fec:2026:C99999903:C99999901:direct',
  channel: 'direct',
  earmark_text: false,
};
const SMALL_GROUP = {
  ...RECEIPT,
  amount_net_cents: null,
  gross_cents: null,
  voids_cents: null,
  refunds_cents: null,
  refund_source: null,
  voids_unloaded_cents: null,
  count: null,
  count_kind: 'none',
  small_group: true,
  source_files: null,
};

const PERSON_CYCLE = {
  source_key: 'bioguide:X000001|federal|2026',
  person_key: 'bioguide:X000001',
  scope: 'federal',
  cycle: 2026,
  office_key: 'fixture-office',
  election_key: null,
  role: 'officeholder',
  seat_class: null,
  seat_up_in_cycle: null,
  next_election_year: null,
  window_first_cycle: 2026,
  window_from: null,
  window_to: null,
  linked_committees: [{ committee_id: 'C99999903', designation: 'P', link_kind: 'campaign' }],
  candidate_ids: ['H0ZZ00000'],
  candidate_ids_checked: true,
  campaign_report_filed: true,
  elections_in_cycle: 2,
  total_receipts_cents: 5_000_000,
  committee_money_cents: 1_000_000,
  type_breakdown: [
    { fec_kind: 'party', cents: 100_000 },
    { fec_kind: 'pac_corporation', cents: 900_000 },
  ],
  lobbyist_pac_cents: null,
  individual_itemised_cents: null,
  individual_unitemised_cents: null,
  form3l_lobbyist_count: null,
  form3l_lobbyist_cents: null,
  platform_totals: [],
  coverage: 'covered',
  through: '2026-06-30',
  checked_at: AT,
};
const STATE_PERSON_CYCLE = {
  ...PERSON_CYCLE,
  source_key: 'bioguide:X000001|ZZ|2025',
  scope: 'ZZ',
  cycle: 2025,
  window_first_cycle: 2025,
  window_from: '2024-01-01',
  window_to: '2025-12-31',
  linked_committees: [{ filer_id: 'FIX001', link_kind: 'campaign' }],
  candidate_ids: [],
  type_breakdown: null,
};

const COMPARISON = {
  source_key: 'fec:C99999901|2026|earmarked_through|house',
  entity_key: 'fec:C99999901',
  cycle: 2026,
  channel: 'earmarked_through',
  campaign_group: 'house',
  campaigns_count: 12,
  median_cents: 250_000,
  officeholders_house: null,
  officeholders_senate: null,
  spender_total_cents: null,
  spender_candidate_count: null,
  spender_through: null,
  checked_at: AT,
};
const COMPARISON_ALL = {
  ...COMPARISON,
  source_key: 'fec:C99999901|2026|ie_support|all',
  channel: 'ie_support',
  campaign_group: 'all',
  campaigns_count: null,
  median_cents: null,
  officeholders_house: 3,
  officeholders_senate: 1,
  spender_total_cents: 400_000,
  spender_candidate_count: 2,
  spender_through: '2026-10-31',
};

const LABEL_CHANGE = {
  source_key: 'entity_display_name|fec:C99999901|2026-11-16|1',
  subject_type: 'entity_display_name',
  subject_key: 'fec:C99999901',
  measure_key: null,
  entity_key: 'fec:C99999901',
  issue_id: null,
  old_value: null,
  new_value: { display_name: 'Fixture PAC' },
  reason: 'owner_review',
  report_id: null,
  changed_on: '2026-11-16',
};
const OVERRIDE_RESOLUTION = {
  source_key: UUID_A,
  override_id: UUID_A,
  target_type: 'money_row',
  target_key: RECEIPT.source_key,
  source: 'repository',
};
const REPORT_RESOLUTION = {
  source_key: UUID_B,
  report_id: UUID_B,
  target_key: RECEIPT.source_key,
  source_check: 'source_differs',
  official_value: { amount_net_cents: 2_500_000, count: 41 },
  result: 'fixed',
  checked_at: AT,
};

const VALID: Record<(typeof MONEY_FILES_R6)[number], unknown> = {
  entity_groups: ENTITY_GROUP,
  donor_entities: DONOR_ENTITY,
  donor_entity_names: DONOR_NAME,
  entity_links: ENTITY_LINK,
  money_scopes: FEDERAL_SCOPE,
  money_filers: MONEY_FILER,
  money_filings: MONEY_FILING,
  finance_filer_links: FINANCE_LINK,
  money_receipts: RECEIPT,
  money_person_cycles: PERSON_CYCLE,
  money_comparisons: COMPARISON,
  label_changes: LABEL_CHANGE,
  override_resolutions: OVERRIDE_RESOLUTION,
  record_report_resolutions: REPORT_RESOLUTION,
};

const TOPIC_LINK = {
  source_key: 'fec:C99999901|defund-israel',
  entity_key: 'fec:C99999901',
  issue_id: 'defund-israel',
  basis: 'name',
  term: 'FIXTURE',
  quote: null,
  quote_url: null,
  quote_read_on: null,
  saved_copy_sha256: null,
  connected_org_name: null,
  connected_org_source: null,
  status: 'listed',
  method: 'term_scan',
  reviewed_on: DAY,
};
const OWN_STATEMENT = {
  ...TOPIC_LINK,
  basis: 'own_statement',
  term: null,
  quote: 'A fixture committee statement of purpose.',
  quote_url: 'https://fixture.example.test/about',
  quote_read_on: DAY,
  saved_copy_sha256: 'a'.repeat(64),
  method: 'owner',
};
const CONNECTED_ORG = {
  ...OWN_STATEMENT,
  basis: 'connected_org_statement',
  connected_org_name: 'FIXTURE CORP',
  connected_org_source: 'form1',
};
const MONEY_LIST = {
  source_key: 'defund-israel',
  issue_id: 'defund-israel',
  subject: 'A fixture subject',
  scan_terms: ['FIXTURE', "FIXTURE'S & CO."],
  exclusions: [],
  queued_count: 2,
  listed_count: 1,
  rejected_count: 0,
  equal_treatment: {
    committees_listed: 1,
    people_named: { democratic: 3, republican: 2, none: 0 },
    as_of: DAY,
  },
  approved_on: null,
  rubric_version: '2026.1',
  checked_at: AT,
};

const VALID_R7: Record<(typeof MONEY_FILES_R7)[number], unknown> = {
  ...VALID,
  entity_topic_links: TOPIC_LINK,
  issue_money_lists: MONEY_LIST,
};

/** The issue messages of a failed parse; [] when it passes. */
function messages(schema: z.ZodType, row: unknown): string[] {
  const result = schema.safeParse(row);
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe('key sets equal the columns', () => {
  // Each table's columns minus id, created_at and retired_at, with uuid references named by key.
  const COLUMNS: [string, { shape: object }, string[]][] = [
    ['entity_groups', BEntityGroupSchema, ['source_key', 'name', 'reviewed_on']],
    [
      'donor_entities',
      BDonorEntitySchema,
      [
        'source_key',
        'entity_type',
        'scope',
        'fec_committee_id',
        'name_as_filed',
        'display_name',
        'display_name_on',
        'fec_committee_type',
        'fec_designation',
        'fec_org_type',
        'connected_org_name',
        'connected_org_source',
        'connected_org_relationship',
        'is_lobbyist_registrant',
        'is_conduit',
        'conduit_basis',
        'is_platform',
        'platform_basis',
        'is_major',
        'major_channel',
        'major_cycle',
        'major_amount_cents',
        'group_key',
        'lda_registrant_ids',
        'lda_registrant_name',
        'lda_issue_codes',
        'reviewed_on',
        'field_meta',
      ],
    ],
    [
      'donor_entity_names',
      BDonorEntityNameSchema,
      ['entity_key', 'spelling', 'source', 'source_key'],
    ],
    [
      'entity_links',
      BEntityLinkSchema,
      [
        'source_key',
        'link_type',
        'from_entity_key',
        'to_entity_key',
        'to_committee_id',
        'to_name',
        'cycle',
        'amount_cents',
        'share_bp',
        'quote',
        'quote_url',
        'quote_read_on',
        'saved_copy_sha256',
        'source_url',
        'reviewed_on',
      ],
    ],
    [
      'money_scopes',
      BMoneyScopeSchema,
      [
        'source_key',
        'scope',
        'topic_lines_live',
        'topics_matched_on',
        'cycles',
        'current_cycle',
        'through',
        'periods',
        'window_rule',
        'rule_m',
        'official_hosts',
        'totals_as_filed',
        'state_site_url',
        'checked_at',
        'category_split',
        'itemisation_rule_url',
        'source_changed_on',
      ],
    ],
    [
      'money_filers',
      BMoneyFilerSchema,
      [
        'source_key',
        'entity_key',
        'cycle',
        'line23_summary_cents',
        'line23_summary_through',
        'line23_itemised_cents',
        'itemised_from',
        'itemised_through',
        'line23_status',
        'ie_summary_cents',
        'ie_summary_through',
        'ie_itemised_cents',
        'ie_periodic_through',
        'ie_notice_cents',
        'ie_candidate_count',
        'spend_status',
        'refunds_reported_cents',
        'receipts_cents',
        'receipts_individuals_cents',
        'receipts_orgs_cents',
        'receipts_individual_contributors',
        'tolerance_bp',
        'raw_filings',
        'file_numbers',
        'checked_at',
      ],
    ],
    [
      'money_filings',
      BMoneyFilingSchema,
      [
        'file_number',
        'filer_committee_id',
        'form',
        'report_code',
        'report_name',
        'coverage_from',
        'coverage_through',
        'amends',
        'checked_at',
        'source_key',
      ],
    ],
    [
      'finance_filer_links',
      BFinanceFilerLinkSchema,
      [
        'source_key',
        'person_key',
        'scope',
        'cycle',
        'filer_kind',
        'fec_candidate_id',
        'fec_committee_id',
        'state_filer_id',
        'committee_name',
        'fec_committee_type',
        'fec_designation',
        'link_kind',
        'campaign_group',
        'method',
        'reviewed_on',
        'checked_at',
      ],
    ],
    [
      'money_receipts',
      BMoneyReceiptSchema,
      [
        'source_key',
        'scope',
        'cycle',
        'channel',
        'election',
        'election_year',
        'position',
        'entity_key',
        'committee_id',
        'recipient_committee_id',
        'candidate_id',
        'state_filer_id',
        'recipient_kind',
        'via_committee_id',
        'via_committee_name',
        'jfc_own_cents',
        'amount_net_cents',
        'gross_cents',
        'voids_cents',
        'refunds_cents',
        'refund_source',
        'voids_unloaded_cents',
        'count',
        'count_kind',
        'small_group',
        'built_from',
        'earmark_text',
        'notice_cents',
        'notices_from',
        'max_single_cents',
        'matched_by_name',
        'through',
        'source_files',
        'source_url',
        'filer_status',
        'checked_at',
      ],
    ],
    [
      'money_person_cycles',
      BMoneyPersonCycleSchema,
      [
        'source_key',
        'person_key',
        'scope',
        'cycle',
        'office_key',
        'election_key',
        'role',
        'seat_class',
        'seat_up_in_cycle',
        'next_election_year',
        'window_first_cycle',
        'window_from',
        'window_to',
        'linked_committees',
        'candidate_ids',
        'candidate_ids_checked',
        'campaign_report_filed',
        'elections_in_cycle',
        'total_receipts_cents',
        'committee_money_cents',
        'type_breakdown',
        'lobbyist_pac_cents',
        'individual_itemised_cents',
        'individual_unitemised_cents',
        'candidate_contributions_cents',
        'candidate_loans_cents',
        'form3l_lobbyist_count',
        'form3l_lobbyist_cents',
        'platform_totals',
        'second_source_cents',
        'second_source_url',
        'totals_agreement',
        'gift_donor_count',
        'gift_count',
        'gift_cents',
        'gift_median_cents',
        'gift_through',
        'small_donor_cents',
        'itemisation_threshold_cents',
        'no_report_reason',
        'no_report_threshold_cents',
        'no_report_url',
        'total_spent_cents',
        'candidate_loans_repaid_cents',
        'cash_on_hand_cents',
        'debts_cents',
        'balances_as_of',
        'covered_from',
        'place_base_cents',
        'home_state_cents',
        'home_district_cents',
        'district_unsure_cents',
        'place_gift_count',
        'place_min_donors',
        'coverage',
        'through',
        'checked_at',
      ],
    ],
    // money_win_benchmarks: its columns minus id and created_at, with the winners money_gate_17 reads.
    [
      'money_win_benchmarks',
      BMoneyWinBenchmarkSchema,
      [
        'source_key',
        'scope',
        'office_type_id',
        'state',
        'level',
        'cycles',
        'sample',
        'median_receipts_cents',
        'spent_sample',
        'median_spent_cents',
        'group_level',
        'winner_person_cycles',
        'checked_at',
      ],
    ],
    [
      'money_comparisons',
      BMoneyComparisonSchema,
      [
        'source_key',
        'entity_key',
        'cycle',
        'channel',
        'campaign_group',
        'campaigns_count',
        'median_cents',
        'officeholders_house',
        'officeholders_senate',
        'spender_total_cents',
        'spender_candidate_count',
        'spender_through',
        'checked_at',
      ],
    ],
    // label_changes: its columns minus id, created_at and bundle_kind.
    [
      'label_changes',
      BLabelChangeSchema,
      [
        'source_key',
        'subject_type',
        'subject_key',
        'measure_key',
        'entity_key',
        'issue_id',
        'old_value',
        'new_value',
        'reason',
        'report_id',
        'changed_on',
      ],
    ],
  ];

  it.each(COLUMNS)('%s', (_table, schema, columns) => {
    expect(Object.keys(schema.shape).sort()).toEqual([...columns].sort());
  });

  const TOPIC_COLUMNS: [string, { shape: object }, string[]][] = [
    [
      'entity_topic_links',
      BEntityTopicLinkSchema,
      [
        'source_key',
        'entity_key',
        'issue_id',
        'basis',
        'term',
        'quote',
        'quote_url',
        'quote_read_on',
        'saved_copy_sha256',
        'connected_org_name',
        'connected_org_source',
        'status',
        'method',
        'reviewed_on',
      ],
    ],
    [
      'issue_money_lists',
      BIssueMoneyListSchema,
      [
        'source_key',
        'issue_id',
        'subject',
        'scan_terms',
        'exclusions',
        'queued_count',
        'listed_count',
        'rejected_count',
        'equal_treatment',
        'approved_on',
        'rubric_version',
        'checked_at',
      ],
    ],
  ];

  it.each(TOPIC_COLUMNS)('%s', (_table, schema, columns) => {
    expect(Object.keys(schema.shape).sort()).toEqual([...columns].sort());
  });

  // T-donor_categories is keyed by its code; T-money_category_breakdowns names its subject by key.
  const CATEGORY_COLUMNS: [string, { shape: object }, string[]][] = [
    [
      'donor_categories',
      BDonorCategorySchema,
      ['code', 'kind', 'name', 'sort', 'basis_source', 'basis_code', 'basis_url', 'scheme_version'],
    ],
    [
      'money_category_breakdowns',
      BMoneyCategoryBreakdownSchema,
      [
        'source_key',
        'scope',
        'cycle',
        'subject_kind',
        'person_key',
        'entity_key',
        'givers',
        'withheld',
        'base_cents',
        'lines',
        'smaller_cents',
        'smaller_includes_not_classified',
        'not_classified_cents',
        'agreement',
        'second_source_cents',
        'scheme_version',
        'source_url',
        'checked_at',
      ],
    ],
  ];
  it.each(CATEGORY_COLUMNS)('%s', (_table, schema, columns) => {
    expect(Object.keys(schema.shape).sort()).toEqual([...columns].sort());
  });
});

describe('no private field exists', () => {
  const PRIVATE = [
    'transaction',
    'tran_id',
    'memo',
    'purpose',
    'contributor_name',
    'individual_name',
    'employer',
    'occupation',
    'address',
    'lobbyist_name',
    'treasurer',
    'contact',
    'email',
    'phone',
    'street',
    'zip',
  ];
  /** Every property name anywhere in the schema, nested objects, arrays and unions included. */
  function propertyNames(node: unknown, out: Set<string>): Set<string> {
    if (Array.isArray(node)) {
      node.forEach((child) => propertyNames(child, out));
    } else if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties' && typeof value === 'object' && value !== null) {
          Object.keys(value).forEach((name) => out.add(name));
        }
        propertyNames(value, out);
      }
    }
    return out;
  }
  const exported: Record<string, unknown> = {
    ...moneySchemas,
    ...kindsCommon,
    RecordReportExportRowSchema,
    RecordOverrideExportRowSchema,
  };
  const schemas = Object.entries(exported).filter(
    (entry): entry is [string, z.ZodType] => entry[1] instanceof z.ZodType,
  );

  it('the walk reaches nested keys', () => {
    const names = propertyNames(
      z.toJSONSchema(BMoneyFilerSchema, { unrepresentable: 'any' }),
      new Set(),
    );
    expect(names.has('earmark_cents')).toBe(true);
    expect(schemas.length).toBeGreaterThan(30);
  });

  // The lobbying employer is the organisation that files as a lobbying employer, named only from
  // a reviewed list (D-942); it is never an individual contributor's employer.
  const ORGANISATION_FIELDS: Readonly<Record<string, readonly string[]>> = {
    BStateLobbyingRowSchema: ['employer_display_name', 'employer_names_as_filed'],
    // A SPENDING_PURPOSES code, never the purpose text a filing wrote (D-942 O-O).
    BMoneySpendingLineSchema: ['purpose'],
    BMoneySpendingPayeeSchema: ['purpose'],
  };

  it.each(schemas)('%s', (name, schema) => {
    const names = [...propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any' }), new Set())];
    const allowed = ORGANISATION_FIELDS[name] ?? [];
    expect(
      names.filter(
        (field) => !allowed.includes(field) && PRIVATE.some((word) => field.includes(word)),
      ),
    ).toEqual([]);
  });

  it('only the two reviewed employer fields of the lobbying row are allowed', () => {
    const names = [
      ...propertyNames(
        z.toJSONSchema(BStateLobbyingRowSchema, { unrepresentable: 'any' }),
        new Set(),
      ),
    ];
    expect(names.filter((field) => PRIVATE.some((word) => field.includes(word))).sort()).toEqual([
      'employer_display_name',
      'employer_names_as_filed',
    ]);
  });
});

describe('one valid row per schema parses', () => {
  it.each(MONEY_FILES_R7.map((file) => [file]))('%s', (file) => {
    expect(messages(MONEY_ROW_SCHEMAS[file], VALID_R7[file])).toEqual([]);
  });

  it('the other valid forms parse', () => {
    expect(messages(BMoneyScopeSchema, STATE_SCOPE)).toEqual([]);
    expect(messages(BFinanceFilerLinkSchema, STATE_FINANCE_LINK)).toEqual([]);
    expect(messages(BMoneyReceiptSchema, IE_RECEIPT)).toEqual([]); // D-583 item 1
    expect(messages(BMoneyReceiptSchema, DIRECT_RECEIPT)).toEqual([]);
    expect(messages(BMoneyReceiptSchema, SMALL_GROUP)).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, STATE_PERSON_CYCLE)).toEqual([]);
    expect(messages(BMoneyComparisonSchema, COMPARISON_ALL)).toEqual([]);
  });

  it('MONEY_ROW_SCHEMAS has one strict schema per file', () => {
    expect(Object.keys(MONEY_ROW_SCHEMAS)).toEqual([...MONEY_FILES_R7]);
    for (const file of MONEY_FILES_R7) {
      const row = VALID_R7[file] as Record<string, unknown>;
      expect(MONEY_ROW_SCHEMAS[file].safeParse({ ...row, extra: 1 }).success).toBe(false);
    }
  });
});

type Case = [string, z.ZodType, unknown];
function failsWith(cases: Case[]): void {
  it.each(cases)('%s', (name, schema, row) => {
    expect(messages(schema, row)).toEqual([name]);
  });
}

describe('donor entity refinements', () => {
  const PLATFORM = { is_platform: true, platform_basis: 'recipient_count' };
  failsWith([
    [
      'donor_entities_key_form_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, source_key: 'fec:C99999902' },
    ],
    [
      'donor_entities_key_form_check',
      BDonorEntitySchema,
      {
        ...DONOR_ENTITY,
        entity_type: 'organisation',
        source_key: 'org:fixture-org',
        fec_committee_type: null,
        fec_designation: null,
        fec_org_type: null,
        is_lobbyist_registrant: null,
        is_conduit: null,
        is_platform: null,
        is_major: null,
        major_channel: null,
        major_cycle: null,
        major_amount_cents: null,
        field_meta: {},
      },
    ],
    [
      'donor_entities_fec_fields_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, is_lobbyist_registrant: true },
    ],
    [
      'donor_entities_connected_org_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, connected_org_source: null },
    ],
    ['donor_entities_conduit_check', BDonorEntitySchema, { ...DONOR_ENTITY, is_conduit: true }],
    [
      'donor_entities_platform_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, platform_basis: 'own_words' },
    ],
    [
      'donor_entities_platform_not_conduit_lobby_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, ...PLATFORM },
    ],
    ['donor_entities_major_check', BDonorEntitySchema, { ...DONOR_ENTITY, major_channel: null }],
    [
      'donor_entities_major_kind_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, fec_designation: 'P' },
    ],
    [
      'donor_entities_display_name_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, display_name: 'Fixture PAC' },
    ],
    [
      'donor_entities_lda_check',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, lda_registrant_ids: ['400000001'] },
    ],
    [
      'field_meta has an entry for a null column',
      BDonorEntitySchema,
      {
        ...DONOR_ENTITY,
        fec_org_type: null,
        field_meta: {
          ...DONOR_ENTITY.field_meta,
          fec_org_type: DONOR_ENTITY.field_meta.name_as_filed,
        },
      },
    ],
    [
      'field_meta names a column that carries no proof',
      BDonorEntitySchema,
      { ...DONOR_ENTITY, field_meta: { scope: DONOR_ENTITY.field_meta.name_as_filed } },
    ],
  ]);

  it('a state donor keyed by its own scope parses, and by another scope fails', () => {
    const state = {
      ...DONOR_ENTITY,
      entity_type: 'state_donor',
      scope: 'ZZ',
      source_key: 'state:ZZ:fixture-donor',
      fec_committee_id: null,
      fec_committee_type: null,
      fec_designation: null,
      fec_org_type: null,
      is_lobbyist_registrant: null,
      is_conduit: null,
      is_platform: null,
      is_major: null,
      major_channel: null,
      major_cycle: null,
      major_amount_cents: null,
    };
    expect(messages(BDonorEntitySchema, state)).toEqual([]);
    expect(
      messages(BDonorEntitySchema, { ...state, source_key: 'state:YY:fixture-donor' }),
    ).toEqual(['donor_entities_key_form_check']);
  });
});

describe('name and link refinements', () => {
  failsWith([
    [
      'source_key must be <entity key>|<spelling>',
      BDonorEntityNameSchema,
      { ...DONOR_NAME, source_key: 'fec:C99999901|FIXTURE' },
    ],
    ['entity_links_to_check', BEntityLinkSchema, { ...ENTITY_LINK, to_name: 'FIXTURE ORG' }],
    [
      'entity_links_not_self_check',
      BEntityLinkSchema,
      { ...ENTITY_LINK, to_entity_key: 'fec:C99999902' },
    ],
    ['entity_links_shape_check', BEntityLinkSchema, { ...ENTITY_LINK, share_bp: null }],
    ['entity_links_amount_cents_check', BEntityLinkSchema, { ...ENTITY_LINK, amount_cents: 0 }],
  ]);

  it('a transfer to a committee that is not an entity parses', () => {
    const transfer = {
      ...ENTITY_LINK,
      link_type: 'transfer_to',
      to_entity_key: null,
      to_committee_id: 'C99999909',
      to_name: 'FIXTURE COMMITTEE',
      share_bp: null,
    };
    expect(messages(BEntityLinkSchema, transfer)).toEqual([]);
  });
});

describe('scope refinements', () => {
  failsWith([
    [
      'periods must list every cycle, in cycles order',
      BMoneyScopeSchema,
      { ...FEDERAL_SCOPE, periods: [...FEDERAL_SCOPE.periods].reverse() },
    ],
    [
      'state_site_url must be on one of official_hosts',
      BMoneyScopeSchema,
      { ...STATE_SCOPE, state_site_url: 'https://money.example.org/search' },
    ],
    ['money_scopes_key_check', BMoneyScopeSchema, { ...FEDERAL_SCOPE, source_key: 'ZZ' }],
    ['money_scopes_federal_check', BMoneyScopeSchema, { ...FEDERAL_SCOPE, rule_m: null }],
    [
      'money_scopes_state_fields_check',
      BMoneyScopeSchema,
      { ...FEDERAL_SCOPE, totals_as_filed: true },
    ],
    [
      'money_scopes_state_topics_check',
      BMoneyScopeSchema,
      { ...STATE_SCOPE, topic_lines_live: true },
    ],
    ['money_scopes_cycles_check', BMoneyScopeSchema, { ...FEDERAL_SCOPE, current_cycle: 2028 }],
    [
      'a federal cycle is even',
      BMoneyScopeSchema,
      {
        ...FEDERAL_SCOPE,
        cycles: [2025],
        current_cycle: 2025,
        periods: [{ cycle: 2025, summary_through: null, spending_through: null }],
      },
    ],
  ]);
});

describe('filer and filing refinements', () => {
  it('preserves signed Schedule B voids without changing public total constraints', () => {
    const own = {
      ...RAW_FILING_1,
      line23_cents: -500,
      rows_cents: -500,
      own_cents: -500,
      earmark_cents: 0,
    };
    const earmark = {
      ...RAW_FILING_2,
      line23_cents: -100,
      rows_cents: -100,
      own_cents: 300,
      earmark_cents: -400,
    };
    const filer = { ...MONEY_FILER, raw_filings: [own, earmark] };
    expect(BMoneyFilerSchema.parse(filer).raw_filings).toEqual([own, earmark]);
    for (const invalid of [
      { own_cents: -501 },
      { rows: -1 },
      { line23_cents: -0.1 },
      { line23_cents: Number.MIN_SAFE_INTEGER - 1 },
    ])
      expect(moneySchemas.RawFilingSchema.safeParse({ ...own, ...invalid }).success).toBe(false);
    expect(BMoneyFilerSchema.safeParse({ ...filer, line23_itemised_cents: -1 }).success).toBe(
      false,
    );
  });

  failsWith([
    [
      'money_filers_status_source_check',
      BMoneyFilerSchema,
      { ...MONEY_FILER, itemised_from: 'bulk' },
    ],
    [
      'money_filers_receipts_mix_check',
      BMoneyFilerSchema,
      { ...MONEY_FILER, receipts_individuals_cents: 100_000 },
    ],
    ['money_filers_notice_check', BMoneyFilerSchema, { ...MONEY_FILER, ie_notice_cents: 5000 }],
    [
      'raw_filings must be in coverage_from order',
      BMoneyFilerSchema,
      { ...MONEY_FILER, raw_filings: [RAW_FILING_2, RAW_FILING_1] },
    ],
    [
      'source_key must be the file number',
      BMoneyFilingSchema,
      { ...MONEY_FILING, source_key: '90000002' },
    ],
    ['money_filings_report_name_check', BMoneyFilingSchema, { ...MONEY_FILING, report_name: null }],
    [
      'money_filings_coverage_check',
      BMoneyFilingSchema,
      { ...MONEY_FILING, coverage_from: '2026-04-01' },
    ],
    ['money_filings_amends_check', BMoneyFilingSchema, { ...MONEY_FILING, amends: 90_000_001 }],
  ]);
});

describe('finance link refinements', () => {
  failsWith([
    ['finance_filer_links_cycle_check', BFinanceFilerLinkSchema, { ...FINANCE_LINK, cycle: 2025 }],
    [
      'finance_filer_links_shape_check',
      BFinanceFilerLinkSchema,
      { ...FINANCE_LINK, committee_name: null },
    ],
    [
      'finance_filer_links_link_kind_check',
      BFinanceFilerLinkSchema,
      { ...FINANCE_LINK, link_kind: 'leadership_pac', campaign_group: null },
    ],
    [
      'finance_filer_links_campaign_group_check',
      BFinanceFilerLinkSchema,
      { ...FINANCE_LINK, link_kind: 'jfc', fec_designation: 'J' },
    ],
    [
      'finance_filer_links_name_match_check',
      BFinanceFilerLinkSchema,
      {
        ...STATE_FINANCE_LINK,
        method: 'name_match',
        scope: 'WA',
        source_key: 'bioguide:X000001|WA:FIX001|2025',
      },
    ],
    [
      'finance_filer_links_reviewed_check',
      BFinanceFilerLinkSchema,
      { ...FINANCE_LINK, reviewed_on: null },
    ],
  ]);

  it('a Louisiana name_match link parses', () => {
    const louisiana = {
      ...STATE_FINANCE_LINK,
      scope: 'LA',
      method: 'name_match',
      reviewed_on: null,
    };
    expect(messages(BFinanceFilerLinkSchema, louisiana)).toEqual([]);
  });
});

describe('receipt refinements', () => {
  const VIA = {
    ...DIRECT_RECEIPT,
    channel: 'via_jfc',
    via_committee_id: 'C99999904',
    via_committee_name: 'FIXTURE VICTORY FUND',
    jfc_own_cents: 10_000,
  };
  failsWith([
    ['money_receipts_individuals_count_check', BMoneyReceiptSchema, { ...RECEIPT, count: 4 }],
    [
      'money_receipts_small_group_check',
      BMoneyReceiptSchema,
      { ...SMALL_GROUP, amount_net_cents: 2_500_000 },
    ],
    [
      'money_receipts_net_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, refunds_cents: 0, refund_source: null },
    ],
    [
      'money_receipts_refund_source_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, refunds_cents: 10_000, refund_source: null, amount_net_cents: 2_590_000 },
    ],
    [
      'money_receipts_source_rules_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, built_from: 'bulk_pas2' },
    ],
    [
      'money_receipts_election_year_check',
      BMoneyReceiptSchema,
      { ...DIRECT_RECEIPT, election_year: 2026 },
    ],
    [
      'money_receipts_max_single_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, max_single_cents: 5_000_000_001 },
    ],
    ['money_receipts_cycle_check', BMoneyReceiptSchema, { ...RECEIPT, cycle: 2025 }],
    [
      'money_receipts_channel_shape_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, candidate_id: 'H0ZZ00000' },
    ],
    [
      'money_receipts_jfc_transfer_check',
      BMoneyReceiptSchema,
      {
        ...DIRECT_RECEIPT,
        channel: 'jfc_transfer',
        built_from: 'bulk_oth',
        recipient_kind: 'leadership_pac',
      },
    ],
    ['money_receipts_via_check', BMoneyReceiptSchema, { ...VIA, jfc_own_cents: 0 }],
    [
      'money_receipts_via_check',
      BMoneyReceiptSchema,
      { ...DIRECT_RECEIPT, via_committee_name: 'FIXTURE' },
    ],
    ['money_receipts_count_check', BMoneyReceiptSchema, { ...IE_RECEIPT, count: 3 }],
    [
      'money_receipts_notice_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, notice_cents: 5000, notices_from: '2026-09-01' },
    ],
    [
      'money_receipts_matched_by_name_check',
      BMoneyReceiptSchema,
      { ...RECEIPT, matched_by_name: true },
    ],
  ]);

  it('an ie_support row from bulk_pas2 parses (D-583 item 1), and a via_jfc row with its committee', () => {
    expect(messages(BMoneyReceiptSchema, IE_RECEIPT)).toEqual([]);
    expect(messages(BMoneyReceiptSchema, VIA)).toEqual([]);
    expect(
      messages(BMoneyReceiptSchema, {
        ...IE_RECEIPT,
        notice_cents: 5000,
        notices_from: '2026-09-01',
      }),
    ).toEqual([]);
  });
});

describe('state receipt rows', () => {
  const STATE_DIRECT = {
    ...DIRECT_RECEIPT,
    source_key: 'ZZ:2025:FIX001:state:ZZ:fixture-donor-association:state_direct',
    scope: 'ZZ',
    cycle: 2025,
    channel: 'state_direct',
    entity_key: 'state:ZZ:fixture-donor-association',
    committee_id: null,
    recipient_committee_id: null,
    state_filer_id: 'FIX001',
    recipient_kind: 'campaign',
    amount_net_cents: 150_000,
    gross_cents: 150_000,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    voids_unloaded_cents: null,
    count: 2,
    built_from: 'state_file',
    max_single_cents: null,
    through: '2025-06-30',
    source_files: null,
    source_url: 'https://money.example.test/report/1',
    filer_status: 'complete',
  };
  const STATE_IE = {
    ...STATE_DIRECT,
    source_key: 'ZZ:2025:FIX001:state:ZZ:fixture-donor-association:state_ie:support',
    channel: 'state_ie',
    election_year: 2025,
    position: 'support',
    recipient_kind: null,
    count: null,
    count_kind: 'none',
    max_single_cents: 150_000,
  };

  it('a state_direct row with source_files null parses', () => {
    expect(messages(BMoneyReceiptSchema, STATE_DIRECT)).toEqual([]);
  });

  it('a state_direct row with source_files [1] fails money_receipts_small_group_check', () => {
    expect(messages(BMoneyReceiptSchema, { ...STATE_DIRECT, source_files: [1] })).toEqual([
      'money_receipts_small_group_check',
    ]);
  });

  it('a direct row with source_files null fails money_receipts_small_group_check', () => {
    expect(messages(BMoneyReceiptSchema, { ...DIRECT_RECEIPT, source_files: null })).toEqual([
      'money_receipts_small_group_check',
    ]);
    expect(
      messages(BMoneyReceiptSchema, { ...DIRECT_RECEIPT, source_files: [] }).length,
    ).toBeGreaterThan(0);
  });

  it('a state_ie row with position support, election_year and source_files null parses', () => {
    expect(messages(BMoneyReceiptSchema, STATE_IE)).toEqual([]);
    expect(messages(BMoneyReceiptSchema, { ...STATE_IE, source_files: [90_000_001] })).toEqual([
      'money_receipts_small_group_check',
    ]);
  });
});

describe('person cycle refinements', () => {
  failsWith([
    [
      'money_person_cycles_cycle_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, window_first_cycle: 2028 },
    ],
    [
      'money_person_cycles_cycle_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, cycle: 2025, window_first_cycle: 2025 },
    ],
    ['money_person_cycles_seat_check', BMoneyPersonCycleSchema, { ...PERSON_CYCLE, seat_class: 2 }],
    [
      'money_person_cycles_window_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, window_from: '2025-01-01' },
    ],
    [
      'money_person_cycles_form3l_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, form3l_lobbyist_count: 5 },
    ],
    [
      'money_person_cycles_candidate_ids_check',
      BMoneyPersonCycleSchema,
      { ...STATE_PERSON_CYCLE, candidate_ids: ['H0ZZ00000'] },
    ],
    [
      'linked_committees must be the committee form for federal and the filer form otherwise',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, linked_committees: STATE_PERSON_CYCLE.linked_committees },
    ],
    [
      'type_breakdown must follow the fec_kind order, each kind once',
      BMoneyPersonCycleSchema,
      {
        ...PERSON_CYCLE,
        type_breakdown: [
          { fec_kind: 'party', cents: 1 },
          { fec_kind: 'party', cents: 2 },
        ],
      },
    ],
    [
      'type_breakdown must follow the fec_kind order, each kind once',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, type_breakdown: [...PERSON_CYCLE.type_breakdown].reverse() },
    ],
    [
      'a state scope has no platform totals',
      BMoneyPersonCycleSchema,
      {
        ...STATE_PERSON_CYCLE,
        platform_totals: [
          { entity_key: 'fec:C99999905', amount_cents: 100, contribution_count: 5 },
        ],
      },
    ],
  ]);
});

describe('comparison refinements', () => {
  failsWith([
    [
      'money_comparisons_shape_check',
      BMoneyComparisonSchema,
      { ...COMPARISON_ALL, campaigns_count: 12 },
    ],
    [
      'money_comparisons_median_check',
      BMoneyComparisonSchema,
      { ...COMPARISON, campaigns_count: 9 },
    ],
    [
      'money_comparisons_spender_check',
      BMoneyComparisonSchema,
      { ...COMPARISON_ALL, channel: 'earmarked_through' },
    ],
    [
      'money_comparisons_spender_check',
      BMoneyComparisonSchema,
      { ...COMPARISON_ALL, spender_candidate_count: null },
    ],
  ]);
});

describe('resolution and label rows of the money file list', () => {
  it('parse with the shared schemas', () => {
    expect(BOverrideResolutionSchema.safeParse(OVERRIDE_RESOLUTION).success).toBe(true);
    expect(BRecordReportResolutionSchema.safeParse(REPORT_RESOLUTION).success).toBe(true);
    expect(BLabelChangeSchema.safeParse(LABEL_CHANGE).success).toBe(true);
  });
});

describe('topic list refinements', () => {
  it('a listed topic link of each basis parses', () => {
    expect(messages(BEntityTopicLinkSchema, TOPIC_LINK)).toEqual([]);
    expect(messages(BEntityTopicLinkSchema, OWN_STATEMENT)).toEqual([]);
    expect(messages(BEntityTopicLinkSchema, CONNECTED_ORG)).toEqual([]);
    expect(messages(BEntityTopicLinkSchema, { ...OWN_STATEMENT, status: 'withdrawn' })).toEqual([]);
  });

  failsWith([
    [
      'entity_topic_links_basis_shape_check',
      BEntityTopicLinkSchema,
      { ...TOPIC_LINK, quote: 'A fixture committee statement of purpose.' },
    ],
    [
      'entity_topic_links_basis_shape_check',
      BEntityTopicLinkSchema,
      { ...OWN_STATEMENT, connected_org_name: 'FIXTURE CORP' },
    ],
    [
      'entity_topic_links_basis_shape_check',
      BEntityTopicLinkSchema,
      { ...CONNECTED_ORG, connected_org_source: null },
    ],
    [
      'source_key must be the topic link key',
      BEntityTopicLinkSchema,
      { ...TOPIC_LINK, source_key: 'fec:C99999901|climate' },
    ],
    [
      'issue_money_lists_key_check',
      BIssueMoneyListSchema,
      { ...MONEY_LIST, source_key: 'climate' },
    ],
  ]);

  it('status queued, basis described_by and a lower-case scan term fail', () => {
    expect(BEntityTopicLinkSchema.safeParse({ ...TOPIC_LINK, status: 'queued' }).success).toBe(
      false,
    );
    expect(BEntityTopicLinkSchema.safeParse({ ...TOPIC_LINK, basis: 'described_by' }).success).toBe(
      false,
    );
    expect(BIssueMoneyListSchema.safeParse({ ...MONEY_LIST, scan_terms: ['israel'] }).success).toBe(
      false,
    );
    expect(BIssueMoneyListSchema.safeParse({ ...MONEY_LIST, scan_terms: [] }).success).toBe(false);
  });
});

describe('money file lists', () => {
  it('MONEY_FILES_R7 has 16 names in load order and MONEY_FILES_R6 is unchanged', () => {
    expect([...MONEY_FILES_R7]).toEqual([
      'entity_groups',
      'donor_entities',
      'donor_entity_names',
      'entity_links',
      'money_scopes',
      'money_filers',
      'money_filings',
      'finance_filer_links',
      'money_receipts',
      'money_person_cycles',
      'money_comparisons',
      'entity_topic_links',
      'issue_money_lists',
      'label_changes',
      'override_resolutions',
      'record_report_resolutions',
    ]);
    expect([...MONEY_FILES_R6]).toEqual(
      MONEY_FILES_R7.filter((f) => f !== 'entity_topic_links' && f !== 'issue_money_lists'),
    );
    expect(MONEY_FILES_R6).toHaveLength(14);
  });
});

// State lobbying rows (T-state_lobbying_rows): fixture rows in state ZZ, a made-up dataset id and
// Fixture-named employers and people; no real lobbying record.
const LOBBY_URL = 'https://data.example.test/resource/zz-fixture.json';
const EMPLOYER_YEAR = {
  source_key: 'lobby:ZZ:zz-fixture:employer-1',
  scope: 'ZZ',
  kind: 'employer_year',
  year: 2025,
  period_from: '2025-01-01',
  period_to: '2025-12-31',
  employer_display_name: 'Fixture Employer 1',
  employer_names_as_filed: ['FIXTURE EMPLOYER 1', 'Fixture Employer One'],
  entity_key: 'state:ZZ:fixture-employer-1',
  person_key: null,
  official_role_text: null,
  compensation_cents: 1_200_000,
  expenses_cents: 30_000,
  amount_cents: null,
  amount_text: null,
  benefit_kind: null,
  cross_check: 'agrees',
  cross_check_cents: 1_230_000,
  source_url: LOBBY_URL,
  checked_at: AT,
};
const OFFICIAL_EMPLOYMENT = {
  ...EMPLOYER_YEAR,
  source_key: 'lobby:ZZ:zz-fixture-l7:official.1',
  kind: 'official_employment',
  period_from: null,
  period_to: null,
  entity_key: null,
  person_key: 'fixture-member-1',
  official_role_text: 'Legislator',
  compensation_cents: null,
  expenses_cents: null,
  amount_cents: 500_000,
  amount_text: '$5,000 per year',
  benefit_kind: 'employment',
  cross_check: 'single_source',
  cross_check_cents: null,
};

describe('state lobbying rows', () => {
  it('an employer year and an official employment parse', () => {
    expect(messages(BStateLobbyingRowSchema, EMPLOYER_YEAR)).toEqual([]);
    expect(messages(BStateLobbyingRowSchema, OFFICIAL_EMPLOYMENT)).toEqual([]);
    expect(
      messages(BStateLobbyingRowSchema, {
        ...OFFICIAL_EMPLOYMENT,
        kind: 'official_benefit',
        benefit_kind: 'travel',
        amount_cents: null,
      }),
    ).toEqual([]);
  });

  it('the key set equals the columns', () => {
    // The table's columns minus id and created_at, with entity_id and person_id named by key.
    expect(Object.keys(BStateLobbyingRowSchema.shape).sort()).toEqual(
      [
        'source_key',
        'scope',
        'kind',
        'year',
        'period_from',
        'period_to',
        'employer_display_name',
        'employer_names_as_filed',
        'entity_key',
        'person_key',
        'official_role_text',
        'compensation_cents',
        'expenses_cents',
        'amount_cents',
        'amount_text',
        'benefit_kind',
        'cross_check',
        'cross_check_cents',
        'source_url',
        'checked_at',
      ].sort(),
    );
  });

  it('refuses an unknown key', () => {
    expect(BStateLobbyingRowSchema.safeParse({ ...EMPLOYER_YEAR, lobbyist: 'x' }).success).toBe(
      false,
    );
  });

  failsWith([
    [
      'state_lobbying_rows_person_check',
      BStateLobbyingRowSchema,
      { ...EMPLOYER_YEAR, person_key: 'fixture-member-1' },
    ],
    [
      'state_lobbying_rows_person_check',
      BStateLobbyingRowSchema,
      { ...OFFICIAL_EMPLOYMENT, person_key: null },
    ],
    [
      'state_lobbying_rows_cross_check',
      BStateLobbyingRowSchema,
      { ...EMPLOYER_YEAR, cross_check: 'conflict', cross_check_cents: null },
    ],
    [
      'state_lobbying_rows_cross_check',
      BStateLobbyingRowSchema,
      { ...EMPLOYER_YEAR, cross_check: 'single_source' },
    ],
    [
      'state_lobbying_rows_cross_check',
      BStateLobbyingRowSchema,
      { ...OFFICIAL_EMPLOYMENT, cross_check: 'agrees', cross_check_cents: 500_000 },
    ],
    [
      'state_lobbying_rows_benefit_check',
      BStateLobbyingRowSchema,
      { ...EMPLOYER_YEAR, amount_text: '$5,000' },
    ],
    [
      'state_lobbying_rows_benefit_check',
      BStateLobbyingRowSchema,
      { ...OFFICIAL_EMPLOYMENT, benefit_kind: null },
    ],
  ]);

  it('refuses an http source_url', () => {
    expect(
      BStateLobbyingRowSchema.safeParse({
        ...EMPLOYER_YEAR,
        source_url: 'http://data.example.test/x',
      }).success,
    ).toBe(false);
  });

  it('refuses a malformed key, a bad scope, kind or year, a negative amount and long texts', () => {
    const bad: Record<string, unknown>[] = [
      { source_key: 'lobby:zz:zz-fixture:1' },
      { source_key: 'lobby:ZZ:zz-fixture:a/b' },
      { source_key: `lobby:ZZ:zz-fixture:${'1'.repeat(81)}` },
      { scope: 'Z1' },
      { kind: 'registration' },
      { year: 1999 },
      { year: 2101 },
      { compensation_cents: -1 },
      { cross_check_cents: -1 },
      { employer_names_as_filed: [] },
      { employer_names_as_filed: Array.from({ length: 21 }, (_, i) => `FIXTURE ${String(i)}`) },
      { employer_names_as_filed: ['x'.repeat(201)] },
      { entity_key: 'lobby-employer:ZZ:fixture' },
    ];
    for (const change of bad) {
      expect(BStateLobbyingRowSchema.safeParse({ ...EMPLOYER_YEAR, ...change }).success).toBe(
        false,
      );
    }
    expect(
      BStateLobbyingRowSchema.safeParse({ ...OFFICIAL_EMPLOYMENT, amount_text: 'x'.repeat(301) })
        .success,
    ).toBe(false);
    expect(
      BStateLobbyingRowSchema.safeParse({ ...OFFICIAL_EMPLOYMENT, benefit_kind: 'meal' }).success,
    ).toBe(false);
  });
});

describe('the money kind file list', () => {
  it('MONEY_KIND_FILES is revision 7 with state_lobbying_rows and the two category files after the topic lists', () => {
    expect([...MONEY_KIND_FILES]).toEqual([
      ...MONEY_FILES_R7.slice(0, MONEY_FILES_R7.indexOf('issue_money_lists') + 1),
      'state_lobbying_rows',
      'donor_categories',
      'money_category_breakdowns',
      'money_win_benchmarks',
      'money_spending_lines',
      'money_spending_payees',
      'money_reports',
      'money_seat_cycles',
      ...MONEY_FILES_R7.slice(MONEY_FILES_R7.indexOf('issue_money_lists') + 1),
    ]);
  });

  it('state_lobbying_rows and the category files first appear at their revisions, which the loader accepts', () => {
    expect(MONEY_FILE_FIRST_REVISION).toEqual({
      state_lobbying_rows: STATE_LOBBYING_REVISION,
      donor_categories: DONOR_CATEGORIES_REVISION,
      money_category_breakdowns: DONOR_CATEGORIES_REVISION,
      money_win_benchmarks: WIN_BENCHMARKS_REVISION,
      money_spending_lines: SPENDING_LINES_REVISION,
      money_spending_payees: SPENDING_LINES_REVISION,
      money_reports: CAMPAIGN_FIGURES_REVISION,
      money_seat_cycles: CAMPAIGN_FIGURES_REVISION,
    });
    expect(CAMPAIGN_FIGURES_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
    expect(KindFileNameSchema.safeParse('money_reports').success).toBe(true);
    expect(KindFileNameSchema.safeParse('money_seat_cycles').success).toBe(true);
    expect(SPENDING_LINES_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
    expect(KindFileNameSchema.safeParse('money_spending_lines').success).toBe(true);
    expect(KindFileNameSchema.safeParse('money_spending_payees').success).toBe(true);
    expect(WIN_BENCHMARKS_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
    expect(KindFileNameSchema.safeParse('money_win_benchmarks').success).toBe(true);
    expect(STATE_LOBBYING_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
    expect(DONOR_CATEGORIES_REVISION).toBeLessThanOrEqual(LOADER_SCHEMA_REVISION);
    expect(KindFileNameSchema.safeParse('state_lobbying_rows').success).toBe(true);
    expect(KindFileNameSchema.safeParse('donor_categories').success).toBe(true);
    expect(KindFileNameSchema.safeParse('money_category_breakdowns').success).toBe(true);
  });

  it('MONEY_KIND_ROW_SCHEMAS has one strict schema per file and keeps the revision 7 ones', () => {
    expect(Object.keys(MONEY_KIND_ROW_SCHEMAS).sort()).toEqual([...MONEY_KIND_FILES].sort());
    for (const file of MONEY_FILES_R7) {
      expect(MONEY_KIND_ROW_SCHEMAS[file]).toBe(MONEY_ROW_SCHEMAS[file]);
    }
    expect(MONEY_KIND_ROW_SCHEMAS.state_lobbying_rows).toBe(BStateLobbyingRowSchema);
    expect(
      MONEY_KIND_ROW_SCHEMAS.state_lobbying_rows.safeParse({ ...EMPLOYER_YEAR, extra: 1 }).success,
    ).toBe(false);
  });
});

const WINNERS = [
  'bioguide:Z000001',
  'bioguide:Z000002',
  'bioguide:Z000003',
  'bioguide:Z000004',
  'bioguide:Z000005',
].map((person) => `${person}|federal|2024`);
const BENCHMARK = {
  source_key: 'federal|us-house|ZZ|2024',
  scope: 'federal',
  office_type_id: 'us-house',
  state: 'ZZ',
  level: 'federal',
  cycles: [2024, 2022],
  sample: 5,
  median_receipts_cents: 30_000_000,
  group_level: 'state',
  winner_person_cycles: WINNERS,
  checked_at: AT,
};

describe('the win benchmark row (D-943)', () => {
  it('a state row and a national row with no median parse', () => {
    expect(messages(BMoneyWinBenchmarkSchema, BENCHMARK)).toEqual([]);
    expect(
      messages(BMoneyWinBenchmarkSchema, {
        ...BENCHMARK,
        source_key: 'federal|us-senate|US|2024',
        office_type_id: 'us-senate',
        state: null,
        group_level: 'national',
        cycles: [2024],
        sample: 4,
        median_receipts_cents: null,
        winner_person_cycles: WINNERS.slice(0, 4),
      }),
    ).toEqual([]);
  });

  it('refuses a median under the floor, a missing median, a wrong key, group or order', () => {
    const bad: [Record<string, unknown>, string][] = [
      [
        { sample: 4, winner_person_cycles: WINNERS.slice(0, 4) },
        'money_win_benchmarks_median_check',
      ],
      [{ median_receipts_cents: null }, 'money_win_benchmarks_median_check'],
      [{ source_key: 'federal|us-house|ZZ|2022' }, 'source_key must be winBenchmarkKey of the row'],
      [{ group_level: 'national' }, 'money_win_benchmarks_group_check'],
      [{ cycles: [2025], source_key: 'federal|us-house|ZZ|2025' }, 'a federal cycle is even'],
      [
        { cycles: [2022, 2024], source_key: 'federal|us-house|ZZ|2022' },
        'cycles must be newest first, each once',
      ],
      [
        { winner_person_cycles: [...WINNERS].reverse() },
        'winner_person_cycles must hold sample keys in byte order, each once',
      ],
    ];
    for (const [change, message] of bad) {
      expect(messages(BMoneyWinBenchmarkSchema, { ...BENCHMARK, ...change })).toContain(message);
    }
    expect(BMoneyWinBenchmarkSchema.safeParse({ ...BENCHMARK, cycles: [] }).success).toBe(false);
    expect(BMoneyWinBenchmarkSchema.safeParse({ ...BENCHMARK, extra: 1 }).success).toBe(false);
  });

  it('winBenchmarkKey writes US for a national group', () => {
    expect(
      winBenchmarkKey({
        scope: 'federal',
        officeTypeId: 'us-senate',
        state: null,
        newestCycle: 2024,
      }),
    ).toBe('federal|us-senate|US|2024');
  });

  it('the benchmark median is medianCents on ten or more values and null under five', () => {
    expect(WIN_BENCHMARK_SAMPLE_FLOOR).toBe(5);
    expect(winBenchmarkMedianCents([1, 2, 3, 4])).toBeNull();
    expect(winBenchmarkMedianCents([500, 100, 300, 200, 400])).toBe(300);
    expect(winBenchmarkMedianCents([1, 2, 3, 4, 5, 8])).toBe(4);
    for (const amounts of [
      [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
      [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 7, 7],
      Array.from({ length: 41 }, (_, i) => (i * 7919) % 1000),
    ]) {
      expect(winBenchmarkMedianCents(amounts)).toBe(medianCents(amounts));
    }
    expect(() => winBenchmarkMedianCents([1, 2, 3, 4, -5])).toThrow(RangeError);
  });

  it('the person cycle carries the candidate contributions and loans, absent in earlier bundles, never on a state scope', () => {
    expect(
      messages(BMoneyPersonCycleSchema, {
        ...PERSON_CYCLE,
        candidate_contributions_cents: 0,
        candidate_loans_cents: 25_000_000,
      }),
    ).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, PERSON_CYCLE)).toEqual([]);
    expect(
      BMoneyPersonCycleSchema.safeParse({ ...PERSON_CYCLE, candidate_loans_cents: -1 }).success,
    ).toBe(false);
    expect(
      messages(BMoneyPersonCycleSchema, { ...STATE_PERSON_CYCLE, candidate_loans_cents: 1 }),
    ).toContain('a state scope has no candidate contributions or loans');
  });
});

describe('the totals check of a person cycle (D-944)', () => {
  const AGREES = {
    ...STATE_PERSON_CYCLE,
    second_source_cents: 1_000_500,
    second_source_url: 'https://fixture.example/report/1',
    totals_agreement: 'agrees',
  };

  it('a state person cycle with agrees, a figure and an https URL parses', () => {
    expect(messages(BMoneyPersonCycleSchema, AGREES)).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, { ...AGREES, totals_agreement: 'conflict' })).toEqual(
      [],
    );
    expect(
      messages(BMoneyPersonCycleSchema, {
        ...STATE_PERSON_CYCLE,
        totals_agreement: 'no_second_source',
      }),
    ).toEqual([]);
  });

  it('a row with none of the three fields parses with all three null', () => {
    const parsed = BMoneyPersonCycleSchema.parse(STATE_PERSON_CYCLE);
    expect(parsed.second_source_cents).toBeNull();
    expect(parsed.second_source_url).toBeNull();
    expect(parsed.totals_agreement).toBeNull();
    expect(BMoneyPersonCycleSchema.parse(PERSON_CYCLE).totals_agreement).toBeNull();
  });

  failsWith([
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...STATE_PERSON_CYCLE, totals_agreement: 'conflict' },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...AGREES, second_source_url: null },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...AGREES, totals_agreement: 'no_second_source' },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...STATE_PERSON_CYCLE, second_source_cents: 1 },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, totals_agreement: 'no_second_source' },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, second_source_cents: 1_000_000 },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, second_source_url: 'https://fixture.example/report/1' },
    ],
    [
      'money_person_cycles_agreement_check',
      BMoneyPersonCycleSchema,
      {
        ...PERSON_CYCLE,
        second_source_cents: 1_000_500,
        second_source_url: 'https://fixture.example/report/1',
        totals_agreement: 'agrees',
      },
    ],
  ]);

  it('a figure that is not whole, a URL that is not https and an unknown value are refused', () => {
    expect(BMoneyPersonCycleSchema.safeParse({ ...AGREES, second_source_cents: 1.5 }).success).toBe(
      false,
    );
    expect(
      BMoneyPersonCycleSchema.safeParse({
        ...AGREES,
        second_source_url: 'http://fixture.example/report/1',
      }).success,
    ).toBe(false);
    expect(
      BMoneyPersonCycleSchema.safeParse({ ...AGREES, totals_agreement: 'unknown' }).success,
    ).toBe(false);
  });
});

describe('the gift figures and the missing report of a person cycle (D-1110, D-1117)', () => {
  const GIFTS = {
    gift_donor_count: 5,
    gift_count: 5,
    gift_cents: 250_000,
    gift_median_cents: 25_000,
    gift_through: '2026-06-30',
  };
  const NO_REPORT = {
    ...STATE_PERSON_CYCLE,
    coverage: 'no_report',
    no_report_reason: 'office_exempt',
    no_report_threshold_cents: null,
    no_report_url: 'https://fixture.example/law/1',
  };

  it('five donors with five gifts parse on a federal and a state row, and a row with no new field parses', () => {
    expect(messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...GIFTS })).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, { ...STATE_PERSON_CYCLE, ...GIFTS })).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, PERSON_CYCLE)).toEqual([]);
    expect(
      messages(BMoneyPersonCycleSchema, {
        ...PERSON_CYCLE,
        ...Object.fromEntries(Object.keys(GIFTS).map((field) => [field, null])),
      }),
    ).toEqual([]);
  });

  it('five gifts of one donor, and four donors with any number of gifts, are refused', () => {
    for (const gift_donor_count of [0, 1, 4]) {
      expect(
        BMoneyPersonCycleSchema.safeParse({
          ...PERSON_CYCLE,
          ...GIFTS,
          gift_donor_count,
          gift_count: 500,
        }).success,
      ).toBe(false);
    }
    expect(GIFT_DONOR_FLOOR).toBe(5);
  });

  it.each(Object.keys(GIFTS))('%s alone missing is refused', (field) => {
    expect(
      messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...GIFTS, [field]: null }),
    ).toContain('money_person_cycles_gifts_check');
  });

  it('a median too large for the sum of the gifts is refused', () => {
    expect(
      messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...GIFTS, gift_median_cents: 83_334 }),
    ).toEqual(['the median gift does not fit the sum of the gifts']);
    expect(
      messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...GIFTS, gift_median_cents: 83_333 }),
    ).toEqual([]);
  });

  it('a sum or a median of zero is refused', () => {
    for (const field of ['gift_cents', 'gift_median_cents']) {
      expect(
        BMoneyPersonCycleSchema.safeParse({ ...PERSON_CYCLE, ...GIFTS, [field]: 0 }).success,
      ).toBe(false);
    }
  });

  failsWith([
    [
      'money_person_cycles_gifts_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, ...GIFTS, gift_donor_count: 6 },
    ],
    [
      'money_person_cycles_small_donor_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, small_donor_cents: 0 },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...NO_REPORT, no_report_reason: null },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...NO_REPORT, no_report_url: null },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...NO_REPORT, coverage: 'covered' },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...NO_REPORT, no_report_reason: 'declared_under' },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...NO_REPORT, no_report_reason: 'none_on_file' },
    ],
    [
      'money_person_cycles_no_report_check',
      BMoneyPersonCycleSchema,
      { ...STATE_PERSON_CYCLE, no_report_threshold_cents: 50_000 },
    ],
  ]);

  it('small donor money and a threshold of zero parse on a state row', () => {
    expect(
      messages(BMoneyPersonCycleSchema, {
        ...STATE_PERSON_CYCLE,
        small_donor_cents: 0,
        itemisation_threshold_cents: 0,
      }),
    ).toEqual([]);
    expect(
      BMoneyPersonCycleSchema.safeParse({ ...PERSON_CYCLE, itemisation_threshold_cents: -1 })
        .success,
    ).toBe(false);
  });

  it('each reason parses with its law, and the two that rest on an amount with it', () => {
    for (const no_report_reason of NO_REPORT_REASONS) {
      expect(
        messages(BMoneyPersonCycleSchema, {
          ...NO_REPORT,
          no_report_reason,
          no_report_threshold_cents: 50_000,
        }),
        no_report_reason,
      ).toEqual([]);
    }
    for (const no_report_reason of ['office_exempt', 'none_listed']) {
      expect(messages(BMoneyPersonCycleSchema, { ...NO_REPORT, no_report_reason })).toEqual([]);
    }
    for (const bad of [
      { no_report_reason: 'unknown' },
      { no_report_threshold_cents: 0 },
      { no_report_url: 'http://fixture.example/law/1' },
    ]) {
      expect(BMoneyPersonCycleSchema.safeParse({ ...NO_REPORT, ...bad }).success).toBe(false);
    }
  });

  it('a scope names the page of its itemisation law, https only, or none', () => {
    const scope = { ...STATE_SCOPE, itemisation_rule_url: 'https://fixture.example/law/2' };
    expect(messages(BMoneyScopeSchema, scope)).toEqual([]);
    expect(messages(BMoneyScopeSchema, { ...scope, itemisation_rule_url: null })).toEqual([]);
    expect(
      BMoneyScopeSchema.safeParse({ ...scope, itemisation_rule_url: 'http://fixture.example/2' })
        .success,
    ).toBe(false);
  });

  it('auto_link is a state or local filer link with no review date', () => {
    const link = { ...STATE_FINANCE_LINK, method: 'auto_link', reviewed_on: null };
    expect(messages(BFinanceFilerLinkSchema, link)).toEqual([]);
    expect(messages(BFinanceFilerLinkSchema, { ...link, scope: 'ZZ-TOWN' })).toEqual([]);
    expect(messages(BFinanceFilerLinkSchema, { ...link, reviewed_on: '2026-01-01' })).toEqual([
      'finance_filer_links_auto_link_check',
    ]);
    expect(
      messages(BFinanceFilerLinkSchema, {
        ...FINANCE_LINK,
        method: 'auto_link',
        reviewed_on: null,
      }),
    ).toEqual(['finance_filer_links_auto_link_check']);
  });
});

const SPEND_LINE = {
  source_key: 'fec:2026:C99999811:spend:advertising',
  scope: 'federal',
  cycle: 2026,
  filer_kind: 'fec_committee',
  fec_committee_id: 'C99999811',
  state_filer_id: null,
  purpose: 'advertising',
  basis: 'filed_code',
  amount_cents: 1_500_000,
  count: 2,
  filer_itemised_cents: 1_550_000,
  second_source_cents: 2_000_000,
  second_source_url: 'https://www.fec.gov/data/committee/C99999811/?cycle=2026',
  totals_agreement: 'agrees',
  built_from: 'bulk_oppexp',
  through: '2026-09-30',
  source_url:
    'https://www.fec.gov/data/disbursements/?committee_id=C99999811&two_year_transaction_period=2026',
  source_files: [90000001],
  checked_at: AT,
  individual_payees_cents: 40_000,
  individual_payees_few: false,
};
const STATE_SPEND_LINE = {
  ...SPEND_LINE,
  source_key: 'ZZ:2025:FIXTURE-0001:spend:not_categorised',
  scope: 'ZZ',
  cycle: 2025,
  filer_kind: 'state_filer',
  fec_committee_id: null,
  state_filer_id: 'FIXTURE-0001',
  purpose: 'not_categorised',
  basis: 'none',
  second_source_cents: null,
  second_source_url: null,
  totals_agreement: 'no_second_source',
  built_from: 'state_file',
  source_url: 'https://fixture.example/report/1',
  source_files: null,
  individual_payees_cents: null,
  individual_payees_few: true,
};
const SPEND_PAYEE = {
  source_key: 'fec:2026:C99999811:spend:advertising:payee:0123456789abcdef',
  line_source_key: 'fec:2026:C99999811:spend:advertising',
  scope: 'federal',
  cycle: 2026,
  purpose: 'advertising',
  payee_name: 'FIXTURE MEDIA LLC',
  payee_entity: 'ORG',
  amount_cents: 1_000_000,
  count: 1,
  latest_date: '2026-09-15',
  source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999811/90000001/',
  checked_at: AT,
};

/** The string fields that take any text: no enum, pattern, format or constant narrows them. */
function freeTextFields(schema: z.ZodType): string[] {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>;
  };
  const free: string[] = [];
  for (const [name, prop] of Object.entries(json.properties ?? {})) {
    const options = ((prop as { anyOf?: unknown[] }).anyOf ?? [prop]) as {
      type?: string;
      enum?: unknown;
      pattern?: unknown;
      format?: unknown;
      const?: unknown;
    }[];
    if (
      options.some(
        (o) =>
          o.type === 'string' &&
          o.enum === undefined &&
          o.pattern === undefined &&
          o.format === undefined &&
          o.const === undefined,
      )
    ) {
      free.push(name);
    }
  }
  return free.sort();
}

describe('the spending lines and payees (D-942 O-O)', () => {
  it('a federal line, a state line and an organisation payee parse', () => {
    expect(messages(BMoneySpendingLineSchema, SPEND_LINE)).toEqual([]);
    expect(messages(BMoneySpendingLineSchema, STATE_SPEND_LINE)).toEqual([]);
    expect(messages(BMoneySpendingPayeeSchema, SPEND_PAYEE)).toEqual([]);
    expect(
      messages(BMoneySpendingLineSchema, {
        ...STATE_SPEND_LINE,
        scope: 'ZZ-KING',
        source_key: 'ZZ-KING:2025:FIXTURE-0001:spend:not_categorised',
      }),
    ).toEqual([]);
    expect(
      spendingLineKey({ scope: 'ZZ', cycle: 2025, filerId: 'FIXTURE-0001', purpose: 'travel' }),
    ).toBe('ZZ:2025:FIXTURE-0001:spend:travel');
  });

  it('the key sets equal the columns', () => {
    expect(Object.keys(BMoneySpendingLineSchema.shape).sort()).toEqual(
      [
        'source_key',
        'scope',
        'cycle',
        'filer_kind',
        'fec_committee_id',
        'state_filer_id',
        'purpose',
        'basis',
        'amount_cents',
        'count',
        'filer_itemised_cents',
        'second_source_cents',
        'second_source_url',
        'totals_agreement',
        'built_from',
        'through',
        'source_url',
        'source_files',
        'checked_at',
        'individual_payees_cents',
        'individual_payees_few',
      ].sort(),
    );
    expect(Object.keys(BMoneySpendingPayeeSchema.shape).sort()).toEqual(
      [
        'source_key',
        'line_source_key',
        'scope',
        'cycle',
        'purpose',
        'payee_name',
        'payee_entity',
        'amount_cents',
        'count',
        'latest_date',
        'source_url',
        'checked_at',
      ].sort(),
    );
  });

  it('the line schema has no text field', () => {
    // Only its own key takes free text; every other string is a code, an id, a date or a URL.
    expect(freeTextFields(BMoneySpendingLineSchema)).toEqual(['source_key']);
  });

  it("payee_name is the payee schema's only text field", () => {
    expect(freeTextFields(BMoneySpendingPayeeSchema)).toEqual([
      'line_source_key',
      'payee_name',
      'source_key',
    ]);
  });

  failsWith([
    [
      'money_spending_lines_filer_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, state_filer_id: 'FIXTURE-0001' },
    ],
    [
      'money_spending_lines_basis_check',
      BMoneySpendingLineSchema,
      {
        ...SPEND_LINE,
        source_key: 'fec:2026:C99999811:spend:not_categorised',
        purpose: 'not_categorised',
      },
    ],
    [
      'money_spending_lines_basis_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, basis: 'none' },
    ],
    [
      'money_spending_lines_individuals_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, individual_payees_few: true },
    ],
    [
      'money_spending_lines_agreement_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, totals_agreement: 'no_second_source' },
    ],
    [
      'money_spending_lines_agreement_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, second_source_cents: null, second_source_url: null },
    ],
    [
      'money_spending_lines_built_from_check',
      BMoneySpendingLineSchema,
      { ...STATE_SPEND_LINE, source_files: [90000001] },
    ],
    [
      'money_spending_lines_built_from_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, built_from: 'state_file' },
    ],
    [
      'money_spending_lines_cycle_check',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, cycle: 2025, source_key: 'fec:2025:C99999811:spend:advertising' },
    ],
    [
      'source_key must be spendingLineKey of the row',
      BMoneySpendingLineSchema,
      { ...SPEND_LINE, purpose: 'travel' },
    ],
    [
      'payee_name must hold no personal data',
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, payee_name: 'FIXTURE MEDIA 100 MAIN STREET' },
    ],
    [
      "payee_name must not have a person's LAST, FIRST shape",
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, payee_name: 'SMITH, JOHN' },
    ],
    [
      'payee_entity must be an FEC organisation code',
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, payee_entity: 'IND' },
    ],
    [
      'line_source_key must name a line of the same scope, cycle and purpose',
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, purpose: 'travel' },
    ],
    [
      'source_key must be the line key, :payee: and 16 hex',
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, source_key: 'fec:2026:C99999811:spend:advertising:payee:FIXTURE' },
    ],
    [
      'payee_name must have its whitespace collapsed',
      BMoneySpendingPayeeSchema,
      { ...SPEND_PAYEE, payee_name: 'FIXTURE  MEDIA LLC' },
    ],
  ]);

  it("an organisation's name with a comma still parses as a payee (D-1060 item 2)", () => {
    expect(
      messages(BMoneySpendingPayeeSchema, { ...SPEND_PAYEE, payee_name: 'SMITH CONSULTING, LLC' }),
    ).toEqual([]);
  });

  it('a federal line with a state filer id fails', () => {
    expect(messages(BMoneySpendingLineSchema, { ...SPEND_LINE, state_filer_id: 'X1' })).toContain(
      'money_spending_lines_filer_check',
    );
  });

  it('not_categorised with basis filed_code fails', () => {
    expect(
      messages(BMoneySpendingLineSchema, {
        ...SPEND_LINE,
        source_key: 'fec:2026:C99999811:spend:not_categorised',
        purpose: 'not_categorised',
        basis: 'filed_code',
      }),
    ).toEqual(['money_spending_lines_basis_check']);
  });

  it('individual_payees_cents with individual_payees_few fails', () => {
    expect(
      messages(BMoneySpendingLineSchema, {
        ...SPEND_LINE,
        individual_payees_cents: 40_000,
        individual_payees_few: true,
      }),
    ).toEqual(['money_spending_lines_individuals_check']);
  });

  it('a text field, a negative amount, a payee count of 0 and an http link are refused', () => {
    expect(BMoneySpendingLineSchema.safeParse({ ...SPEND_LINE, purpose_text: 'X' }).success).toBe(
      false,
    );
    expect(BMoneySpendingLineSchema.safeParse({ ...SPEND_LINE, amount_cents: -1 }).success).toBe(
      false,
    );
    expect(BMoneySpendingPayeeSchema.safeParse({ ...SPEND_PAYEE, count: 0 }).success).toBe(false);
    expect(
      BMoneySpendingLineSchema.safeParse({ ...SPEND_LINE, source_url: 'http://www.fec.gov/x' })
        .success,
    ).toBe(false);
    expect(BMoneySpendingLineSchema.safeParse({ ...SPEND_LINE, scope: 'zz' }).success).toBe(false);
  });
});

describe('local scopes', () => {
  const LOCAL = 'ZZ-TOWN';
  const localDonor = {
    ...DONOR_ENTITY,
    entity_type: 'state_donor',
    scope: LOCAL,
    source_key: `state:${LOCAL}:fixture-donor`,
    fec_committee_id: null,
    fec_committee_type: null,
    fec_designation: null,
    fec_org_type: null,
    is_lobbyist_registrant: null,
    is_conduit: null,
    is_platform: null,
    is_major: null,
    major_channel: null,
    major_cycle: null,
    major_amount_cents: null,
  };
  const localReceipt = {
    ...DIRECT_RECEIPT,
    source_key: `${LOCAL}:2025:FIX001:state:${LOCAL}:fixture-donor:state_direct`,
    scope: LOCAL,
    cycle: 2025,
    channel: 'state_direct',
    entity_key: `state:${LOCAL}:fixture-donor`,
    committee_id: null,
    recipient_committee_id: null,
    state_filer_id: 'FIX001',
    recipient_kind: 'campaign',
    amount_net_cents: 150_000,
    gross_cents: 150_000,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    voids_unloaded_cents: null,
    count: 2,
    built_from: 'state_file',
    max_single_cents: null,
    through: '2025-06-30',
    source_files: null,
    source_url: 'https://money.example.test/report/1',
    filer_status: 'complete',
  };
  const LOCAL_BREAKDOWN = {
    source_key: `${LOCAL}|2025|person|bioguide:X000001|committees`,
    cycle: 2025,
    subject_kind: 'person',
    person_key: 'bioguide:X000001',
    entity_key: null,
    givers: 'committees',
    withheld: null,
    base_cents: 0,
    lines: [],
    smaller_cents: null,
    smaller_includes_not_classified: false,
    not_classified_cents: 0,
    agreement: 'no_second_source',
    second_source_cents: null,
    scheme_version: 'fixture-1',
    source_url: 'https://money.example.test/report/1',
    checked_at: AT,
  };
  const rows: [string, z.ZodType, Record<string, unknown>][] = [
    ['donor_entities', BDonorEntitySchema, localDonor],
    ['money_scopes', BMoneyScopeSchema, { ...STATE_SCOPE, source_key: LOCAL, scope: LOCAL }],
    [
      'finance_filer_links',
      BFinanceFilerLinkSchema,
      { ...STATE_FINANCE_LINK, source_key: `bioguide:X000001|${LOCAL}:FIX001|2025`, scope: LOCAL },
    ],
    ['money_receipts', BMoneyReceiptSchema, localReceipt],
    [
      'money_person_cycles',
      BMoneyPersonCycleSchema,
      { ...STATE_PERSON_CYCLE, source_key: `bioguide:X000001|${LOCAL}|2025`, scope: LOCAL },
    ],
    [
      'money_win_benchmarks',
      BMoneyWinBenchmarkSchema,
      {
        ...BENCHMARK,
        source_key: `${LOCAL}|us-house|ZZ|2025`,
        scope: LOCAL,
        cycles: [2025, 2021],
      },
    ],
    [
      'money_category_breakdowns',
      BMoneyCategoryBreakdownSchema,
      { ...LOCAL_BREAKDOWN, scope: LOCAL },
    ],
  ];

  it.each(rows)('a %s row of a local scope parses as a state row does', (_file, schema, row) => {
    expect(messages(schema, row)).toEqual([]);
  });

  it.each(rows)('a %s row of scope NY- or ny-nyc fails', (_file, schema, row) => {
    for (const scope of ['NY-', 'ny-nyc', 'NY-A', 'NY-ABCDEFGHI']) {
      expect(messages(schema, { ...row, scope })).not.toEqual([]);
    }
  });

  it('a local donor keyed by another scope fails the key form check', () => {
    expect(
      messages(BDonorEntitySchema, { ...localDonor, source_key: 'state:ZZ-TOWNX:fixture-donor' }),
    ).toEqual(['donor_entities_key_form_check']);
    expect(
      messages(BDonorEntitySchema, { ...localDonor, source_key: 'state:ZZ:fixture-donor' }),
    ).toEqual(['donor_entities_key_form_check']);
  });

  it('the state and federal forms are unchanged', () => {
    expect(messages(BMoneyScopeSchema, STATE_SCOPE)).toEqual([]);
    expect(messages(BMoneyScopeSchema, FEDERAL_SCOPE)).toEqual([]);
    expect(messages(BFinanceFilerLinkSchema, STATE_FINANCE_LINK)).toEqual([]);
    expect(messages(BMoneyPersonCycleSchema, STATE_PERSON_CYCLE)).toEqual([]);
  });
});

const CAMPAIGN = {
  total_spent_cents: 4_000_000,
  candidate_loans_repaid_cents: 0,
  cash_on_hand_cents: 1_000_000,
  debts_cents: 0,
  balances_as_of: '2026-06-30',
  covered_from: '2025-01-01',
};
const PLACE = {
  place_base_cents: 1_000_000,
  home_state_cents: 600_000,
  home_district_cents: 200_000,
  district_unsure_cents: 100_000,
  place_gift_count: 100,
  place_min_donors: 5,
};
/** The gift figures the place shares are a part of: no gift is left without a state. */
const PLACED_GIFTS = {
  gift_donor_count: 60,
  gift_count: 100,
  gift_cents: 1_000_000,
  gift_median_cents: 5_000,
  gift_through: '2026-06-30',
};
const PLACED = { ...PLACED_GIFTS, ...PLACE };
const REPORT = {
  source_key: 'fec:2026:C99999903:report:2026-04-01:2026-06-30',
  scope: 'federal',
  cycle: 2026,
  filer_kind: 'fec_committee',
  fec_committee_id: 'C99999903',
  state_filer_id: null,
  report_name: 'July quarterly',
  coverage_from: '2026-04-01',
  coverage_through: '2026-06-30',
  filed_on: '2026-07-15',
  receipts_cents: 500_000,
  spent_cents: 400_000,
  cash_on_hand_cents: 100_000,
  debts_cents: 0,
  source_url: 'https://www.fec.gov/data/committee/C99999903/?cycle=2026',
  checked_at: AT,
};
const SEAT = {
  source_key: 'federal|fixture-office|2024-11-05|H0ZZ00000',
  scope: 'federal',
  cycle: 2024,
  office_key: 'fixture-office',
  election_date: '2024-11-05',
  finish: 'winner',
  person_key: 'bioguide:X000001',
  filer_kind: 'fec_candidate',
  fec_candidate_id: 'H0ZZ00000',
  state_filer_id: null,
  total_receipts_cents: 5_000_000,
  total_spent_cents: 4_000_000,
  through: '2024-12-31',
  source_url: 'https://www.fec.gov/data/candidate/H0ZZ00000/?cycle=2024',
  checked_at: AT,
};

describe('the campaign figures of a period (CAMPAIGN_FIGURES_REVISION)', () => {
  it('a period with them parses, federal, state and local, and one of an earlier revision without', () => {
    for (const row of [PERSON_CYCLE, STATE_PERSON_CYCLE]) {
      expect(messages(BMoneyPersonCycleSchema, row)).toEqual([]);
      expect(
        messages(BMoneyPersonCycleSchema, { ...row, ...CAMPAIGN, ...PLACED, covered_from: null }),
      ).toEqual([]);
    }
  });

  it('a filed zero stays zero, cash may be below zero, and nothing else may', () => {
    const zero = { ...CAMPAIGN, total_spent_cents: 0, cash_on_hand_cents: 0 };
    expect(BMoneyPersonCycleSchema.parse({ ...PERSON_CYCLE, ...zero })).toMatchObject(zero);
    expect(
      messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...CAMPAIGN, cash_on_hand_cents: -1 }),
    ).toEqual([]);
    for (const field of ['total_spent_cents', 'candidate_loans_repaid_cents', 'debts_cents']) {
      expect(
        BMoneyPersonCycleSchema.safeParse({ ...PERSON_CYCLE, ...CAMPAIGN, [field]: -1 }).success,
        field,
      ).toBe(false);
    }
  });

  failsWith([
    [
      'money_person_cycles_balances_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, cash_on_hand_cents: 0 },
    ],
    [
      'money_person_cycles_balances_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, balances_as_of: '2026-06-30' },
    ],
    [
      'covered_from must not be after through',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, covered_from: '2026-07-01' },
    ],
    [
      'money_person_cycles_place_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, ...PLACED, home_state_cents: 1_000_001 },
    ],
    [
      'money_person_cycles_place_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, ...PLACED, home_district_cents: 500_001 },
    ],
    [
      'money_person_cycles_place_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, ...PLACED, district_unsure_cents: null },
    ],
    [
      'money_person_cycles_place_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, home_district_cents: 0 },
    ],
    [
      'money_person_cycles_place_check',
      BMoneyPersonCycleSchema,
      { ...PERSON_CYCLE, ...PLACED, place_min_donors: null },
    ],
  ]);

  it('the place shares rest on 100 gifts and on five donors in every part', () => {
    const few = { ...PLACED, home_district_cents: null, district_unsure_cents: null };
    expect(messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...few })).toEqual([]);
    // Six gifts without a state from six people, so only the floors refuse the changes.
    const good = {
      ...PERSON_CYCLE,
      ...PLACED,
      gift_count: 106,
      gift_cents: 1_030_000,
    };
    expect(messages(BMoneyPersonCycleSchema, good)).toEqual([]);
    for (const change of [{ place_gift_count: 99 }, { place_min_donors: 4 }]) {
      expect(BMoneyPersonCycleSchema.safeParse({ ...good, ...change }).success).toBe(false);
    }
  });

  it('the gifts left without a state are none, or from five people or more', () => {
    const REST =
      'the gifts with no state on file must be none, or from no fewer people than place_min_donors';
    const read = (change: Record<string, unknown>) =>
      messages(BMoneyPersonCycleSchema, { ...PERSON_CYCLE, ...PLACED, ...change });
    expect(read({ gift_count: 105, gift_cents: 1_005_000 })).toEqual([]);
    for (const gift_count of [101, 104]) {
      expect(read({ gift_count, gift_cents: 1_005_000 }), String(gift_count)).toEqual([REST]);
    }
    // Five gifts cannot be of the six people the fewest-people figure states, and six can.
    expect(read({ gift_count: 105, gift_cents: 1_005_000, place_min_donors: 6 })).toEqual([REST]);
    expect(read({ gift_count: 106, gift_cents: 1_005_000, place_min_donors: 6 })).toEqual([]);
    // Amounts that do not fit the counts, more placed gifts than gifts, more people than gave.
    expect(read({ gift_cents: 1_005_000 })).toEqual([REST]);
    expect(read({ gift_count: 105 })).toEqual([REST]);
    expect(read({ gift_count: 99 })).toEqual([REST]);
    expect(read({ place_min_donors: 61 })).toEqual([REST]);
    // Without the gift figures it cannot be told.
    expect(
      read(Object.fromEntries(Object.keys(PLACED_GIFTS).map((field) => [field, null]))),
    ).toEqual([REST]);
  });

  it('a scope says the day its source changed, or nothing', () => {
    const parse = (source_changed_on: unknown) =>
      BMoneyScopeSchema.safeParse({ ...STATE_SCOPE, source_changed_on }).success;
    expect([undefined, null, '2026-06-30', '30 June'].map(parse)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it('a spending median rests on five winners who have a spending total', () => {
    const spent = { spent_sample: 5, median_spent_cents: 20_000_000 };
    expect(messages(BMoneyWinBenchmarkSchema, { ...BENCHMARK, ...spent })).toEqual([]);
    expect(
      messages(BMoneyWinBenchmarkSchema, {
        ...BENCHMARK,
        spent_sample: 4,
        median_spent_cents: null,
      }),
    ).toEqual([]);
    for (const change of [
      { spent_sample: 4 },
      { spent_sample: 6 },
      { spent_sample: null },
      { median_spent_cents: null },
    ]) {
      expect(
        messages(BMoneyWinBenchmarkSchema, { ...BENCHMARK, ...spent, ...change }),
        JSON.stringify(change),
      ).toEqual(['money_win_benchmarks_spent_check']);
    }
  });
});

describe('the report and seat rows (CAMPAIGN_FIGURES_REVISION)', () => {
  const stateFiler = {
    filer_kind: 'state_filer',
    state_filer_id: 'FIX001',
    scope: 'ZZ-TOWN',
  };

  it('a federal and a local row of each parse, and the keys are theirs', () => {
    expect(messages(BMoneyReportSchema, REPORT)).toEqual([]);
    expect(messages(BMoneySeatCycleSchema, SEAT)).toEqual([]);
    const report = {
      ...REPORT,
      ...stateFiler,
      cycle: 2025,
      fec_committee_id: null,
      source_key: moneyReportKey({
        scope: 'ZZ-TOWN',
        cycle: 2025,
        filerId: 'FIX001',
        coverageFrom: REPORT.coverage_from,
        coverageThrough: REPORT.coverage_through,
      }),
    };
    expect(report.source_key).toBe('ZZ-TOWN:2025:FIX001:report:2026-04-01:2026-06-30');
    expect(messages(BMoneyReportSchema, report)).toEqual([]);
    const seat = {
      ...SEAT,
      ...stateFiler,
      cycle: 2025,
      fec_candidate_id: null,
      person_key: null,
      source_key: seatCycleKey({
        scope: 'ZZ-TOWN',
        officeKey: SEAT.office_key,
        electionDate: SEAT.election_date,
        filerId: 'FIX001',
      }),
    };
    expect(messages(BMoneySeatCycleSchema, seat)).toEqual([]);
  });

  it('an amount of a report may be zero or below, and one of the four is enough', () => {
    expect(
      messages(BMoneyReportSchema, {
        ...REPORT,
        receipts_cents: -100,
        spent_cents: 0,
        cash_on_hand_cents: null,
        debts_cents: null,
      }),
    ).toEqual([]);
  });

  failsWith([
    [
      'money_reports_cycle_check',
      BMoneyReportSchema,
      { ...REPORT, cycle: 2025, source_key: REPORT.source_key.replace('2026', '2025') },
    ],
    [
      'money_reports_filer_check',
      BMoneyReportSchema,
      { ...REPORT, scope: 'ZZ', source_key: REPORT.source_key.replace('fec', 'ZZ') },
    ],
    [
      'money_reports_filer_check',
      BMoneyReportSchema,
      { ...REPORT, fec_committee_id: null, source_key: REPORT.source_key.replace('C99999903', '') },
    ],
    [
      'money_reports_days_check',
      BMoneyReportSchema,
      {
        ...REPORT,
        coverage_from: '2026-07-01',
        source_key: REPORT.source_key.replace('04-01', '07-01'),
      },
    ],
    [
      'money_reports_amounts_check',
      BMoneyReportSchema,
      {
        ...REPORT,
        receipts_cents: null,
        spent_cents: null,
        cash_on_hand_cents: null,
        debts_cents: null,
      },
    ],
    [
      'source_key must be moneyReportKey of the row',
      BMoneyReportSchema,
      { ...REPORT, coverage_through: '2026-06-29' },
    ],
    ['money_seat_cycles_cycle_check', BMoneySeatCycleSchema, { ...SEAT, cycle: 2023 }],
    [
      'money_seat_cycles_filer_check',
      BMoneySeatCycleSchema,
      { ...SEAT, scope: 'ZZ', source_key: SEAT.source_key.replace('federal', 'ZZ') },
    ],
    [
      'money_seat_cycles_amounts_check',
      BMoneySeatCycleSchema,
      { ...SEAT, total_receipts_cents: null, total_spent_cents: null },
    ],
    [
      'source_key must be seatCycleKey of the row',
      BMoneySeatCycleSchema,
      { ...SEAT, office_key: 'fixture-office-2' },
    ],
  ]);
});
