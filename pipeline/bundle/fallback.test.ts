import { createHash } from 'node:crypto';
import {
  BCampaignLinkSchema,
  BContactPointSchema,
  BDistrictSchema,
  BElectionSchema,
  BFinanceReportDeadlineSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  BundleManifestSchema,
  campaignLinkSourceKey,
  contactPointKey,
} from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { StageId } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import {
  MAX_CONSECUTIVE_FALLBACK_DAYS,
  MAX_FALLBACK_STATES,
  StateFallbackHistorySchema,
  acceptedFullVersion,
  applyAdditiveFallbacks,
  applyStateFallbacks,
  evaluateFallbackPolicy,
  noteUnseated,
  readAcceptedEdition,
  settledHistory,
  soundAcceptedRows,
  unseatedOfState,
  withoutEndedTerms,
} from './fallback.ts';
import type { StateFallbackHistory } from './fallback.ts';
import { NO_HOLD_PAST_TERM_END } from '../stages/derive/local-term-hold.ts';
import { district, holder, jurisdiction, office, person, proof } from './testing/rows.ts';

function stateRows(state: string, suffix: string, sharedPersonName: string): AssembledRows {
  const rows = emptyRows();
  const jurKey = `state:${state}`;
  const distKey = `tiger:state:${state}`;
  const offKey = `${state.toLowerCase()}-governor`;
  const elecKey = `${offKey}|2026-11-03|general|`;
  const localPerson = `openstates:${state.toLowerCase()}-p1`;
  const sharedPerson = 'openstates:shared-p0';

  rows.jurisdictions = [
    BJurisdictionSchema.parse({
      source_key: jurKey,
      kind: 'state',
      name: `${state} State ${suffix}`,
      state,
      census_id: null,
      parent_key: null,
      population: 100_000,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: -80,
      label_lat: 35,
      field_meta: {},
    }),
  ];
  rows.districts = [
    BDistrictSchema.parse({
      source_key: distKey,
      jurisdiction_key: jurKey,
      name: `${state} Statewide`,
      level: 'state',
      geometry_quality: 'exact',
      geom_hash: '0'.repeat(64),
      population: 100_000,
      population_18: 80_000,
      lean: null,
      lean_basis: null,
      field_meta: {},
    }),
  ];
  rows.offices = [
    BOfficeSchema.parse({
      source_key: offKey,
      slug: offKey,
      office_type_id: 'governor',
      jurisdiction_key: jurKey,
      district_key: distKey,
      title: `${state} Governor ${suffix}`,
      placeholder: false,
      seats: 1,
      body_size: null,
      seats_up_next: null,
      vacant_seats_up_next: null,
      term_years: 4,
      term_limit_terms: null,
      partisan: true,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: {},
    }),
  ];
  rows.elections = [
    BElectionSchema.parse({
      source_key: elecKey,
      office_key: offKey,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      deadline_conflict: null,
      field_meta: {},
    }),
  ];
  rows.people = [
    BPersonSchema.parse({
      source_key: localPerson,
      slug: `${state.toLowerCase()}-holder`,
      name: `${state} Holder ${suffix}`,
      first_name: state,
      middle_name: null,
      last_name: `Holder ${suffix}`,
      suffix: null,
      party: 'democratic',
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: localPerson, datasets: ['openstates'] },
    }),
    BPersonSchema.parse({
      source_key: sharedPerson,
      slug: 'shared-holder',
      name: sharedPersonName,
      first_name: 'Shared',
      middle_name: null,
      last_name: 'Holder',
      suffix: null,
      party: 'republican',
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: sharedPerson, datasets: ['openstates'] },
    }),
  ];
  rows.person_aliases = [
    BPersonAliasSchema.parse({
      source_key: `${localPerson}|${state} Holder ${suffix}`,
      person_key: localPerson,
      alias: `${state} Holder ${suffix}`,
    }),
  ];
  rows.officeholders = [
    BOfficeholderSchema.parse({
      source_key: `${offKey}|${localPerson}|`,
      office_key: offKey,
      person_key: localPerson,
      seat_label: null,
      since: '2025-01-01',
      until: null,
      term_end: '2029-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    }),
    BOfficeholderSchema.parse({
      source_key: `${offKey}|${sharedPerson}|`,
      office_key: offKey,
      person_key: sharedPerson,
      seat_label: null,
      since: '2025-01-01',
      until: null,
      term_end: '2029-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    }),
  ];
  return rows;
}

function mergeTwo(a: AssembledRows, b: AssembledRows): AssembledRows {
  const out = emptyRows();
  out.jurisdictions = [...a.jurisdictions, ...b.jurisdictions];
  out.districts = [...a.districts, ...b.districts];
  out.offices = [...a.offices, ...b.offices];
  out.elections = [...a.elections, ...b.elections];
  const peopleByKey = new Map([...a.people, ...b.people].map((p) => [p.source_key, p]));
  out.people = [...peopleByKey.values()];
  out.person_aliases = [...a.person_aliases, ...b.person_aliases];
  out.officeholders = [...a.officeholders, ...b.officeholders];
  return out;
}

describe('the holders of an older edition', () => {
  const SEAT = 'ca-us-house-12';
  const REP = 'fixture:rep';
  const failed = new Set(['CA']);
  const edition = (termEnd: string): AssembledRows => ({
    ...emptyRows(),
    jurisdictions: [jurisdiction('state:CA', { kind: 'state', state: 'CA' })],
    districts: [district('tiger:cd:0612', { jurisdiction_key: 'state:CA' })],
    offices: [office(SEAT, { jurisdiction_key: 'state:CA', district_key: 'tiger:cd:0612' })],
    people: [person(REP)],
    person_aliases: [
      BPersonAliasSchema.parse({
        source_key: `${REP}|Fixture Rep`,
        person_key: REP,
        alias: 'Fixture Rep',
      }),
    ],
    officeholders: [holder(SEAT, REP, { term_end: termEnd })],
  });
  let history: StateFallbackHistory = { states: {} };
  const night = (accepted: AssembledRows, fresh: AssembledRows, today: string) => {
    const older = soundAcceptedRows(accepted, failed, fresh, today, (state) =>
      unseatedOfState(history, state),
    );
    expect(older.failures).toEqual([]);
    const { nextHistory } = evaluateFallbackPolicy(history, new Map([['CA', ['late']]]), today);
    noteUnseated(nextHistory.states, older.people);
    history = nextHistory;
    return applyStateFallbacks(fresh, older.rows, failed);
  };
  beforeEach(() => {
    history = { states: {} };
  });

  it('keep a member who was elected again on the last day of the old term and after it', () => {
    for (const today of ['2027-01-02', '2027-01-03', '2027-01-04']) {
      const after = night(edition('2027-01-03'), edition('2029-01-03'), today);
      expect(after.officeholders, today).toMatchObject([
        { person_key: REP, term_end: '2027-01-03', until: null },
      ]);
      expect(after.people, today).toHaveLength(1);
    }
  });

  it('stay for sixty days after the term, and only the holding goes then, on every later night too', () => {
    const last = night(edition('2027-01-03'), emptyRows(), '2027-03-04');
    expect(last.officeholders).toHaveLength(1);
    // No worked-out mark that the term ended: the row says what its source said.
    expect(last.officeholders[0]?.term_ended_on ?? null).toBeNull();
    let after = last;
    for (const today of ['2027-03-05', '2027-03-06', '2027-03-07']) {
      after = night(after, emptyRows(), today);
      expect(after.officeholders, today).toEqual([]);
      expect(
        after.people.map((row) => row.source_key),
        today,
      ).toEqual([REP]);
      expect(after.person_aliases, today).toHaveLength(1);
      expect(after.offices, today).toHaveLength(1);
      expect(history.states['CA']?.people, today).toEqual([REP]);
    }
  });

  it('go on the day after the term where the list that states its end is never held', () => {
    const elsewhere = 'https://example.test/board';
    const end = '2026-12-31';
    const from = (term: string, listed = elsewhere): AssembledRows => {
      const rows = edition(end);
      return {
        ...rows,
        officeholders: rows.officeholders.map((row) => ({
          ...row,
          field_meta: {
            person: proof({ source_url: listed }),
            term_end: proof({ source_url: term }),
          },
        })),
      };
    };
    const left = (rows: AssembledRows, today: string): number =>
      withoutEndedTerms(rows, today, new Map()).rows.officeholders.length;
    for (const url of Object.values(NO_HOLD_PAST_TERM_END)) {
      expect(left(from(url), end), url).toBe(1);
      expect(left(from(url), '2027-01-01'), url).toBe(0);
      // It is the source of the term's end that counts, not that of the name.
      expect(left(from(elsewhere, url), '2027-01-01'), url).toBe(1);
    }
    expect(left(from(elsewhere), '2027-03-01')).toBe(1);
    expect(left(from(elsewhere), '2027-03-02')).toBe(0);
  });

  it('bring back no person of another state, who may have a new key there', () => {
    const accepted = edition('2027-01-03');
    accepted.people = [...accepted.people, person('fixture:old-key', { name: 'Fixture Moved' })];
    const fresh = {
      ...emptyRows(),
      people: [person('fixture:new-key', { name: 'Fixture Moved' })],
    };
    let after = accepted;
    for (const today of ['2027-03-05', '2027-03-06']) {
      after = night(after, fresh, today);
      expect(
        after.people.map((row) => row.source_key),
        today,
      ).toEqual(['fixture:new-key', REP]);
    }
  });

  it('are carried by no list of an entry that has none, and one is begun with the next to go', () => {
    const entry = {
      first_day: '2027-01-01',
      last_day: '2027-03-04',
      consecutive_days: 63,
      reasons: ['late'],
    };
    history = StateFallbackHistorySchema.parse({ states: { CA: entry } });
    const accepted = edition('2027-01-03');
    accepted.people = [...accepted.people, person('fixture:unlisted')];
    const after = night(accepted, emptyRows(), '2027-03-05');
    expect(after.people.map((row) => row.source_key)).toEqual([REP]);
    expect(history.states['CA']).toMatchObject({ first_day: '2027-01-01', people: [REP] });
  });

  it('are those of the maps too when their state falls back whole', () => {
    const entry = {
      first_day: '2027-01-01',
      last_day: '2027-01-01',
      consecutive_days: 1,
      reasons: [],
    };
    const maps = {
      'NY-city': { ...entry, people: ['a'] },
      'OR-41039': { ...entry, people: ['b'] },
    };
    const both = { states: { NY: { ...entry, people: ['c'] } }, maps };
    expect([...unseatedOfState(both, 'NY')].sort()).toEqual(['a', 'c']);
  });
});

describe('per-state bundle fallback', () => {
  it('replaces a failed state with accepted rows while preserving fresh rows of other states and multi-state people', () => {
    const accepted = mergeTwo(
      stateRows('LA', 'accepted', 'Shared Old'),
      stateRows('WA', 'accepted', 'Shared Old'),
    );
    const next = mergeTwo(
      stateRows('LA', 'broken', 'Shared Broken'),
      stateRows('WA', 'fresh', 'Shared Fresh'),
    );

    const failed = new Set(['LA']);
    const older = soundAcceptedRows(accepted, failed, next, '2026-12-28', () => new Set());
    expect(older.failures).toEqual([]);
    const spliced = applyStateFallbacks(next, older.rows, failed);

    expect(spliced.offices.find((o) => o.source_key === 'la-governor')?.title).toBe(
      'LA Governor accepted',
    );
    expect(spliced.offices.find((o) => o.source_key === 'wa-governor')?.title).toBe(
      'WA Governor fresh',
    );
    expect(spliced.people.find((p) => p.source_key === 'openstates:la-p1')?.name).toBe(
      'LA Holder accepted',
    );
    expect(spliced.people.find((p) => p.source_key === 'openstates:wa-p1')?.name).toBe(
      'WA Holder fresh',
    );
    // Person holding office in both LA (failed) and WA (good) keeps WA's fresh copy.
    expect(spliced.people.find((p) => p.source_key === 'openstates:shared-p0')?.name).toBe(
      'Shared Fresh',
    );
  });

  it('allows up to 40 fallback states (including 11) and refuses strictly more than 40', () => {
    const fortyStates = [
      'AL',
      'AK',
      'AZ',
      'AR',
      'CA',
      'CO',
      'CT',
      'DE',
      'FL',
      'GA',
      'HI',
      'ID',
      'IL',
      'IN',
      'IA',
      'KS',
      'KY',
      'LA',
      'ME',
      'MD',
      'MA',
      'MI',
      'MN',
      'MS',
      'MO',
      'MT',
      'NE',
      'NV',
      'NH',
      'NJ',
      'NM',
      'NY',
      'NC',
      'ND',
      'OH',
      'OK',
      'OR',
      'PA',
      'RI',
      'SC',
    ];
    expect(MAX_FALLBACK_STATES).toBe(40);

    const eleven = new Map(
      fortyStates.slice(0, 11).map((s) => [s, [`calendar_stale:${s}:s02-known/s04-expand`]]),
    );
    const atEleven = evaluateFallbackPolicy({ states: {} }, eleven, '2026-12-28');
    expect(atEleven.allowed).toBe(true);
    expect(atEleven.tooManyStates).toBe(false);

    const forty = new Map(
      fortyStates.map((s) => [s, [`calendar_stale:${s}:s02-known/s04-expand`]]),
    );
    const atLimit = evaluateFallbackPolicy({ states: {} }, forty, '2026-12-28');
    expect(atLimit.allowed).toBe(true);
    expect(atLimit.tooManyStates).toBe(false);

    const fortyOne = new Map([...forty, ['SD', ['calendar_stale:SD:s02-known/s04-expand']]]);
    const overLimit = evaluateFallbackPolicy({ states: {} }, fortyOne, '2026-12-28');
    expect(overLimit.allowed).toBe(false);
    expect(overLimit.tooManyStates).toBe(true);
  });

  it('raises a consecutive-day alarm at 3 days without refusing the whole country and resets after a healthy day', () => {
    expect(MAX_CONSECUTIVE_FALLBACK_DAYS).toBe(3);
    const failLa = new Map([['LA', ['calendar_stale:LA:s02-known/s04-expand']]]);

    const day1 = evaluateFallbackPolicy({ states: {} }, failLa, '2026-12-28');
    expect(day1.allowed).toBe(true);
    expect(day1.exceededStates).toEqual([]);
    expect(day1.streaks.get('LA')).toBe(1);

    // Same-day rerun does not advance the consecutive-day counter.
    const day1Again = evaluateFallbackPolicy(day1.nextHistory, failLa, '2026-12-28');
    expect(day1Again.allowed).toBe(true);
    expect(day1Again.streaks.get('LA')).toBe(1);

    const day2 = evaluateFallbackPolicy(day1.nextHistory, failLa, '2026-12-29');
    expect(day2.allowed).toBe(true);
    expect(day2.exceededStates).toEqual([]);
    expect(day2.streaks.get('LA')).toBe(2);

    const day3 = evaluateFallbackPolicy(day2.nextHistory, failLa, '2026-12-30');
    expect(day3.allowed).toBe(true);
    expect(day3.tooManyStates).toBe(false);
    expect(day3.exceededStates).toEqual(['LA']);
    expect(day3.streaks.get('LA')).toBe(3);

    // An accepted healthy day clears LA's streak so a later failure restarts at day 1.
    const healthy = evaluateFallbackPolicy(day2.nextHistory, new Map(), '2026-12-30', {
      version: '20261230T100000Z-full',
      as: () => 'fresh',
    });
    const settled = settledHistory(healthy.nextHistory, '20261230T100000Z-full');
    expect(settled.states).toEqual({});
    const restarted = evaluateFallbackPolicy(settled, failLa, '2026-12-31');
    expect(restarted.allowed).toBe(true);
    expect(restarted.exceededStates).toEqual([]);
    expect(restarted.streaks.get('LA')).toBe(1);
  });

  it('counts the days from the first one also over a night without an edition', () => {
    const failLa = new Map([['LA', ['calendar_stale:LA']]]);
    const first = evaluateFallbackPolicy({ states: {} }, failLa, '2026-12-28');
    const later = evaluateFallbackPolicy(first.nextHistory, failLa, '2026-12-30');
    expect(later.streaks.get('LA')).toBe(3);
    expect(later.exceededStates).toEqual(['LA']);
    expect(later.nextHistory.states['LA']).toMatchObject({
      first_day: '2026-12-28',
      last_day: '2026-12-30',
      consecutive_days: 3,
    });
  });

  it('leaves a state an edition does not carry as it was', () => {
    const { nextHistory } = evaluateFallbackPolicy(
      { states: {} },
      new Map([['LA', ['calendar_stale:LA']]]),
      '2026-12-28',
    );
    const without = evaluateFallbackPolicy(nextHistory, new Map(), '2026-12-29', {
      version: '20261229T100000Z-full',
      as: () => 'absent',
    });
    expect(without.nextHistory).toEqual(nextHistory);
    expect(without.exceededStates).toEqual([]);
  });

  it('counts on from the first day until the loader has taken an edition with the state fresh', () => {
    const failLa = new Map([['LA', ['calendar_stale:LA']]]);
    const fresh = (day: number) => ({
      version: `202612${String(day)}T100000Z-full`,
      as: () => 'fresh' as const,
    });
    const { nextHistory } = evaluateFallbackPolicy({ states: {} }, failLa, '2026-12-27');
    const one = evaluateFallbackPolicy(nextHistory, new Map(), '2026-12-28', fresh(28));
    const two = evaluateFallbackPolicy(one.nextHistory, new Map(), '2026-12-29', fresh(29));
    expect(two.nextHistory.states['LA']).toMatchObject({
      first_day: '2026-12-27',
      fresh_in: '20261228T100000Z-full',
    });
    // Neither was loaded, or it is not known whether one was: the app still has the older rows.
    for (const accepted of ['20261227T100000Z-full', null]) {
      const open = settledHistory(two.nextHistory, accepted);
      const again = evaluateFallbackPolicy(open, failLa, '2026-12-30');
      expect(again.streaks.get('LA')).toBe(4);
      expect(again.nextHistory.states['LA']).not.toHaveProperty('fresh_in');
    }
    // The second was, though the first was refused.
    const settled = settledHistory(two.nextHistory, '20261229T100000Z-full');
    expect(evaluateFallbackPolicy(settled, failLa, '2026-12-30').streaks.get('LA')).toBe(1);
  });

  it('uses the last known accepted full version even when the load receipt is stale', () => {
    const report = {
      checked_at: '2026-12-21T17:00:00.000Z',
      loads: [
        {
          kind: 'full' as const,
          latest: '20261221T150000Z-full',
          status: 'loaded' as const,
          failed_gate: null,
          active: {
            version: '20261221T150000Z-full',
            loaded_at: '2026-12-21T16:00:00.000Z',
            rows: { offices: 100 },
          },
        },
      ],
    };
    expect(acceptedFullVersion({ status: 'ok', report })).toBe('20261221T150000Z-full');
    expect(acceptedFullVersion({ status: 'stale', report })).toBe('20261221T150000Z-full');
    expect(acceptedFullVersion({ status: 'stale', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'missing', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'invalid', report: null })).toBeNull();
    expect(acceptedFullVersion({ status: 'future', report: null })).toBeNull();
  });

  it('carries forward accepted additive rows and fields for held optional stages without touching other states', () => {
    const accepted = mergeTwo(
      stateRows('TX', 'v1', 'Shared v1'),
      stateRows('OH', 'v1', 'Shared v1'),
    );
    const txHolder = accepted.officeholders.find((h) => h.office_key === 'tx-governor');
    expect(txHolder).toBeDefined();
    if (txHolder === undefined) return;
    accepted.officeholders = accepted.officeholders.map((h) =>
      h.source_key === txHolder.source_key
        ? {
            ...h,
            cash_on_hand_cents: 500_000,
            cash_as_of: '2026-10-15',
            cash_source_url: 'https://example.gov/tx/finance',
          }
        : h,
    );
    accepted.districts = accepted.districts.map((d) =>
      d.source_key === 'tiger:state:TX' ? { ...d, lean: 4.5, lean_basis: 'county' } : d,
    );
    accepted.results = [
      BResultSchema.parse({
        source_key: 'tx-governor|2024-11-05|general|',
        office_key: 'tx-governor',
        election_key: null,
        election_date: '2024-11-05',
        kind: 'general',
        party: null,
        turnout_class: 'presidential_general',
        total_votes: 1000,
        winner_votes: 600,
        margin_votes: 200,
        contested: true,
        candidates: [{ name: 'TX Winner', party: null, votes: 600, winner: true }],
        certified: true,
        source_url: 'https://example.gov/tx/results',
        checked_at: '2026-11-01T00:00:00.000Z',
      }),
    ];
    accepted.finance_report_deadlines = [
      BFinanceReportDeadlineSchema.parse({
        source_key: 'TX|state|cal|none|tx_semiannual|2026-07-15',
        state: 'TX',
        level: 'state',
        office_type_ids: ['governor'],
        election_date: null,
        election_kind: null,
        rule_id: 'tx_semiannual',
        name: 'Semiannual',
        due_on: '2026-07-15',
        period_start: '2026-01-01',
        period_end: '2026-06-30',
        filed_with: 'state_agency',
        agency_name: 'Texas Ethics Commission',
        citation: 'Tex. Elec. Code § 254.063',
        source_url: 'https://example.gov/tx/ethics',
        quote: 'Semiannual reports are due July 15.',
        calendar_source_url: 'https://example.gov/tx/calendar',
        calendar_agrees: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        field_meta: {},
      }),
    ];
    accepted.campaign_links = [
      BCampaignLinkSchema.parse({
        source_key: campaignLinkSourceKey('openstates:tx-p1', 'website', 'https://tx.example.org'),
        subject_key: 'openstates:tx-p1',
        kind: 'website',
        url: 'https://tx.example.org',
        source_kind: 'state_list',
        source_url: 'https://example.gov/tx/candidates',
        reachable: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        field_meta: {},
      }),
    ];
    const txContactFields = {
      owner_kind: 'office' as const,
      owner_key: 'tx-governor',
      kind: 'contact_page' as const,
      label: 'Governor office',
      value: 'https://gov.texas.gov/contact',
      source_id: 'tx-gov-site',
      source_url: 'https://gov.texas.gov/contact',
      quote: 'Contact the Office of the Governor',
      checked_at: '2026-11-01',
      confirmation: 'single_source' as const,
      agreeing_sources: [],
    };
    accepted.contact_points = [
      BContactPointSchema.parse({
        ...txContactFields,
        source_key: contactPointKey(txContactFields),
      }),
    ];

    const next = mergeTwo(stateRows('TX', 'v2', 'Shared v2'), stateRows('OH', 'v2', 'Shared v2'));
    const heldByState = new Map<string, ReadonlySet<StageId>>([
      [
        'TX',
        new Set<StageId>([
          's07-results',
          's07-money',
          's11-lean',
          's05-finance-reports',
          's08-campaign-links',
          's06-contacts',
        ]),
      ],
    ]);

    const { rows } = applyAdditiveFallbacks(next, accepted, heldByState);
    // TX keeps its fresh v2 office title while carrying forward all held additive data.
    expect(rows.offices.find((o) => o.source_key === 'tx-governor')?.title).toBe('TX Governor v2');
    expect(rows.offices.find((o) => o.source_key === 'oh-governor')?.title).toBe('OH Governor v2');
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.office_key).toBe('tx-governor');
    expect(rows.finance_report_deadlines).toHaveLength(1);
    expect(rows.campaign_links).toHaveLength(1);
    expect(rows.contact_points).toHaveLength(1);
    expect(
      rows.officeholders.find((h) => h.source_key === txHolder.source_key)?.cash_on_hand_cents,
    ).toBe(500_000);
    expect(rows.districts.find((d) => d.source_key === 'tiger:state:TX')?.lean).toBe(4.5);
    expect(rows.districts.find((d) => d.source_key === 'tiger:state:OH')?.lean).toBeNull();
  });
});

describe('readAcceptedEdition carried-forward geometry paths', () => {
  const FULL_VERSION = '20270102T010000Z-full';
  const OLD_GEOM_VERSION = '20270101T010000Z-geometry';
  const NEW_GEOM_VERSION = '20270102T010000Z-geometry';

  async function seedAcceptedEditionWithGeometryPath(geomPath: string) {
    const bucket = createMemoryBucket();
    const wyGeomRow = BGeometrySchema.parse({
      source_key: 'tiger:state:WY',
      lookup_wkb: null,
      display_wkb: null,
      label_point: null,
      outline_svg: null,
      outline_bbox: null,
      geom_hash: '1'.repeat(64),
    });
    const geomBytes = encodeNdjsonGz([wyGeomRow]);
    const geomSha = createHash('sha256').update(geomBytes).digest('hex');

    await bucket.putBytes(
      bucketKeys.bundleFile(OLD_GEOM_VERSION, 'geometry/WY.ndjson.gz'),
      geomBytes,
      'application/gzip',
    );
    await bucket.putJson(
      bucketKeys.bundleFile(NEW_GEOM_VERSION, 'manifest.json'),
      BundleManifestSchema.parse({
        format: 'citizenrun-bundle',
        kind: 'geometry',
        version: NEW_GEOM_VERSION,
        schema_version: 1,
        schema_revision: 1,
        created_at: '2027-01-02T01:00:00.000Z',
        git_sha: '0'.repeat(40),
        geometry_version: null,
        tiger_vintage: '2024',
        states: ['WY'],
        files: [
          {
            name: 'geometry',
            state: 'WY',
            path: geomPath,
            sha256: geomSha,
            bytes: geomBytes.byteLength,
            rows: 1,
          },
        ],
        assets: [],
        datasets: {},
        checks: [],
        filing_sources: [],
        two_source_fields: 0,
        coverage_path: null,
        attribution_path: 'ATTRIBUTION.md',
      }),
      BundleManifestSchema,
    );
    await bucket.putJson(
      bucketKeys.bundleFile(FULL_VERSION, 'manifest.json'),
      BundleManifestSchema.parse({
        format: 'citizenrun-bundle',
        kind: 'full',
        version: FULL_VERSION,
        schema_version: 1,
        schema_revision: 1,
        created_at: '2027-01-02T01:00:00.000Z',
        git_sha: '0'.repeat(40),
        geometry_version: NEW_GEOM_VERSION,
        tiger_vintage: '2024',
        states: ['WY'],
        files: [],
        assets: [],
        datasets: {},
        checks: [],
        filing_sources: [],
        two_source_fields: 0,
        coverage_path: null,
        attribution_path: 'ATTRIBUTION.md',
      }),
      BundleManifestSchema,
    );
    return { bucket, wyGeomRow };
  }

  it('resolves carried-forward ../<older-geometry>/geometry/<ST>.ndjson.gz paths cleanly', async () => {
    const { bucket, wyGeomRow } = await seedAcceptedEditionWithGeometryPath(
      `../${OLD_GEOM_VERSION}/geometry/WY.ndjson.gz`,
    );
    const loaded = await readAcceptedEdition({ bucket }, FULL_VERSION, new Set(['WY']));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.edition.geometry.get('WY')).toEqual([wyGeomRow]);
  });

  it('rejects geometry paths that escape bundles/ without throwing', async () => {
    const { bucket } = await seedAcceptedEditionWithGeometryPath(
      '../../raw/not-a-bundle/WY.ndjson.gz',
    );
    const loaded = await readAcceptedEdition({ bucket }, FULL_VERSION, new Set(['WY']));
    expect(loaded).toEqual({ ok: false, reason: 'accepted_geometry_unverified:WY' });
  });

  it('streams geometry via onGeometryState without retaining rows in edition.geometry and skips geometry when disabled', async () => {
    const { bucket, wyGeomRow } = await seedAcceptedEditionWithGeometryPath(
      `../${OLD_GEOM_VERSION}/geometry/WY.ndjson.gz`,
    );
    const seen: string[] = [];
    const streamed = await readAcceptedEdition({ bucket }, FULL_VERSION, new Set(['WY']), {
      includeFilings: false,
      includeElectorContests: false,
      onGeometryState: (state, bytes, sha) => {
        seen.push(`${state}:${String(bytes.byteLength)}:${sha}`);
        return Promise.resolve(true);
      },
    });
    expect(streamed.ok).toBe(true);
    if (!streamed.ok) return;
    expect(streamed.edition.geometry.size).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('WY:');

    const rejected = await readAcceptedEdition({ bucket }, FULL_VERSION, new Set(['WY']), {
      onGeometryState: () => Promise.resolve(false),
    });
    expect(rejected).toEqual({ ok: false, reason: 'accepted_geometry_unverified:WY' });

    const skipped = await readAcceptedEdition({ bucket }, FULL_VERSION, new Set(['WY']), {
      includeGeometry: false,
      includeFilings: false,
      includeElectorContests: false,
      includePhotoAssets: false,
      tables: new Set(['results']),
      keepKeysByTable: new Map([['results', new Set(['only-key'])]]),
    });
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.edition.geometry.size).toBe(0);
    expect(wyGeomRow.source_key).toBe('tiger:state:WY');
  });

  it('applyStateFallbacks with consumeInputs clears consumed input arrays while preserving exact output', () => {
    const accepted = mergeTwo(
      stateRows('LA', 'accepted', 'Shared Old'),
      stateRows('WA', 'accepted', 'Shared Old'),
    );
    const next = mergeTwo(
      stateRows('LA', 'broken', 'Shared Broken'),
      stateRows('WA', 'fresh', 'Shared Fresh'),
    );
    const failed = new Set(['LA']);
    const older = soundAcceptedRows(accepted, failed, next, '2026-12-28', () => new Set());
    const baseline = applyStateFallbacks(
      structuredClone(next),
      structuredClone(older.rows),
      failed,
    );
    const consumed = applyStateFallbacks(next, older.rows, failed, { consumeInputs: true });

    expect(consumed).toEqual(baseline);
    expect(next.offices).toEqual([]);
    expect(next.people).toEqual([]);
    expect(next.officeholders).toEqual([]);
    expect(older.rows.offices).toEqual([]);
    expect(older.rows.people).toEqual([]);
  });
});
