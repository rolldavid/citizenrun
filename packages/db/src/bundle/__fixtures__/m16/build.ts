import {
  entitySpellingKey,
  financeLinkKey,
  moneyFilingKey,
  moneyRowKey,
  personCycleKey,
} from '@citizenrun/shared/funding';
import { bodyMemberKey, claimKey, measureSlug } from '@citizenrun/shared/record';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CHECKED_AT,
  FIXTURE_GIVER,
  buildMoneyFixture,
  committeeEntity,
  directReceipt,
  filerRow,
  personCycle,
  replaceRow,
  stateDonorEntity,
  stateLink,
  statePersonCycle,
  stateReceipt,
  stateScope,
  withChange,
} from '../money/build.ts';
import type { MoneyFixture, MoneyFixtureRows, MoneyFixtureWorld } from '../money/build.ts';
import {
  FIXTURE_HOUSE,
  FIXTURE_MEASURE_PART,
  FIXTURE_RECORDS_CHECKED_AT,
  FIXTURE_RUBRIC_VERSION,
  FIXTURE_SENATE,
  baseRecordsRows,
  bodyRow,
  buildRecordsFixture,
  claimRow,
  familyOf,
  labelKeyOf,
  labelRow,
  measureKeyOf,
  measureRow,
  memberRow,
  memberVoteRow,
  rollCallRow,
  versionRow,
  voteEvidence,
} from '../records/build.ts';
import type { RecordsFixture, RecordsFixtureRows, RecordsFixtureWorld } from '../records/build.ts';

// The fixture bundles of the state scopes, Form 3L, platform totals, registrants, earlier offices,
// local lists and fixed states: a money bundle and a records bundle shaped as the pipeline writes
// them, built on the base fixtures. Every donor, committee, body and local measure name carries
// M16_MARKER so a surface suite can search for it; no person, office or jurisdiction name does.
// Every state code is ZZ except WA and LA: a name-matched link must be Louisiana's, and the two
// scopes carry their agencies' real hosts, read from the source credits at run time. No real
// person, committee, filing or lobbyist is named.

/** The marker every money and record name of the fixture carries. */
export const M16_MARKER = 'Zqxsixteen';

export type M16World = MoneyFixtureWorld &
  RecordsFixtureWorld & {
    /** People keys. */
    waLegislator: string;
    laLegislator: string;
    waOfficeKey: string;
    laOfficeKey: string;
    councilMember: string;
    cityJurisdictionKey: string;
    councilOfficeKey: string;
    /** The agencies' hosts, from the source credits. */
    waHost: string;
    laHost: string;
  };

export const M16_MONEY_VERSION = '20261116T120000Z-money';
export const M16_RECORDS_VERSION = '20261116T120000Z-records';
export const M16_CREATED_AT = '2026-11-16T12:00:00.000Z';

// Money ----------------------------------------------------------------------------------------

/** The WA legislator's campaign account and the LA legislator's. */
export const WA_FILER = 'ZZFIX1';
export const LA_FILER = 'ZZFIX2';
export const WA_CYCLE = 2026;
export const LA_CYCLE = 2024;
export const WA_DONOR = 'state:WA:fixture-zqxsixteen-builders';
export const LA_DONOR = 'state:LA:fixture-zqxsixteen-guild';
const WA_DONOR_FILED = 'FIXTURE ZQXSIXTEEN BUILDERS ASSN';
const LA_DONOR_FILED = 'FIXTURE ZQXSIXTEEN GUILD';
/** The Form 3L bundler, its two filings and the payment platform. */
export const M16_BUNDLER = 'C99999931';
export const M16_FORM3L_FILES = [90000101, 90000102] as const;
export const M16_PLATFORM = 'C99999951';
export const M16_PLATFORM_NAME = 'FIXTURE ZQXSIXTEEN PLATFORM';
/** The registrant fields, on the base giver. */
export const M16_REGISTRANT = {
  ids: ['400100'],
  name: 'Fixture Zqxsixteen Registrant',
  issueCodes: ['DEF', 'FOR'],
} as const;
/** The stored amounts a reader may only show as a share or not at all. */
export const M16_LOBBYIST_COUNT = 7;
export const M16_LOBBYIST_CENTS = 4_200_000;
export const M16_PLATFORM_CENTS = 1_250_000;

