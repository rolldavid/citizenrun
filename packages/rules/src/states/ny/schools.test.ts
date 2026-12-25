// New York's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from Educ. Law §§ 2002, 2018, 2601-a,
// 2608 and Gen. Constr. Law § 25-a.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NY_SCHOOLS_FIXTURES } from '../../__fixtures__/ny/schools/index.ts';
import { CITY_BOARD, UNION_FREE_BOARD } from '../../__fixtures__/ny/schools/offices.ts';
import { federalHolidays, MONDAY, SUNDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  annualElection,
  NY_SCHOOL_ANNUAL,
  NY_SCHOOL_BOARD_PETITION,
  NY_SCHOOL_CITY_PETITION,
  NY_SCHOOL_COMMON,
  NY_SCHOOL_LARGE_CITY,
  NY_SCHOOL_RENSSELAER,
  nySchoolsPart,
} from './schools.ts';

/**
 * The federal list, which `federalHolidays` gives from 2021; the year before the first fixture is
 * given no holiday, since a 2020 holiday cannot be the date of a 2021 field.
 */
function federalFrom2021(year: number) {
  return { state: 'NY', year, holidays: year < 2021 ? [] : federalHolidays(year) };
}

const rules = partRulesForTest('NY', nySchoolsPart, federalFrom2021);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_school_board_petition.nonpartisan',
    trackSet: NY_SCHOOL_BOARD_PETITION,
    track: 'nonpartisan',
    // The thirtieth day before the third Tuesday of May is always a Sunday: April 19, 2026 is
    // moved to Monday, April 20, 2026, as the district's notice publishes it.
    rolled: {
      caseId: 'ny-2026-annual-wynantskill-nonpartisan',
      field: 'closesOn',
      unrolled: '2026-04-19',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ny.ny_school_city_petition.nonpartisan',
    trackSet: NY_SCHOOL_CITY_PETITION,
    track: 'nonpartisan',
    // Until July 1, 2027 the twentieth day before the third Tuesday of May is a Wednesday (April
    // 25 to May 1); from July 1, 2027 § 2608(1) sets the thirtieth day, always a Sunday, which
    // § 25-a moves to the Monday. No published notice yet shows that move.
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026],
      rollCase: {
        year: 2029,
        field: 'closesOn',
        unrolled: '2029-04-15',
        expected: '2029-04-16',
      },
      reason:
        'From July 1, 2027 the last day is the thirtieth day before the third Tuesday of May, a Sunday in every year; the Hudson City School District notices of 2024 to 2026 predate it.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NY',
  rules,
  fixtures: NY_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['wynantskillufsd.org', 'hudsoncsd.org'],
  // Every fixtured board is elected on a nonpartisan ballot (Educ. Law §§ 2018, 2608).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const board = fixtureOffice('NY', UNION_FREE_BOARD, 'hand');
const cityBoard = fixtureOffice('NY', CITY_BOARD, 'hand');

function office(schedule: string, trackSet: string): OfficeRef {
  return { ...board, templateKey: 'hand', schedule, trackSet };
}

