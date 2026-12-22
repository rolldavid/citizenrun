import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BUNDLE_SCHEMA_VERSION, ISSUE_IDS, LOADER_SCHEMA_REVISION } from '@citizenrun/shared';
import { KindManifestSchema, MONEY_KIND_FILES } from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileName, MoneyKindFileName } from '@citizenrun/shared/kinds';
import {
  comparisonKey,
  entityLinkKey,
  entitySpellingKey,
  filerKey,
  financeLinkKey,
  groupKey,
  issueMoneyListKey,
  labelChangeKey,
  moneyFilingKey,
  moneyRowKey,
  moneyScopeKey,
  personCycleKey,
  topicLinkKey,
} from '@citizenrun/shared/funding';
import { MONEY_TOPICS_REVISION } from '../../load-money-stage.ts';
import { putTestObject } from '../../../testing/index.ts';

// The fixture money bundles of TEST-money-bundle-gates: a revision 6 bundle that passes every gate,
// the topic files a topic-revision bundle adds, and one change per gate a bundle can fail. Every committee is FIXTURE-named with a
// C999999nn (giver) or C999998nn (recipient) id, the one candidate is H9ZZ00001, and the people,
// office and election are the live rows the test inserted. No real person, committee or filing.

export type MoneyFixtureRows = { [F in MoneyKindFileName]?: Record<string, unknown>[] };
/** Live keys the test inserted. */
export type MoneyFixtureWorld = {
  personA: string;
  personB: string;
  officeKey: string | null;
  electionKey: string | null;
};
export type MoneyFixture = {
  readonly version: string;
  readonly manifest: KindManifest;
  readonly files: ReadonlyMap<string, Uint8Array>;
};
export type MoneyFixtureOptions = {
  version?: string;
  schemaRevision?: number;
  kind?: string;
  checks?: KindManifest['checks'];
  createdAt?: string;
  scopes?: string[];
};

/** The money kind's first revision, the fixture's default: no topic file (D-958). */
export const MONEY_FIRST_REVISION = 6;
export const FIXTURE_MONEY_VERSION = '20260601T110000Z-money';
export const FIXTURE_MONEY_CREATED_AT = '2026-06-01T11:00:00.000Z';
export const FIXTURE_CHECKED_AT = '2026-06-01T10:00:00.000Z';
export const FIXTURE_GIVER = 'C99999901';
export const FIXTURE_CONDUIT = 'C99999902';
export const FIXTURE_CAMPAIGN = 'C99999811';
export const FIXTURE_CANDIDATE = 'H9ZZ00001';
export const FIXTURE_GROUP = groupKey('fixture-group');
export const FIXTURE_ORG = 'org:fixture-org';
const GIT_SHA = 'f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1';
/** The date a fixture issue's money block was approved and its links reviewed. */
export const FIXTURE_TOPICS_ON = '2026-11-01';

const fec = (committeeId: string): string => `fec:${committeeId}`;

/** A committee entity with every FEC field the check needs; `overrides` replaces any. */
export function committeeEntity(
  committeeId: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: fec(committeeId),
    entity_type: 'fec_committee',
    scope: 'federal',
    fec_committee_id: committeeId,
    name_as_filed: name,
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
    ...overrides,
  };
}