const fec = (committeeId: string): string => `fec:${committeeId}`;

/** Every money file of the fixture, each a list of rows. */
export type MoneyRows = ReturnType<typeof withChange>;

/** The key of a state row of a scope's donor to a state account. */
export function m16StateRowKey(p: {
  scope: string;
  cycle: number;
  filer: string;
  entityKey: string;
  channel: 'state_direct' | 'state_ie';
  position?: 'support' | 'oppose';
}): string {
  return moneyRowKey({
    form: 'state',
    state: p.scope,
    cycle: p.cycle,
    stateFilerId: p.filer,
    entityKey: p.entityKey,
    channel: p.channel,
    position: p.position ?? null,
  });
}

export const WA_DIRECT_KEY = m16StateRowKey({
  scope: 'WA',
  cycle: WA_CYCLE,
  filer: WA_FILER,
  entityKey: WA_DONOR,
  channel: 'state_direct',
});
export const WA_IE_KEY = m16StateRowKey({
  scope: 'WA',
  cycle: WA_CYCLE,
  filer: WA_FILER,
  entityKey: WA_DONOR,
  channel: 'state_ie',
  position: 'oppose',
});
export const LA_DIRECT_KEY = m16StateRowKey({
  scope: 'LA',
  cycle: LA_CYCLE,
  filer: LA_FILER,
  entityKey: LA_DONOR,
  channel: 'state_direct',
});
/**
 * The key of the Form 3L row. A function, not a constant: the base money fixture this reads can be
 * mid-evaluation when the testing entry loads this module, so nothing here reads it at load time.
 */
export function bundledKey(): string {
  return moneyRowKey({
    form: 'federal_contribution',
    cycle: 2026,
    recipientCommitteeId: FIXTURE_CAMPAIGN,
    committeeId: M16_BUNDLER,
    channel: 'bundled_3l',
    jfcCommitteeId: null,
  });
}

/** The stored report link of each state row. */
export function m16StateRowUrls(w: Pick<M16World, 'waHost' | 'laHost'>): Record<string, string> {
  return {
    [WA_DIRECT_KEY]: `https://${w.waHost}/fixture-report/1`,
    [LA_DIRECT_KEY]: `https://${w.laHost}/fixture-report/2`,
    [WA_IE_KEY]: `https://${w.waHost}/fixture-report/3`,
  };
}

/** The finance link keys of the two state accounts. */
export const waLinkKey = (w: Pick<M16World, 'waLegislator'>): string =>
  financeLinkKey({ personKey: w.waLegislator, filerId: `WA:${WA_FILER}`, cycle: WA_CYCLE });
export const laLinkKey = (w: Pick<M16World, 'laLegislator'>): string =>
  financeLinkKey({ personKey: w.laLegislator, filerId: `LA:${LA_FILER}`, cycle: LA_CYCLE });

function stateDonor(scope: string, key: string, filed: string, display: string) {
  return {
    entity: stateDonorEntity(scope, {
      source_key: key,
      name_as_filed: filed,
      display_name: display,
    }),
    spelling: {
      source_key: entitySpellingKey(key, filed),
      entity_key: key,
      spelling: filed,
      source: 'state_filed',
    },
  };
}

/** A state row as the state run stores it: no file numbers, complete, from the state's file. */
function m16StateRow(
  scope: string,
  channel: 'state_direct' | 'state_ie',
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  return stateReceipt(scope, channel, overrides);
}

/** A Form 3L filing of the base campaign committee. */
function form3lFiling(fileNumber: number, from: string, through: string): Record<string, unknown> {
  return {
    source_key: moneyFilingKey(fileNumber),
    file_number: fileNumber,
    filer_committee_id: FIXTURE_CAMPAIGN,
    form: 'F3L',
    report_code: null,
    report_name: null,
    coverage_from: from,
    coverage_through: through,
    amends: null,
    checked_at: FIXTURE_CHECKED_AT,
  };
}

