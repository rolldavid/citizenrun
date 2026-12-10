// Invented fixture rows for the sample money builder's tests: state ZZ, committees of the
// C99000xxx range named FIXTURE, people Z0000nn. Nothing here is real data and nothing it writes
// is committed. `writeSampleKindsWorld` writes a base `full/` folder to disk and a source `money`
// bundle at the topic revision, with its topic queues and pointer, to the given store.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  ISSUE_IDS,
} from '@citizenrun/shared';
import type { BFiling, BOffice, BOfficeholder, BPerson, BundleManifest } from '@citizenrun/shared';
import {
  comparisonKey,
  entityKey,
  entityLinkKey,
  entitySpellingKey,
  filerKey,
  financeLinkKey,
  moneyRowKey,
  issueMoneyListKey,
  personCycleKey,
} from '@citizenrun/shared/funding';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityGroupSchema,
  BEntityLinkSchema,
  BFinanceFilerLinkSchema,
  BIssueMoneyListSchema,
  BMoneyComparisonSchema,
  BMoneyFilerSchema,
  BMoneyFilingSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  KindManifestSchema,
  KindPointerSchema,
  MONEY_FILES_R7,
  MONEY_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileNameR7 } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { buildFilingRows } from '../../../filings/run.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { loadFundingFiles } from '../../../lib/data-files-funding.ts';
import { repoRoot } from '../../../lib/paths.ts';
import { serialiseRows } from '../../../money/bundle.ts';
import { emptyMoneyRows, moneyPointerKey } from '../../../money/bundle-rows.ts';
import type { MoneyRows } from '../../../money/bundle-rows.ts';
import {
  checkMoneyGates,
  personalDataCheck,
  readerSelftestCheck,
  recomputeComparisons,
  smallGroupUrl,
  topicReferencesCheck,
} from '../../../money/gates.ts';
import type { GateContext } from '../../../money/gates.ts';
import { TopicQueueFileSchema } from '../../../money/topics.ts';
import type { BIssueMoneyList, TopicQueueEntry, TopicQueueFile } from '../../../money/topics.ts';
import type {
  BDonorEntity,
  BDonorEntityName,
  BEntityGroup,
  BEntityLink,
  BFinanceFilerLink,
  BMoneyComparison,
  BMoneyFiling,
  BMoneyPersonCycle,
  BMoneyReceipt,
  BMoneyScope,
} from '../../../money/types.ts';
import { fixtureParsedFiling } from '../../../testing/filings.ts';
import { encodeFile, sha256Hex } from '../../files.ts';
import { holder, office, person } from '../../testing/rows.ts';

export const FIXTURE_SOURCE_VERSION = '20261201T090000Z-money';
export const FIXTURE_SOURCE_CREATED = '2026-12-01T09:00:00.000Z';
export const FIXTURE_ATTRIBUTION = '# Attribution\n\nFixture money bundle credits.\n';
const CHECKED = '2026-12-01T09:00:00.000Z';
const BASE_VERSION = 'sample-20261126T120000Z-full';
const BASE_GEOMETRY = 'sample-20261126T120000Z-geometry';

// ---------------------------------------------------------------------------------------------
// Row builders, each parsed with its bundle schema

export function fixtureCommittee(
  committeeId: string,
  extra: Partial<BDonorEntity> = {},
): BDonorEntity {
  return BDonorEntitySchema.parse({
    source_key: entityKey({ kind: 'fec', committeeId }),
    entity_type: 'fec_committee',
    scope: 'federal',
    fec_committee_id: committeeId,
    name_as_filed: `Fixture Committee ${committeeId.slice(-3)}`,
    display_name: null,
    display_name_on: null,
    fec_committee_type: 'Q',
    fec_designation: 'U',
    fec_org_type: null,
    connected_org_name: null,
    connected_org_source: null,
    connected_org_relationship: null,
    is_lobbyist_registrant: false,
    is_conduit: false,
    conduit_basis: null,
    is_platform: false,
    platform_basis: null,
    is_major: false,
    major_channel: null,
    major_cycle: null,
    major_amount_cents: null,
    group_key: null,
    lda_registrant_ids: null,
    lda_registrant_name: null,
    lda_issue_codes: null,
    reviewed_on: null,
    field_meta: {},
    ...extra,
  });
}

