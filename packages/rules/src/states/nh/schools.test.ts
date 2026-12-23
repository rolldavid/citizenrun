// New Hampshire's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from RSA 40:13, VII, 652:18, 652:20,
// 669:1, 669:19, 669:22 and 671:19.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NH_SCHOOLS_DECLARED_RULES,
  NH_SCHOOLS_FIXTURES,
} from '../../__fixtures__/nh/schools/index.ts';
import {
  CITY_BOARD,
  OYSTER_RIVER_BOARD,
  SCHOOL_BOARD,
} from '../../__fixtures__/nh/schools/offices.ts';
import { FRIDAY, TUESDAY, WEDNESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  LAST_DAY_ROLL,
  NH_SCHOOL_ANNUAL,
  NH_SCHOOL_DECLARATION,
  NH_SCHOOL_LOCAL,
  nhSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('NH', nhSchoolsPart);

const suite: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_SCHOOLS_FIXTURES,
  declaredRules: NH_SCHOOLS_DECLARED_RULES,
  officialHosts: ['www.sos.nh.gov', 'alton.nh.gov', 'gc.nh.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const board = (): OfficeRef => fixtureOffice('NH', SCHOOL_BOARD, 'b');
const oysterRiver = (): OfficeRef => fixtureOffice('NH', OYSTER_RIVER_BOARD, 'o');
const city = (): OfficeRef => fixtureOffice('NH', CITY_BOARD, 'c');

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function election(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

const federal = (year: number): HolidayCalendar => ({
  state: 'NH',
  year,
  holidays: federalHolidays(year),
});

describe('NH school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/nh/schools.yaml is asserted in
  // pipeline/stages/pilots/nh.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(nhSchoolsPart.schedules).toEqual([NH_SCHOOL_ANNUAL, NH_SCHOOL_LOCAL]);
    expect(nhSchoolsPart.trackSets).toEqual([NH_SCHOOL_DECLARATION, NH_SCHOOL_LOCAL]);
    for (const id of [...nhSchoolsPart.schedules, ...nhSchoolsPart.trackSets]) {
      expect(id.startsWith('nh_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NH_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('NH', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    for (const office of [board(), oysterRiver(), city()]) {
      const kinds = tracks(office, election('2026-03-10')).map((t) => t.track);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  it('the March school district election', () => {
    // The second Tuesday in March (RSA 669:1, I; 40:13, VII): 8 March 2022, 14 March 2023,
    // 12 March 2024, 11 March 2025, 10 March 2026, 9 March 2027, 14 March 2028.
    for (const office of [board(), oysterRiver()]) {
      for (const [year, date] of [
        [2022, '2022-03-08'],
        [2023, '2023-03-14'],
        [2024, '2024-03-12'],
        [2025, '2025-03-11'],
        [2026, '2026-03-10'],
        [2027, '2027-03-09'],
        [2028, '2028-03-14'],
      ] as const) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
          [date, 'general', null, false],
        ]);
        expect(weekdayOf(date)).toBe(TUESDAY);
        expect(contests[0]?.dateCitation.citation).toBe('RSA 40:13, VII');
      }
    }
  });

  it('school districts file declarations in their period', () => {
    // 2027: the seventh Wednesday before Tuesday 9 March is 20 January; the period ends on Friday
    // 29 January, before 5 o'clock; no withdrawal after that day (RSA 669:19, 652:20, 669:22).
    const out = tracks(board(), election('2027-03-09'));
    expect(out.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = out;
    expect(track?.opensOn?.value).toBe('2027-01-20');
    expect(track?.closesOn.value).toBe('2027-01-29');
    expect(track?.closesOn.citation.citation).toBe('RSA 669:19');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.citation).toBe('RSA 652:20');
    expect(track?.withdrawalDeadline?.value).toBe('2027-01-29');
    expect(track?.whereToFile?.value).toBe('the school district clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    expect(weekdayOf('2027-01-20')).toBe(WEDNESDAY);
    expect(weekdayOf('2027-01-29')).toBe(FRIDAY);
    // A date that is not the March election has no computed track.
    expect(tracks(board(), election('2027-04-13'))).toEqual([]);
  });

  it('a last day on a state holiday moves to the next business day', () => {
    // RSA 652:18, II, worked on a calendar that names Friday 29 January 2027 a holiday: the
    // period then ends on Monday 1 February.
    const holidays = (year: number): HolidayCalendar => ({
      ...federal(year),
      holidays: [
        ...federalHolidays(year),
        ...(year === 2027
          ? [
              {
                date: '2027-01-29',
                name: 'test holiday',
                citation: LAST_DAY_ROLL,
              },
            ]
          : []),
      ],
    });
    const [track] = nhSchoolsPart.filingTracks(
      { office: board(), contest: election('2027-03-09') },
      holidays,
    );
    expect(track?.closesOn.value).toBe('2027-02-01');
    expect(track?.closesOn.citation.citation).toBe('RSA 652:18, II');
    expect(track?.withdrawalDeadline?.value).toBe('2027-02-01');
    expect(track?.opensOn?.value).toBe('2027-01-20');
  });

  it('a city or interstate board has no computed election', () => {
    // The city charter, special act or articles of agreement set the date (D-330).
    for (let year = 2022; year <= 2030; year += 1) {
      expect(rules.contests({ office: city(), year })).toEqual([]);
    }
    expect(tracks(city(), election('2026-03-10'))).toEqual([]);
    expect(rules.certificationDate({ office: city(), contest: election('2026-03-10') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(nhSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-01-05');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'NH');
      }).not.toThrow();
      expect(template.steps.map((step) => step.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      expect(template.steps.find((step) => step.id === 'file_paperwork')?.note?.ruleCitation).toBe(
        'RSA 669:19',
      );
    }
    for (const track of [...TRACKS.filter((t) => t !== 'nonpartisan'), null]) {
      expect(rules.runPlan('school-board', track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-06-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-01-05')).toBeNull();
  });

  it('an id of another family is refused', () => {
    const office = { ...board(), schedule: 'nh_muni_town' };
    expect(() => nhSchoolsPart.contests({ office, year: 2026 }, federal)).toThrow(RangeError);
    const other = { ...board(), trackSet: 'nh_muni_town' };
    expect(() =>
      nhSchoolsPart.filingTracks({ office: other, contest: election('2026-03-10') }, federal),
    ).toThrow(RangeError);
  });
});
