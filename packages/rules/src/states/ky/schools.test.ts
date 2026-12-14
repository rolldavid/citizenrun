// Kentucky's school and education part alone (D-951): its fixtures through the shared checker, and
// its own cases worked by hand from KRS 160.200, 160.210, 118.315, 118.365, 117.265, 118.215,
// 118.425, 446.030 and 2.110 and 2026 Ky. Acts ch. 154.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KY_SCHOOLS_FIXTURES } from '../../__fixtures__/ky/schools/index.ts';
import { INDEPENDENT_MEMBER } from '../../__fixtures__/ky/schools/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { MONDAY, TUESDAY, WEDNESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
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
  KY_SCHOOL_BOARD,
  KY_SCHOOL_DIVISION,
  KY_SCHOOL_INDEPENDENT,
  KY_SCHOOL_JEFFERSON,
  kySchoolsPart,
} from './schools.ts';

/**
 * The federal list with the one KRS 2.110(1) holiday this family's deadlines can meet: the third
 * day of June, on which the June petition deadline falls in 2036. The register package's state
 * test runs the same declarations with the state's own holidays.
 */
const familyHolidays: StateHolidays = (year) => ({
  state: 'KY',
  year,
  holidays: [
    ...federalHolidays(year),
    {
      date: `${String(year)}-06-03`,
      name: 'Confederate Memorial Day and Jefferson Davis Day',
      citation: {
        citation: 'KRS 2.110(1)',
        sourceUrl: 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=46',
        quote: 'the third day of June (Confederate Memorial Day, and Jefferson Davis Day)',
        validFrom: '1992-07-14',
        validTo: null,
      },
    },
  ],
});
const rules = partRulesForTest('KY', kySchoolsPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_school_board.nonpartisan',
    trackSet: KY_SCHOOL_BOARD,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // The first Monday in June 2036 is June 2, so the deadline is Tuesday June 3, a KRS 2.110(1)
      // holiday; KRS 446.030(1)(a) runs it to the end of the next day that is not one: June 4.
      rollCase: {
        year: 2036,
        field: 'closesOn',
        unrolled: '2036-06-03',
        expected: '2036-06-04',
      },
      reason:
        'The petition deadline is the first Tuesday after the first Monday in June (June 2 to 8); the third of June is the one KRS 2.110 holiday it can meet, first in 2036, and the 2022, 2024 and 2026 calendars show it unmoved.',
    },
  },
  {
    id: 'ky.ky_school_board.write_in',
    trackSet: KY_SCHOOL_BOARD,
    track: 'write_in',
    rolled: {
      published: false,
      // Friday until the 2025 Act, Monday after it: the weekday varies, so every searched year
      // has a case.
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // September 1, 2048 is a Tuesday: the Friday after is September 4 and the Monday after that
      // is September 7, Labor Day; the next business day is Tuesday September 8.
      rollCase: {
        year: 2048,
        field: 'closesOn',
        unrolled: '2048-09-07',
        expected: '2048-09-08',
      },
      reason:
        'The fourth Friday in October and the fourth Monday in August meet no holiday; the presidential-year Monday after the Friday after the first Tuesday in September is Labor Day when September 1 is a Tuesday, first in 2048, and the 2022, 2024 and 2026 calendars show no roll.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KY',
  rules,
  fixtures: KY_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  // Board of education members run on the nonpartisan ballot.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function independent(): OfficeRef {
  return fixtureOffice('KY', INDEPENDENT_MEMBER, 'hand');
}

function withSchedule(schedule: string, templateKey: string): OfficeRef {
  return { ...independent(), schedule, templateKey };
}

const CYCLE_CITATION = {
  citation: 'result of 2024-11-05',
  sourceUrl: 'https://elect.ky.gov/',
  quote: 'certified result',
  validFrom: '2024-11-05',
  validTo: null,
};

function tracks(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: independent(), contest });
}

function trackOf(contest: ContestRef, kind: TrackOut['track']): TrackOut | undefined {
  return tracks(contest).find((t) => t.track === kind);
}

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2028: ContestRef = { date: '2028-11-07', kind: 'general', party: null };