export function fixtureOrganisation(slug: string, extra: Partial<BDonorEntity> = {}): BDonorEntity {
  return BDonorEntitySchema.parse({
    ...fixtureCommittee('C99000999'),
    source_key: entityKey({ kind: 'org', slug }),
    entity_type: 'organisation',
    fec_committee_id: null,
    name_as_filed: 'Fixture Organisation',
    fec_committee_type: null,
    fec_designation: null,
    is_lobbyist_registrant: null,
    is_conduit: null,
    is_platform: null,
    is_major: null,
    reviewed_on: '2026-11-02',
    ...extra,
  });
}

export function fixtureName(entity: BDonorEntity): BDonorEntityName {
  return BDonorEntityNameSchema.parse({
    source_key: entitySpellingKey(entity.source_key, entity.name_as_filed),
    entity_key: entity.source_key,
    spelling: entity.name_as_filed,
    source: 'fec_master',
  });
}

export function fixtureGroup(slug: string): BEntityGroup {
  return BEntityGroupSchema.parse({
    source_key: `group:${slug}`,
    name: 'Fixture Group',
    reviewed_on: '2026-11-02',
  });
}

export function fixtureFundedBy(from: string, to: string, cycle: number): BEntityLink {
  return BEntityLinkSchema.parse({
    source_key: entityLinkKey({ fromEntityKey: from, linkType: 'funded_by', toKey: to, cycle }),
    link_type: 'funded_by',
    from_entity_key: from,
    to_entity_key: to,
    to_committee_id: null,
    to_name: null,
    cycle,
    amount_cents: 1_000_000,
    share_bp: 5000,
    quote: null,
    quote_url: null,
    quote_read_on: null,
    saved_copy_sha256: null,
    source_url: 'https://www.fec.gov/data/committee/C99000999/',
    reviewed_on: '2026-11-02',
  });
}

export function fixtureCommitteeLink(input: {
  personKey: string;
  committeeId: string;
  candidateId: string;
  cycle: number;
  group: string;
  designation?: 'P' | 'A';
}): BFinanceFilerLink {
  return BFinanceFilerLinkSchema.parse({
    source_key: financeLinkKey({
      personKey: input.personKey,
      filerId: input.committeeId,
      cycle: input.cycle,
    }),
    person_key: input.personKey,
    scope: 'federal',
    cycle: input.cycle,
    filer_kind: 'fec_committee',
    fec_candidate_id: input.candidateId,
    fec_committee_id: input.committeeId,
    state_filer_id: null,
    committee_name: 'Fixture for Congress',
    fec_committee_type: input.group === 'house' ? 'H' : 'S',
    fec_designation: input.designation ?? 'P',
    link_kind: 'campaign',
    campaign_group: input.group,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: CHECKED,
  });
}

export function fixtureCandidateLink(
  personKey: string,
  candidateId: string,
  cycle: number,
): BFinanceFilerLink {
  return BFinanceFilerLinkSchema.parse({
    source_key: financeLinkKey({ personKey, filerId: candidateId, cycle }),
    person_key: personKey,
    scope: 'federal',
    cycle,
    filer_kind: 'fec_candidate',
    fec_candidate_id: candidateId,
    fec_committee_id: null,
    state_filer_id: null,
    committee_name: null,
    fec_committee_type: null,
    fec_designation: null,
    link_kind: null,
    campaign_group: null,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: CHECKED,
  });
}

export function fixturePersonCycle(input: {
  personKey: string;
  cycle: number;
  committeeId: string;
  role?: 'officeholder' | 'candidate';
}): BMoneyPersonCycle {
  return BMoneyPersonCycleSchema.parse({
    source_key: personCycleKey({
      personKey: input.personKey,
      scope: 'federal',
      cycle: input.cycle,
    }),
    person_key: input.personKey,
    scope: 'federal',
    cycle: input.cycle,
    office_key: null,
    election_key: null,
    role: input.role ?? 'officeholder',
    seat_class: null,
    seat_up_in_cycle: null,
    next_election_year: null,
    window_first_cycle: input.cycle,
    window_from: null,
    window_to: null,
    linked_committees: [
      { committee_id: input.committeeId, designation: 'P', link_kind: 'campaign' },
    ],
    candidate_ids: [],
    candidate_ids_checked: true,
    campaign_report_filed: true,
    elections_in_cycle: 2,
    total_receipts_cents: null,
    committee_money_cents: null,
    type_breakdown: null,
    lobbyist_pac_cents: null,
    individual_itemised_cents: null,
    individual_unitemised_cents: null,
    form3l_lobbyist_count: null,
    form3l_lobbyist_cents: null,
    platform_totals: [],
    coverage: 'covered',
    through: `${String(input.cycle)}-09-30`,
    checked_at: CHECKED,
  });
}