/**
 * The base money rows plus the WA and LA scopes with their donors, links, rows and person cycles,
 * the Form 3L bundler with its row and filings, person A's lobbyists' total and platform total,
 * the staged platform, and the registrant fields on the base giver.
 */
export function m16MoneyRows(w: M16World): MoneyRows {
  const urls = m16StateRowUrls(w);
  return withChange(w, (rows) => {
    // Scopes.
    rows.money_scopes.push(
      stateScope('WA', {
        cycles: [WA_CYCLE],
        current_cycle: WA_CYCLE,
        through: '2026-06-30',
        periods: [{ cycle: WA_CYCLE, summary_through: null, spending_through: null }],
        window_rule: 'latest_campaign',
        official_hosts: [w.waHost],
        totals_as_filed: false,
        state_site_url: `https://${w.waHost}/`,
      }),
      stateScope('LA', {
        cycles: [LA_CYCLE],
        current_cycle: LA_CYCLE,
        through: '2024-12-31',
        periods: [{ cycle: LA_CYCLE, summary_through: null, spending_through: null }],
        window_rule: 'election_cycle_by_chamber',
        official_hosts: [w.laHost],
        totals_as_filed: true,
        state_site_url: `https://${w.laHost}/`,
      }),
    );

    // State donors and their spellings.
    const wa = stateDonor('WA', WA_DONOR, WA_DONOR_FILED, 'Fixture Zqxsixteen Builders');
    const la = stateDonor('LA', LA_DONOR, LA_DONOR_FILED, 'Fixture Zqxsixteen Guild');
    rows.donor_entities.push(wa.entity, la.entity);
    rows.donor_entity_names.push(wa.spelling, la.spelling);

    // Links: WA reviewed by the state rule, LA matched by name with no review date.
    rows.finance_filer_links.push(
      stateLink(w.waLegislator, 'WA', {
        source_key: waLinkKey(w),
        cycle: WA_CYCLE,
        state_filer_id: WA_FILER,
        committee_name: 'Fixture Zqxsixteen for House',
      }),
      stateLink(w.laLegislator, 'LA', {
        source_key: laLinkKey(w),
        cycle: LA_CYCLE,
        state_filer_id: LA_FILER,
        committee_name: 'Fixture Zqxsixteen for Louisiana House',
        method: 'name_match',
        reviewed_on: null,
      }),
    );

    // State rows.
    rows.money_receipts.push(
      m16StateRow('WA', 'state_direct', {
        source_key: WA_DIRECT_KEY,
        cycle: WA_CYCLE,
        entity_key: WA_DONOR,
        state_filer_id: WA_FILER,
        amount_net_cents: 250_000,
        gross_cents: 250_000,
        count: 3,
        through: '2026-06-30',
        source_url: urls[WA_DIRECT_KEY],
      }),
      m16StateRow('WA', 'state_ie', {
        source_key: WA_IE_KEY,
        cycle: WA_CYCLE,
        entity_key: WA_DONOR,
        state_filer_id: WA_FILER,
        position: 'oppose',
        election_year: WA_CYCLE,
        amount_net_cents: 500_000,
        gross_cents: 500_000,
        count: null,
        count_kind: 'none',
        max_single_cents: 500_000,
        through: '2026-06-30',
        source_url: urls[WA_IE_KEY],
      }),
      m16StateRow('LA', 'state_direct', {
        source_key: LA_DIRECT_KEY,
        cycle: LA_CYCLE,
        entity_key: LA_DONOR,
        state_filer_id: LA_FILER,
        amount_net_cents: 180_000,
        gross_cents: 180_000,
        count: 2,
        matched_by_name: true,
        through: '2024-12-31',
        source_url: urls[LA_DIRECT_KEY],
      }),
    );

    // State person cycles: WA files a party category, LA files none (its type_breakdown is null).
    rows.money_person_cycles.push(
      statePersonCycle(w.waLegislator, 'WA', {
        source_key: personCycleKey({ personKey: w.waLegislator, scope: 'WA', cycle: WA_CYCLE }),
        cycle: WA_CYCLE,
        office_key: w.waOfficeKey,
        window_first_cycle: WA_CYCLE,
        window_from: '2025-01-01',
        window_to: '2026-06-30',
        linked_committees: [{ filer_id: WA_FILER, link_kind: 'campaign' }],
        candidate_ids: [],
        candidate_ids_checked: true,
        campaign_report_filed: true,
        total_receipts_cents: 1_000_000,
        committee_money_cents: 600_000,
        type_breakdown: [{ fec_kind: 'party', cents: 100_000 }],
        individual_itemised_cents: 300_000,
        platform_totals: [],
        through: '2026-06-30',
      }),
      statePersonCycle(w.laLegislator, 'LA', {
        source_key: personCycleKey({ personKey: w.laLegislator, scope: 'LA', cycle: LA_CYCLE }),
        cycle: LA_CYCLE,
        office_key: w.laOfficeKey,
        window_first_cycle: LA_CYCLE,
        window_from: '2021-01-01',
        window_to: '2024-12-31',
        linked_committees: [{ filer_id: LA_FILER, link_kind: 'campaign' }],
        candidate_ids: [],
        candidate_ids_checked: true,
        campaign_report_filed: true,
        total_receipts_cents: 800_000,
        committee_money_cents: 500_000,
        type_breakdown: null,
        individual_itemised_cents: 250_000,
        platform_totals: [],
        through: '2024-12-31',
      }),
    );

    // Form 3L: the bundler, its filer row, its one row to the base campaign and the two filings.
    rows.donor_entities.push(committeeEntity(M16_BUNDLER, 'FIXTURE ZQXSIXTEEN BUNDLER PAC'));
    rows.donor_entity_names.push({
      source_key: entitySpellingKey(fec(M16_BUNDLER), 'FIXTURE ZQXSIXTEEN BUNDLER PAC'),
      entity_key: fec(M16_BUNDLER),
      spelling: 'FIXTURE ZQXSIXTEEN BUNDLER PAC',
      source: 'fec_master',
    });
    rows.money_filers.push(filerRow(M16_BUNDLER, 2026));
    rows.money_receipts.push(
      directReceipt(M16_BUNDLER, FIXTURE_CAMPAIGN, 2026, M16_FORM3L_FILES[0], {
        source_key: bundledKey(),
        channel: 'bundled_3l',
        amount_net_cents: 3_000_000,
        gross_cents: 3_000_000,
        count: null,
        count_kind: 'none',
        built_from: 'raw_form3l',
        through: '2026-06-30',
        source_files: [...M16_FORM3L_FILES],
        source_url: `https://docquery.fec.gov/cgi-bin/forms/${FIXTURE_CAMPAIGN}/${String(M16_FORM3L_FILES[1])}/`,
      }),
    );
    rows.money_filings.push(
      form3lFiling(M16_FORM3L_FILES[0], '2025-01-01', '2025-06-30'),
      form3lFiling(M16_FORM3L_FILES[1], '2025-07-01', '2026-06-30'),
    );

    // The staged platform, with no receipt.
    rows.donor_entities.push(
      committeeEntity(M16_PLATFORM, M16_PLATFORM_NAME, {
        is_platform: true,
        platform_basis: 'recipient_count',
      }),
    );
    rows.donor_entity_names.push({
      source_key: entitySpellingKey(fec(M16_PLATFORM), M16_PLATFORM_NAME),
      entity_key: fec(M16_PLATFORM),
      spelling: M16_PLATFORM_NAME,
      source: 'fec_master',
    });

    // Person A's 2026 cycle: the lobbyists' total and one platform total of twelve contributions.
    replaceRow(
      rows,
      'money_person_cycles',
      personCycleKey({ personKey: w.personA, scope: 'federal', cycle: 2026 }),
      () =>
        personCycle(w.personA, 2026, {
          office_key: w.officeKey,
          election_key: w.electionKey,
          // Far more than the platform and the conduit passed on, so many people gave directly.
          total_receipts_cents: 90_000_000,
          form3l_lobbyist_count: M16_LOBBYIST_COUNT,
          form3l_lobbyist_cents: M16_LOBBYIST_CENTS,
          platform_totals: [
            {
              entity_key: fec(M16_PLATFORM),
              amount_cents: M16_PLATFORM_CENTS,
              contribution_count: 12,
            },
          ],
        }),
    );

    // The registrant, on the base giver, which has a committee page by rule M.
    replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
      ...row,
      is_major: true,
      major_channel: 'direct',
      major_cycle: 2026,
      major_amount_cents: 50_000_000,
      lda_registrant_ids: [...M16_REGISTRANT.ids],
      lda_registrant_name: M16_REGISTRANT.name,
      lda_issue_codes: [...M16_REGISTRANT.issueCodes],
    }));
  });
}

