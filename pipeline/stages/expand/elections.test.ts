import { cycleOf, inCycle, novemberElectionDay, rulesFor } from '@citizenrun/rules';
import type { ContestOut, StateRules } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { HOUSE_ELECTION_DAY, SENATE_ELECTION_DAY } from '../federal.ts';
import { deadlinesState } from '../deadlines/deadlines-state.ts';
import { tracksFor } from '../deadlines/tracks.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { buildElections } from './elections.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T15:00:00.000Z');

function general(date: string, officeTypeId: string): ContestOut {
  return {
    date,
    kind: 'general',
    party: null,
    dateCitation: officeTypeId === 'us-house' ? HOUSE_ELECTION_DAY : SENATE_ELECTION_DAY,
    electsOutright: false,
  };
}

/** A stub module: the Senate and county offices are elected on 2026-11-03, the House on 2028-11-07. */
const STUB_RULES: StateRules = {
  ...ZZ_RULES,
  contests({ office, year }) {
    if (office.officeTypeId === 'us-house') {
      return year === 2028 ? [general('2028-11-07', office.officeTypeId)] : [];
    }
    return year === 2026 ? [general('2026-11-03', office.officeTypeId)] : [];
  },
};

function ref(slug: string, extra: Partial<OfficeRefRow>): OfficeRefRow {
  return {
    slug,
    identity: `state:ZZ|${slug}`,
    origin: 's02-known',
    template_key: null,
    office_type_id: 'us-house',
    jurisdiction_key: 'state:ZZ',
    jurisdiction_kind: 'state',
    district_key: 'tiger:state:99',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: true,
    schedule: 'zz_state_general',
    track_set: 'zz_partisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: 2,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...extra,
  };
}

const SENATE = ref('zz-fixture-state-u-s-senator-class-2', {
  office_type_id: 'us-senate',
  term_years: 6,
  stagger: [{ group: 'A', seats: 1, every: 6, first: 2026 }],
  stagger_group: 'A',
});
const HOUSE = ref('zz-fixture-state-u-s-representative-district-1', {
  district_key: 'tiger:cd:9901',
});
const COUNTY = ref('zz-fixture-county-board-of-commissioners', {
  origin: 's04-expand',
  template_key: 'county-commission',
  office_type_id: 'county-commission',
  jurisdiction_key: 'county:99001',
  jurisdiction_kind: 'county',
  district_key: 'tiger:county:99001',
  county_geoid: '99001',
  schedule: 'zz_county_general',
  term_years: 4,
});

function build(refs: readonly OfficeRefRow[]) {
  return buildElections({
    refs: refs.map((r) => ({ ref: r, statewide: r.office_type_id === 'us-senate' })),
    rules: STUB_RULES,
    state: 'ZZ',
    today: TODAY,
    now: NOW,
    newestRetrievedOn: null,
    heldCycles: new Map(),
  });
}