const RECEIPT_BASE = {
  scope: 'federal',
  election: null,
  election_year: null,
  position: null,
  candidate_id: null,
  state_filer_id: null,
  via_committee_id: null,
  via_committee_name: null,
  jfc_own_cents: null,
  voids_cents: 0,
  refunds_cents: 0,
  refund_source: null,
  voids_unloaded_cents: 0,
  notice_cents: null,
  notices_from: null,
  max_single_cents: null,
  matched_by_name: false,
  checked_at: CHECKED,
} as const;

/** A `direct` or `earmarked_through` row from `giver` to the campaign committee `recipient`. */
export function fixtureContribution(input: {
  cycle: number;
  recipient: string;
  giver: string;
  channel: 'direct' | 'earmarked_through';
  cents: number;
  file: number;
}): BMoneyReceipt {
  const earmarked = input.channel === 'earmarked_through';
  return BMoneyReceiptSchema.parse({
    ...RECEIPT_BASE,
    source_key: moneyRowKey({
      form: 'federal_contribution',
      cycle: input.cycle,
      recipientCommitteeId: input.recipient,
      committeeId: input.giver,
      channel: input.channel,
      jfcCommitteeId: null,
    }),
    cycle: input.cycle,
    channel: input.channel,
    entity_key: entityKey({ kind: 'fec', committeeId: input.giver }),
    committee_id: input.giver,
    recipient_committee_id: input.recipient,
    recipient_kind: 'campaign',
    amount_net_cents: input.cents,
    gross_cents: input.cents,
    count: earmarked ? 6 : 1,
    count_kind: 'contributions',
    small_group: false,
    built_from: earmarked ? 'raw_filing' : 'bulk_pas2',
    earmark_text: earmarked,
    through: `${String(input.cycle)}-09-30`,
    source_files: [input.file],
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${input.giver}/${String(input.file)}/`,
    filer_status: earmarked ? 'reconciled' : 'complete',
  });
}

/** An `earmarked_through` row from fewer than five people: no amount, count or filing. */
export function fixtureSmallGroup(input: {
  cycle: number;
  recipient: string;
  giver: string;
}): BMoneyReceipt {
  return BMoneyReceiptSchema.parse({
    ...fixtureContribution({ ...input, channel: 'earmarked_through', cents: 1, file: 1 }),
    amount_net_cents: null,
    gross_cents: null,
    voids_cents: null,
    refunds_cents: null,
    voids_unloaded_cents: null,
    count: null,
    count_kind: 'none',
    small_group: true,
    source_files: null,
    source_url: smallGroupUrl(input.giver, input.cycle),
  });
}

/** An independent expenditure by `spender` naming the candidate `candidateId`. */
export function fixtureSpending(input: {
  cycle: number;
  candidateId: string;
  spender: string;
  channel: 'ie_support' | 'ie_oppose';
  cents: number;
  file: number;
}): BMoneyReceipt {
  return BMoneyReceiptSchema.parse({
    ...RECEIPT_BASE,
    source_key: moneyRowKey({
      form: 'federal_spending',
      cycle: input.cycle,
      candidateId: input.candidateId,
      committeeId: input.spender,
      channel: input.channel,
      election: 'general',
    }),
    cycle: input.cycle,
    channel: input.channel,
    election: 'general',
    election_year: input.cycle,
    entity_key: entityKey({ kind: 'fec', committeeId: input.spender }),
    committee_id: input.spender,
    recipient_committee_id: null,
    candidate_id: input.candidateId,
    recipient_kind: null,
    amount_net_cents: input.cents,
    gross_cents: input.cents,
    count: null,
    count_kind: 'none',
    small_group: false,
    built_from: 'ie_file',
    earmark_text: false,
    through: `${String(input.cycle)}-09-30`,
    source_files: [input.file],
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${input.spender}/${String(input.file)}/`,
    filer_status: 'complete',
  });
}

const FILER_BASE = {
  line23_summary_cents: null,
  line23_summary_through: null,
  line23_itemised_cents: null,
  itemised_from: null,
  itemised_through: null,
  ie_summary_cents: null,
  ie_summary_through: null,
  ie_itemised_cents: null,
  ie_periodic_through: null,
  ie_notice_cents: null,
  ie_candidate_count: null,
  spend_status: null,
  refunds_reported_cents: null,
  receipts_cents: null,
  receipts_individuals_cents: null,
  receipts_orgs_cents: null,
  receipts_individual_contributors: null,
  tolerance_bp: null,
  raw_filings: null,
  checked_at: CHECKED,
} as const;