// Records --------------------------------------------------------------------------------------

/** The current congressional body the base House content is moved to; zz-house is a gap body. */
export const US_HOUSE = 'us-house';
export const M16_LOCAL_CLIENT = 'fixture-zqxsixteen';
export const M16_LOCAL_BODY = `legistar:${M16_LOCAL_CLIENT}`;
export const ZZ_HOUSE_REASON = 'Fixture: no roll calls are published';
/** The earlier office's measures, after the base world's six. */
export const SENATE_MEASURES = [7, 8, 9] as const;
/** Person A's votes on them: two for, one against. */
const SENATE_VOTES = ['yes', 'yes', 'no'] as const;
const SENATE_HOST = 'leg.example.test';
const LOCAL_HOST = 'fixture-zqxsixteen.legistar.example.test';
/** The local body's two matters and two roll calls: a unanimous passed item and a split one. */
export const LOCAL_MATTERS = [101, 102] as const;
export const LOCAL_ROLL_CALLS = [201, 202] as const;
export const LOCAL_TITLES = [
  `${M16_MARKER} water rate ordinance`,
  `${M16_MARKER} park lighting resolution`,
] as const;

/** A local body's stored rules: the two never-counted rows of its client's actions. */
const LOCAL_MOTION_RULES = [
  {
    kind: 'passage',
    yes_relation: 'for_measure',
    counted: false,
    fast_track_statute: null,
    examples: ['Fixture adopted'],
  },
  { kind: 'unknown', yes_relation: 'none', counted: false, fast_track_statute: null, examples: [] },
];

