import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  TN_COUNTIES_FIXTURES,
  TN_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/tn/counties/index.ts';
import {
  GREENE_COMMISSION,
  GREENE_MAYOR,
  GREENE_OFFICES,
} from '../../__fixtures__/tn/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/tn/counties/offices.ts';
import { federalHolidays } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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
  TN_COUNTY_COMMISSION,
  TN_COUNTY_PARTISAN,
  TN_COUNTY_RUN_PLAN_TYPES,
  tnCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('TN', tnCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(TN_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = TN_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// Both deadlines are a Thursday or a Tuesday in a fixed week of the month, and 2-5-101(g)(2) would
// move either back to the previous business day; no legal holiday of 15-1-101 (nor of the federal
// list this test runs on) can fall on those days, so neither has ever moved.
const NEVER_ROLLS =
  'The qualifying deadline is the third Thursday in February (February 15 to 21) before a May county primary, or the second Thursday in December (December 8 to 14) before a March one; no legal holiday falls on a Thursday in either range, so 2-5-101(g)(2) never moves it.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tn.tn_county_partisan.party_primary',
    trackSet: TN_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS },
  },
  {
    id: 'tn.tn_county_partisan.independent',
    trackSet: TN_COUNTY_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'TN',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['jeffersoncountytn.gov', 'greenecountytngov.com'],
  // With the district attorney general, whom the courts fragment writes on the judicial district and
  // who files on the county primary like a county officer.
  partisanOfficeTypes: [
    ...new Set(GREENE_OFFICES.map((office) => office.officeTypeId)),
    'district-attorney',
  ],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('TN', fixture, id);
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

describe('Tennessee counties family rules', () => {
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
    expect(tnCountiesPart.family).toBe('counties');
    const ids = [...tnCountiesPart.schedules, ...tnCountiesPart.trackSets];
    expect(ids).toEqual([TN_COUNTY_PARTISAN, TN_COUNTY_COMMISSION, TN_COUNTY_PARTISAN]);
    // Each id is named by an entry of data/templates/tn/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/tn.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('tn_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of TN_COUNTIES_FIXTURES) {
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
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of TN_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'TN');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('county-executive', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('county-executive', null, '2026-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-executive', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county mayor');
    }
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('Tenn. Code Ann. 2-5-101(a)(1)');
    expect(signatures?.note?.quote).toContain(
      'Candidates shall qualify by filing all nominating petitions',
    );
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Tenn. Code Ann. 2-13-203(a)(1)',
    );
    assertRunPlanTemplate(template, 'TN');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-executive', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county mayor');
    }
    expect(template.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('closes_on');
    assertRunPlanTemplate(template, 'TN');
  });

  it('the qualifying deadline is at noon with 25 signatures and no fee', () => {
    const primary: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'republican' };
    const track = trackOf(GREENE_MAYOR, primary, 'party_primary');
    expect(track.closesOn.value).toBe('2026-02-19');
    expect(track.closesOn.citation.citation).toBe('Tenn. Code Ann. 2-5-101(a)(3)');
    expect(track.closesTime?.value).toBe('12:00');
    expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(track.signatures?.citation.citation).toBe('Tenn. Code Ann. 2-5-101(b)(1)');
    expect(track.fee?.value).toEqual({ kind: 'none' });
    expect(track.withdrawalDeadline?.value).toBe('2026-02-26');
    expect(track.withdrawalDeadline?.citation.citation).toBe('Tenn. Code Ann. 2-5-204(b)(1)');
  });

  it('the write-in certificate is due by noon fifty days before the August election', () => {
    // 2-7-133, worked by hand: 50 days before Thursday 6 August 2026 is Wednesday 17 June 2026, and
    // before Thursday 1 August 2024 Wednesday 12 June 2024.
    const cases: readonly [string, string, string][] = [
      ['2026-08-06', '2026-06-17', '2026-08-01'],
      ['2024-08-01', '2024-06-12', '2024-07-27'],
    ];
    for (const [august, due, withdraw] of cases) {
      const writeIn = trackOf(
        GREENE_MAYOR,
        { date: august, kind: 'general', party: null },
        'write_in',
      );
      expect(writeIn.closesOn.value).toBe(due);
      expect(writeIn.closesTime?.value).toBe('12:00');
      expect(writeIn.closesOn.citation.citation).toBe('Tenn. Code Ann. 2-7-133');
      expect([
        writeIn.fee?.value,
        writeIn.signatures?.value,
        writeIn.whereToFile?.value,
        writeIn.withdrawalDeadline?.value,
      ]).toEqual([{ kind: 'none' }, { kind: 'none' }, 'the county election commission', withdraw]);
    }
    // The county legislative body's August election takes it too.
    expect(
      trackOf(GREENE_COMMISSION, { date: '2026-08-06', kind: 'general', party: null }, 'write_in')
        .closesOn.value,
    ).toBe('2026-06-17');
    // Not for the county primary: its write-in deadline is not given.
    const primary = rules
      .filingTracks({
        office: office(GREENE_MAYOR, 'primary'),
        contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
      })
      .map((t) => t.track);
    expect(primary).toEqual(['party_primary']);
  });

  it('county primaries move with the presidential year', () => {
    const mayor = office(GREENE_MAYOR, 'years');
    expect(refs(rules.contests({ office: mayor, year: 2024 }))).toEqual([
      { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      { date: '2024-03-05', kind: 'primary', party: 'republican' },
      { date: '2024-08-01', kind: 'general', party: null },
    ]);
    expect(refs(rules.contests({ office: mayor, year: 2026 }))).toEqual([
      { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      { date: '2026-05-05', kind: 'primary', party: 'republican' },
      { date: '2026-08-06', kind: 'general', party: null },
    ]);
    // Worked by hand from 2-13-203(e)(3), 2-13-205 and art. VII, sec. 5: the first Tuesday in
    // March 2028 is March 7 and the first Thursday in August 2028 is August 3; the second Thursday
    // in December 2027 is December 9.
    const contests2028 = rules.contests({ office: mayor, year: 2028 });
    expect(refs(contests2028).map((c) => c.date)).toEqual([
      '2028-03-07',
      '2028-03-07',
      '2028-08-03',
    ]);
    const march = trackOf(
      GREENE_MAYOR,
      { date: '2028-03-07', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(march.closesOn.value).toBe('2027-12-09');
    expect(march.petitionOpens?.value).toBe('2027-10-10');
    expect(march.petitionOpens?.citation.citation).toBe('Tenn. Code Ann. 2-5-102(b)(5)');
    expect(march.whereToFile?.value).toBe('the county election commission');
    expect(march.whereToFile?.citation.citation).toBe('Tenn. Code Ann. 2-5-104(a)');
    expect(march.petitionDue?.value).toBe('2027-12-09');
    expect(march.petitionDue?.citation.quote).toContain(
      'including any duplicate nominating petitions',
    );
    const general: ContestRef = { date: '2028-08-03', kind: 'general', party: null };
    const ind = trackOf(GREENE_MAYOR, general, 'independent');
    expect(ind.petitionDue?.value).toBe('2027-12-09');
    expect(ind.petitionOpens?.value).toBe('2027-10-10');
    expect(ind.whereToFile?.value).toBe('the county election commission');
    const writeIn = trackOf(GREENE_MAYOR, general, 'write_in');
    expect(writeIn.petitionDue).toBeNull();
    expect(writeIn.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn.whereToFile?.value).toBe('the county election commission');
    expect(writeIn.withdrawalDeadline?.value).toBe('2028-07-29');
    expect(writeIn.withdrawalDeadline?.citation.citation).toBe('Tenn. Code Ann. 2-7-133(i)(1)');
    expect(rules.contests({ office: mayor, year: 2027 })).toEqual([]);
  });

  it('the county legislative body is elected every fourth year from 1978', () => {
    // 5-5-102(e)(2): 1978 and every four years, so 2022, 2026 and 2030 and none between.
    const commission = office(GREENE_COMMISSION, 'commission');
    const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
      (year) => rules.contests({ office: commission, year }).length > 0,
    );
    expect(years).toEqual([2022, 2026, 2030]);
    const august = rules.contests({ office: commission, year: 2030 }).at(-1);
    expect(august?.date).toBe('2030-08-01');
    expect(august?.dateCitation.citation).toBe('Tenn. Code Ann. 5-5-102(e)(2)');
  });

  it('a deadline on a holiday moves back to the previous business day', () => {
    // No calendar has shown it; a calendar with 19 February 2026 as a holiday proves the code path
    // of 2-5-101(g)(2) (worked by hand: Wednesday 18 February).
    const holidays = (year: number): HolidayCalendar => ({
      state: 'TN',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2026
          ? [
              {
                date: '2026-02-19',
                name: 'Test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://example.test/',
                  quote: 'test',
                  validFrom: '2026-01-01',
                  validTo: null,
                },
              },
            ]
          : []),
      ],
    });
    const moved = tnCountiesPart.filingTracks(
      {
        office: office(GREENE_MAYOR, 'moved'),
        contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
      },
      holidays,
    );
    expect(moved.map((t) => [t.track, t.closesOn.value, t.closesOn.citation.citation])).toEqual([
      ['party_primary', '2026-02-18', 'Tenn. Code Ann. 2-5-101(g)(2)'],
    ]);
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    // 8-24-102 sets a minimum the county legislative body may exceed, so no amount is the pay.
    expect(tnCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(GREENE_MAYOR, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(GREENE_MAYOR, 'other'), schedule: 'tn_other' };
    expect(() =>
      tnCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(GREENE_MAYOR, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(GREENE_MAYOR, 'cert'),
        contest: { date: '2026-08-06', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
