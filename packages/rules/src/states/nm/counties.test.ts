import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_COUNTIES_DECLARED_RULES } from '../../__fixtures__/nm/counties/declarations.ts';
import {
  NM_COUNTIES_FIXTURES,
  NM_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/nm/counties/index.ts';
import {
  BERNALILLO_CLERK,
  BERNALILLO_SHERIFF,
  FIRST_DISTRICT_ATTORNEY,
  MCKINLEY_DISTRICT_ATTORNEY,
  SANTA_FE_COMMISSION,
  SANTA_FE_SHERIFF,
} from '../../__fixtures__/nm/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nm/counties/offices.ts';
import { MONDAY, THURSDAY, federalHolidays, nthWeekdayOfMonth } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NM_COUNTY_COMMISSION,
  NM_COUNTY_DISTRICT_ATTORNEY,
  NM_COUNTY_PARTISAN,
  NM_COUNTY_ROW,
  NM_COUNTY_RUN_PLAN_TYPES,
  nmCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's. The federal list starts in 2021, and the never-roll proof of a rule
// fixtured in 2020 reads the year before: for 2019 and 2020 only, the test reads New Mexico's legal
// holidays of NMSA 1978, § 12-5-2 instead.
const HOLIDAYS_12_5_2: Citation = {
  citation: 'NMSA 1978, § 12-5-2',
  sourceUrl: 'https://nmonesource.com/nmos/nmsa-unanno/en/18512/1/document.do',
  quote:
    "Legal public holidays in New Mexico are: A. New Year's day, January 1; B. Martin Luther King, Jr.'s birthday, third Monday in January; C. Washington's and Lincoln's birthday, President's day, third Monday in February; D. Memorial day, last Monday in May; E. Independence day, July 4; F. Labor day, first Monday in September; G. Indigenous Peoples' day, second Monday in October; H. Armistice day and Veterans' day, November 11; I. Thanksgiving day, fourth Thursday in November; and J. Christmas day, December 25.",
  validFrom: '2019-01-01',
  validTo: null,
};

function holidaysOf(year: number): HolidayCalendar {
  if (year >= 2021) {
    return { state: 'NM', year, holidays: federalHolidays(year) };
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const on = (month: number, day: number) => `${String(year)}-${pad(month)}-${pad(day)}`;
  const holidays = [
    on(1, 1),
    nthWeekdayOfMonth(year, 1, MONDAY, 3),
    nthWeekdayOfMonth(year, 2, MONDAY, 3),
    nthWeekdayOfMonth(year, 5, MONDAY, -1),
    on(7, 4),
    nthWeekdayOfMonth(year, 9, MONDAY, 1),
    nthWeekdayOfMonth(year, 10, MONDAY, 2),
    on(11, 11),
    nthWeekdayOfMonth(year, 11, THURSDAY, 4),
    on(12, 25),
  ].map((date) => ({ date, name: 'legal holiday', citation: HOLIDAYS_12_5_2 }));
  return { state: 'NM', year, holidays };
}

const rules = partRulesForTest('NM', nmCountiesPart, holidaysOf);

const STATE_ONLY: ReadonlySet<string> = new Set(NM_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NM_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const suite: StateSuiteInput = {
  state: 'NM',
  rules,
  fixtures,
  declaredRules: NM_COUNTIES_DECLARED_RULES,
  officialHosts: ['sos.nm.gov', 'nmonesource.com', 'santafecountynm.gov'],
  partisanOfficeTypes: [...NM_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NM', fixture, id);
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

function electionYears(fixture: OfficeRef): number[] {
  return [2020, 2022, 2024, 2025, 2026, 2028, 2030, 2032].filter((year) =>
    rules.contests({ office: fixture, year }).some((c) => c.kind === 'general'),
  );
}

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2020: ContestRef = { date: '2020-06-02', kind: 'primary', party: 'republican' };

function allCases() {
  return NM_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('New Mexico counties family rules', () => {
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
    expect(NM_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(nmCountiesPart.family).toBe('counties');
    expect(nmCountiesPart.schedules).toEqual([
      NM_COUNTY_ROW,
      NM_COUNTY_COMMISSION,
      NM_COUNTY_DISTRICT_ATTORNEY,
    ]);
    expect(nmCountiesPart.trackSets).toEqual([NM_COUNTY_PARTISAN]);
    // The pipeline's nm.counties test checks that the fragment names each id.
    for (const id of [...nmCountiesPart.schedules, ...nmCountiesPart.trackSets]) {
      expect(id.startsWith('nm_county_'), id).toBe(true);
    }
    expect(nmCountiesPart.countyPay).toBeUndefined();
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

  it('run plans pass the shared check', () => {
    for (const officeTypeId of NM_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        for (const on of ['2020-03-01', '2026-03-01']) {
          const t = rules.runPlan(officeTypeId, track, on);
          expect(t, `${officeTypeId} ${track} ${on}`).not.toBeNull();
          if (t !== null) {
            assertRunPlanTemplate(t, 'NM');
          }
        }
      }
      expect(rules.runPlan(officeTypeId, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-03-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const t = rules.runPlan('sheriff', 'party_primary', '2026-03-01');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'NM');
    expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    // The petition is filed with the declaration (1-8-30(B)), so the step anchors on the filing day.
    expect(t.steps[2]?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-30(B)');
    expect(t.steps[5]?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-21(C)');
    expect(t.validFrom).toBe('2024-01-01');
    const before = rules.runPlan('sheriff', 'party_primary', '2020-03-01');
    expect(before?.steps[5]?.note?.ruleCitation).toContain('1-8-41');
  });

  it('run plan for an independent filer', () => {
    const t = rules.runPlan('district-attorney', 'independent', '2026-06-01');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'NM');
    expect(t.steps[1]?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-48(A)');
    expect(t.steps[2]?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-50(B)');
    expect(t.steps[3]?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-52(A)');
    expect(t.steps[5]?.note).toBeNull();
  });

  it('the 2026 primary windows', () => {
    // A county office: the declaration with the $50 fee or a petition, on the second Tuesday of
    // March between 9:00 a.m. and 5:00 p.m. (1-8-26(B), 1-8-21(C)).
    const party = trackOf(SANTA_FE_SHERIFF, PRIMARY_2026, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
      '2026-03-10',
      '2026-03-10',
      '17:00',
    ]);
    expect(party.withdrawalDeadline?.value).toBe('2026-04-07');
    expect(party.closesOn.citation.citation).toBe('NMSA 1978, § 1-8-26(B)');
    expect(party.whereToFile?.value).toBe(
      'the county clerk of the county in which the candidate resides',
    );
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(party.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 20 },
    ]);
    // A commissioner elected by district: ten signatures in lieu of the fee.
    const commission = trackOf(SANTA_FE_COMMISSION, PRIMARY_2026, 'party_primary');
    expect(commission.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 10 },
    ]);
    // No county office has a primary write-in (1-8-36.1(A)); a district attorney does, on the
    // third Tuesday in March.
    expect(tracksOf(SANTA_FE_SHERIFF, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
    const writeIn = trackOf(MCKINLEY_DISTRICT_ATTORNEY, PRIMARY_2026, 'write_in');
    expect([writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual(['2026-03-17', '17:00']);
    expect(writeIn.closesOn.citation.citation).toBe('NMSA 1978, § 1-8-36.1(C)');
    expect(writeIn.withdrawalDeadline?.value).toBe('2026-04-07');
    expect(writeIn.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-8-44');
    // The general: independent and write-in declarations on the twenty-third day after the
    // primary, with withdrawal 70 days before the general election (§ 1-10-6(D)).
    expect(
      tracksOf(SANTA_FE_SHERIFF, GENERAL_2026).map((t) => [
        t.track,
        t.closesOn.value,
        t.petitionDue?.value,
        t.withdrawalDeadline?.value,
      ]),
    ).toEqual([
      ['independent', '2026-06-25', '2026-06-25', '2026-08-25'],
      ['write_in', '2026-06-25', '2026-06-25', '2026-08-25'],
    ]);
  });

  it('the fee before Laws 2023, ch. 39', () => {
    const party = trackOf(SANTA_FE_SHERIFF, PRIMARY_2020, 'party_primary');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(party.fee?.citation.citation).toContain('1-8-41');
    expect(party.alternatives).toEqual([]);
    // The petition counts the code now prints were not read for 2020: not known yet.
    expect(trackOf(FIRST_DISTRICT_ATTORNEY, PRIMARY_2020, 'party_primary').signatures).toBeNull();
  });

  it('signature percentages evaluate to null', () => {
    const da = trackOf(FIRST_DISTRICT_ATTORNEY, PRIMARY_2026, 'party_primary');
    expect(da.fee?.value).toEqual({ kind: 'none' });
    expect(da.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_governor',
    });
    expect(
      da.signatures === null
        ? 'none'
        : evaluateSignatures(da.signatures.value, { office: office(FIRST_DISTRICT_ATTORNEY, 's') }),
    ).toBeNull();
    const independent = trackOf(SANTA_FE_SHERIFF, GENERAL_2026, 'independent');
    expect(independent.fee?.value).toEqual({ kind: 'none' });
    expect(trackOf(SANTA_FE_SHERIFF, GENERAL_2026, 'write_in').fee?.value).toEqual({
      kind: 'none',
    });
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 2,
      base: 'last_governor',
    });
    expect(
      independent.signatures === null
        ? 'none'
        : evaluateSignatures(independent.signatures.value, {
            office: office(SANTA_FE_SHERIFF, 's'),
          }),
    ).toBeNull();
  });

  it('row offices are elected on the cycle the 2026 proclamation gives', () => {
    // Bernalillo County lists its sheriff and assessor in 2026; its clerk and treasurer were
    // elected in 2024 and are next in 2028.
    expect(electionYears(office(BERNALILLO_SHERIFF, 'sheriff'))).toEqual([2022, 2026, 2030]);
    expect(electionYears(office(BERNALILLO_CLERK, 'clerk'))).toEqual([2020, 2024, 2028, 2032]);
    // Eddy County lists its assessor and clerk; Lincoln County its clerk and treasurer.
    const eddy = (key: string, type: string) =>
      office(
        { ...BERNALILLO_CLERK, templateKey: key, officeTypeId: type, countyGeoid: '35015' },
        key,
      );
    expect(electionYears(eddy('county-clerk', 'county-clerk'))).toEqual([2022, 2026, 2030]);
    expect(electionYears(eddy('sheriff', 'sheriff'))).toEqual([2020, 2024, 2028, 2032]);
    const lincoln = (key: string, type: string) =>
      office(
        { ...BERNALILLO_CLERK, templateKey: key, officeTypeId: type, countyGeoid: '35027' },
        key,
      );
    expect(electionYears(lincoln('county-treasurer', 'county-treasurer'))).toEqual([
      2022, 2026, 2030,
    ]);
    expect(electionYears(lincoln('county-assessor', 'county-assessor'))).toEqual([
      2020, 2024, 2028, 2032,
    ]);
    // An office with no county, or a key of no row office, has no contest.
    expect(electionYears({ ...office(BERNALILLO_SHERIFF, 'none'), countyGeoid: null })).toEqual([]);
    expect(electionYears({ ...office(BERNALILLO_SHERIFF, 'other'), templateKey: 'x' })).toEqual([]);
  });

  it('commissions elect part of their members at every general election', () => {
    expect(electionYears(office(SANTA_FE_COMMISSION, 'commission'))).toEqual([
      2020, 2022, 2024, 2026, 2028, 2030, 2032,
    ]);
  });

  it('district attorneys are elected in 2024 and every four years, McKinley also in 2026', () => {
    expect(electionYears(office(FIRST_DISTRICT_ATTORNEY, 'da'))).toEqual([2020, 2024, 2028, 2032]);
    expect(electionYears(office(MCKINLEY_DISTRICT_ATTORNEY, 'mckinley'))).toEqual([
      2020, 2024, 2026, 2028, 2032,
    ]);
  });

  it('primaries follow the parties each year publishes', () => {
    const parties = (year: number) =>
      rules
        .contests({ office: office(SANTA_FE_COMMISSION, 'p'), year })
        .filter((c) => c.kind === 'primary')
        .map((c) => c.party);
    expect(parties(2020)).toEqual(['democratic', 'libertarian', 'republican']);
    // No publication of 2022 was read: its primaries are not known yet.
    expect(parties(2022)).toEqual([]);
    expect(parties(2024)).toEqual(['democratic', 'libertarian', 'republican']);
    expect(parties(2026)).toEqual(['democratic', 'republican']);
    expect(parties(2028)).toEqual(['democratic', 'republican']);
    const contests = rules.contests({ office: office(SANTA_FE_COMMISSION, 'd'), year: 2026 });
    expect(contests.map((c) => c.date)).toEqual(['2026-06-02', '2026-06-02', '2026-11-03']);
    expect(contests[0]?.dateCitation.citation).toBe('NMSA 1978, § 1-8-11');
    expect(contests[2]?.dateCitation.citation).toBe('N.M. Const. art. XX, § 6');
    expect(() => rules.contests({ office: office(SANTA_FE_COMMISSION, 'e'), year: 2018 })).toThrow(
      RangeError,
    );
  });

  it('certification', () => {
    // County officers: the certificate on the thirty-first day (1-13-13(C)).
    expect(
      rules.certificationDate({ office: office(SANTA_FE_SHERIFF, 'c'), contest: GENERAL_2026 })
        ?.value,
    ).toBe('2026-12-04');
    // A district of several counties: the state canvass on the third Tuesday after (1-13-15(A)).
    const da = rules.certificationDate({
      office: office(FIRST_DISTRICT_ATTORNEY, 'c'),
      contest: GENERAL_2026,
    });
    expect([da?.value, da?.citation.citation]).toEqual(['2026-11-24', 'NMSA 1978, § 1-13-15(A)']);
    expect(
      rules.certificationDate({
        office: office(MCKINLEY_DISTRICT_ATTORNEY, 'c'),
        contest: GENERAL_2026,
      }),
    ).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixtureCase of allCases()) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      })) {
        if (track.closesTime !== null) {
          expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's New Mexico row is computed from statute (2028-02-01).
    for (const fixture of NM_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});