/** A filer whose line 23 is complete from the bulk files. */
export function fixtureBulkFiler(committeeId: string, cycle: number, cents: number, file: number) {
  const key = entityKey({ kind: 'fec', committeeId });
  return BMoneyFilerSchema.parse({
    ...FILER_BASE,
    source_key: filerKey(key, cycle),
    entity_key: key,
    cycle,
    line23_summary_cents: cents,
    line23_summary_through: `${String(cycle)}-09-30`,
    line23_itemised_cents: cents,
    itemised_from: 'bulk',
    itemised_through: `${String(cycle)}-09-30`,
    line23_status: 'complete',
    file_numbers: [file],
  });
}

/** A conduit whose one raw filing reconciles to its line 23 to the cent. */
export function fixtureRawFiler(committeeId: string, cycle: number, cents: number, file: number) {
  const key = entityKey({ kind: 'fec', committeeId });
  return BMoneyFilerSchema.parse({
    ...FILER_BASE,
    source_key: filerKey(key, cycle),
    entity_key: key,
    cycle,
    line23_summary_cents: cents,
    line23_summary_through: `${String(cycle)}-09-30`,
    line23_itemised_cents: cents,
    itemised_from: 'raw',
    itemised_through: `${String(cycle)}-09-30`,
    line23_status: 'reconciled',
    refunds_reported_cents: 0,
    raw_filings: [
      {
        file_number: file,
        form: 'F3XN',
        coverage_from: `${String(cycle - 1)}-01-01`,
        coverage_through: `${String(cycle)}-09-30`,
        amends: null,
        line23_cents: cents,
        rows_cents: cents,
        rows: 12,
        own_cents: 0,
        earmark_cents: cents,
      },
    ],
    file_numbers: [file],
  });
}

/** A spender with no contribution report and complete independent expenditures. */
export function fixtureSpenderFiler(
  committeeId: string,
  cycle: number,
  cents: number,
  candidates: number,
  file: number,
) {
  const key = entityKey({ kind: 'fec', committeeId });
  return BMoneyFilerSchema.parse({
    ...FILER_BASE,
    source_key: filerKey(key, cycle),
    entity_key: key,
    cycle,
    line23_status: 'no_report',
    ie_summary_cents: cents,
    ie_summary_through: `${String(cycle)}-09-30`,
    ie_itemised_cents: cents,
    ie_candidate_count: candidates,
    spend_status: 'complete',
    file_numbers: [file],
  });
}

export function fixtureFiling(file: number, filerCommitteeId: string): BMoneyFiling {
  return BMoneyFilingSchema.parse({
    source_key: String(file),
    file_number: file,
    filer_committee_id: filerCommitteeId,
    form: 'F3X',
    report_code: 'Q3',
    report_name: 'October Quarterly',
    coverage_from: '2026-07-01',
    coverage_through: '2026-09-30',
    amends: null,
    checked_at: CHECKED,
  });
}

export function fixtureFederalScope(): BMoneyScope {
  return BMoneyScopeSchema.parse({
    source_key: 'federal',
    scope: 'federal',
    topic_lines_live: false,
    topics_matched_on: null,
    cycles: [2024, 2026],
    current_cycle: 2026,
    through: '2026-09-30',
    periods: [
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
      { cycle: 2026, summary_through: '2026-09-30', spending_through: '2026-09-30' },
    ],
    window_rule: 'fec_period',
    rule_m: {
      direct_cents: 50000000,
      independent_cents: 100000000,
      earmarked_cents: 100000000,
      window: 'current_or_previous_cycle',
      kept_for: 'cycle_and_next',
      excluded: ['party', 'candidate', 'leadership_pac', 'platform'],
    },
    official_hosts: null,
    totals_as_filed: false,
    state_site_url: null,
    checked_at: CHECKED,
  });
}

/** A campaign group's comparison row as a source bundle carries it. */
export function fixtureGroupComparison(input: {
  entityKey: string;
  cycle: number;
  channel: 'direct' | 'earmarked_through';
  group: string;
  campaigns: number;
}): BMoneyComparison {
  return BMoneyComparisonSchema.parse({
    source_key: comparisonKey({
      entityKey: input.entityKey,
      cycle: input.cycle,
      channel: input.channel,
      campaignGroup: input.group,
    }),
    entity_key: input.entityKey,
    cycle: input.cycle,
    channel: input.channel,
    campaign_group: input.group,
    campaigns_count: input.campaigns,
    median_cents: null,
    officeholders_house: null,
    officeholders_senate: null,
    spender_total_cents: null,
    spender_candidate_count: null,
    spender_through: null,
    checked_at: CHECKED,
  });
}

