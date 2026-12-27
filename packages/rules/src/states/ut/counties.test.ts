import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { UT_COUNTIES_DECLARED_RULES } from '../../__fixtures__/ut/counties/declarations.ts';
import {
  UT_COUNTIES_FIXTURES,
  UT_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ut/counties/index.ts';
import { PIUTE_COUNTY_CLERK, PIUTE_OFFICES } from '../../__fixtures__/ut/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ut/counties/offices.ts';
import type { StateHolidays } from '../../compose.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type {
  Citation,
  ContestRef,
  OfficeRef,
  RulesFixture,
  StateRules,
  TrackKind,
} from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { UT_COUNTY_PARTISAN, UT_COUNTY_RUN_PLAN_TYPES, utCountiesPart } from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's, and the state test runs the cases left out here with them.
const rules = partRulesForTest('UT', utCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(UT_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = UT_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));
const stateOnlyFixtures: readonly RulesFixture[] = UT_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => STATE_ONLY.has(fixtureCase.id)),
})).filter((fixture) => fixture.cases.length > 0);

/**
 * A test calendar standing in for Utah's list on the left-out cases' dates only: no holiday before
 * the federal list starts (none falls on March 13 to 19 or August 30 and 31, 2020), the federal
 * list from 2021, and the two Mondays the published calendars name as Utah's Juneteenth holiday,
 * which the federal list lacks. The state test runs the same cases on the statewide family's list.
 */
const TEST_HOLIDAY: Citation = {
  citation: 'Test calendar',
  sourceUrl: 'https://example.test/ut/holidays',
  quote: 'The Monday Utah observed Juneteenth on.',
  validFrom: '2020-01-01',
  validTo: null,
};
const UTAH_JUNETEENTH_MONDAYS = ['2024-06-17', '2026-06-15'];
const withUtahMondays: StateHolidays = (year) => ({
  state: 'UT',
  year,
  holidays: [
    ...(year >= 2021 ? federalHolidays(year) : []),
    ...UTAH_JUNETEENTH_MONDAYS.filter((date) => date.startsWith(`${String(year)}-`)).map(
      (date) => ({ date, name: 'Juneteenth', citation: TEST_HOLIDAY }),
    ),
  ],
});
const utahLike = partRulesForTest('UT', utCountiesPart, withUtahMondays);