function tracksFor(on: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: on, contest });
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('NY school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/ny/schools.yaml is asserted in
  // pipeline/stages/pilots/ny.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(nySchoolsPart.schedules).toEqual([NY_SCHOOL_ANNUAL, NY_SCHOOL_LARGE_CITY]);
    expect(nySchoolsPart.trackSets).toEqual([
      NY_SCHOOL_BOARD_PETITION,
      NY_SCHOOL_CITY_PETITION,
      NY_SCHOOL_RENSSELAER,
      NY_SCHOOL_COMMON,
      NY_SCHOOL_LARGE_CITY,
    ]);
    for (const id of [...nySchoolsPart.schedules, ...nySchoolsPart.trackSets]) {
      expect(id.startsWith('ny_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NY_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const on = fixtureOffice('NY', fixtureCase.office, fixtureCase.id);
        const kinds = tracksFor(on, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('the annual election is the third Tuesday of May, every year', () => {
    // 2027: May 1 is a Saturday, so the third Tuesday is May 18; 2028: May 2 is the first
    // Tuesday, the third is May 16.
    expect(annualElection(2027)).toBe('2027-05-18');
    expect(annualElection(2028)).toBe('2028-05-16');
    for (const year of [2027, 2028, 2029]) {
      const contests = rules.contests({ office: board, year });
      expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
        ['general', null, false],
      ]);
      expect(weekdayOf(contests[0]?.date ?? '')).toBe(TUESDAY);
      expect(contests[0]?.dateCitation.citation).toBe('N.Y. Educ. Law § 2002(1)');
    }
    expect(rules.contests({ office: cityBoard, year: 2027 })[0]?.dateCitation.citation).toBe(
      'N.Y. Educ. Law § 2601-a(2)',
    );
  });

  it('a union free board petition is due on the thirtieth day, moved off the Sunday', () => {
    // 2027: thirty days before May 18 is Sunday, April 18; the petition is due Monday, April 19,
    // at five p.m., with the clerk of the district.
    expect(weekdayOf('2027-04-18')).toBe(SUNDAY);
    const [petition] = tracksFor(board, general('2027-05-18'));
    expect([
      petition?.track,
      petition?.opensOn?.value ?? null,
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.closesTime?.value,
      petition?.whereToFile?.value,
      petition?.signatures,
      petition?.fee?.value,
    ]).toEqual([
      'nonpartisan',
      null,
      '2027-04-19',
      '2027-04-19',
      '17:00',
      'the clerk of the school district',
      null,
      { kind: 'none' },
    ]);
    expect(petition?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(petition?.closesOn.citation.citation).toBe('N.Y. Gen. Constr. Law § 25-a(1)');
  });

  it('a city board petition moves from the twentieth to the thirtieth day on July 1, 2027', () => {
    // 2027: twenty days before May 18 is Wednesday, April 28. 2028: thirty days before May 16 is
    // Sunday, April 16, moved to Monday, April 17.
    const [before] = tracksFor(cityBoard, general('2027-05-18'));
    expect(weekdayOf('2027-04-28')).toBe(WEDNESDAY);
    expect([before?.closesOn.value, before?.closesOn.citation.citation]).toEqual([
      '2027-04-28',
      'N.Y. Educ. Law § 2608(1)',
    ]);
    expect(before?.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
    expect(before?.whereToFile?.value).toBe('the clerk of the board of education');
    const [after] = tracksFor(cityBoard, general('2028-05-16'));
    expect(weekdayOf('2028-04-16')).toBe(SUNDAY);
    expect(weekdayOf('2028-04-17')).toBe(MONDAY);
    expect([after?.closesOn.value, after?.petitionDue?.value]).toEqual([
      '2028-04-17',
      '2028-04-17',
    ]);
    expect(after?.closesOn.citation.citation).toBe('N.Y. Gen. Constr. Law § 25-a(1)');
    expect(after?.closesTime?.citation.citation).toBe(
      'N.Y. Educ. Law § 2608(1) (effective July 1, 2027)',
    );
  });

  it('Rensselaer, common districts and the large cities get no track', () => {
    for (const trackSet of [NY_SCHOOL_RENSSELAER, NY_SCHOOL_COMMON]) {
      expect(tracksFor(office(NY_SCHOOL_ANNUAL, trackSet), general('2027-05-18'))).toEqual([]);
    }
    // D-923: no source read gives the large cities' election years.
    const largeCity = office(NY_SCHOOL_LARGE_CITY, NY_SCHOOL_LARGE_CITY);
    for (const year of [2025, 2026, 2027, 2028, 2029]) {
      expect(rules.contests({ office: largeCity, year }), String(year)).toEqual([]);
    }
    expect(tracksFor(largeCity, general('2027-11-02'))).toEqual([]);
    // A contest that is not the annual election has no track.
    expect(tracksFor(board, general('2027-11-02'))).toEqual([]);
  });

  it('certification is not known', () => {
    expect(rules.certificationDate({ office: board, contest: general('2026-05-19') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(nySchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2027-01-15');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'NY');
      }).not.toThrow();
    }
    expect(rules.runPlan('school-board', 'party_primary', '2027-01-15')).toBeNull();
    expect(rules.runPlan('school-board', null, '2027-01-15')).toBeNull();
    expect(rules.runPlan('city-council', 'nonpartisan', '2027-01-15')).toBeNull();
  });

  it('run plan for a school board candidate', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-03-01');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    assertRunPlanTemplate(template, 'NY');
    expect(template.steps.map((step) => [step.id, step.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });
});