// ---------------------------------------------------------------------------------------------
// The world: a base full/ folder and a source money bundle

export const WORLD = {
  house: 'bioguide:Z000001',
  senator: 'bioguide:Z000002',
  outside: 'bioguide:Z000009',
  conduit: 'C99000002',
  action: 'C99000003',
  candidatePac: 'C99000004',
  spender: 'C99000005',
  farFunder: 'C99000006',
  houseCommittee: 'C99000101',
  senateCommittee: 'C99000102',
  filingCommittee: 'C99000103',
  outsideCommittee: 'C99000109',
  houseCandidate: 'H0ZZ00001',
  org: 'org:fixture-org',
  group: 'group:fixture-group',
} as const;

const HOUSE_OFFICE = 'us-house-zz-01';
const SENATE_OFFICE = 'us-senate-zz';

/** The base sample's one filed candidate, keyed as the filings runner keys it. */
export function worldFiling(): BFiling {
  const [row] = buildFilingRows(
    { id: 'zz-list', state: 'ZZ' },
    {
      rows: [fixtureParsedFiling({ name: 'Fixture Candidate' }, { officeHint: HOUSE_OFFICE })],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    },
  ).rows;
  if (row === undefined) {
    throw new Error('the fixture filing was not built');
  }
  return BFilingSchema.parse(row);
}

/** The base folder's rows: a House member and a senator of state ZZ, and one filed candidate. */
export function worldBaseRows(): {
  people: BPerson[];
  officeholders: BOfficeholder[];
  offices: BOffice[];
  filings: BFiling[];
} {
  return {
    people: [
      person(WORLD.house, { slug: 'fixture-house-member-00000001' }),
      person(WORLD.senator, { slug: 'fixture-senator-00000002' }),
    ],
    officeholders: [holder(HOUSE_OFFICE, WORLD.house), holder(SENATE_OFFICE, WORLD.senator)],
    offices: [
      office(HOUSE_OFFICE, { office_type_id: 'us-house' }),
      office(SENATE_OFFICE, { office_type_id: 'us-senate' }),
    ],
    filings: [worldFiling()],
  };
}

const CYCLE = 2026;
const OUTSIDE_TEN = Array.from({ length: 10 }, (_, i) => ({
  personKey: `bioguide:Z0000${String(10 + i)}`,
  committeeId: `C990001${String(10 + i)}`,
}));
const CONDUIT_FILE = 1000201;
const ACTION_FILE = 1000301;
const CANDIDATE_PAC_FILE = 1000401;
const SPENDER_FILE = 1000501;
const FAR_FILE = 1000601;

/** The current federal officeholders of the source bundle's build: every linked person of the world. */
export function worldSourceHolders(): GateContext['currentOfficeholders'] {
  return [
    { personKey: WORLD.house, officeType: 'us-house' },
    { personKey: WORLD.senator, officeType: 'us-senate' },
    { personKey: WORLD.outside, officeType: 'us-house' },
    ...OUTSIDE_TEN.map((p) => ({ personKey: p.personKey, officeType: 'us-house' as const })),
  ];
}

/**
 * The source bundle's rows. C99000002 sends earmarked money to twelve House campaigns: the base
 * sample's member, Z000009 and ten more people outside the base sample.
 */