const suite: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures,
  declaredRules: UT_COUNTIES_DECLARED_RULES,
  officialHosts: ['vote.utah.gov', 'le.utah.gov'],
  partisanOfficeTypes: [...new Set(PIUTE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, templateKey?: string): OfficeRef {
  const ref = fixtureOffice('UT', fixture, id);
  return templateKey === undefined ? ref : { ...ref, templateKey };
}

function trackOf(contest: ContestRef, kind: TrackKind, on: StateRules = rules) {
  const found = on
    .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'tracks'), contest })
    .find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Utah counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      // Each office type's unaffiliated cases are among the left-out ones (2024 and 2026), so the
      // filer check reads every case, on the test calendar below.
      expect(
        checkPartyAndIndependent({ ...suite, rules: utahLike, fixtures: UT_COUNTIES_FIXTURES }),
      ).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it("the unaffiliated and write-in years are the state test's", () => {
    // Without the left-out cases the federal list keeps one unaffiliated year (2022) and two
    // write-in years (2024, 2026), and the unaffiliated roll case is the state test's. The party
    // rule is whole here; the state test declares the same three rules over every case.
    const problems = checkThreeYearsAndRoll(suite);
    expect([...new Set(problems.map((p) => p.where))].sort()).toEqual([
      'ut.ut_county_partisan.independent',
      'ut.ut_county_partisan.write_in',
    ]);
  });

  it('the left-out cases match on Utah-like holidays and not on the federal list', () => {
    const ids = UT_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases.map((c) => c.id));
    for (const id of UT_COUNTIES_STATE_TEST_CASES) {
      expect(ids, id).toContain(id);
    }
    expect(stateOnlyFixtures.flatMap((fixture) => fixture.cases)).toHaveLength(STATE_ONLY.size);
    expect(
      checkMatchesCalendar({ ...suite, rules: utahLike, fixtures: stateOnlyFixtures }),
    ).toEqual([]);
    // On the federal list alone the 2024 deadline would stop at Monday June 17, Utah's Juneteenth,
    // and the 2026 one at Monday June 15.
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(trackOf(general2024, 'independent').closesOn.value).toBe('2024-06-17');
    expect(trackOf(GENERAL_2026, 'independent').closesOn.value).toBe('2026-06-15');
  });

  it('ids carry the family prefix', () => {
    // The pipeline's ut.counties test checks that the fragment names each id.
    expect(utCountiesPart.family).toBe('counties');
    expect(utCountiesPart.schedules).toEqual([UT_COUNTY_PARTISAN]);
    expect(utCountiesPart.trackSets).toEqual([UT_COUNTY_PARTISAN]);
    for (const id of [...utCountiesPart.schedules, ...utCountiesPart.trackSets]) {
      expect(id.startsWith('ut_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of UT_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = utahLike
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(utCountiesPart.runPlanOfficeTypes).toEqual(UT_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of UT_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'UT');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-06-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-06-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-05-05')).toBeNull();
  });

  it('run plan for a qualified-party filer', () => {
    const template = rules.runPlan('county-clerk', 'party_primary', '2026-06-01');
    expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = template?.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(signatures?.ruleCitation).toBe('Utah Code 20A-9-406(3)');
    expect(signatures?.quote).toContain('Section 20A-9-407, Section 20A-9-408, or both');
  });

  it('run plan for an unaffiliated filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-06-01');
    expect(template?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Utah Code 20A-9-502(5)(a)',
    );
  });

  it('the declaration period follows each version of 20A-9-201.5', () => {
    const party2022 = trackOf(
      { date: '2022-06-28', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2022.opensOn?.value, party2022.closesOn.value]).toEqual([
      '2022-02-28',
      '2022-03-04',
    ]);
    expect(party2022.closesOn.citation.sourceUrl).toContain('SB0170');
    const party2024 = trackOf(
      { date: '2024-06-25', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2024.opensOn?.value, party2024.closesOn.value]).toEqual([
      '2024-01-02',
      '2024-01-08',
    ]);
    expect(party2024.closesOn.citation.sourceUrl).toContain('HB0069');
    const party2026 = trackOf(PRIMARY_2026, 'party_primary');
    expect([party2026.opensOn?.value, party2026.closesOn.value]).toEqual([
      '2026-01-02',
      '2026-01-08',
    ]);
    expect(party2026.closesOn.citation.citation).toBe('Utah Code 20A-9-201.5(1)(b)');
    expect(party2026.closesTime?.value).toBe('17:00');
  });

  it('business days are counted past the New Year holiday', () => {
    // January 1, 2030 is a Tuesday and a holiday: the period opens Wednesday the 2nd and its fifth
    // business day is Tuesday the 8th (the weekend of the 5th and 6th is not counted).
    const primary2030: ContestRef = { date: '2030-06-25', kind: 'primary', party: 'republican' };
    const party = trackOf(primary2030, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2030-01-02', '2030-01-08']);
    expect(party.closesOn.citation.quote).toContain('fifth business day');
  });

  it('the signature path rides on the party track', () => {
    const party = trackOf(PRIMARY_2026, 'party_primary');
    expect(party.petitionOpens?.value).toBe('2026-01-02');
    expect(party.petitionOpens?.citation.citation).toBe('Utah Code 20A-9-408(3)(a)');
    expect(party.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 3 });
    expect(party.signatures?.citation.citation).toBe('Utah Code 20A-9-408(8)(b)(vi)');
    // The deadline is set by each party's county convention (20A-9-408(12)): not computed.
    expect(party.petitionDue).toBeNull();
    const kinds = rules
      .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'one'), contest: PRIMARY_2026 })
      .map((t) => t.track);
    expect(kinds).toEqual(['party_primary']);
  });

  it('unaffiliated candidates file their own way', () => {
    const unaffiliated = trackOf(GENERAL_2026, 'independent', utahLike);
    expect([
      unaffiliated.opensOn?.value,
      unaffiliated.closesOn.value,
      unaffiliated.petitionDue?.value,
    ]).toEqual(['2026-01-02', '2026-06-16', '2026-06-16']);
    // June 15, 2026 was Utah's Juneteenth holiday: 20A-1-104(4) extends the deadline.
    expect(unaffiliated.closesOn.citation.citation).toBe('Utah Code 20A-1-104(4)');
    expect(unaffiliated.closesTime?.citation.citation).toBe('Utah Code 20A-9-502(5)(a)');
    // June 15, 2028 is a Thursday: the section's own day.
    const general2028: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    const on = trackOf(general2028, 'independent');
    expect(on.closesOn.value).toBe('2028-06-15');
    expect(on.closesOn.citation.citation).toBe('Utah Code 20A-9-502(5)(a)');
  });

  it('the earlier unaffiliated and write-in versions', () => {
    // 2024: June 15 a Saturday and June 17 Juneteenth; September 1 a Sunday and the 2nd Labor Day.
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    const u2024 = trackOf(general2024, 'independent', utahLike);
    expect([u2024.opensOn?.value, u2024.closesOn.value]).toEqual(['2024-01-02', '2024-06-18']);
    expect(u2024.closesOn.citation.citation).toBe('Utah Code 20A-1-104(3)(b)(iv)');
    expect(u2024.opensOn?.citation.sourceUrl).toContain('C20A-9-S502_2024022820240501');
    const w2024 = trackOf(general2024, 'write_in');
    expect([w2024.closesOn.value, w2024.closesTime?.value]).toEqual(['2024-09-03', '17:00']);
    expect(w2024.closesTime?.citation.sourceUrl).toContain('C20A-9-S601_2024050120240501');
    // 2022: the declaration period (S.B. 170). The write-in day, September 4, was a Sunday and
    // September 5 Labor Day, so the 2019 text gives the 6th (the 2022 manual printed the 5th).
    const general2022: ContestRef = { date: '2022-11-08', kind: 'general', party: null };
    const u2022 = trackOf(general2022, 'independent');
    expect([u2022.opensOn?.value, u2022.closesOn.value]).toEqual(['2022-02-28', '2022-03-04']);
    const w2022 = trackOf(general2022, 'write_in');
    expect(w2022.closesOn.value).toBe('2022-09-06');
    expect(w2022.closesOn.citation.citation).toBe('Utah Code 20A-1-104(3)(b)(iv)');
    // 2020: the second Friday to the third Thursday of March, at the close of office hours; the
    // write-in day, August 30, a Sunday, moved to Monday the 31st.
    const general2020: ContestRef = { date: '2020-11-03', kind: 'general', party: null };
    const u2020 = trackOf(general2020, 'independent', utahLike);
    expect([u2020.opensOn?.value, u2020.closesOn.value, u2020.closesTime]).toEqual([
      '2020-03-13',
      '2020-03-19',
      null,
    ]);
    const w2020 = trackOf(general2020, 'write_in', utahLike);
    expect(w2020.closesOn.value).toBe('2020-08-31');
    expect(w2020.closesOn.citation.citation).toBe('Utah Code 20A-1-104(3)(b)(iv)');
    // 2026: the last business day at least 65 days before (August 30 a Sunday).
    const w2026 = trackOf(GENERAL_2026, 'write_in');
    expect(w2026.closesOn.value).toBe('2026-08-28');
    expect(w2026.closesOn.citation.validFrom).toBe('2025-05-07');
    expect(w2026.signatures?.value).toEqual({ kind: 'none' });
    // No primary of 2020 is served: its declaration period was not read.
    const primary2020: ContestRef = { date: '2020-06-30', kind: 'primary', party: 'republican' };
    expect(() =>
      utahLike.filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'p20'), contest: primary2020 }),
    ).toThrow(RangeError);
    const general2018: ContestRef = { date: '2018-11-06', kind: 'general', party: null };
    expect(() =>
      utahLike.filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'g18'), contest: general2018 }),
    ).toThrow(RangeError);
  });

  it('contests are the even-year primaries and general', () => {
    const clerk = office(PIUTE_COUNTY_CLERK, 'contests');
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    const contests = rules.contests({ office: clerk, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-23', 'primary', 'constitution'],
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'forward'],
      ['2026-06-23', 'primary', 'green'],
      ['2026-06-23', 'primary', 'independent_american'],
      ['2026-06-23', 'primary', 'libertarian'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contests.at(-1)?.dateCitation.citation).toBe('Utah Code 20A-1-201(1)');
    expect(contests[0]?.dateCitation.citation).toBe('Utah Code 20A-1-201.5(1)');
    // An office whose years no source gives has none (D-923).
    for (const key of ['county-executive', 'county-legislative-body']) {
      expect(rules.contests({ office: office(PIUTE_COUNTY_CLERK, key, key), year: 2026 })).toEqual(
        [],
      );
    }
    // Optional-plan county board seats vote on their individual 4- or 6-year cycles.
    const seatYears = (key: string) =>
      [2022, 2024, 2026, 2028, 2030, 2032, 2034].filter(
        (year) => rules.contests({ office: office(PIUTE_COUNTY_CLERK, key, key), year }).length > 0,
      );
    // Cache County Logan Seat 2 held a 2-year vacancy race in 2026 and returns to 2028.
    expect(seatYears('cache-council-logan-2')).toEqual([2024, 2028, 2032]);
    expect(seatYears('cache-council-logan-3')).toEqual([2022, 2026, 2030, 2034]);
    // Salt Lake County at-large seats serve 6-year terms: B in 2028, C in 2030, A in 2032.
    expect(seatYears('salt-lake-council-at-large-b')).toEqual([2022, 2028, 2034]);
    expect(seatYears('salt-lake-council-at-large-c')).toEqual([2024, 2030]);
    expect(seatYears('salt-lake-council-at-large-a')).toEqual([2026, 2032]);
    expect(seatYears('salt-lake-council-district-1')).toEqual([2022, 2026, 2030, 2034]);
    expect(seatYears('salt-lake-council-district-2')).toEqual([2024, 2028, 2032]);
    expect(seatYears('tooele-council-district-1')).toEqual([2024, 2028, 2032]);
    expect(seatYears('tooele-council-district-5')).toEqual([2022, 2026, 2030, 2034]);
    expect(seatYears('summit-council-district-4')).toEqual([2022, 2026, 2030, 2034]);
    expect(seatYears('wasatch-council-seat-a')).toEqual([2022, 2026, 2030, 2034]);
    expect(seatYears('wasatch-council-seat-g')).toEqual([2024, 2028, 2032]);
    expect(seatYears('grand-commission-district-3')).toEqual([2024, 2028, 2032]);
    expect(seatYears('morgan-commission-at-large-b')).toEqual([2022, 2026, 2030, 2034]);
    expect(() => rules.contests({ office: clerk, year: 2021 })).toThrow(RangeError);
    const other = { ...clerk, schedule: 'ut_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the canvass is due 14 days after the election', () => {
    const clerk = office(PIUTE_COUNTY_CLERK, 'cert');
    // The 2026 manual: "July 7, 2026 Final Primary Election results are certified by the county
    // clerks" and "November 17, 2026 Final General Election results are certified".
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.value).toBe(
      '2026-07-07',
    );
    const general = rules.certificationDate({ office: clerk, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-17');
    expect(general?.citation.citation).toBe('Utah Code 20A-4-301(1)(b)');
    const before: ContestRef = { date: '2024-06-25', kind: 'primary', party: 'republican' };
    expect(rules.certificationDate({ office: clerk, contest: before })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of UT_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});

it('binds the current county clerk definition only to the next full regular filing cycles', () => {
  const primary: ContestRef = { date: '2028-06-27', kind: 'primary', party: 'democratic' };
  const general: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
  for (const t of [
    trackOf(primary, 'party_primary'),
    trackOf(general, 'independent'),
    trackOf(general, 'write_in'),
  ]) {
    expect(t.whereToFile).toMatchObject({
      value: 'the county clerk',
      citation: { citation: 'Utah Code 20A-9-101(6)(c)', validFrom: '2026-05-06' },
    });
  }
  expect(trackOf(PRIMARY_2026, 'party_primary').whereToFile).toMatchObject({
    value: 'the county clerk',
    citation: { citation: 'Utah Code 20A-9-101(6)(c)', validFrom: '2026-05-06' },
  });
  const candidate = office(PIUTE_COUNTY_CLERK, 'tracks');
  for (const other of [
    { ...candidate, officeTypeId: 'district-attorney' },
    { ...candidate, jurisdictionKind: 'city' as const },
  ])
    expect(rules.filingTracks({ office: other, contest: primary })[0]?.whereToFile).toBeNull();
});
