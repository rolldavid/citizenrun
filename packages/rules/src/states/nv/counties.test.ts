import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NV_COUNTIES_FIXTURES,
  NV_COUNTIES_STATE_TEST_CASES,
  NV_COUNTIES_STATUTE_CASES,
} from '../../__fixtures__/nv/counties/index.ts';
import {
  ASSESSOR,
  CLERK,
  COMMISSION,
  DISTRICT_ATTORNEY,
  PUBLIC_ADMINISTRATOR,
  RECORDER,
  SHERIFF,
  TREASURER,
} from '../../__fixtures__/nv/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nv/counties/offices.ts';
import { federalHolidays } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NV_COMMISSIONER_PAY,
  NV_COUNTY_COMMISSION,
  NV_COUNTY_COMMISSION_DISTRICT,
  NV_COUNTY_NONPARTISAN,
  NV_COUNTY_OFFICER,
  NV_COUNTY_PARTISAN,
  NV_COUNTY_RUN_PLAN_TYPES,
  nvCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('NV', nvCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(NV_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = [
  ...NV_COUNTIES_FIXTURES,
  ...NV_COUNTIES_STATUTE_CASES,
].map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const DECLARATION_NEVER =
  'NRS 293.177(1)(b) opens the declaration on the first Monday in March (March 1 to 7) and closes it at 5 p.m. on the second Friday after it (March 12 to 18). No legal holiday of NRS 236.015 or of the federal list falls in March, so neither date can move.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_county_partisan.party_primary',
    trackSet: NV_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: DECLARATION_NEVER },
  },
  {
    id: 'nv.nv_county_partisan.independent',
    trackSet: NV_COUNTY_PARTISAN,
    track: 'independent',
    // NRS 293.200(4): the third Friday in June 2026 was June 19, the Juneteenth holiday, and NRS
    // 293.1275(2) moved the last day to Monday, June 22, as Clark County's 2026 calendar prints.
    rolled: {
      caseId: 'nv-2026-general-county-commission',
      field: 'petitionDue',
      unrolled: '2026-06-19',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nv.nv_county_nonpartisan.nonpartisan',
    trackSet: NV_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        "Clark County Election Department's Key Important Dates for the 2030 Elections, listing the non-judicial filing period.",
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: DECLARATION_NEVER },
      reason:
        'The sheriff, the one nonpartisan county office, is elected only in 2022, 2026 and every fourth year (NRS 248.010(2)), so two published calendars are in reach; 2030 is a statute case (D-967, D-969).',
    },
  },
];

const PARTISAN_TYPES = NV_COUNTY_RUN_PLAN_TYPES.filter((type) => type !== 'sheriff');

