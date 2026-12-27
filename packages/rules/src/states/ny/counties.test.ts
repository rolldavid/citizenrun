import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NY_COUNTIES_FIXTURES,
  NY_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ny/counties/index.ts';
import {
  ERIE_DISTRICT_ATTORNEY,
  NY_COUNTY_OFFICES,
  TOMPKINS_SHERIFF,
} from '../../__fixtures__/ny/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ny/counties/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NY_COUNTY_CONSTITUTIONAL,
  NY_COUNTY_EVEN_YEAR,
  NY_COUNTY_NYC,
  NY_COUNTY_PARTISAN,
  NY_COUNTY_RUN_PLAN_TYPES,
  evenYearActElects,
  junePrimary,
  nyCountiesPart,
} from './counties.ts';

/** The family test runs on the federal list (README "Rules parts" item 4). */
const rules = partRulesForTest('NY', nyCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(NY_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NY_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The June primary is the fourth Tuesday of June (June 22 to 28). The designating petitions are
// filed from the Monday 85 days before it (March 29 to April 4) to the Thursday 82 days before it
// (April 1 to 7), or in 2026 to the Monday 78 days before it (April 6); the opportunity-to-ballot
// petitions are due on the Thursday 75 days before it (April 8 to 14); the independent petitions
// are filed from the Tuesday 35 days before it (May 18 to 24) to the Tuesday 28 days before it
// (May 25 to 31). No New York public holiday and no federal holiday falls on a weekday in any of
// those ranges (Memorial Day is a Monday, Juneteenth June 19), so no date can roll.
const DESIGNATING_NEVER_ROLLS =
  'Filed from the Monday 85 days before the fourth Tuesday of June (March 29 to April 4) to the Thursday 82 days before (April 1 to 7), or in 2026 the Monday 78 days before (April 6); no holiday falls in those ranges.';
const OTB_NEVER_ROLLS =
  'Due on the Thursday 75 days before the fourth Tuesday of June (April 8 to 14); no holiday falls in that range.';
const INDEPENDENT_NEVER_ROLLS =
  'Filed from the Tuesday 35 days before the fourth Tuesday of June (May 18 to 24) to the Tuesday 28 days before (May 25 to 31); no holiday falls on a Tuesday in those ranges.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_county_partisan.party_primary',
    trackSet: NY_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: DESIGNATING_NEVER_ROLLS,
    },
  },
  {
    id: 'ny.ny_county_partisan.write_in',
    trackSet: NY_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: OTB_NEVER_ROLLS },
  },
  {
    id: 'ny.ny_county_partisan.independent',
    trackSet: NY_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: INDEPENDENT_NEVER_ROLLS,
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NY',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['elections.erie.gov', 'elections.ny.gov', 'tompkinscountyny.gov', 'nysenate.gov'],
  partisanOfficeTypes: [...new Set(NY_COUNTY_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NY', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

const anchor: Citation = {
  citation: 'certified result',
  sourceUrl: 'https://example.test/result',
  quote: 'result',
  validFrom: '2023-01-01',
  validTo: null,
};

/** An office on one of the part's schedules, with a result-derived cycle or none. */
function onSchedule(
  schedule: string,
  templateKey: string,
  officeTypeId: string,
  cycle: { first: number; every: number } | null,
): OfficeRef {
  return {
    ...office(ERIE_DISTRICT_ATTORNEY, templateKey),
    templateKey,
    officeTypeId,
    schedule,
    derivedCycle: cycle === null ? null : { ...cycle, citation: anchor },
  };
}

const years = (o: OfficeRef, from: number, to: number): number[] => {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
};

const PRIMARY_2027: ContestRef = { date: '2027-06-22', kind: 'primary', party: 'democratic' };
const GENERAL_2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };

describe('New York counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(nyCountiesPart.family).toBe('counties');
    const ids = [...nyCountiesPart.schedules, ...nyCountiesPart.trackSets];
    expect(ids).toEqual([
      NY_COUNTY_CONSTITUTIONAL,
      NY_COUNTY_EVEN_YEAR,
      NY_COUNTY_NYC,
      NY_COUNTY_PARTISAN,
    ]);
    // Each is named by an entry of data/templates/ny/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/ny.counties.test.ts) checks it, since this package reads no template.
    for (const id of ids) {
      expect(id.startsWith('ny_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NY_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    const primaryKinds = rules
      .filingTracks({ office: office(ERIE_DISTRICT_ATTORNEY, 'kinds'), contest: PRIMARY_2027 })
      .map((track) => track.track);
    expect(primaryKinds).toEqual(['party_primary', 'write_in']);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of NY_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'NY');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('run plan for a designating-petition filer', () => {
    const template = rules.runPlan('district-attorney', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a district attorney');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toBe(
      'Feb 25 First day for signing designating petitions. §6-134(4)',
    );
    assertRunPlanTemplate(template, 'NY');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a sheriff');
    }
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toContain(
      '§ 6-138(4)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'Dates for filing independent nominating petitions',
    );
    assertRunPlanTemplate(template, 'NY');
  });

  it('the June primary is the fourth Tuesday of June', () => {
    // Worked by hand: June 2027 begins on a Tuesday, so its fourth Tuesday is June 22.
    expect(junePrimary(2027)).toBe('2027-06-22');
    expect(junePrimary(2028)).toBe('2028-06-27');
    expect(junePrimary(2030)).toBe('2030-06-25');
  });

  it('county constitutional offices keep their years', () => {
    // A sheriff last elected in 2022, elected every fourth year: County Law § 400(8) exempts the
    // office, so the years stay even or odd as the term gives, across January 1, 2025.
    const sheriff = onSchedule(NY_COUNTY_CONSTITUTIONAL, 'sheriff', 'sheriff', {
      first: 2022,
      every: 4,
    });
    expect(years(sheriff, 2023, 2035)).toEqual([2026, 2030, 2034]);
    const clerk = onSchedule(NY_COUNTY_CONSTITUTIONAL, 'county-clerk', 'county-clerk', {
      first: 2023,
      every: 4,
    });
    expect(years(clerk, 2023, 2035)).toEqual([2023, 2027, 2031, 2035]);
    // With no cited or derived cycle there is no contest (D-923).
    const unknown = onSchedule(NY_COUNTY_CONSTITUTIONAL, 'sheriff', 'sheriff', null);
    expect(years(unknown, 2023, 2035)).toEqual([]);
    expect(refs(rules.contests({ office: clerk, year: 2027 }))).toEqual([
      { date: '2027-06-22', kind: 'primary', party: 'democratic' },
      { date: '2027-06-22', kind: 'primary', party: 'republican' },
      { date: '2027-06-22', kind: 'primary', party: 'conservative' },
      { date: '2027-06-22', kind: 'primary', party: 'working_families' },
      { date: '2027-11-02', kind: 'general', party: null },
    ]);
  });

  it('the even-year act moves the other county offices', () => {
    // A legislator elected in 2021 for four years: elected again in 2025, an odd year after
    // January 1, 2025, for a term that ends as if elected in 2024, so next in 2028 and every fourth
    // year after; never both systems in one year.
    const legislator = onSchedule(NY_COUNTY_EVEN_YEAR, 'county-legislature', 'county-commission', {
      first: 2021,
      every: 4,
    });
    expect(years(legislator, 2023, 2036)).toEqual([2025, 2028, 2032, 2036]);
    // An executive elected in 2023: elected in 2027, then in 2030.
    const executive = onSchedule(NY_COUNTY_EVEN_YEAR, 'county-executive', 'county-executive', {
      first: 2023,
      every: 4,
    });
    expect(years(executive, 2023, 2034)).toEqual([2023, 2027, 2030, 2034]);
    // Two-year terms already in even years stay there.
    const even = onSchedule(NY_COUNTY_EVEN_YEAR, 'county-legislature', 'county-commission', {
      first: 2024,
      every: 2,
    });
    expect(years(even, 2023, 2030)).toEqual([2024, 2026, 2028, 2030]);
    // A two-year term elected in 2023: 2025, then 2026 and every second year.
    const odd = { first: 2023, every: 2, citation: anchor };
    expect([2025, 2026, 2027, 2028].filter((y) => evenYearActElects(odd, y))).toEqual([
      2025, 2026, 2028,
    ]);
    // An annual probe cycle (every: 1) must terminate and report every year in cycle.
    const annual = { first: 2024, every: 1, citation: anchor };
    expect([2024, 2025, 2026, 2027].filter((y) => evenYearActElects(annual, y))).toEqual([
      2024, 2025, 2026, 2027,
    ]);
    const probe = { first: 2026, every: 1, citation: anchor };
    expect([2024, 2025, 2026, 2027].map((y) => evenYearActElects(probe, y))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    const probedOffice = onSchedule(
      NY_COUNTY_EVEN_YEAR,
      'county-legislature',
      'county-commission',
      { first: 2026, every: 1 },
    );
    expect(refs(rules.contests({ office: probedOffice, year: 2026 })).length).toBeGreaterThan(0);
  });

  it("New York City's county officers are elected in odd years on their cited cycles", () => {
    const president = onSchedule(
      NY_COUNTY_NYC,
      'nyc-borough-president-bronx',
      'county-executive',
      null,
    );
    expect(years(president, 2023, 2034)).toEqual([2025, 2029, 2033]);
    const bronxDa = onSchedule(
      NY_COUNTY_NYC,
      'nyc-district-attorney-bronx',
      'district-attorney',
      null,
    );
    expect(years(bronxDa, 2023, 2032)).toEqual([2023, 2027, 2031]);
    const manhattanDa = onSchedule(
      NY_COUNTY_NYC,
      'nyc-district-attorney-new-york',
      'district-attorney',
      null,
    );
    expect(years(manhattanDa, 2023, 2032)).toEqual([2025, 2029]);
    const general = rules
      .contests({ office: president, year: 2029 })
      .find((contest) => contest.kind === 'general');
    expect(general?.date).toBe('2029-11-06');
    expect(general?.dateCitation.citation).toBe('N.Y. Const. art. XIII, § 8');
    // An even year never, whatever cycle an office carries.
    const even = onSchedule(NY_COUNTY_NYC, 'nyc-other', 'district-attorney', {
      first: 2026,
      every: 4,
    });
    expect(years(even, 2023, 2034)).toEqual([]);
  });

  it('the 2026 designating petitions were filed to the twelfth Monday', () => {
    const in2026 = trackOf(
      ERIE_DISTRICT_ATTORNEY,
      { date: '2026-06-23', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(in2026.closesOn.value).toBe('2026-04-06');
    expect(in2026.closesOn.citation.validTo).toBe('2026-12-31');
    const in2027 = trackOf(ERIE_DISTRICT_ATTORNEY, PRIMARY_2027, 'party_primary');
    // Worked by hand from June 22, 2027: signing from February 23, filing March 29 to April 1,
    // declination by April 5; the petition is the filing, so it is due when filing closes.
    expect([in2027.petitionOpens?.value, in2027.opensOn?.value, in2027.closesOn.value]).toEqual([
      '2027-02-23',
      '2027-03-29',
      '2027-04-01',
    ]);
    expect(in2027.petitionDue?.value).toBe(in2027.closesOn.value);
    expect(in2027.withdrawalDeadline?.value).toBe('2027-04-05');
    expect(in2027.fee?.value).toEqual({ kind: 'none' });
    expect(in2027.signatures).toBeNull();
    expect(in2027.closesTime?.value).toBe('17:00');
    expect(in2027.closesTime?.citation.citation).toBe('N.Y. Election Law § 1-106(1)');
  });

  it('the opportunity-to-ballot and independent petitions have their own windows', () => {
    const otb = trackOf(ERIE_DISTRICT_ATTORNEY, PRIMARY_2027, 'write_in');
    // April 1, 2027 less 16 days, and June 22 less 75 days.
    expect([otb.petitionOpens?.value, otb.closesOn.value, otb.petitionDue?.value]).toEqual([
      '2027-03-16',
      '2027-04-08',
      '2027-04-08',
    ]);
    expect(otb.opensOn).toBeNull();
    const independent = trackOf(TOMPKINS_SHERIFF, GENERAL_2027, 'independent');
    expect([
      independent.petitionOpens?.value,
      independent.opensOn?.value,
      independent.closesOn.value,
      independent.withdrawalDeadline?.value,
    ]).toEqual(['2027-04-13', '2027-05-18', '2027-05-25', '2027-05-28']);
  });

  it("a borough president's petitions need the Charter's limit", () => {
    // Charter § 1057-b(a)(2): two thousand signatures, designating and independent alike; any
    // other county office's count is not given.
    const president = onSchedule(
      NY_COUNTY_NYC,
      'nyc-borough-president-kings',
      'county-executive',
      null,
    );
    const tracks = [
      ...rules.filingTracks({ office: president, contest: PRIMARY_2027 }),
      ...rules.filingTracks({ office: president, contest: GENERAL_2027 }),
    ];
    expect(tracks.map((track) => [track.track, track.signatures?.value ?? null])).toEqual([
      ['party_primary', { kind: 'fixed', count: 2000 }],
      ['write_in', { kind: 'fixed', count: 2000 }],
      ['independent', { kind: 'fixed', count: 2000 }],
    ]);
    expect(tracks[0]?.signatures?.citation.citation).toBe('New York City Charter § 1057-b(a)(2)');
    const da = onSchedule(NY_COUNTY_NYC, 'nyc-district-attorney-kings', 'district-attorney', null);
    const daTracks = [
      ...rules.filingTracks({ office: da, contest: PRIMARY_2027 }),
      ...rules.filingTracks({ office: da, contest: GENERAL_2027 }),
    ];
    expect(daTracks.map((track) => [track.track, track.signatures?.value ?? null])).toEqual([
      ['party_primary', { kind: 'fixed', count: 4000 }],
      ['write_in', { kind: 'fixed', count: 4000 }],
      ['independent', { kind: 'fixed', count: 4000 }],
    ]);
    expect(daTracks[0]?.signatures?.citation.citation).toBe('N.Y. Election Law § 6-136(2)(b)');
    expect(daTracks[2]?.signatures?.citation.citation).toBe('N.Y. Election Law § 6-142(2)(c)');
  });

  it('county-wide designating petitions follow population tiers and independent petitions cap at 1,500 outside NYC', () => {
    const withPop = (
      population: number | null,
      templateKey = 'sheriff',
      officeTypeId = 'sheriff',
    ) => ({
      ...office(TOMPKINS_SHERIFF, `pop-${String(population)}`),
      templateKey,
      officeTypeId,
      population,
    });
    expect(
      rules.filingTracks({ office: withPop(300_000), contest: PRIMARY_2027 })[0]?.signatures,
    ).toMatchObject({
      value: { kind: 'fixed', count: 2000 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(d)' },
    });
    expect(
      rules.filingTracks({ office: withPop(105_000), contest: PRIMARY_2027 })[0]?.signatures,
    ).toMatchObject({
      value: { kind: 'fixed', count: 1000 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(e)' },
    });
    expect(
      rules.filingTracks({ office: withPop(20_000), contest: PRIMARY_2027 })[0]?.signatures,
    ).toMatchObject({
      value: { kind: 'fixed', count: 500 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(f)' },
    });
    // County comptroller is county-wide: population-tier designating cap, 1,500 independent cap,
    // and county board filing office.
    const comptroller = {
      ...withPop(315_000, 'county-comptroller', 'county-row-other'),
      schedule: NY_COUNTY_EVEN_YEAR,
    };
    const comptrollerPrimary = rules.filingTracks({
      office: comptroller,
      contest: PRIMARY_2027,
    })[0];
    expect(comptrollerPrimary?.signatures).toMatchObject({
      value: { kind: 'fixed', count: 2000 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(d)' },
    });
    expect(comptrollerPrimary?.whereToFile?.value).toBe('the county board of elections');
    expect(
      rules.filingTracks({ office: comptroller, contest: GENERAL_2027 })[0]?.signatures,
    ).toMatchObject({
      value: { kind: 'fixed', count: 1500 },
      citation: { citation: 'N.Y. Election Law § 6-142(2)(a)' },
    });
    // Districted county legislature designating count stays null; independent caps at 1,500 outside NYC.
    const leg = withPop(300_000, 'county-legislature', 'county-commission');
    expect(rules.filingTracks({ office: leg, contest: PRIMARY_2027 })[0]?.signatures).toBeNull();
    expect(rules.filingTracks({ office: leg, contest: GENERAL_2027 })[0]?.signatures).toMatchObject(
      {
        value: { kind: 'fixed', count: 1500 },
        citation: { citation: 'N.Y. Election Law § 6-142(2)(a)' },
      },
    );
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(nyCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(TOMPKINS_SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(ERIE_DISTRICT_ATTORNEY, 'other'), schedule: 'ny_other' };
    expect(() =>
      nyCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      rules.contests({ office: office(ERIE_DISTRICT_ATTORNEY, 'early'), year: 2022 }),
    ).toThrow(RangeError);
    expect(
      rules.certificationDate({
        office: office(ERIE_DISTRICT_ATTORNEY, 'cert'),
        contest: GENERAL_2027,
      }),
    ).not.toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // New York's first 2028 window in data/wave-dates.yaml is computed from statute, never a fixture.
    for (const fixture of NY_COUNTIES_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2028-01-27'), fixture.source.title).toBe(false);
      expect(/2028-\d\d-\d\d/.test(text), fixture.source.title).toBe(false);
    }
  });
});