describe('buildElections beyond the window', () => {
  it('a stage 2 Senate office with no general after today gets its next regular general', () => {
    const out = build([SENATE]);
    expect(out.elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2026-11-03', 'general', null],
      ['2032-11-02', 'general', null],
    ]);
    const next = out.elections[1];
    expect(next?.source_key).toBe(`${SENATE.slug}|2032-11-02|general|`);
    expect(next?.field_meta['election_date']?.rule_citation).toBe('2 U.S.C. 1');
    expect(next?.turnout_class).not.toBeNull();
    expect(out.contestsBySlug.get(SENATE.slug)?.map((c) => c.date)).toEqual([
      '2026-11-03',
      '2032-11-02',
    ]);
  });

  it('a House office whose rules give a later general gets nothing more', () => {
    const out = build([HOUSE]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2028-11-07']);
  });

  it('a county office gets nothing more when the rules emit no later year', () => {
    const out = build([COUNTY]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03']);
  });

  it('a Senate office of stage 4 gets nothing more when the rules emit no later year', () => {
    const out = build([{ ...SENATE, origin: 's04-expand' }]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03']);
  });

  it('dates 4-year and 6-year local offices whose next scheduled election is in November 2030', () => {
    const LOCAL_CYCLE_RULES: StateRules = {
      ...ZZ_RULES,
      contests({ office, year }) {
        if (office.schedule === 'zz_four_year' && year % 4 === 2) {
          return [general(novemberElectionDay(year), office.officeTypeId)];
        }
        if (office.schedule === 'zz_six_year' && (year - 2024) % 6 === 0) {
          return [general(novemberElectionDay(year), office.officeTypeId)];
        }
        if (office.schedule === 'zz_two_year' && year % 2 === 0) {
          return [general(novemberElectionDay(year), office.officeTypeId)];
        }
        return [];
      },
    };
    const fourYear = { ...COUNTY, slug: 'zz-four-year-commissioner', schedule: 'zz_four_year' };
    const sixYear = {
      ...COUNTY,
      slug: 'zz-six-year-assessor',
      schedule: 'zz_six_year',
      term_years: 6,
    };
    const twoYear = {
      ...COUNTY,
      slug: 'zz-two-year-clerk',
      schedule: 'zz_two_year',
      term_years: 2,
    };
    const unscheduled = {
      ...COUNTY,
      slug: 'zz-unscheduled-board',
      schedule: null,
      track_set: null,
      term_years: null,
    };
    const out = buildElections({
      refs: [fourYear, sixYear, twoYear, unscheduled].map((r) => ({ ref: r, statewide: false })),
      rules: LOCAL_CYCLE_RULES,
      state: 'ZZ',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    // 4-year office elected in Nov 2026 (past today) gets its Nov 2030 election past the 1,095-day window.
    expect(out.contestsBySlug.get(fourYear.slug)?.map((c) => c.date)).toEqual([
      '2026-11-03',
      '2030-11-05',
    ]);
    // 6-year office with zero contests in the window (2024..2030) gets its Nov 2030 election.
    expect(out.contestsBySlug.get(sixYear.slug)?.map((c) => c.date)).toEqual(['2030-11-05']);
    // 2-year office already has an upcoming election inside the 1,095-day window (2028) and gets nothing extra.
    expect(out.contestsBySlug.get(twoYear.slug)?.map((c) => c.date)).toEqual([
      '2026-11-03',
      '2028-11-07',
    ]);
    // Unscheduled office stays undated.
    expect(out.contestsBySlug.get(unscheduled.slug)).toEqual([]);
  });

  it('emits primary and general contests beyond the window so partisan and nonpartisan primary filing tracks are generated', () => {
    const today = '2026-12-24';
    const now = new Date('2026-12-24T12:00:00.000Z');
    const partisanCounty = {
      ...COUNTY,
      slug: 'zz-four-year-sheriff',
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      term_years: 4,
    };
    const zzOut = buildElections({
      refs: [{ ref: partisanCounty, statewide: false }],
      rules: ZZ_RULES,
      state: 'ZZ',
      today,
      now,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    const zz2030 = zzOut.elections.filter((e) => e.election_date.startsWith('2030-'));
    expect(zz2030.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    const zzDeadlines = deadlinesState({
      state: 'ZZ',
      today,
      now,
      elections: zz2030,
      refs: [partisanCounty],
      placeholders: new Set(),
      rules: ZZ_RULES,
      newestRetrievedOn: null,
    });
    expect(zzDeadlines.tracks.map((t) => [t.election_key, t.track])).toEqual([
      ['zz-four-year-sheriff|2030-05-07|primary|democratic', 'party_primary'],
      ['zz-four-year-sheriff|2030-05-07|primary|republican', 'party_primary'],
      ['zz-four-year-sheriff|2030-11-05|general|', 'independent'],
    ]);

    // Minnesota and North Dakota county officers file for their primary election; both keep their
    // primary-anchored tracks when their next cycle lies beyond 1,095 days.
    const mn = rulesFor('MN');
    const nd = rulesFor('ND');
    if (mn === null || nd === null) {
      throw new Error('MN and ND rules modules must be registered');
    }
    const mnOfficer = {
      ...COUNTY,
      slug: 'mn-county-recorder',
      template_key: 'county-recorder',
      office_type_id: 'county-row-other',
      partisan: false,
      schedule: 'mn_county_officers',
      track_set: 'mn_county_nonpartisan',
      stagger: [],
      term_years: 4,
    };
    const mnElections = buildElections({
      refs: [{ ref: mnOfficer, statewide: false }],
      rules: mn,
      state: 'MN',
      today,
      now,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    }).elections.filter((e) => e.election_date.startsWith('2030-'));
    expect(mnElections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2030-08-13', 'primary'],
      ['2030-11-05', 'general'],
    ]);
    const mnDeadlines = deadlinesState({
      state: 'MN',
      today,
      now,
      elections: mnElections,
      refs: [mnOfficer],
      placeholders: new Set(),
      rules: mn,
      newestRetrievedOn: null,
    });
    expect(mnDeadlines.tracks.map((t) => t.track)).toContain('nonpartisan');

    const ndOfficer = {
      ...COUNTY,
      slug: 'nd-county-sheriff',
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      partisan: false,
      schedule: 'nd_county_nonpartisan',
      track_set: 'nd_county_nonpartisan',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      term_years: 4,
    };
    const ndElections = buildElections({
      refs: [{ ref: ndOfficer, statewide: false }],
      rules: nd,
      state: 'ND',
      today,
      now,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    }).elections.filter((e) => e.election_date.startsWith('2030-'));
    expect(ndElections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2030-06-11', 'primary'],
      ['2030-11-05', 'general'],
    ]);
    const ndDeadlines = deadlinesState({
      state: 'ND',
      today,
      now,
      elections: ndElections,
      refs: [ndOfficer],
      placeholders: new Set(),
      rules: nd,
      newestRetrievedOn: null,
    });
    expect(ndDeadlines.tracks.map((t) => t.track)).toEqual(['nonpartisan']);
  });
});

describe('buildElections for a retention office', () => {
  /** The ZZ template's associate judge, who stands for retention (zz-template.yaml). */
  const JUDGE = ref('zz-fixture-state-associate-trial-judge-fixture-east-counties', {
    origin: 's04-expand',
    template_key: 'associate-judge-east',
    office_type_id: 'trial-judge',
    district_key: 'county_union:ZZ:east',
    partisan: false,
    schedule: 'zz_retention',
    track_set: 'zz_nonpartisan',
    term_years: 2,
  });

  function judgeElections() {
    return buildElections({
      refs: [{ ref: JUDGE, statewide: true }],
      rules: ZZ_RULES,
      state: 'ZZ',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
  }

  it("the ZZ retention contests are elections of kind retention on the state general's dates", () => {
    const out = judgeElections();
    expect(out.elections.map((e) => [e.source_key, e.kind, e.party, e.turnout_class])).toEqual([
      [`${JUDGE.slug}|2026-11-03|retention|`, 'retention', null, 'midterm_general'],
      [`${JUDGE.slug}|2028-11-07|retention|`, 'retention', null, 'presidential_general'],
    ]);
    expect(out.elections[1]?.field_meta['election_date']?.rule_citation).toBe(
      'ZZ Fixture Code 119',
    );
    expect(out.yearsUnknown).toBe(0);
  });

  it('a retention election has no filing track', () => {
    for (const election of judgeElections().elections) {
      expect(
        tracksFor({
          election,
          ref: JUDGE,
          state: 'ZZ',
          rules: ZZ_RULES,
          now: NOW,
          newestRetrievedOn: null,
        }),
      ).toEqual({ kept: [], implausible: [] });
    }
  });
});

describe('buildElections with a result-derived cycle', () => {
  const STUB_CITE = {
    citation: 'ZZ Fixture Code 201',
    sourceUrl: 'https://example.test/zz/code',
    quote: 'Fixture text: county officers are elected at the general election.',
    validFrom: '2000-01-01',
    validTo: null,
  };
  /** The key `cited-board`'s years a fixture source cites. */
  const CITED = { first: 2026, every: 4, citation: STUB_CITE };
  const RESULT_URL = 'https://example.test/zz/results/2024-general';

  /**
   * A module with a D-923 branch: the key `cited-board` is elected in its cited years, any other
   * key in its derived cycle's years, and with neither in every even year of its schedule.
   */
  const CYCLE_RULES: StateRules = {
    ...ZZ_RULES,
    contests({ office, year }) {
      const cycle = cycleOf(office, office.templateKey === 'cited-board' ? CITED : undefined);
      if (year % 2 !== 0 || (cycle !== undefined && !inCycle(cycle, year))) {
        return [];
      }
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: STUB_CITE,
          electsOutright: false,
        },
      ];
    },
  };

  const derivedCycle = (first: number, every: number): DerivedCycleRow => ({
    first,
    every,
    citation: {
      citation: `Certified results, ${String(first)} general`,
      sourceUrl: RESULT_URL,
      quote: 'Fixture Winner 1800',
      validFrom: `${String(first)}-11-05`,
      validTo: null,
    },
    result_key: `zz-office|${String(first)}-11-05|general|`,
    checked_at: '2026-11-01T00:00:00.000Z',
  });

  const SHERIFF = ref('zz-fixture-county-sheriff', {
    origin: 's04-expand',
    template_key: 'sheriff',
    office_type_id: 'sheriff',
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'county',
    district_key: 'tiger:county:99001',
    county_geoid: '99001',
    partisan: false,
    schedule: 'zz_county_general',
    track_set: 'zz_nonpartisan',
    term_years: 4,
  });

  function run(refs: readonly OfficeRefRow[]) {
    return buildElections({
      refs: refs.map((r) => ({ ref: r, statewide: false })),
      rules: CYCLE_RULES,
      state: 'ZZ',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
  }

  it('an uncited key with a derived cycle gets its next general marked derived', () => {
    // With no cycle the schedule elects every two years and the term is four: years unknown.
    const none = run([SHERIFF]);
    expect(none.elections).toEqual([]);
    expect(none.yearsUnknown).toBe(1);

    const cycle = derivedCycle(2024, 4);
    const out = run([{ ...SHERIFF, derived_cycle: cycle }]);
    expect(out.yearsUnknown).toBe(0);
    expect(out.derivedElections).toBe(1);
    expect(out.derivedCycleDateUnknown).toBe(0);
    expect(out.elections.map((e) => [e.source_key, e.kind, e.party])).toEqual([
      [`${SHERIFF.slug}|2028-11-07|general|`, 'general', null],
    ]);
    expect(out.elections[0]?.field_meta['election_date']).toEqual({
      source_url: RESULT_URL,
      quote: null,
      confidence: 'low',
      checked_at: '2026-11-01T00:00:00.000Z',
      rule_citation: 'ZZ Fixture Code 201',
      derived: { rule: 'result_cycle', inputs: [cycle.result_key] },
    });
    expect(out.contestsBySlug.get(SHERIFF.slug)?.map((c) => c.date)).toEqual(['2028-11-07']);
  });

  it("a module that dates every contest of the schedule keeps the derived cycle's years", () => {
    // The module never reads the cycle: it elects the office in every even year.
    const everyYear: StateRules = {
      ...CYCLE_RULES,
      contests({ office, year }) {
        return CYCLE_RULES.contests({ office: { ...office, derivedCycle: null }, year });
      },
    };
    const elect = (r: OfficeRefRow) =>
      buildElections({
        refs: [{ ref: r, statewide: false }],
        rules: everyYear,
        state: 'ZZ',
        today: TODAY,
        now: NOW,
        newestRetrievedOn: null,
        heldCycles: new Map(),
      });
    expect(elect(SHERIFF).yearsUnknown).toBe(1);
    const cycle = derivedCycle(2024, 4);
    const out = elect({ ...SHERIFF, derived_cycle: cycle });
    expect(out.yearsUnknown).toBe(0);
    expect(out.derivedElections).toBe(1);
    expect(out.elections.map((e) => e.source_key)).toEqual([`${SHERIFF.slug}|2028-11-07|general|`]);
    expect(out.elections[0]?.field_meta['election_date']?.derived).toEqual({
      rule: 'result_cycle',
      inputs: [cycle.result_key],
    });
    // A cycle none of whose years the module dates leaves the years unknown.
    const odd = elect({ ...SHERIFF, derived_cycle: derivedCycle(2025, 4) });
    expect(odd.elections).toEqual([]);
    expect(odd.derivedCycleDateUnknown).toBe(1);
  });

  it("a cited key's elections carry no derived mark", () => {
    const board = { ...SHERIFF, slug: 'zz-fixture-county-board', template_key: 'cited-board' };
    const out = run([{ ...board, derived_cycle: derivedCycle(2024, 4) }]);
    expect(out.derivedElections).toBe(0);
    // Elected in Nov 2026 (past today) and next up in Nov 2030 beyond the 1,095-day window.
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03', '2030-11-05']);
    const meta = out.elections[0]?.field_meta['election_date'];
    expect(meta?.derived).toBeUndefined();
    expect(meta?.rule_citation).toBe('ZZ Fixture Code 201');
    expect(out.elections).toEqual(run([board]).elections);
  });

  it('a derived cycle the module still dates no contest for is counted', () => {
    // A cycle whose years fall in no even year of the schedule: none in or around the window.
    const out = run([{ ...SHERIFF, derived_cycle: derivedCycle(2025, 4) }]);
    expect(out.elections).toEqual([]);
    expect(out.derivedCycleDateUnknown).toBe(1);
  });

  it('an inventory office gets November generals of its cycle and no track', () => {
    const mayor = ref('zz-fixture-city-mayor', {
      origin: 's04-expand',
      template_key: null,
      office_type_id: 'mayor',
      jurisdiction_key: 'census:990002',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:9900100',
      county_geoid: '99001',
      partisan: null,
      schedule: null,
      track_set: null,
      term_years: null,
    });
    // Without a cycle an office with no schedule has no election.
    expect(run([mayor]).elections).toEqual([]);

    const cycle = derivedCycle(2025, 4);
    const out = run([{ ...mayor, derived_cycle: cycle }]);
    expect(out.elections.map((e) => [e.source_key, e.kind, e.party])).toEqual([
      ['zz-fixture-city-mayor|2029-11-06|general|', 'general', null],
    ]);
    expect(out.derivedElections).toBe(1);
    expect(out.elections[0]?.field_meta['election_date']).toEqual({
      source_url: RESULT_URL,
      quote: null,
      confidence: 'low',
      checked_at: '2026-11-01T00:00:00.000Z',
      derived: { rule: 'result_cycle', inputs: [cycle.result_key] },
    });
    // The anchoring year is the result's own election and makes no row (D-923: k of at least 1).
    const yearly = run([{ ...mayor, derived_cycle: derivedCycle(2025, 1) }]);
    expect(yearly.elections.map((e) => e.election_date)).toEqual([
      '2026-11-03',
      '2027-11-02',
      '2028-11-07',
      '2029-11-06',
    ]);
    // A cycle with no year left in the window gets its first general after today.
    const beyond = run([{ ...mayor, derived_cycle: derivedCycle(2024, 6) }]);
    expect(beyond.elections.map((e) => e.election_date)).toEqual(['2030-11-05']);

    const stage5 = deadlinesState({
      state: 'ZZ',
      today: TODAY,
      now: NOW,
      elections: out.elections,
      refs: [{ ...mayor, derived_cycle: cycle }],
      placeholders: new Set(),
      rules: CYCLE_RULES,
      newestRetrievedOn: null,
    });
    expect(stage5.tracks).toEqual([]);
    expect(stage5.counts['ref_unscheduled']).toBe(1);
  });
});

describe('buildElections with a cycle on a date the rules give (D-1016 A2)', () => {
  const TX = rulesFor('TX');
  if (TX === null) {
    throw new Error('the Texas module is registered');
  }
  const COUNCIL = ref('zz-fixture-city-council-place-2', {
    origin: 's04-expand',
    template_key: null,
    office_type_id: 'city-council',
    jurisdiction_key: 'census:990002',
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:9900002',
    county_geoid: '99001',
    partisan: false,
    schedule: null,
    track_set: null,
    term_years: null,
  });
  const URL = 'https://example.test/tx/results/2025-may';
  const cycle = (first: number, every: number, dateSchedule: string | null): DerivedCycleRow => ({
    first,
    every,
    citation: {
      citation: `Certified results, ${String(first)}-05-03 general`,
      sourceUrl: URL,
      quote: 'Fixture Winner 900',
      validFrom: `${String(first)}-05-03`,
      validTo: null,
    },
    result_key: `zz-fixture-city-council-place-2|${String(first)}-05-03|general|`,
    checked_at: '2026-06-01T00:00:00.000Z',
    basis: 'result',
    date_schedule: dateSchedule,
  });
  const run = (derived: DerivedCycleRow) =>
    buildElections({
      refs: [{ ref: { ...COUNCIL, derived_cycle: derived }, statewide: false }],
      rules: TX,
      state: 'TX',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });

  it("an office with no schedule takes its cycle years' uniform May dates, marked derived", () => {
    const anchored = cycle(2025, 2, 'tx_uniform_may');
    const out = run(anchored);
    expect(out.elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2027-05-01', 'general', null],
      ['2029-05-05', 'general', null],
    ]);
    expect(out.derivedElections).toBe(2);
    expect(out.derivedCycleDateUnknown).toBe(0);
    expect(out.elections[0]?.field_meta['election_date']).toMatchObject({
      source_url: URL,
      quote: null,
      confidence: 'low',
      derived: { rule: 'result_cycle', inputs: [anchored.result_key] },
    });
    expect(out.elections[0]?.field_meta['election_date']?.rule_citation).toBeTypeOf('string');
    // With no date schedule the cycle's years take November's election day.
    expect(run(cycle(2025, 2, null)).elections.map((e) => e.election_date)).toEqual([
      '2027-11-02',
      '2029-11-06',
    ]);
  });

  it('a schedule that dates no contest leaves the cycle counted', () => {
    const out = run(cycle(2025, 2, 'tx_no_public_election'));
    expect(out.elections).toEqual([]);
    expect(out.derivedCycleDateUnknown).toBe(1);
  });

  it('emits seats_up and second_date/second_kind from a dated cycle row without inflating yearsUnknown', () => {
    const partialBoard = ref('zz-fixture-city-council-partial', {
      origin: 's04-expand',
      template_key: null,
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990003',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:9900003',
      county_geoid: '99001',
      partisan: false,
      schedule: null,
      track_set: null,
      seats: 8,
      body_size: 8,
      term_years: 2,
      derived_cycle: {
        first: 2027,
        every: 2,
        citation: {
          citation: 'Fixture municipal notice',
          sourceUrl: 'https://example.test/zz/elections/2027',
          quote:
            'Fixture City general election May 1, 2027 for four council seats; runoff June 12, 2027.',
          validFrom: '2026-12-28',
          validTo: null,
        },
        result_key: null,
        checked_at: '2026-12-28T12:00:00.000Z',
        basis: 'page',
        election_date: '2027-05-01',
        seats_up: 4,
        second_date: '2027-06-12',
        second_kind: 'general_runoff',
      },
    });
    const out = buildElections({
      refs: [{ ref: partialBoard, statewide: false }],
      rules: TX,
      state: 'TX',
      today: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-28',
      heldCycles: new Map(),
    });
    expect(out.elections.map((e) => [e.election_date, e.kind, e.elects_outright])).toEqual([
      ['2027-05-01', 'general', true],
      ['2027-06-12', 'general_runoff', true],
    ]);
    expect(out.contestsBySlug.get(partialBoard.slug)?.map((c) => [c.date, c.seatsUp])).toEqual([
      ['2027-05-01', 4],
      ['2027-06-12', 4],
    ]);
    expect(out.pageCycleElections).toBe(2);
    expect(out.yearsUnknown).toBe(0);
    expect(out.derivedCycleDateUnknown).toBe(0);
  });
});