const pad = (n: number, digits: number): string => String(n).padStart(digits, '0');

// The local keys are composed here: the shared key builders read the congressional and state forms
// only, and the local forms are `legistar:<client>:<id>`, `<measure key>@t<12 hex>` and
// `<body key>|<person key>`, as the pipeline writes them.

/** The key of local matter `n`. */
export const localMeasureKeyOf = (n: number): string => `${M16_LOCAL_BODY}:${String(n)}`;
/** The key of local matter `n`'s one version. */
export const localVersionKeyOf = (n: number): string =>
  `${localMeasureKeyOf(n)}@t${pad(n, 12)}`;
/** The key of local matter `n`'s tag-only label on the issue. */
export const localLabelKeyOf = (n: number, issueId: string): string =>
  `${localVersionKeyOf(n)}|${issueId}|`;
/** The key of local roll call `n`. */
export const localRollCallKeyOf = (n: number): string => `${M16_LOCAL_BODY}:${String(n)}`;

/** The key of person A's earlier-office claim. */
export function priorClaimKey(w: Pick<M16World, 'personA' | 'issueId'>): string {
  return claimKey({
    personKey: w.personA,
    bodyKey: FIXTURE_SENATE,
    familyId: familyOf(w.issueId),
    kind: 'prior_office_votes',
  });
}