export function worldSourceRows(): MoneyRows {
  const filingPerson = `filing:${worldFiling().filing_key}`;
  const campaigns = [
    { personKey: WORLD.house, committeeId: WORLD.houseCommittee },
    { personKey: WORLD.outside, committeeId: WORLD.outsideCommittee },
    ...OUTSIDE_TEN,
  ];
  const rows = emptyMoneyRows();
  const earmarked = campaigns.map((c, i) =>
    fixtureContribution({
      cycle: CYCLE,
      recipient: c.committeeId,
      giver: WORLD.conduit,
      channel: 'earmarked_through',
      cents: 300_000 + i * 25_000,
      file: CONDUIT_FILE,
    }),
  );
  const conduitTotal = earmarked.reduce((sum, r) => sum + (r.amount_net_cents ?? 0), 0);
  rows.money_receipts = [
    ...earmarked,
    fixtureContribution({
      cycle: CYCLE,
      recipient: WORLD.senateCommittee,
      giver: WORLD.action,
      channel: 'direct',
      cents: 500_000,
      file: ACTION_FILE,
    }),
    fixtureContribution({
      cycle: CYCLE,
      recipient: OUTSIDE_TEN[0]?.committeeId ?? '',
      giver: WORLD.action,
      channel: 'direct',
      cents: 150_000,
      file: ACTION_FILE,
    }),
    fixtureContribution({
      cycle: CYCLE,
      recipient: WORLD.filingCommittee,
      giver: WORLD.candidatePac,
      channel: 'direct',
      cents: 250_000,
      file: CANDIDATE_PAC_FILE,
    }),
    fixtureSpending({
      cycle: CYCLE,
      candidateId: WORLD.houseCandidate,
      spender: WORLD.spender,
      channel: 'ie_oppose',
      cents: 1_200_000,
      file: SPENDER_FILE,
    }),
  ];
  const conduit = fixtureCommittee(WORLD.conduit, {
    fec_committee_type: 'N',
    is_conduit: true,
    conduit_basis: ['recipient_15e'],
  });
  const action = fixtureCommittee(WORLD.action, { name_as_filed: ISRAEL_POLICY_PAC });
  const candidatePac = fixtureCommittee(WORLD.candidatePac, { name_as_filed: IDENTITY_PAC });
  const spender = fixtureCommittee(WORLD.spender, {
    fec_committee_type: 'O',
    fec_org_type: 'L',
    name_as_filed: LABOUR_PAC,
  });
  const farFunder = fixtureCommittee(WORLD.farFunder);
  const org = fixtureOrganisation('fixture-org', { group_key: WORLD.group });
  const entities = [conduit, action, candidatePac, spender, farFunder, org];
  rows.donor_entities = entities;
  rows.donor_entity_names = entities.map(fixtureName);
  rows.entity_groups = [fixtureGroup('fixture-group')];
  rows.entity_links = [
    fixtureFundedBy(conduit.source_key, WORLD.org, CYCLE),
    fixtureFundedBy(WORLD.org, farFunder.source_key, CYCLE),
  ];
  rows.money_scopes = [fixtureFederalScope()];
  rows.money_filers = [
    fixtureRawFiler(WORLD.conduit, CYCLE, conduitTotal, CONDUIT_FILE),
    fixtureBulkFiler(WORLD.action, CYCLE, 650_000, ACTION_FILE),
    fixtureBulkFiler(WORLD.candidatePac, CYCLE, 250_000, CANDIDATE_PAC_FILE),
    fixtureSpenderFiler(WORLD.spender, CYCLE, 1_200_000, 1, SPENDER_FILE),
    fixtureBulkFiler(WORLD.farFunder, CYCLE, 1_000_000, FAR_FILE),
  ];
  rows.money_filings = [
    fixtureFiling(CONDUIT_FILE, WORLD.conduit),
    fixtureFiling(ACTION_FILE, WORLD.action),
    fixtureFiling(CANDIDATE_PAC_FILE, WORLD.candidatePac),
    fixtureFiling(SPENDER_FILE, WORLD.spender),
    fixtureFiling(FAR_FILE, WORLD.farFunder),
  ];
  const people = [
    ...campaigns.map((c) => ({ ...c, group: 'house', candidateId: 'H0ZZ00009' })),
    {
      personKey: WORLD.senator,
      committeeId: WORLD.senateCommittee,
      group: 'senate_2026',
      candidateId: 'S0ZZ00002',
    },
    {
      personKey: filingPerson,
      committeeId: WORLD.filingCommittee,
      group: 'house',
      candidateId: 'H0ZZ00003',
    },
  ].map((p) => (p.personKey === WORLD.house ? { ...p, candidateId: WORLD.houseCandidate } : p));
  rows.finance_filer_links = [
    ...people.map((p) => fixtureCommitteeLink({ ...p, cycle: CYCLE })),
    fixtureCandidateLink(WORLD.house, WORLD.houseCandidate, CYCLE),
  ];
  rows.money_person_cycles = people.map((p) =>
    fixturePersonCycle({
      personKey: p.personKey,
      cycle: CYCLE,
      committeeId: p.committeeId,
      role: p.personKey === filingPerson ? 'candidate' : 'officeholder',
    }),
  );
  rows.money_comparisons = recomputeComparisons(rows, worldSourceHolders(), FIXTURE_SOURCE_CREATED);
  rows.issue_money_lists = ISSUE_IDS.map((issueId) =>
    fixtureIssueList(issueId, { queued_count: worldQueue(issueId).counts.queued }),
  );
  return rows;
}