const suite: StateSuiteInput = {
  state: 'NV',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['clarkcountynv.gov', 'leg.state.nv.us'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NV', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: 'democratic' };
const NONPARTISAN_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

function allCases() {
  return fixtures.flatMap((fixture) => fixture.cases);
}

function yearsOfRef(ref: OfficeRef, years: readonly number[]): number[] {
  return years.filter((year) => rules.contests({ office: ref, year }).length > 0);
}

function yearsOf(fixture: FixtureOffice, years: readonly number[]): number[] {
  return yearsOfRef(office(fixture, 'years'), years);
}

const EVEN_YEARS = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2030];

describe('Nevada counties family rules', () => {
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
    expect(NV_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(nvCountiesPart.family).toBe('counties');
    expect(nvCountiesPart.schedules).toEqual([
      NV_COUNTY_COMMISSION,
      NV_COUNTY_COMMISSION_DISTRICT,
      NV_COUNTY_OFFICER,
    ]);
    expect(nvCountiesPart.trackSets).toEqual([NV_COUNTY_PARTISAN, NV_COUNTY_NONPARTISAN]);
    // The pipeline's nv.counties test checks that the fragment names each id.
    for (const id of [...nvCountiesPart.schedules, ...nvCountiesPart.trackSets]) {
      expect(id.startsWith('nv_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('the 2026 filing period for a partisan office', () => {
    // 293.177(1)(b): the first Monday in March to 5 p.m. on the second Friday after it, with the
    // county clerk (293.185(2)), $100 for a county office (293.193).
    const party = trackOf(TREASURER, PRIMARY_2026, 'party_primary');
    expect(party.opensOn?.value).toBe('2026-03-02');
    expect(party.closesOn.value).toBe('2026-03-13');
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.closesOn.citation.citation).toBe('NRS 293.177(1)(b)');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(party.fee?.citation.citation).toBe('NRS 293.193(1)');
    expect(party.whereToFile?.value).toBe('the county clerk');
    expect(party.whereToFile?.citation.citation).toBe('NRS 293.185(2)');
    expect(party.signatures?.value).toEqual({ kind: 'none' });
    // 293.202(1): within 7 days, excluding Saturdays, Sundays and holidays, after March 13.
    expect(party.withdrawalDeadline?.value).toBe('2026-03-24');
    expect(party.withdrawalDeadline?.citation.citation).toBe('NRS 293.202(1)');
    expect(tracksOf(TREASURER, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
  });

  it('an independent has its own track', () => {
    // 293.200(11): the declaration in the March period; 293.200(4): the petition by 5 p.m. on the
    // third Friday in June, signed by 100 registered voters for an office other than a statewide
    // one (293.200(1)(b)(2)).
    const independent = trackOf(DISTRICT_ATTORNEY, GENERAL_2024, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2024-03-04',
      '2024-03-15',
    ]);
    expect(independent.closesOn.citation.citation).toBe('NRS 293.200(11)');
    expect(independent.petitionOpens?.value).toBe('2024-03-04');
    expect(independent.petitionDue?.value).toBe('2024-06-21');
    expect(independent.petitionDue?.citation.citation).toBe('NRS 293.200(4); NRS 293.1275(2)');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
    expect(independent.signatures?.citation.citation).toBe('NRS 293.200(1)(b)(2)');
    expect(independent.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(tracksOf(DISTRICT_ATTORNEY, GENERAL_2024).map((t) => t.track)).toEqual(['independent']);
  });

  it('the petition deadline moves off Juneteenth', () => {
    // The third Friday in June 2026 was June 19 (293.1275(2) moves it to Monday, June 22); in 2037
    // the third Friday is June 19 again and moves to June 22.
    expect(trackOf(ASSESSOR, GENERAL_2026, 'independent').petitionDue?.value).toBe('2026-06-22');
    const general2037: ContestRef = { date: '2037-11-03', kind: 'general', party: null };
    expect(trackOf(ASSESSOR, general2037, 'independent').petitionDue?.value).toBe('2037-06-22');
    const general2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };
    expect(trackOf(ASSESSOR, general2030, 'independent').petitionDue?.value).toBe('2030-06-21');
  });

  it('a nonpartisan office has no party track', () => {
    // 293.195(1): the office of county sheriff is nonpartisan; its primary has no party and a
    // majority there elects (293.260(5)(b)).
    const contests = rules.contests({ office: office(SHERIFF, 'sheriff'), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-06-09', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(tracksOf(SHERIFF, NONPARTISAN_2026).map((t) => t.track)).toEqual(['nonpartisan']);
    expect(tracksOf(SHERIFF, GENERAL_2026)).toEqual([]);
    const nonpartisan = trackOf(SHERIFF, NONPARTISAN_2026, 'nonpartisan');
    expect([nonpartisan.opensOn?.value, nonpartisan.closesOn.value]).toEqual([
      '2026-03-02',
      '2026-03-13',
    ]);
  });

  it('the write-in rule as cited', () => {
    // 293.270(2): "no person may write in the name of an additional candidate for any office", so
    // no track set has a write-in track.
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((t) => t.track);
      expect(kinds, fixtureCase.id).not.toContain('write_in');
    }
    for (const contest of [PRIMARY_2026, NONPARTISAN_2026, GENERAL_2026]) {
      for (const fixture of [COMMISSION, CLERK, SHERIFF]) {
        expect(tracksOf(fixture, contest).map((t) => t.track)).not.toContain('write_in');
      }
    }
  });

  it('a runoff follows its contest', () => {
    // The election code holds no runoff (chapter 293 searched: a tie is decided by lot, 293.400).
    const offices = [COMMISSION, CLERK, TREASURER, ASSESSOR, RECORDER, SHERIFF, DISTRICT_ATTORNEY];
    for (const fixture of offices) {
      for (const year of [2024, 2025, 2026, 2027]) {
        const kinds = rules
          .contests({ office: office(fixture, 'runoff'), year })
          .map((c) => c.kind);
        expect(kinds).not.toContain('primary_runoff');
        expect(kinds).not.toContain('general_runoff');
      }
    }
  });

  it('a runoff takes no filing', () => {
    const runoff: ContestRef = { date: '2026-07-14', kind: 'primary_runoff', party: 'republican' };
    expect(tracksOf(CLERK, runoff)).toEqual([]);
    expect(tracksOf(SHERIFF, { ...runoff, party: null })).toEqual([]);
  });

  it('the board and the officers are elected on their cycles', () => {
    // 244.025: two seats in 1968 and every fourth year, one in 1970 and every fourth year, so the
    // three-member board has an election every even year.
    expect(yearsOf(COMMISSION, EVEN_YEARS)).toEqual([2022, 2024, 2026, 2028, 2030]);
    const board = rules.contests({ office: office(COMMISSION, 'board'), year: 2024 });
    expect(board.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2024-06-11', 'primary', 'democratic'],
      ['2024-06-11', 'primary', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(board.at(-1)?.dateCitation.citation).toBe('NRS 244.025(2)');
    expect(
      rules.contests({ office: office(COMMISSION, 'board'), year: 2026 }).at(-1)?.dateCitation
        .citation,
    ).toBe('NRS 244.025(3)');
    // The officers: from the general election of 1922, every fourth year.
    for (const fixture of [
      CLERK,
      TREASURER,
      ASSESSOR,
      RECORDER,
      SHERIFF,
      DISTRICT_ATTORNEY,
      PUBLIC_ADMINISTRATOR,
    ]) {
      expect(yearsOf(fixture, EVEN_YEARS), fixture.templateKey).toEqual([2022, 2026, 2030]);
    }
    expect(
      rules.contests({ office: office(SHERIFF, 'cite'), year: 2030 }).at(-1)?.dateCitation.citation,
    ).toBe('NRS 248.010(2)');
    // A five-member board a county adopted (244.011) is elected in part at each general election.
    const douglas = { ...office(COMMISSION, 'douglas'), templateKey: 'county-commission-douglas' };
    expect(yearsOfRef(douglas, EVEN_YEARS)).toEqual([2022, 2024, 2026, 2028, 2030]);
    expect(rules.contests({ office: douglas, year: 2026 }).at(-1)?.dateCitation.citation).toBe(
      'NRS 293.12755',
    );
    expect(() => rules.contests({ office: office(CLERK, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
    const unknown = { ...office(CLERK, 'other'), templateKey: 'county-surveyor' };
    expect(rules.contests({ office: unknown, year: 2026 })).toEqual([]);
  });

  it('a board elected by district takes its years from a derived cycle only', () => {
    const district: OfficeRef = {
      ...office(COMMISSION, 'district'),
      templateKey: 'county-commission-seven-districts',
      schedule: NV_COUNTY_COMMISSION_DISTRICT,
      countyGeoid: '32003',
    };
    expect(yearsOfRef(district, EVEN_YEARS)).toEqual([]);
    const derived: OfficeRef = {
      ...district,
      derivedCycle: {
        first: 2024,
        every: 4,
        citation: {
          citation: 'Certified result',
          sourceUrl: 'https://www.clarkcountynv.gov/',
          quote: 'Test cycle',
          validFrom: '2024-11-05',
          validTo: null,
        },
      },
    };
    expect(yearsOfRef(derived, EVEN_YEARS)).toEqual([2024, 2028]);
  });

  it('the county canvass', () => {
    // 293.387(1): on or before the 10th day following the election, not moved (June 19, 2026 was
    // the Juneteenth holiday and Clark County's calendar keeps it).
    const clerk = office(CLERK, 'cert');
    const cert = (contest: ContestRef) =>
      rules.certificationDate({ office: clerk, contest })?.value ?? null;
    expect(cert({ date: '2024-06-11', kind: 'primary', party: 'republican' })).toBe('2024-06-21');
    expect(cert(GENERAL_2024)).toBe('2024-11-15');
    expect(cert(PRIMARY_2026)).toBe('2026-06-19');
    expect(cert(GENERAL_2026)).toBe('2026-11-13');
    expect(
      rules.certificationDate({ office: clerk, contest: GENERAL_2026 })?.citation.citation,
    ).toBe('NRS 293.387(1)');
  });

  it('county pay by class', () => {
    // 245.043(6), Fiscal Year 2025-2026: Clark County $121,000; Lyon County $39,000.
    const pay = (geoid: string, year = 2026) =>
      rules.countyPay({
        office: { ...office(COMMISSION, 'pay'), countyGeoid: geoid },
        year,
      });
    expect(pay('32003')?.value).toEqual({ amountCents: 12_100_000, period: 'year' });
    expect(pay('32003')?.citation.citation).toBe('NRS 245.043(6)(a)');
    expect(pay('32019')?.value).toEqual({ amountCents: 3_900_000, period: 'year' });
    expect(pay('32019')?.citation.quote).toContain('Lyon County');
    expect(pay('32009')?.value).toEqual({ amountCents: 3_000_000, period: 'year' });
    expect(pay('32003')?.citation.validTo).toBe('2026-06-30');
    // Later fiscal years' 3 percent increases may be withheld (245.043(8)): not computed.
    expect(pay('32003', 2027)).toBeNull();
    // The officers' salaries follow a formula on the county's own salaries (245.043(2)).
    expect(rules.countyPay({ office: office(CLERK, 'pay'), year: 2026 })).toBeNull();
    // Carson City's supervisors are county commissioners for the section (245.043(1)(b)).
    const supervisor: OfficeRef = {
      ...office(COMMISSION, 'supervisor'),
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      countyGeoid: '32510',
    };
    expect(rules.countyPay({ office: supervisor, year: 2026 })?.value).toEqual({
      amountCents: 3_900_000,
      period: 'year',
    });
    const otherCouncil: OfficeRef = { ...supervisor, countyGeoid: '32003' };
    expect(rules.countyPay({ office: otherCouncil, year: 2026 })).toBeNull();
    // Every county and Carson City has a class: sixteen counties and the consolidated city.
    expect(Object.keys(NV_COMMISSIONER_PAY)).toHaveLength(17);
  });

  it('holidays carry citations, and no closing hour without a source', () => {
    for (const holiday of federalHolidays(2026)) {
      expect(holiday.citation.quote.length).toBeGreaterThan(0);
    }
    for (const fixtureCase of allCases()) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      })) {
        if (track.closesTime !== null) {
          expect(track.closesTime.value).toBe('17:00');
          expect(track.closesTime.citation.quote).toContain('5 p.m.');
        }
      }
    }
  });

  it('the Carson City officers file without a stated fee', () => {
    const cc = {
      ...office(SHERIFF, 'cc'),
      templateKey: 'carson-city-sheriff',
      countyGeoid: '32510',
    };
    const track = rules.filingTracks({ office: cc, contest: NONPARTISAN_2026 })[0];
    expect(track?.track).toBe('nonpartisan');
    expect(track?.fee).toBeNull();
    expect(yearsOfRef(cc, EVEN_YEARS)).toEqual([2022, 2026, 2030]);
  });

  it('run plans pass the shared check', () => {
    expect(nvCountiesPart.runPlanOfficeTypes).toEqual(NV_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of NV_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2024-01-15', '2026-01-15', '2026-08-01']) {
        const tracks: TrackKind[] =
          officeTypeId === 'sheriff'
            ? ['nonpartisan']
            : ['party_primary', 'independent', 'nonpartisan'];
        for (const track of tracks) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'NV');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('county-clerk', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer, an independent filer and a nonpartisan filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    if (party === null) {
      throw new Error('no party-primary run plan');
    }
    assertRunPlanTemplate(party, 'NV');
    expect(party.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(party.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'NRS 293.177(1)(b); NRS 293.256; NRS 293.2565(1)',
    );
    expect(party.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'NRS 293.257(1)',
    );
    const independent = rules.runPlan('county-assessor', 'independent', '2026-02-01');
    if (independent === null) {
      throw new Error('no independent run plan');
    }
    assertRunPlanTemplate(independent, 'NV');
    expect(independent.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(independent.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'NRS 293.200(4); NRS 293.1275(2)',
    );
    const sheriff = rules.runPlan('sheriff', 'nonpartisan', '2026-02-01');
    if (sheriff === null) {
      throw new Error('no nonpartisan run plan');
    }
    assertRunPlanTemplate(sheriff, 'NV');
    expect(sheriff.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(sheriff.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'NRS 293.195(2)',
    );
  });

  it('every partisan county office type has both filers', () => {
    const types = (track: TrackKind) =>
      allCases()
        .filter((c) => c.expect.some((e) => e.track === track))
        .map((c) => c.office.officeTypeId);
    for (const officeTypeId of PARTISAN_TYPES) {
      expect(types('party_primary')).toContain(officeTypeId);
      expect(types('independent')).toContain(officeTypeId);
    }
    expect(types('nonpartisan')).toContain('sheriff');
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's Nevada row is computed_from_statute: 2028-01-03.
    for (const fixture of [...NV_COUNTIES_FIXTURES, ...NV_COUNTIES_STATUTE_CASES]) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