/** A filer row of a committee and cycle, `complete` with summary and itemised totals of 1,000,000 cents. */
export function filerRow(
  committeeId: string,
  cycle: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: filerKey(fec(committeeId), cycle),
    entity_key: fec(committeeId),
    cycle,
    line23_summary_cents: 1_000_000,
    line23_summary_through: `${String(cycle)}-03-31`,
    line23_itemised_cents: 1_000_000,
    itemised_from: 'bulk',
    itemised_through: `${String(cycle)}-03-31`,
    line23_status: 'complete',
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
    file_numbers: [],
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A filing row of the FEC file number, filed by the committee, a quarterly report of the cycle. */
export function filingRow(fileNumber: number, filerCommitteeId: string, cycle: number): Record<string, unknown> {
  return {
    source_key: moneyFilingKey(fileNumber),
    file_number: fileNumber,
    filer_committee_id: filerCommitteeId,
    form: 'F3X',
    report_code: 'Q1',
    report_name: 'APRIL QUARTERLY',
    coverage_from: `${String(cycle)}-01-01`,
    coverage_through: `${String(cycle)}-03-31`,
    amends: null,
    checked_at: FIXTURE_CHECKED_AT,
  };
}

/** A campaign committee link of a person: designation P, kind campaign, group house, by congress-legislators. */
export function campaignLink(
  personKey: string,
  committeeId: string,
  cycle: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: financeLinkKey({ personKey, filerId: committeeId, cycle }),
    person_key: personKey,
    scope: 'federal',
    cycle,
    filer_kind: 'fec_committee',
    fec_candidate_id: FIXTURE_CANDIDATE,
    fec_committee_id: committeeId,
    state_filer_id: null,
    committee_name: 'FIXTURE CAMPAIGN',
    fec_committee_type: 'H',
    fec_designation: 'P',
    link_kind: 'campaign',
    campaign_group: 'house',
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** The candidate link of a person for a cycle. */
export function candidateLink(personKey: string, cycle: number): Record<string, unknown> {
  return {
    source_key: financeLinkKey({ personKey, filerId: FIXTURE_CANDIDATE, cycle }),
    person_key: personKey,
    scope: 'federal',
    cycle,
    filer_kind: 'fec_candidate',
    fec_candidate_id: FIXTURE_CANDIDATE,
    fec_committee_id: null,
    state_filer_id: null,
    committee_name: null,
    fec_committee_type: null,
    fec_designation: null,
    link_kind: null,
    campaign_group: null,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: FIXTURE_CHECKED_AT,
  };
}

/** A `direct` row of a giver to a recipient for a cycle: 500,000 cents in 2 contributions, from the bulk file. */
export function directReceipt(
  giver: string,
  recipient: string,
  cycle: number,
  fileNumber: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: moneyRowKey({
      form: 'federal_contribution',
      cycle,
      recipientCommitteeId: recipient,
      committeeId: giver,
      channel: 'direct',
      jfcCommitteeId: null,
    }),
    scope: 'federal',
    cycle,
    channel: 'direct',
    election: null,
    election_year: null,
    position: null,
    entity_key: fec(giver),
    committee_id: giver,
    recipient_committee_id: recipient,
    candidate_id: null,
    state_filer_id: null,
    recipient_kind: 'campaign',
    via_committee_id: null,
    via_committee_name: null,
    jfc_own_cents: null,
    amount_net_cents: 500_000,
    gross_cents: 500_000,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    voids_unloaded_cents: null,
    count: 2,
    count_kind: 'contributions',
    small_group: false,
    built_from: 'bulk_pas2',
    earmark_text: false,
    notice_cents: null,
    notices_from: null,
    max_single_cents: null,
    matched_by_name: false,
    through: `${String(cycle)}-03-31`,
    source_files: [fileNumber],
    source_url: `https://www.fec.gov/data/committee/${giver}/?cycle=${String(cycle)}`,
    filer_status: 'complete',
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** The conduit's `earmarked_through` row to the campaign in 2026: 600,000 cents in 12 contributions, from its raw filing. */
export function earmarkedReceipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...directReceipt(FIXTURE_CONDUIT, FIXTURE_CAMPAIGN, 2026, 90000011),
    source_key: moneyRowKey({
      form: 'federal_contribution',
      cycle: 2026,
      recipientCommitteeId: FIXTURE_CAMPAIGN,
      committeeId: FIXTURE_CONDUIT,
      channel: 'earmarked_through',
      jfcCommitteeId: null,
    }),
    channel: 'earmarked_through',
    amount_net_cents: 600_000,
    gross_cents: 600_000,
    count: 12,
    built_from: 'raw_filing',
    earmark_text: true,
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${FIXTURE_CONDUIT}/90000011/`,
    filer_status: 'reconciled',
    ...overrides,
  };
}

/** A person cycle of a person: federal, officeholder, covered by the campaign committee and the candidate id. */
export function personCycle(
  personKey: string,
  cycle: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: personCycleKey({ personKey, scope: 'federal', cycle }),
    person_key: personKey,
    scope: 'federal',
    cycle,
    office_key: null,
    election_key: null,
    role: 'officeholder',
    seat_class: null,
    seat_up_in_cycle: null,
    next_election_year: null,
    window_first_cycle: cycle,
    window_from: null,
    window_to: null,
    linked_committees: [{ committee_id: FIXTURE_CAMPAIGN, designation: 'P', link_kind: 'campaign' }],
    candidate_ids: [FIXTURE_CANDIDATE],
    candidate_ids_checked: true,
    campaign_report_filed: true,
    elections_in_cycle: 2,
    total_receipts_cents: 2_000_000,
    committee_money_cents: 1_100_000,
    type_breakdown: null,
    lobbyist_pac_cents: null,
    individual_itemised_cents: null,
    individual_unitemised_cents: null,
    form3l_lobbyist_count: null,
    form3l_lobbyist_cents: null,
    platform_totals: [],
    coverage: 'covered',
    through: `${String(cycle)}-03-31`,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A comparison of an entity, cycle, channel and campaign group. */
export function comparisonRow(
  entityKey: string,
  cycle: number,
  channel: string,
  campaignGroup: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const all = campaignGroup === 'all';
  return {
    source_key: comparisonKey({ entityKey, cycle, channel, campaignGroup }),
    entity_key: entityKey,
    cycle,
    channel,
    campaign_group: campaignGroup,
    campaigns_count: all ? null : 0,
    median_cents: null,
    officeholders_house: all ? 0 : null,
    officeholders_senate: all ? 0 : null,
    spender_total_cents: null,
    spender_candidate_count: null,
    spender_through: null,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A valid revision 6 bundle that passes every gate. */
export function baseMoneyRows(w: MoneyFixtureWorld): { [F in MoneyFileName]: Record<string, unknown>[] } {
  return {
    entity_groups: [{ source_key: FIXTURE_GROUP, name: 'FIXTURE GROUP', reviewed_on: '2026-05-01' }],
    donor_entities: [
      committeeEntity(FIXTURE_GIVER, 'FIXTURE PAC ONE', { group_key: FIXTURE_GROUP }),
      committeeEntity(FIXTURE_CONDUIT, 'FIXTURE CONDUIT', {
        is_conduit: true,
        conduit_basis: ['recipient_15e'],
      }),
      {
        ...committeeEntity(FIXTURE_GIVER, 'FIXTURE ORG'),
        source_key: FIXTURE_ORG,
        entity_type: 'organisation',
        fec_committee_id: null,
        fec_committee_type: null,
        fec_designation: null,
        is_lobbyist_registrant: null,
        is_conduit: null,
        is_platform: null,
        is_major: null,
      },
    ],
    donor_entity_names: [
      {
        source_key: entitySpellingKey(fec(FIXTURE_GIVER), 'FIXTURE PAC ONE'),
        entity_key: fec(FIXTURE_GIVER),
        spelling: 'FIXTURE PAC ONE',
        source: 'fec_master',
      },
      {
        source_key: entitySpellingKey(fec(FIXTURE_CONDUIT), 'FIXTURE CONDUIT'),
        entity_key: fec(FIXTURE_CONDUIT),
        spelling: 'FIXTURE CONDUIT',
        source: 'fec_master',
      },
    ],
    entity_links: [
      {
        source_key: entityLinkKey({
          fromEntityKey: fec(FIXTURE_GIVER),
          linkType: 'connected_org',
          toKey: FIXTURE_ORG,
          cycle: null,
        }),
        link_type: 'connected_org',
        from_entity_key: fec(FIXTURE_GIVER),
        to_entity_key: FIXTURE_ORG,
        to_committee_id: null,
        to_name: null,
        cycle: null,
        amount_cents: null,
        share_bp: null,
        quote: null,
        quote_url: null,
        quote_read_on: null,
        saved_copy_sha256: null,
        source_url: `https://www.fec.gov/data/committee/${FIXTURE_GIVER}/`,
        reviewed_on: '2026-05-01',
      },
    ],
    money_scopes: [
      {
        source_key: moneyScopeKey('federal'),
        scope: 'federal',
        topic_lines_live: false,
        topics_matched_on: null,
        cycles: [2024, 2026],
        current_cycle: 2026,
        through: '2026-05-31',
        periods: [
          { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
          { cycle: 2026, summary_through: '2026-03-31', spending_through: '2026-05-31' },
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
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    money_filers: [
      filerRow(FIXTURE_GIVER, 2026, { file_numbers: [90000001] }),
      filerRow(FIXTURE_GIVER, 2024, { file_numbers: [90000002] }),
      filerRow(FIXTURE_CONDUIT, 2026, {
        line23_summary_cents: 600_000,
        line23_itemised_cents: 600_000,
        itemised_from: 'raw',
        line23_status: 'reconciled',
        raw_filings: [
          {
            file_number: 90000011,
            form: 'F3X',
            coverage_from: '2026-01-01',
            coverage_through: '2026-03-31',
            amends: null,
            line23_cents: 600_000,
            rows_cents: 600_000,
            rows: 12,
            own_cents: 0,
            earmark_cents: 600_000,
          },
        ],
        file_numbers: [90000011],
      }),
    ],
    money_filings: [
      filingRow(90000001, FIXTURE_GIVER, 2026),
      filingRow(90000002, FIXTURE_GIVER, 2024),
      filingRow(90000011, FIXTURE_CONDUIT, 2026),
    ],
    finance_filer_links: [
      campaignLink(w.personA, FIXTURE_CAMPAIGN, 2026),
      campaignLink(w.personA, FIXTURE_CAMPAIGN, 2024),
      candidateLink(w.personA, 2026),
    ],
    money_receipts: [
      directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001),
      directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2024, 90000002),
      earmarkedReceipt(),
    ],
    money_person_cycles: [
      personCycle(w.personA, 2026, { office_key: w.officeKey, election_key: w.electionKey }),
      personCycle(w.personA, 2024),
    ],
    money_comparisons: [
      comparisonRow(fec(FIXTURE_CONDUIT), 2026, 'earmarked_through', 'house', { campaigns_count: 1 }),
    ],
    label_changes: [
      {
        source_key: labelChangeKey({
          subjectType: 'entity_display_name',
          subjectKey: fec(FIXTURE_GIVER),
          changedOn: '2026-05-01',
          n: 1,
        }),
        subject_type: 'entity_display_name',
        subject_key: fec(FIXTURE_GIVER),
        measure_key: null,
        entity_key: fec(FIXTURE_GIVER),
        issue_id: null,
        old_value: null,
        new_value: { display_name: 'FIXTURE PAC ONE' },
        reason: 'owner_review',
        report_id: null,
        changed_on: '2026-05-01',
      },
    ],
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

/** A listed `name` link of an entity on an issue, by the term FIXTURE; `overrides` replaces any field. */
export function topicLink(
  entityKey: string,
  issueId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: topicLinkKey({ entityKey, issueId }),
    entity_key: entityKey,
    issue_id: issueId,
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
    reviewed_on: FIXTURE_TOPICS_ON,
    ...overrides,
  };
}

/** An issue's approved money list with an empty queue; `overrides` replaces any field. */
export function issueMoneyList(
  issueId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: issueMoneyListKey(issueId),
    issue_id: issueId,
    subject: `Fixture subject ${issueId}`,
    scan_terms: ['FIXTURE'],
    exclusions: [],
    queued_count: 0,
    listed_count: 0,
    rejected_count: 0,
    equal_treatment: null,
    approved_on: FIXTURE_TOPICS_ON,
    rubric_version: '2026.1',
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** The two topic files: one list per issue id, and one listed `name` link of the giver on the first issue. */
export function topicMoneyRows(
  w: MoneyFixtureWorld & { issueIds: readonly string[] },
): Pick<MoneyFixtureRows, 'entity_topic_links' | 'issue_money_lists'> {
  const [first] = w.issueIds;
  return {
    issue_money_lists: w.issueIds.map((issueId) => issueMoneyList(issueId)),
    entity_topic_links: first === undefined ? [] : [topicLink(fec(FIXTURE_GIVER), first)],
  };
}

/** The fixture checks with the pipeline's passed money_gate_10, the identity clause a listed `name` link needs. */
export function topicChecks(): KindManifest['checks'] {
  return [
    { name: 'fec_reader_selftest', passed: true, detail: 'fixture' },
    { name: 'money_gate_10', passed: true, detail: 'fixture' },
    { name: 'personal_data', passed: true, detail: 'fixture' },
  ];
}

/** The base rows with both topic files. */
export type TopicRows = Rows & {
  entity_topic_links: Record<string, unknown>[];
  issue_money_lists: Record<string, unknown>[];
};

/** The base rows and the topic files of every issue, `change` applied, at the topic revision with the identity check carried. */
export function topicBundle(
  w: MoneyFixtureWorld,
  change: (rows: TopicRows) => void = () => undefined,
): { rows: MoneyFixtureRows; options: MoneyFixtureOptions } {
  const topics = topicMoneyRows({ ...w, issueIds: ISSUE_IDS });
  const rows: TopicRows = {
    ...structuredClone(baseMoneyRows(w)),
    entity_topic_links: topics.entity_topic_links ?? [],
    issue_money_lists: topics.issue_money_lists ?? [],
  };
  change(rows);
  return { rows, options: { schemaRevision: MONEY_TOPICS_REVISION, checks: topicChecks() } };
}

function ndjsonGz(rows: readonly Record<string, unknown>[]): Uint8Array {
  return new Uint8Array(
    gzipSync(Buffer.from(rows.map((row) => `${JSON.stringify(row)}\n`).join(''), 'utf8')),
  );
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The bundle of `rows`: one gzip NDJSON file per file given, in load order, and its manifest. */
export function buildMoneyFixture(rows: MoneyFixtureRows, opts: MoneyFixtureOptions = {}): MoneyFixture {
  const version = opts.version ?? FIXTURE_MONEY_VERSION;
  const files = new Map<string, Uint8Array>();
  const entries: KindManifest['files'] = [];
  for (const name of MONEY_KIND_FILES) {
    const fileRows = rows[name];
    if (fileRows === undefined) {
      continue;
    }
    const path = `${name}.ndjson.gz`;
    const bytes = ndjsonGz(fileRows);
    files.set(path, bytes);
    entries.push({
      name,
      part: '',
      path,
      sha256: sha256(bytes),
      bytes: bytes.length,
      rows: fileRows.length,
    });
  }
  const manifest = {
    format: 'citizenrun-bundle',
    kind: opts.kind ?? 'money',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: opts.schemaRevision ?? MONEY_FIRST_REVISION,
    created_at: opts.createdAt ?? FIXTURE_MONEY_CREATED_AT,
    git_sha: GIT_SHA,
    scopes: opts.scopes ?? ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files: entries,
    datasets: {
      'fec-cm': {
        edition: '2026-05-31',
        downloaded_on: '2026-06-01',
        source_url: 'https://www.fec.gov/data/browse-data/?tab=bulk-data',
      },
    },
    checks: opts.checks ?? [
      { name: 'fec_reader_selftest', passed: true, detail: 'fixture' },
      { name: 'personal_data', passed: true, detail: 'fixture' },
    ],
    reports_path: null,
    attribution_path: null,
  } as KindManifest;
  return { version, manifest, files };
}

/** The bundle with one byte of `file` flipped; the manifest keeps the old SHA-256. */
export function corruptFile(fx: MoneyFixture, file: MoneyKindFileName): MoneyFixture {
  const path = `${file}.ndjson.gz`;
  const bytes = fx.files.get(path);
  if (bytes === undefined) {
    throw new Error(`The fixture has no ${file} file.`);
  }
  const copy = new Uint8Array(bytes);
  const at = copy.length - 1;
  copy[at] = (copy[at] ?? 0) ^ 0xff;
  const files = new Map(fx.files);
  files.set(path, copy);
  return { ...fx, files };
}

/** Writes the bundle under `<dir>/<version>/` and returns the manifest path. */
export async function writeMoneyFixture(fx: MoneyFixture, dir: string): Promise<string> {
  const folder = join(dir, fx.version);
  await mkdir(folder, { recursive: true });
  for (const [path, bytes] of fx.files) {
    await writeFile(join(folder, path), bytes);
  }
  const manifestPath = join(folder, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify(fx.manifest));
  return manifestPath;
}

/** Writes manifest.json and every file to `bundles/<version>/` of the test `data` bucket and returns the manifest key. */
export async function putMoneyFixture(fx: MoneyFixture): Promise<string> {
  for (const [path, bytes] of fx.files) {
    await putTestObject('data', `bundles/${fx.version}/${path}`, bytes, 'application/gzip');
  }
  const key = `bundles/${fx.version}/manifest.json`;
  await putTestObject(
    'data',
    key,
    new Uint8Array(Buffer.from(JSON.stringify(fx.manifest), 'utf8')),
    'application/json',
  );
  return key;
}

/** True when the manifest parses as a kind manifest; a case that changes the manifest relies on it. */
export function manifestParses(fx: MoneyFixture): boolean {
  return KindManifestSchema.safeParse(fx.manifest).success;
}

// The gate cases -------------------------------------------------------------------------------

export type MoneyGateCase = {
  readonly gate: string;
  readonly outcome: 'rejected' | 'held';
  /** Gate 14: the bundle loaded first. */
  readonly preload?: (w: MoneyFixtureWorld) => MoneyFixtureRows;
  readonly build: (w: MoneyFixtureWorld) => {
    rows: MoneyFixtureRows;
    options?: MoneyFixtureOptions;
    corrupt?: MoneyKindFileName;
  };
};

type Rows = { [F in MoneyFileName]: Record<string, unknown>[] };

/** The base rows with `change` applied to a deep copy. */
export function withChange(w: MoneyFixtureWorld, change: (rows: Rows) => void): Rows {
  const rows = structuredClone(baseMoneyRows(w));
  change(rows);
  return rows;
}

/** Replaces the row of `file` whose source_key is `key` with `next(row)`. */
export function replaceRow(
  rows: Rows,
  file: MoneyFileName,
  key: string,
  next: (row: Record<string, unknown>) => Record<string, unknown>,
): void {
  const index = rows[file].findIndex((row) => row.source_key === key);
  const row = rows[file][index];
  if (row === undefined) {
    throw new Error(`The fixture has no ${file} row of that key.`);
  }
  rows[file][index] = next(row);
}

const DIRECT_2026 = (): string => String(directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001).source_key);
const FILER_GIVER_2026 = filerKey(fec(FIXTURE_GIVER), 2026);
const FILER_CONDUIT_2026 = filerKey(fec(FIXTURE_CONDUIT), 2026);

/** The extra 2024 recipients of the gate 14 case: C99999820 to C99999838, each with its link and row. */
export function closedCycleRows(w: MoneyFixtureWorld, extra: number): Rows {
  return withChange(w, (rows) => {
    for (let n = 0; n < extra; n += 1) {
      const recipient = `C999998${String(20 + n)}`;
      rows.finance_filer_links.push(campaignLink(w.personA, recipient, 2024));
      rows.money_receipts.push(directReceipt(FIXTURE_GIVER, recipient, 2024, 90000002));
    }
  });
}

/** One case per gate a bundle can fail (TEST-money-bundle-gates); money_gate_10 at the topic revision. */
export const MONEY_GATE_CASES: readonly MoneyGateCase[] = [
  {
    gate: 'schema_compatible',
    outcome: 'rejected',
    build: (w) => ({
      rows: baseMoneyRows(w),
      options: { schemaRevision: LOADER_SCHEMA_REVISION + 1 },
    }),
  },
  {
    gate: 'pipeline_checks',
    outcome: 'rejected',
    build: (w) => ({
      rows: baseMoneyRows(w),
      options: {
        checks: [
          { name: 'fec_reader_selftest', passed: false, detail: 'fixture' },
          { name: 'personal_data', passed: true, detail: 'fixture' },
        ],
      },
    }),
  },
  {
    gate: 'checksums',
    outcome: 'rejected',
    build: (w) => ({ rows: baseMoneyRows(w), corrupt: 'money_receipts' }),
  },
  {
    gate: 'schema_valid',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_receipts', DIRECT_2026(), (row) => ({ ...row, memo_text: 'FIXTURE MEMO' }));
      }),
    }),
  },
  {
    gate: 'references',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_receipts', DIRECT_2026(), (row) => ({
          ...row,
          entity_key: 'fec:C99999999',
        }));
      }),
    }),
  },
  {
    gate: 'money_gate_01',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        rows.money_receipts.push(directReceipt(FIXTURE_GIVER, 'C99999812', 2026, 90000001));
      }),
    }),
  },
  {
    gate: 'money_gate_02',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_filers', FILER_GIVER_2026, (row) => ({ ...row, line23_status: 'lagging' }));
      }),
    }),
  },
  {
    gate: 'money_gate_03',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_filers', FILER_CONDUIT_2026, (row) => ({
          ...row,
          raw_filings: [
            {
              file_number: 90000011,
              form: 'F3X',
              coverage_from: '2026-01-01',
              coverage_through: '2026-03-31',
              amends: null,
              line23_cents: 600_000,
              rows_cents: 599_999,
              rows: 12,
              own_cents: 0,
              earmark_cents: 599_999,
            },
          ],
        }));
      }),
    }),
  },
  {
    gate: 'money_gate_04',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
          ...row,
          fec_designation: 'J',
          is_lobbyist_registrant: false,
        }));
      }),
    }),
  },
  {
    gate: 'money_gate_05',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        rows.money_receipts.push(directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001));
      }),
    }),
  },
  {
    gate: 'money_gate_07',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_receipts', String(earmarkedReceipt().source_key), (row) => ({
          ...row,
          small_group: true,
          amount_net_cents: null,
          gross_cents: null,
          voids_cents: null,
          refunds_cents: null,
          count: null,
          count_kind: 'none',
          source_files: null,
        }));
      }),
    }),
  },
  {
    gate: 'money_gate_09',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
          ...row,
          is_platform: true,
          platform_basis: 'recipient_count',
        }));
      }),
    }),
  },
  {
    gate: 'money_gate_10',
    outcome: 'rejected',
    // A listed `name` link with no pipeline money_gate_10 check in the manifest.
    build: (w) => ({ rows: topicBundle(w).rows, options: { schemaRevision: MONEY_TOPICS_REVISION } }),
  },
  {
    gate: 'money_gate_11',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'money_scopes', 'federal', (row) => ({ ...row, topic_lines_live: true }));
      }),
    }),
  },
  {
    gate: 'money_gate_12',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        rows.money_person_cycles = rows.money_person_cycles.filter(
          (row) => row.source_key !== personCycleKey({ personKey: w.personA, scope: 'federal', cycle: 2024 }),
        );
      }),
    }),
  },
  {
    gate: 'money_gate_13',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(
          rows,
          'money_comparisons',
          comparisonKey({
            entityKey: fec(FIXTURE_CONDUIT),
            cycle: 2026,
            channel: 'earmarked_through',
            campaignGroup: 'house',
          }),
          (row) => ({ ...row, campaigns_count: 2 }),
        );
      }),
    }),
  },
  {
    gate: 'money_gate_14',
    outcome: 'held',
    preload: (w) => closedCycleRows(w, 19),
    build: (w) => ({ rows: closedCycleRows(w, 17) }),
  },
  {
    gate: 'personal_data',
    outcome: 'rejected',
    build: (w) => ({
      rows: withChange(w, (rows) => {
        replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
          ...row,
          name_as_filed: 'FIXTURE PAC 919-555-0100',
        }));
      }),
    }),
  },
];