/** Every records file of the fixture but the optional ones, each a list of parted rows. */
export type RecordsRows = ReturnType<typeof baseRecordsRows>;
type Entry = { part: string; row: Record<string, unknown> };

const BODY_FILES = ['roll_calls', 'member_votes', 'record_body_members', 'position_claims'] as const;

/**
 * Moves the base rows of zz-house (its roll calls, votes, members and claims, and the body of its
 * measures) to the congressional body, where person A sits; zz-house becomes a body with no vote
 * data.
 */
function moveHouseToCongress(rows: RecordsRows): void {
  for (const file of BODY_FILES) {
    const moved: Entry[] = rows[file].map((entry) => {
      if (entry.part !== FIXTURE_HOUSE) {
        return entry;
      }
      const row: Record<string, unknown> = { ...entry.row };
      if (row.body_key === FIXTURE_HOUSE) {
        row.body_key = US_HOUSE;
      }
      if (file === 'record_body_members') {
        row.source_key = bodyMemberKey({ bodyKey: US_HOUSE, personKey: String(row.person_key) });
      }
      if (file === 'position_claims') {
        row.source_key = claimKey({
          personKey: String(row.person_key),
          bodyKey: US_HOUSE,
          familyId: String(row.family_id),
          kind: 'votes',
        });
      }
      return { part: US_HOUSE, row };
    });
    rows[file] = moved;
  }
  rows.measures = rows.measures.map((entry) =>
    entry.row.body_key === FIXTURE_HOUSE
      ? { part: entry.part, row: { ...entry.row, body_key: US_HOUSE } }
      : entry,
  );
}

function congressBody(): Record<string, unknown> {
  return bodyRow(FIXTURE_HOUSE, {
    source_key: US_HOUSE,
    name: `Fixture ${M16_MARKER} House of Representatives`,
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    source_url: 'https://fixture.example.test/bodies/us-house',
  });
}

function senateBody(): Record<string, unknown> {
  return bodyRow(FIXTURE_SENATE, {
    name: `Fixture ${M16_MARKER} Senate`,
    office_type_ids: ['state-senate'],
    coverage: 'votes',
    stage: 'directed',
    audit_status: 'passed',
    audited_on: '2026-05-01',
    listed_on: '2026-04-01',
    directed_on: '2026-05-02',
    window_from: '2017-01-01',
    composition: {
      since_year: 2019,
      measures_counted: 3,
      r_for_d_against: 1,
      d_for_r_against: 1,
      both_majorities: 1,
      procedural_only: 0,
      signed_on: '2026-05-01',
    },
    motion_rules: [
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: true,
        fast_track_statute: null,
        examples: ['On final passage'],
      },
    ],
    motion_rules_version: FIXTURE_RUBRIC_VERSION,
    source_url: `https://${SENATE_HOST}/senate`,
    official_hosts: [SENATE_HOST],
    sort: 20,
  });
}

function gapHouseBody(): Record<string, unknown> {
  return bodyRow(FIXTURE_HOUSE, {
    name: `Fixture ${M16_MARKER} House`,
    coverage: 'no_vote_data',
    coverage_reason: ZZ_HOUSE_REASON,
    stage: 'off',
    audit_status: 'none',
    audited_on: null,
    listed_on: null,
    directed_on: null,
    composition: null,
    motion_rules: null,
    motion_rules_version: null,
    sort: 15,
  });
}

function localBody(w: M16World): Record<string, unknown> {
  return bodyRow(M16_LOCAL_BODY, {
    name: `Fixture ${M16_MARKER} City Council`,
    tier: 'local',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: ['city-council'],
    jurisdiction_key: w.cityJurisdictionKey,
    legistar_client: M16_LOCAL_CLIENT,
    coverage: 'votes',
    stage: 'listed',
    audit_status: 'none',
    audited_on: null,
    listed_on: '2026-04-01',
    directed_on: null,
    window_from: '2018-01-01',
    composition: null,
    motion_rules: LOCAL_MOTION_RULES,
    motion_rules_version: null,
    source_url: `https://${LOCAL_HOST}/`,
    official_hosts: [LOCAL_HOST],
    sort: 30,
  });
}