describe('KY school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is checked by pipeline/stages/pilots/ky.schools.test.ts.
    const ids = [...kySchoolsPart.schedules, ...kySchoolsPart.trackSets];
    for (const id of ids) {
      expect(id.startsWith('ky_school_'), id).toBe(true);
    }
    expect(ids).toEqual([
      'ky_school_division',
      'ky_school_independent',
      'ky_school_jefferson',
      'ky_school_board',
    ]);
  });

  it('one track of each kind', () => {
    for (const fixture of KY_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('KY', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('board members are elected at the November election of even years', () => {
    // KRS 160.200(1): November 3, 2026 and November 7, 2028; no election in an odd year.
    expect(
      rules
        .contests({ office: independent(), year: 2026 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([['2026-11-03', 'general', null, false]]);
    expect(rules.contests({ office: independent(), year: 2027 })).toEqual([]);
    expect(years(independent(), 2025, 2032)).toEqual([2026, 2028, 2030, 2032]);
  });

  it('a county division seat is elected only in the years its results anchor', () => {
    // Which divisions are elected in which even year is each district's own (D-923): none without
    // a cycle; with a result of 2024 and a four-year term, 2028 and 2032.
    const division = withSchedule(KY_SCHOOL_DIVISION, 'county-board-of-education');
    expect(years(division, 2024, 2034)).toEqual([]);
    const anchored: OfficeRef = {
      ...division,
      derivedCycle: { first: 2024, every: 4, citation: CYCLE_CITATION },
    };
    expect(years(anchored, 2025, 2034)).toEqual([2028, 2032]);
    expect(rules.contests({ office: anchored, year: 2028 })[0]?.dateCitation).toEqual(
      CYCLE_CITATION,
    );
  });

  it('the large school district elects all five divisions in 2026, then on two cycles', () => {
    // 2026 Ky. Acts ch. 154, sec. 17: Divisions One to Three for four years (2030, 2034);
    // Divisions Four and Five first for two years (2028), then four (2032).
    // The years come from the template key (D-894); a key the table does not hold has none.
    const division = (n: number): OfficeRef =>
      withSchedule(
        KY_SCHOOL_JEFFERSON,
        `jefferson-county-board-of-education-division-${String(n)}`,
      );
    for (const n of [1, 2, 3]) {
      expect(years(division(n), 2024, 2036), String(n)).toEqual([2026, 2030, 2034]);
    }
    for (const n of [4, 5]) {
      expect(years(division(n), 2024, 2036), String(n)).toEqual([2026, 2028, 2032, 2036]);
    }
    expect(years(division(6), 2024, 2036)).toEqual([]);
    expect(rules.contests({ office: division(1), year: 2026 })[0]?.dateCitation.quote).toMatch(
      /^All five elected members/,
    );
    expect(rules.contests({ office: division(4), year: 2028 })[0]?.dateCitation.quote).toMatch(
      /two year term/,
    );
  });

  it('school board candidates file by their own deadline', () => {
    // The 2026 fixture: petitions by 4 p.m. on Tuesday June 2, 2026.
    const nonpartisan = tracks(GENERAL_2026).filter((t) => t.track === 'nonpartisan');
    expect(nonpartisan).toHaveLength(1);
    expect(nonpartisan[0]?.closesOn.value).toBe('2026-06-02');
    expect(nonpartisan[0]?.closesTime?.value).toBe('16:00');
    expect(nonpartisan[0]?.whereToFile?.value).toBe('the county clerk');
  });

  it('the 2028 window, worked by hand', () => {
    // The first Monday in November 2027 is November 1, so filing and signing open on Wednesday
    // November 3; the first Monday in June 2028 is June 5, so petitions close on Tuesday June 6.
    // 2028 is a presidential year: the first Tuesday in September is September 5, the Friday after
    // is September 8 and the Monday after that is September 11 (KRS 118.215(1)(c)).
    const petition = trackOf(GENERAL_2028, 'nonpartisan');
    expect(petition?.opensOn?.value).toBe('2027-11-03');
    expect(weekdayOf('2027-11-03')).toBe(WEDNESDAY);
    expect(petition?.petitionOpens?.value).toBe('2027-11-03');
    expect(petition?.closesOn.value).toBe('2028-06-06');
    expect(weekdayOf('2028-06-06')).toBe(TUESDAY);
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 2 });
    expect(petition?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    const writeIn = trackOf(GENERAL_2028, 'write_in');
    expect(writeIn?.closesOn.value).toBe('2028-09-11');
    expect(weekdayOf('2028-09-11')).toBe(MONDAY);
    expect(writeIn?.closesOn.citation.citation).toBe('KRS 117.265(2); KRS 118.215(1)(c)');
    expect(writeIn?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
  });

  it('the write-in declaration is due by the fourth Monday in August outside presidential years', () => {
    // August 2030's Mondays are the 5th, 12th, 19th and 26th.
    const writeIn = trackOf({ date: '2030-11-05', kind: 'general', party: null }, 'write_in');
    expect(writeIn?.closesOn.value).toBe('2030-08-26');
    expect(writeIn?.closesOn.citation.citation).toBe('KRS 117.265(2); KRS 118.215(1)(b)');
  });

  it('a June 3 deadline runs to the next business day', () => {
    // 2036: the first Monday in June is June 2; Tuesday June 3 is a KRS 2.110(1) holiday.
    const petition = trackOf({ date: '2036-11-04', kind: 'general', party: null }, 'nonpartisan');
    expect(petition?.closesOn.value).toBe('2036-06-04');
    expect(petition?.closesOn.citation.citation).toBe('KRS 446.030(1)(a)');
  });

  it('a presidential-year write-in day on Labor Day runs to the next business day', () => {
    const writeIn = trackOf({ date: '2048-11-03', kind: 'general', party: null }, 'write_in');
    expect(writeIn?.closesOn.value).toBe('2048-09-08');
    expect(writeIn?.closesOn.citation.citation).toBe('KRS 446.030(1)(a)');
  });

  it('no certification date in the county of the city of the first class', () => {
    // KRS 118.425(3) sets December 30 there for candidates voted for by the county's electors; a
    // division or an independent district's member is not plainly one of them.
    const anchorage: OfficeRef = { ...independent(), countyGeoid: '21111' };
    expect(rules.certificationDate({ office: anchorage, contest: GENERAL_2026 })).toBeNull();
    const division = withSchedule(
      KY_SCHOOL_JEFFERSON,
      'jefferson-county-board-of-education-division-1',
    );
    expect(rules.certificationDate({ office: division, contest: GENERAL_2026 })).toBeNull();
  });

  it('fees are given only from the fee schedule read', () => {
    // KRS 64.012 as in force from July 15, 2026: none before.
    expect(trackOf(GENERAL_2026, 'nonpartisan')?.fee?.value).toEqual({
      kind: 'fixed',
      cents: 2000,
    });
    expect(
      trackOf({ date: '2024-11-05', kind: 'general', party: null }, 'nonpartisan')?.fee,
    ).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of KY_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracks(fixtureCase.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value, fixtureCase.id).toBe('16:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/4 p\.m\./);
          }
        }
      }
    }
  });

  it('results are certified by the second Monday after the election', () => {
    // November 3, 2026: the first Monday after is November 9, the second November 16.
    expect(rules.certificationDate({ office: independent(), contest: GENERAL_2026 })?.value).toBe(
      '2026-11-16',
    );
    expect(
      rules.certificationDate({
        office: independent(),
        contest: { date: '2024-11-05', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(kySchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const track of ['nonpartisan', 'write_in'] as const) {
      const template = rules.runPlan('school-board', track, '2027-11-03');
      expect(template, track).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'KY');
      }).not.toThrow();
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'closes_on'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(template.steps[2]?.note?.ruleCitation).toBe('KRS 118.365(2)');
    }
    expect(rules.runPlan('school-board', 'party_primary', '2027-11-03')).toBeNull();
    expect(rules.runPlan('university-regent', 'nonpartisan', '2027-11-03')).toBeNull();
  });

  it('the composed part answers only its own ids', () => {
    expect(rules.schedules).toEqual([
      KY_SCHOOL_DIVISION,
      KY_SCHOOL_INDEPENDENT,
      KY_SCHOOL_JEFFERSON,
    ]);
    expect(rules.trackSets).toEqual([KY_SCHOOL_BOARD]);
  });
});