// ---------------------------------------------------------------------------------------------
// The topic tables and queues of the source run

/** The world's committee queued on ISRAEL in its own name. */
export const ISRAEL_POLICY_PAC = 'FIXTURE ISRAEL POLICY PAC';
/** The world's committee whose name is an identity name. */
export const IDENTITY_PAC = 'FIXTURE ISRAELI ISRAEL PAC';
/** The world's labour organisation, queued by its registration. */
export const LABOUR_PAC = 'FIXTURE WORKERS FUND';
export const TOPIC_ISSUE = 'defund-israel';
export const REGISTRATION_ISSUE = 'wages-workers';

/** An issue's draft list as the source run writes it: unapproved, its queue open, its aggregate the national one. */
export function fixtureIssueList(
  issueId: string,
  extra: Partial<BIssueMoneyList> = {},
): BIssueMoneyList {
  return BIssueMoneyListSchema.parse({
    source_key: issueMoneyListKey(issueId),
    issue_id: issueId,
    subject: `Fixture subject of ${issueId}`,
    scan_terms: issueId === TOPIC_ISSUE ? ['FIXTURE TERM', 'ISRAEL'] : ['FIXTURE TERM'],
    exclusions: [],
    queued_count: 0,
    listed_count: 0,
    rejected_count: 1,
    equal_treatment: { committees_listed: 7, people_named: { none: 40 }, as_of: '2026-12-01' },
    approved_on: null,
    rubric_version: '2026.1',
    checked_at: CHECKED,
    ...extra,
  });
}

/** One queue entry of a committee of the world, `extra` replacing any field. */
export function fixtureQueueEntry(
  committeeId: string,
  name: string,
  extra: Partial<TopicQueueEntry> = {},
): TopicQueueEntry {
  return {
    entity_key: entityKey({ kind: 'fec', committeeId }),
    fec_id: committeeId,
    name_as_filed: name,
    connected_org_name: null,
    connected_org_source: null,
    fec_committee_type: 'Q',
    fec_designation: 'U',
    fec_org_type: null,
    fec_page_url: `https://www.fec.gov/data/committee/${committeeId}/`,
    matches: [{ term: 'ISRAEL', in: 'name' }],
    labour_registration: false,
    identity_name: false,
    method: 'term_scan',
    reason: 'new_hit',
    detail: null,
    since: '2026-12-01',
    ...extra,
  };
}

/** The source run's queue of one issue: on the topic issue the ISRAEL committee and the identity name, on the wages issue the registration. */
export function worldQueue(issueId: string): TopicQueueFile {
  const entries: TopicQueueEntry[] =
    issueId === TOPIC_ISSUE
      ? [
          fixtureQueueEntry(WORLD.action, ISRAEL_POLICY_PAC),
          fixtureQueueEntry(WORLD.candidatePac, IDENTITY_PAC, { identity_name: true }),
        ]
      : issueId === REGISTRATION_ISSUE
        ? [
            fixtureQueueEntry(WORLD.spender, LABOUR_PAC, {
              fec_committee_type: 'O',
              fec_org_type: 'L',
              matches: [],
              labour_registration: true,
              method: 'registration_queue',
            }),
          ]
        : [];
  return TopicQueueFileSchema.parse({
    issue_id: issueId,
    built_at: CHECKED,
    counts: { queued: entries.length, listed: 0, rejected: 1 },
    entries,
  });
}

/** Every issue's queue of the source run. */
export function worldQueues(): TopicQueueFile[] {
  return ISSUE_IDS.map(worldQueue);
}

/** The source bundle's checks, as the writer records them: the topic checks, gates 1 to 14, the reader self-test and personal_data. */
export function sourceChecks(rows: MoneyRows): KindManifest['checks'] {
  return [
    { name: 'topic_lines_queue_open', passed: true, detail: 'not live' },
    topicReferencesCheck(
      rows.entity_topic_links,
      new Set(rows.donor_entities.map((entity) => entity.source_key)),
      rows.issue_money_lists,
      ISSUE_IDS,
    ),
    ...checkMoneyGates(rows, {
      currentOfficeholders: worldSourceHolders(),
      previous: null,
      files: loadFundingFiles(repoRoot()),
    }),
    readerSelftestCheck([]),
    personalDataCheck(rows),
  ];
}