/** Adds the earlier office: three measures of the state senate, person A's votes, ended membership and claim. */
function addEarlierOffice(w: M16World, rows: RecordsRows): void {
  const family = familyOf(w.issueId);
  const evidence: Record<string, unknown>[] = [];
  SENATE_MEASURES.forEach((n, index) => {
    const identifier = `SB ${String(n)}`;
    const vote = SENATE_VOTES[index] ?? 'yes';
    rows.measures.push({
      part: FIXTURE_MEASURE_PART,
      row: measureRow(n, {
        body_key: FIXTURE_SENATE,
        session: '2021',
        identifier,
        slug: measureSlug('ZZ', '2021', identifier, measureKeyOf(n)),
        title: `Fixture senate measure ${String(n)}`,
        source_url: `https://${SENATE_HOST}/measures/${String(n)}`,
      }),
    });
    rows.measure_versions.push({ part: FIXTURE_MEASURE_PART, row: versionRow(n) });
    rows.measure_labels.push({
      part: FIXTURE_MEASURE_PART,
      row: labelRow(n, w.issueId, family),
    });
    rows.roll_calls.push({
      part: FIXTURE_SENATE,
      row: rollCallRow(n, {
        body_key: FIXTURE_SENATE,
        session: '2021',
        vote_date: `2021-03-${pad(index + 1, 2)}`,
        roll_number: String(n),
        motion_text: 'On final passage',
        source_url: `https://${SENATE_HOST}/roll-calls/${String(n)}`,
      }),
    });
    rows.member_votes.push({ part: FIXTURE_SENATE, row: memberVoteRow(n, w.personA, vote) });
    evidence.push(voteEvidence(n, labelKeyOf(n, w.issueId, family), vote));
  });
  rows.record_body_members.push({
    part: FIXTURE_SENATE,
    row: memberRow(FIXTURE_SENATE, w.personA, {
      first_day: '2019-01-14',
      last_day: '2024-12-31',
      is_current: false,
      roll_calls_in_service: SENATE_MEASURES.length,
      roll_calls_linked: SENATE_MEASURES.length,
      complete: true,
      votes_cast: SENATE_MEASURES.length,
    }),
  });
  rows.position_claims.push({
    part: FIXTURE_SENATE,
    row: claimRow(rows, {
      personKey: w.personA,
      bodyKey: FIXTURE_SENATE,
      issueId: w.issueId,
      familyId: family,
      kind: 'prior_office_votes',
      evidence,
    }),
  });
}