// The state variants --------------------------------------------------------------------------

/** The fixture state, its one campaign account and its reviewed donor. */
export const FIXTURE_STATE = 'ZZ';
/** The fixture local scope: a city system that is not the state's, loaded as a state scope is. */
export const FIXTURE_LOCAL_SCOPE = 'ZZ-TOWN';
export const FIXTURE_STATE_FILER = 'FIXTURE-0001';
export const FIXTURE_STATE_CYCLE = 2025;
export const FIXTURE_STATE_HOST = 'fixture.example';
/** The date the fixture state's donor table and links were reviewed. */
export const FIXTURE_STATE_REVIEWED_ON = '2026-05-01';
const STATE_DONOR_SLUG = 'fixture-donor-association';
const STATE_SPELLING = 'FIXTURE DONOR ASSN';

/** The state donor entity key of a scope. */
export const stateDonorKey = (scope: string): string => `state:${scope}:${STATE_DONOR_SLUG}`;

/** A state money scope: one window year, its receipts linked on `fixture.example`. */
export function stateScope(scope: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: moneyScopeKey(scope),
    scope,
    topic_lines_live: false,
    topics_matched_on: null,
    cycles: [FIXTURE_STATE_CYCLE],
    current_cycle: FIXTURE_STATE_CYCLE,
    through: '2025-12-31',
    periods: [{ cycle: FIXTURE_STATE_CYCLE, summary_through: null, spending_through: null }],
    window_rule: 'latest_campaign',
    rule_m: null,
    official_hosts: [FIXTURE_STATE_HOST],
    totals_as_filed: false,
    state_site_url: `https://${FIXTURE_STATE_HOST}/search`,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A reviewed state donor of a scope, with no FEC fact. */
export function stateDonorEntity(scope: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...committeeEntity(FIXTURE_GIVER, STATE_SPELLING),
    source_key: stateDonorKey(scope),
    entity_type: 'state_donor',
    scope,
    fec_committee_id: null,
    display_name: 'FIXTURE DONOR ASSOCIATION',
    display_name_on: FIXTURE_STATE_REVIEWED_ON,
    fec_committee_type: null,
    fec_designation: null,
    is_lobbyist_registrant: null,
    is_conduit: null,
    is_platform: null,
    is_major: null,
    reviewed_on: FIXTURE_STATE_REVIEWED_ON,
    ...overrides,
  };
}

