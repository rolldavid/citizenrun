import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  PA_COUNTIES_FIXTURES,
  PA_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/pa/counties/index.ts';
import {
  BERKS_COMMISSIONERS,
  BERKS_SHERIFF,
  PA_COUNTY_OFFICES,
  PHILADELPHIA_DISTRICT_ATTORNEY,
} from '../../__fixtures__/pa/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/pa/counties/offices.ts';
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
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  PA_COUNTY_ELECTION_BOARD,
  PA_COUNTY_MUNICIPAL,
  PA_COUNTY_PARTISAN,
  PA_COUNTY_RUN_PLAN_TYPES,
  countyClass,
  paCountiesPart,
} from './counties.ts';

/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
 * are the statewide family's. The federal list starts in 2021, and the never-roll proof of the 2021
 * petition window also reads the calendar of 2020, so before 2021 a test-only calendar stands in:
 * the federal list of the year 28 later, moved back 28 years (as Mississippi's state test does).
 */
const federalBack: StateHolidays = (year) => {
  if (year >= 2021) {
    return { state: 'PA', year, holidays: federalHolidays(year) };
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE).map((h) => ({
    ...h,
    date: shift(h.date),
  }));
  return { state: 'PA', year, holidays };
};
const rules = partRulesForTest('PA', paCountiesPart, federalBack);

const STATE_ONLY: ReadonlySet<string> = new Set(PA_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = PA_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The petition Tuesdays of a municipal primary (the third Tuesday of May, May 15 to 21) are the
// thirteenth and tenth Tuesdays before it: February 12 to 18 and March 5 to 11 (sec. 908, 913(d)).
// No legal holiday of 44 P.S. § 11 or of the federal list falls on a Tuesday in either range, so
// 1 Pa.C.S. § 1908 never moves them.
const NEVER_ROLLS =
  'The petition window runs from the thirteenth Tuesday (February 12 to 18) to the tenth Tuesday (March 5 to 11) before the third Tuesday of May; no legal holiday falls on a Tuesday in either range, so 1 Pa.C.S. § 1908 never moves the dates.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'pa.pa_county_partisan.party_primary',
    trackSet: PA_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
  {
    // August 1, 2021 was a Sunday; the 2021 calendar publishes Monday, August 2.
    id: 'pa.pa_county_partisan.independent',
    trackSet: PA_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'pa-2021-municipal-philadelphia-district-attorney-independent',
      field: 'closesOn',
      unrolled: '2021-08-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'PA',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['pa.gov'],
  partisanOfficeTypes: [...new Set(PA_COUNTY_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('PA', fixture, id);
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

const PRIMARY_2029: ContestRef = { date: '2029-05-15', kind: 'primary', party: 'democratic' };
const ELECTION_2029: ContestRef = { date: '2029-11-06', kind: 'general', party: null };

describe('Pennsylvania counties family rules', () => {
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
    expect(paCountiesPart.family).toBe('counties');
    const ids = [...paCountiesPart.schedules, ...paCountiesPart.trackSets];
    expect(ids).toEqual([PA_COUNTY_MUNICIPAL, PA_COUNTY_PARTISAN, PA_COUNTY_ELECTION_BOARD]);
    // Each is named by an entry of data/templates/pa/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/pa.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('pa_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of PA_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(kinds, fixtureCase.id).toHaveLength(1);
      }
    }
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of PA_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2025-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'PA');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('county-commission', 'write_in', '2025-01-15')).toBeNull();
    expect(rules.runPlan('county-commission', null, '2025-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2025-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2025-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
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
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('25 P.S. § 2868 (Election Code sec. 908)');
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.quote).toContain(
      'shall be nominated at the Municipal primary',
    );
    assertRunPlanTemplate(template, 'PA');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2025-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a sheriff');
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
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '25 P.S. § 2913(b) (Election Code sec. 953(b))',
    );
    assertRunPlanTemplate(template, 'PA');
  });

  it('county officers are elected at the odd-year municipal elections', () => {
    const commissioners = office(BERKS_COMMISSIONERS, 'years');
    // Worked by hand from secs. 604 and 602: the third Tuesday of May 2029 is May 15, and the
    // Tuesday after the first Monday of November 2029 is November 6.
    expect(refs(rules.contests({ office: commissioners, year: 2029 }))).toEqual([
      { date: '2029-05-15', kind: 'primary', party: 'democratic' },
      { date: '2029-05-15', kind: 'primary', party: 'republican' },
      { date: '2029-11-06', kind: 'general', party: null },
    ]);
    for (const year of [2024, 2026, 2028, 2030]) {
      expect(rules.contests({ office: commissioners, year }), String(year)).toEqual([]);
    }
  });

  it('an entry with cited years is answered by its key when the office carries no group', () => {
    // Stage 4 passes an at-large office with no stagger group of its own; the commissioners' and
    // the auditors' entries carry the 1955 cycle, so the part answers each municipal year and the
    // entry's group picks the years. An office whose entry has no cited years still gets none.
    for (const key of [
      'county-commissioners',
      'sixth-seventh-class-auditors-a',
      'sixth-seventh-class-auditors-b',
      'eighth-class-auditors',
    ]) {
      const atLarge = {
        ...office(BERKS_COMMISSIONERS, 'at-large'),
        templateKey: key,
        staggerGroup: null,
      };
      expect(refs(rules.contests({ office: atLarge, year: 2027 })), key).toEqual([
        { date: '2027-05-18', kind: 'primary', party: 'democratic' },
        { date: '2027-05-18', kind: 'primary', party: 'republican' },
        { date: '2027-11-02', kind: 'general', party: null },
      ]);
    }
    const sheriff = { ...office(BERKS_SHERIFF, 'at-large'), staggerGroup: null };
    expect(rules.contests({ office: sheriff, year: 2027 })).toEqual([]);
  });

  it('an office with no stagger group is elected only on its result-derived cycle', () => {
    const sheriff = office(BERKS_SHERIFF, 'derived');
    // No cited cycle and no derived one: no contest in any year (D-923).
    for (const year of [2025, 2027, 2029]) {
      expect(rules.contests({ office: sheriff, year }), String(year)).toEqual([]);
    }
    const anchor = {
      citation: 'Berks County certified result, 2025 municipal election',
      sourceUrl: 'https://example.test/result',
      quote: 'result',
      validFrom: '2025-11-04',
      validTo: null,
    };
    const derived = { ...sheriff, derivedCycle: { first: 2025, every: 4, citation: anchor } };
    expect(rules.contests({ office: derived, year: 2027 })).toEqual([]);
    expect(refs(rules.contests({ office: derived, year: 2029 })).map((c) => c.date)).toEqual([
      '2029-05-15',
      '2029-05-15',
      '2029-11-06',
    ]);
  });

  it('the petition window runs from the thirteenth to the tenth Tuesday before the primary', () => {
    const track = trackOf(BERKS_COMMISSIONERS, PRIMARY_2029, 'party_primary');
    // May 15, 2029 less 91 and 70 days: Tuesday February 13 and Tuesday March 6; withdrawal on the
    // fifteenth day after, Wednesday March 21.
    expect([track.petitionOpens?.value, track.opensOn?.value]).toEqual([
      '2029-02-13',
      '2029-02-13',
    ]);
    expect([track.petitionDue?.value, track.closesOn.value]).toEqual(['2029-03-06', '2029-03-06']);
    expect(track.closesOn.citation.citation).toBe('25 P.S. § 2873(d) (Election Code sec. 913(d))');
    expect(track.closesTime).toBeNull();
    expect(track.withdrawalDeadline?.value).toBe('2029-03-21');
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track.whereToFile?.value).toBe('the county board of elections');
  });

  it('signatures follow the county class', () => {
    const signaturesIn = (countyGeoid: string) =>
      trackOf({ ...BERKS_COMMISSIONERS, countyGeoid }, PRIMARY_2029, 'party_primary').signatures;
    expect(signaturesIn('42011')?.value).toEqual({ kind: 'fixed', count: 250 }); // Berks, third class
    expect(signaturesIn('42013')?.value).toEqual({ kind: 'fixed', count: 100 }); // Blair, fifth
    expect(signaturesIn('42023')?.value).toEqual({ kind: 'fixed', count: 100 }); // Cameron, eighth
    expect(signaturesIn('42017')?.value).toEqual({ kind: 'fixed', count: 250 }); // Bucks, second class A
    expect(signaturesIn('42003')?.citation.citation).toBe(
      '25 P.S. § 2872.1(16) (Election Code sec. 912.1(16))',
    );
    const philadelphia = trackOf(PHILADELPHIA_DISTRICT_ATTORNEY, PRIMARY_2029, 'party_primary');
    expect(philadelphia.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(signaturesIn('42999')).toBeNull();
    expect(countyClass('42011')?.value).toBe('3');
    expect(countyClass('42999')).toBeNull();
  });

  it('nomination papers open the tenth Wednesday before the primary and close on August 1', () => {
    const track = trackOf(BERKS_COMMISSIONERS, ELECTION_2029, 'independent');
    // May 15, 2029 less 69 days: Wednesday March 7. August 1, 2029 is a Wednesday.
    expect([track.opensOn?.value, track.closesOn.value, track.withdrawalDeadline?.value]).toEqual([
      '2029-03-07',
      '2029-08-01',
      '2029-08-08',
    ]);
    expect(track.withdrawalDeadline?.citation.citation).toBe(
      '25 P.S. § 2938(b) (Election Code sec. 978(b))',
    );
    expect(track.closesOn.citation.sourceUrl).toContain('2025-municipal-election-calendar.pdf');
    expect(track.signatures).toBeNull();
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    // August 1, 2037 is a Saturday: 1 Pa.C.S. § 1908 moves it to Monday August 3; withdrawal is Monday August 10.
    const moved = trackOf(
      BERKS_COMMISSIONERS,
      { date: '2037-11-03', kind: 'general', party: null },
      'independent',
    );
    expect(moved.closesOn.value).toBe('2037-08-03');
    expect(moved.closesOn.citation.citation).toBe('1 Pa.C.S. § 1908');
    expect(moved.withdrawalDeadline?.value).toBe('2037-08-10');
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    // 1971 Act 113 sec. 10.1: the commissioners fix every county officer's salary.
    expect(paCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(BERKS_SHERIFF, 'pay'), year: 2025 })).toBeNull();
  });

  it('district election boards carry no filing fee and 10 or 5 signatures under Election Code secs. 912.1(33)-(34) and 913(b.2)', () => {
    const judge: FixtureOffice = {
      ...BERKS_COMMISSIONERS,
      templateKey: 'judge-of-elections',
      officeTypeId: 'county-clerk',
      trackSet: PA_COUNTY_ELECTION_BOARD,
    };
    const inspector: FixtureOffice = {
      ...judge,
      templateKey: 'inspector-of-elections',
    };
    const judgePrimary = trackOf(judge, PRIMARY_2029, 'party_primary');
    expect(judgePrimary.fee?.value).toEqual({ kind: 'none' });
    expect(judgePrimary.fee?.citation.citation).toBe(
      '25 P.S. § 2873(b.2) (Election Code sec. 913(b.2))',
    );
    expect(judgePrimary.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(judgePrimary.signatures?.citation.citation).toBe(
      '25 P.S. § 2872.1(33) (Election Code sec. 912.1(33))',
    );
    const inspectorPrimary = trackOf(inspector, PRIMARY_2029, 'party_primary');
    expect(inspectorPrimary.fee?.value).toEqual({ kind: 'none' });
    expect(inspectorPrimary.signatures?.value).toEqual({ kind: 'fixed', count: 5 });
    expect(inspectorPrimary.signatures?.citation.citation).toBe(
      '25 P.S. § 2872.1(34) (Election Code sec. 912.1(34))',
    );
    const judgeInd = trackOf(judge, ELECTION_2029, 'independent');
    expect(judgeInd.fee?.value).toEqual({ kind: 'none' });
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(BERKS_COMMISSIONERS, 'other'), schedule: 'pa_other' };
    expect(() =>
      paCountiesPart.contests({ office: other, year: 2025 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      rules.contests({ office: office(BERKS_COMMISSIONERS, 'early'), year: 2019 }),
    ).toThrow(RangeError);
    expect(
      rules.certificationDate({
        office: office(BERKS_COMMISSIONERS, 'cert'),
        contest: ELECTION_2029,
      }),
    ).not.toBeNull();
  });
});