/** Adds the local list: two tagged matters, a unanimous passed item and a split one, and the council member. */
function addLocalList(w: M16World, rows: RecordsRows): void {
  const part = M16_LOCAL_BODY;
  LOCAL_MATTERS.forEach((n, index) => {
    const key = localMeasureKeyOf(n);
    const identifier = `Fixture Ord ${String(n)}`;
    const title = LOCAL_TITLES[index] ?? `${M16_MARKER} fixture matter`;
    rows.measures.push({
      part,
      row: {
        source_key: key,
        slug: measureSlug('ZZ', '2025', identifier, key),
        scope: 'ZZ',
        body_key: M16_LOCAL_BODY,
        session: '2025',
        identifier,
        measure_type: 'local_matter',
        title,
        source_url: `https://${LOCAL_HOST}/matters/${String(n)}`,
        field_meta: {},
      },
    });
    rows.measure_versions.push({
      part,
      row: {
        ...versionRow(1),
        source_key: localVersionKeyOf(n),
        measure_key: key,
        version_code: `t${pad(n, 12)}`,
      },
    });
    rows.measure_labels.push({
      part,
      row: {
        source_key: localLabelKeyOf(n, w.issueId),
        version_key: localVersionKeyOf(n),
        measure_key: key,
        issue_id: w.issueId,
        family_id: null,
        country: null,
        yes_means: null,
        clean: null,
        clean_quote: null,
        binding: null,
        quote: title,
        quote_source: 'text',
        method: 'tag_only',
        status: 'tagged',
        rubric_version: null,
        model: 'fixture-model',
        audited_on: null,
        checked_at: FIXTURE_RECORDS_CHECKED_AT,
      },
    });
  });
  const [unanimous, split] = LOCAL_ROLL_CALLS;
  const [first, second] = LOCAL_MATTERS;
  const localRoll = (
    n: number,
    matter: number,
    day: number,
    tally: { yes: number; no: number; contest: string; reason: string | null },
  ): Entry => ({
    part,
    row: {
      ...rollCallRow(1),
      source_key: localRollCallKeyOf(n),
      body_key: M16_LOCAL_BODY,
      measure_key: localMeasureKeyOf(matter),
      version_key: localVersionKeyOf(matter),
      vote_date: `2025-04-${pad(day, 2)}`,
      session: '2025',
      roll_number: String(n),
      motion_text: 'Fixture adopted',
      kind: 'passage',
      yes_relation: 'for_measure',
      contest: tally.contest,
      yes_count: tally.yes,
      no_count: tally.no,
      result: 'Fixture adopted',
      passed: true,
      not_counted_reason: tally.reason,
      source_url: `https://${LOCAL_HOST}/items/${String(n)}`,
    },
  });
  rows.roll_calls.push(
    localRoll(unanimous, first, 1, { yes: 9, no: 0, contest: 'unanimous', reason: 'not_contested' }),
    localRoll(split, second, 2, { yes: 5, no: 4, contest: 'contested', reason: null }),
  );
  for (const n of LOCAL_ROLL_CALLS) {
    rows.member_votes.push({
      part,
      row: {
        source_key: `${localRollCallKeyOf(n)}|${w.councilMember}`,
        roll_call_key: localRollCallKeyOf(n),
        person_key: w.councilMember,
        option: 'yes',
      },
    });
  }
  rows.record_body_members.push({
    part,
    row: {
      ...memberRow(FIXTURE_HOUSE, w.councilMember),
      source_key: `${M16_LOCAL_BODY}|${w.councilMember}`,
      body_key: M16_LOCAL_BODY,
      first_day: '2024-01-02',
      roll_calls_in_service: LOCAL_ROLL_CALLS.length,
      roll_calls_linked: LOCAL_ROLL_CALLS.length,
      votes_cast: LOCAL_ROLL_CALLS.length,
    },
  });
}

/**
 * The base records rows with the House content moved to `us-house`, plus the state senate where
 * person A served before (directed, with a prior-office claim), the city council's local list
 * (listed, tag-only labels, no claim) and zz-house as a body with no vote data (off).
 */
export function m16RecordsRows(w: M16World): RecordsRows {
  const rows = structuredClone(baseRecordsRows(w));
  moveHouseToCongress(rows);
  rows.record_bodies = [
    { part: '', row: congressBody() },
    { part: '', row: gapHouseBody() },
    { part: '', row: senateBody() },
    { part: '', row: localBody(w) },
  ];
  addEarlierOffice(w, rows);
  addLocalList(w, rows);
  return rows;
}

/** Both fixture bundles, with their own versions unless given; the checks the base builders write. */
export function buildM16Bundles(
  w: M16World,
  opts: {
    moneyVersion?: string;
    recordsVersion?: string;
    money?: MoneyFixtureRows;
    records?: RecordsFixtureRows;
  } = {},
): { money: MoneyFixture; records: RecordsFixture } {
  return {
    money: buildMoneyFixture(opts.money ?? m16MoneyRows(w), {
      version: opts.moneyVersion ?? M16_MONEY_VERSION,
      createdAt: M16_CREATED_AT,
      scopes: ['federal', 'WA', 'LA'],
    }),
    records: buildRecordsFixture(opts.records ?? m16RecordsRows(w), {
      version: opts.recordsVersion ?? M16_RECORDS_VERSION,
      createdAt: M16_CREATED_AT,
    }),
  };
}