/** The state campaign link of a person: reviewed by the state rule unless `overrides` says otherwise. */
export function stateLink(
  personKey: string,
  scope: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: financeLinkKey({
      personKey,
      filerId: `${scope}:${FIXTURE_STATE_FILER}`,
      cycle: FIXTURE_STATE_CYCLE,
    }),
    person_key: personKey,
    scope,
    cycle: FIXTURE_STATE_CYCLE,
    filer_kind: 'state_filer',
    fec_candidate_id: null,
    fec_committee_id: null,
    state_filer_id: FIXTURE_STATE_FILER,
    committee_name: 'FIXTURE STATE CAMPAIGN',
    fec_committee_type: null,
    fec_designation: null,
    link_kind: 'campaign',
    campaign_group: null,
    method: 'state_rule',
    reviewed_on: FIXTURE_STATE_REVIEWED_ON,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A state row of the scope's donor to the fixture campaign account: `state_direct`, or `state_ie` with a position. */
export function stateReceipt(
  scope: string,
  channel: 'state_direct' | 'state_ie',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const ie = channel === 'state_ie';
  const amount = ie ? 80_000 : 150_000;
  return {
    source_key: moneyRowKey({
      form: 'state',
      state: scope,
      cycle: FIXTURE_STATE_CYCLE,
      stateFilerId: FIXTURE_STATE_FILER,
      entityKey: stateDonorKey(scope),
      channel,
      position: ie ? 'support' : null,
    }),
    scope,
    cycle: FIXTURE_STATE_CYCLE,
    channel,
    election: null,
    election_year: ie ? FIXTURE_STATE_CYCLE : null,
    position: ie ? 'support' : null,
    entity_key: stateDonorKey(scope),
    committee_id: null,
    recipient_committee_id: null,
    candidate_id: null,
    state_filer_id: FIXTURE_STATE_FILER,
    recipient_kind: ie ? null : 'campaign',
    via_committee_id: null,
    via_committee_name: null,
    jfc_own_cents: null,
    amount_net_cents: amount,
    gross_cents: amount,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    voids_unloaded_cents: null,
    count: ie ? null : 2,
    count_kind: ie ? 'none' : 'contributions',
    small_group: false,
    built_from: 'state_file',
    earmark_text: false,
    notice_cents: null,
    notices_from: null,
    max_single_cents: ie ? amount : null,
    matched_by_name: false,
    through: '2025-06-30',
    source_files: null,
    source_url: `https://${FIXTURE_STATE_HOST}/report/${ie ? '2' : '1'}`,
    filer_status: 'complete',
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** A person's state person cycle, covered through the fixture campaign account. */
export function statePersonCycle(
  personKey: string,
  scope: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  // Built on a federal cycle, whose key needs an even year, then given the state's window year.
  return personCycle(personKey, 2026, {
    source_key: personCycleKey({ personKey, scope, cycle: FIXTURE_STATE_CYCLE }),
    scope,
    cycle: FIXTURE_STATE_CYCLE,
    window_first_cycle: FIXTURE_STATE_CYCLE,
    window_from: '2024-01-01',
    window_to: '2025-12-31',
    linked_committees: [{ filer_id: FIXTURE_STATE_FILER, link_kind: 'campaign' }],
    candidate_ids: [],
    candidate_ids_checked: false,
    elections_in_cycle: null,
    total_receipts_cents: 1_000_000,
    committee_money_cents: 150_000,
    individual_itemised_cents: 700_000,
    through: '2025-06-30',
    ...overrides,
  });
}

export type StateVariantOptions = {
  /** The scope: `ZZ`, `LA` for the name-match variant, or the local scope `ZZ-TOWN`. */
  scope?: string;
  /** The state person; person B when not given. */
  personKey?: string;
};

/**
 * The base rows plus one state scope and its rows: the scope, its reviewed donor and one filed
 * spelling, the person's link and person cycle, and a `state_direct` row of 150,000 cents and a
 * `state_ie` row in support. No money_filers or money_filings row names the state donor. The
 * `LA` variant copies totals as filed, links by name match with no review date, and has one
 * `state_direct` row matched by name.
 */
export function stateMoneyRows(w: MoneyFixtureWorld, opts: StateVariantOptions = {}): Rows {
  const scope = opts.scope ?? FIXTURE_STATE;
  const person = opts.personKey ?? w.personB;
  const byName = scope === 'LA';
  return withChange(w, (rows) => {
    rows.money_scopes.push(stateScope(scope, { totals_as_filed: byName }));
    rows.donor_entities.push(stateDonorEntity(scope));
    rows.donor_entity_names.push({
      source_key: entitySpellingKey(stateDonorKey(scope), STATE_SPELLING),
      entity_key: stateDonorKey(scope),
      spelling: STATE_SPELLING,
      source: 'state_filed',
    });
    rows.finance_filer_links.push(
      stateLink(person, scope, byName ? { method: 'name_match', reviewed_on: null } : {}),
    );
    rows.money_receipts.push(stateReceipt(scope, 'state_direct', { matched_by_name: byName }));
    if (!byName) {
      rows.money_receipts.push(stateReceipt(scope, 'state_ie'));
    }
    rows.money_person_cycles.push(statePersonCycle(person, scope));
  });
}

/** The manifest options of a state variant: the federal scope and the state's. */
export const stateOptions = (scope: string = FIXTURE_STATE): MoneyFixtureOptions => ({
  scopes: ['federal', scope],
});

/** Replaces a state variant's row of `channel`. */
export function replaceStateReceipt(
  rows: Rows,
  scope: string,
  channel: 'state_direct' | 'state_ie',
  next: (row: Record<string, unknown>) => Record<string, unknown>,
): void {
  replaceRow(rows, 'money_receipts', String(stateReceipt(scope, channel).source_key), next);
}

/** The fixture state's summary report page, the second source of its totals check (D-944). */
export const FIXTURE_SUMMARY_URL = `https://${FIXTURE_STATE_HOST}/report/summary/1`;
/** A totals check that agrees with the state person cycle's 1,000,000 cents: 500 cents off. */
export const TOTALS_AGREE = {
  second_source_cents: 1_000_500,
  second_source_url: FIXTURE_SUMMARY_URL,
  totals_agreement: 'agrees',
} as const;
/** A summary 1% above the state person cycle's 1,000,000 cents, stored as the conflict it is. */
export const TOTALS_CONFLICT = {
  second_source_cents: 1_010_000,
  second_source_url: FIXTURE_SUMMARY_URL,
  totals_agreement: 'conflict',
} as const;
/** No summary row in the window. */
export const TOTALS_NO_SECOND_SOURCE = {
  second_source_cents: null,
  second_source_url: null,
  totals_agreement: 'no_second_source',
} as const;

/** The state variant whose person cycle carries `check`, the three totals-check fields. */
export function totalsCheckRows(
  w: MoneyFixtureWorld,
  check: Record<string, unknown>,
  opts: StateVariantOptions = {},
): Rows {
  const rows = stateMoneyRows(w, opts);
  const key = personCycleKey({
    personKey: opts.personKey ?? w.personB,
    scope: opts.scope ?? FIXTURE_STATE,
    cycle: FIXTURE_STATE_CYCLE,
  });
  replaceRow(rows, 'money_person_cycles', key, (row) => ({ ...row, ...check }));
  return rows;
}

export type StateBreakingVariant = {
  readonly gate: 'money_gate_01' | 'money_gate_02';
  readonly build: (w: MoneyFixtureWorld) => Rows;
  readonly scope: string;
};

/** One failing state variant per rule of money_gate_01 and money_gate_02 on a state row. */
export const STATE_BREAKING_VARIANTS = {
  sourceFilesSet: {
    gate: 'money_gate_01',
    scope: FIXTURE_STATE,
    build: (w) => {
      const rows = stateMoneyRows(w);
      replaceStateReceipt(rows, FIXTURE_STATE, 'state_direct', (row) => ({
        ...row,
        source_files: [90000001],
      }));
      return rows;
    },
  },
  noLinkOfCycle: {
    gate: 'money_gate_01',
    scope: FIXTURE_STATE,
    build: (w) => {
      // The state account's one link is of the year before the rows' window year.
      const rows = stateMoneyRows(w);
      replaceRow(rows, 'finance_filer_links', String(stateLink(w.personB, FIXTURE_STATE).source_key), (row) => ({
        ...row,
        cycle: FIXTURE_STATE_CYCLE - 1,
        source_key: financeLinkKey({
          personKey: w.personB,
          filerId: `${FIXTURE_STATE}:${FIXTURE_STATE_FILER}`,
          cycle: FIXTURE_STATE_CYCLE - 1,
        }),
      }));
      return rows;
    },
  },
  offHost: {
    gate: 'money_gate_01',
    scope: FIXTURE_STATE,
    build: (w) => {
      const rows = stateMoneyRows(w);
      replaceStateReceipt(rows, FIXTURE_STATE, 'state_direct', (row) => ({
        ...row,
        source_url: 'https://elsewhere.example/report/1',
      }));
      return rows;
    },
  },
  nameMatchNotFlagged: {
    gate: 'money_gate_01',
    scope: 'LA',
    build: (w) => {
      const rows = stateMoneyRows(w, { scope: 'LA' });
      replaceStateReceipt(rows, 'LA', 'state_direct', (row) => ({ ...row, matched_by_name: false }));
      return rows;
    },
  },
  stateRuleFlagged: {
    gate: 'money_gate_01',
    scope: 'LA',
    build: (w) => {
      const rows = stateMoneyRows(w, { scope: 'LA' });
      replaceRow(rows, 'finance_filer_links', String(stateLink(w.personB, 'LA').source_key), (row) => ({
        ...row,
        method: 'state_rule',
        reviewed_on: FIXTURE_STATE_REVIEWED_ON,
      }));
      return rows;
    },
  },
  partialStatus: {
    gate: 'money_gate_02',
    scope: FIXTURE_STATE,
    build: (w) => {
      const rows = stateMoneyRows(w);
      replaceStateReceipt(rows, FIXTURE_STATE, 'state_direct', (row) => ({
        ...row,
        filer_status: 'partial',
      }));
      return rows;
    },
  },
} as const satisfies Readonly<Record<string, StateBreakingVariant>>;

// The platform-totals variants -----------------------------------------------------------------

/** The fixture payment platform: a committee with no receipt. */
export const FIXTURE_PLATFORM = 'C99999903';

/** A platform total of person A's 2026 person cycle. */
export function platformTotal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entity_key: fec(FIXTURE_PLATFORM),
    amount_cents: 250_000,
    contribution_count: 6,
    ...overrides,
  };
}

/** Person A's 2026 person cycle with one platform total. */
export function platformPersonCycle(
  w: MoneyFixtureWorld,
  entry: Record<string, unknown> = platformTotal(),
): Record<string, unknown> {
  return personCycle(w.personA, 2026, {
    office_key: w.officeKey,
    election_key: w.electionKey,
    platform_totals: [entry],
  });
}

/** The base rows plus a staged platform with one spelling and no receipt, and person A's 2026 platform total of six contributions. */
export function platformMoneyRows(
  w: MoneyFixtureWorld,
  entry: Record<string, unknown> = platformTotal(),
): Rows {
  return withChange(w, (rows) => {
    rows.donor_entities.push(
      committeeEntity(FIXTURE_PLATFORM, 'FIXTURE PLATFORM', {
        is_platform: true,
        platform_basis: 'recipient_count',
      }),
    );
    rows.donor_entity_names.push({
      source_key: entitySpellingKey(fec(FIXTURE_PLATFORM), 'FIXTURE PLATFORM'),
      entity_key: fec(FIXTURE_PLATFORM),
      spelling: 'FIXTURE PLATFORM',
      source: 'fec_master',
    });
    replaceRow(
      rows,
      'money_person_cycles',
      personCycleKey({ personKey: w.personA, scope: 'federal', cycle: 2026 }),
      () => platformPersonCycle(w, entry),
    );
  });
}

/** Breaking variant (a): the platform total rests on four contributions. */
export const platformTotalOfFour = (): Record<string, unknown> => platformTotal({ contribution_count: 4 });
/** Breaking variant (b): the platform total names the giver, which is staged with is_platform false. */
export const platformTotalOfGiver = (): Record<string, unknown> =>
  platformTotal({ entity_key: fec(FIXTURE_GIVER) });

/** The fixture campaign's disbursements page for 2026, the source of its spending lines (D-942 O-O). */
export const FIXTURE_SPEND_URL = `https://www.fec.gov/data/disbursements/?committee_id=${FIXTURE_CAMPAIGN}&two_year_transaction_period=2026`;
/** The fixture campaign's committee page for 2026, the second source of its spending lines. */
export const FIXTURE_SPEND_SUMMARY_URL = `https://www.fec.gov/data/committee/${FIXTURE_CAMPAIGN}/?cycle=2026`;

/** The source key of a fixture spending line of the fixture campaign in 2026. */
export const spendKey = (purpose: string, committeeId: string = FIXTURE_CAMPAIGN): string =>
  `fec:2026:${committeeId}:spend:${purpose}`;

/**
 * A spending line of the fixture campaign in 2026: advertising, 1,500,000 cents in 2 payments, of
 * a filer whose lines sum to 1,550,000 cents beside a summary of 2,000,000 (agrees).
 */
export function spendingLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: spendKey('advertising'),
    scope: 'federal',
    cycle: 2026,
    filer_kind: 'fec_committee',
    fec_committee_id: FIXTURE_CAMPAIGN,
    state_filer_id: null,
    purpose: 'advertising',
    basis: 'filed_code',
    amount_cents: 1_500_000,
    count: 2,
    filer_itemised_cents: 1_550_000,
    second_source_cents: 2_000_000,
    second_source_url: FIXTURE_SPEND_SUMMARY_URL,
    totals_agreement: 'agrees',
    built_from: 'bulk_oppexp',
    through: '2026-05-15',
    source_url: FIXTURE_SPEND_URL,
    source_files: [90000001],
    checked_at: FIXTURE_CHECKED_AT,
    individual_payees_cents: null,
    individual_payees_few: true,
    ...overrides,
  };
}

/** An organisation the fixture campaign paid for advertising in 2026: 1,000,000 cents. */
export function spendingPayee(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: `${spendKey('advertising')}:payee:0123456789abcdef`,
    line_source_key: spendKey('advertising'),
    scope: 'federal',
    cycle: 2026,
    purpose: 'advertising',
    payee_name: 'FIXTURE MEDIA LLC',
    payee_entity: 'ORG',
    amount_cents: 1_000_000,
    count: 1,
    latest_date: '2026-05-15',
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${FIXTURE_CAMPAIGN}/90000001/`,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

export type SpendingRows = Rows & {
  money_spending_lines: Record<string, unknown>[];
  money_spending_payees: Record<string, unknown>[];
};

/** The base rows with the fixture campaign's two 2026 spending lines (advertising, travel) and one payee. */
export function spendingRows(w: MoneyFixtureWorld): SpendingRows {
  return {
    ...structuredClone(baseMoneyRows(w)),
    money_spending_lines: [
      spendingLine(),
      spendingLine({
        source_key: spendKey('travel'),
        purpose: 'travel',
        amount_cents: 50_000,
        count: 1,
      }),
    ],
    money_spending_payees: [spendingPayee()],
  };
}