/**
 * Writes `rows` as the published `money` bundle FIXTURE_SOURCE_VERSION with its topic queues and
 * pointer; returns its manifest. `revision` and `files` make an older source; `queues` replaces
 * the queue files written.
 */
export async function publishMoneySource(
  store: DataBucket,
  rows: MoneyRows,
  opts: {
    revision?: number;
    files?: readonly MoneyFileNameR7[];
    queues?: readonly TopicQueueFile[];
  } = {},
): Promise<KindManifest> {
  const version = FIXTURE_SOURCE_VERSION;
  const files: KindManifest['files'] = [];
  for (const queue of opts.queues ?? worldQueues()) {
    await store.putBytes(
      bucketKeys.fundingReportKey(version, `queues/topics/${queue.issue_id}.json`),
      Buffer.from(`${JSON.stringify(queue, null, 2)}\n`, 'utf8'),
      'application/json',
    );
  }
  for (const name of opts.files ?? MONEY_FILES_R7) {
    const bytes = serialiseRows(rows[name] as unknown[], MONEY_ROW_SCHEMAS[name]);
    const path = `${name}.ndjson.gz`;
    await store.putBytes(bucketKeys.bundleFile(version, path), bytes, 'application/gzip');
    files.push({
      name,
      part: '',
      path,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: rows[name].length,
    });
  }
  await store.putBytes(
    bucketKeys.bundleFile(version, 'ATTRIBUTION.md'),
    Buffer.from(FIXTURE_ATTRIBUTION, 'utf8'),
    'text/markdown; charset=utf-8',
  );
  const manifest = KindManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'money',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: opts.revision ?? BUNDLE_SCHEMA_REVISION,
    created_at: FIXTURE_SOURCE_CREATED,
    git_sha: '2'.repeat(40),
    scopes: ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files,
    datasets: {
      'fec-raw': {
        edition: '2026-12-01',
        downloaded_on: '2026-12-01',
        source_url: 'https://docquery.fec.gov/dcdev/posted/',
      },
    },
    checks: sourceChecks(rows),
    reports_path: `reports/funding/${version}/`,
    attribution_path: `bundles/${version}/ATTRIBUTION.md`,
  });
  await store.putJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    manifest,
    KindManifestSchema,
  );
  await store.putJson(
    moneyPointerKey(),
    {
      kind: 'money',
      version,
      manifest: bucketKeys.bundleFile(version, 'manifest.json'),
      published_at: '2026-12-01T09:05:00.000Z',
    },
    KindPointerSchema,
  );
  return manifest;
}

/** Writes `base` (the world's when absent) as the base sample's `full/` folder of `outDir`. */
export async function writeBaseFolder(
  outDir: string,
  base: ReturnType<typeof worldBaseRows> = worldBaseRows(),
): Promise<void> {
  const dir = join(outDir, 'full');
  await mkdir(dir, { recursive: true });
  const schemas = {
    offices: BOfficeSchema,
    people: BPersonSchema,
    officeholders: BOfficeholderSchema,
    filings: BFilingSchema,
  } as const;
  const files: BundleManifest['files'] = [];
  for (const name of ['offices', 'people', 'officeholders', 'filings'] as const) {
    const encoded = encodeFile(base[name] as unknown[], schemas[name] as z.ZodType, name);
    const path = `${name}.ndjson.gz`;
    await writeFile(join(dir, path), encoded.bytes);
    files.push({
      name,
      state: null,
      path,
      sha256: encoded.sha256,
      bytes: encoded.bytes.byteLength,
      rows: encoded.rows,
    });
  }
  const manifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'full',
    version: BASE_VERSION,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: '2026-11-26T12:00:00.000Z',
    git_sha: '1'.repeat(40),
    geometry_version: BASE_GEOMETRY,
    tiger_vintage: null,
    states: ['ZZ'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: 'ATTRIBUTION.md',
  });
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** The base folder in `<outDir>/full/` and the passing source bundle in `store`. */
export async function writeSampleKindsWorld(opts: {
  store: DataBucket;
  outDir: string;
}): Promise<void> {
  await writeBaseFolder(opts.outDir);
  const rows = worldSourceRows();
  const failed = sourceChecks(rows).filter((check) => !check.passed);
  if (failed.length > 0) {
    throw new Error(`the fixture source fails ${failed.map((check) => check.name).join(', ')}`);
  }
  await publishMoneySource(opts.store, rows);
}
