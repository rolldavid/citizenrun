// Missouri's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 115.121 and 115.127.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { APRIL_2026 } from '../../__fixtures__/mo/special-districts/2026-april.fixtures.ts';
import { MO_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/mo/special-districts/index.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from '../../__fixtures__/mo/special-districts/offices.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type {
  NotYetRolled,
  RuleDeclaration,
  StateSuiteInput,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MO_DISTRICT_AMBULANCE,
  MO_DISTRICT_APRIL,
  MO_DISTRICT_HOSPITAL,
  MO_DISTRICT_NONPARTISAN,
  MO_DISTRICT_YEARS_UNSTATED,
  MO_KC_MAIN_STREET_RAIL_TDD,
  aprilElectionDay,
  moSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('MO', moSpecialDistrictsPart);

/**
 * 115.127.5's closing Tuesday moves only past a holiday, and only under the 2026 text. The
 * Secretary of State's calendars of 2022 to 2027 close on a Tuesday each year. In 2030 the
 * election is Tuesday 2 April (Monday 1 April is the first Monday), so the thirteenth Tuesday
 * before it is 1 January 2030, New Year's Day, and the closing day is Wednesday 2 January.
 */
const CLOSING_ROLL: NotYetRolled = {
  published: false,
  fields: [{ field: 'closesOn', weekday: TUESDAY }],
  direction: 'next_business_day',
  searchedYears: [2022, 2023, 2024, 2025, 2026, 2027],
  rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
  reason:
    '115.127.5 closes filing on the fourteenth Tuesday before the April election (2021 text) and the thirteenth (2026 text), moving it to the next day that is not a holiday; the published calendars of 2022 to 2027 all close on a Tuesday, and the first holiday on the thirteenth Tuesday is New Year’s Day 2030',
};

function declaration(trackSet: string): RuleDeclaration {
  return { id: `mo.${trackSet}.nonpartisan`, trackSet, track: 'nonpartisan', rolled: CLOSING_ROLL };
}

const declaredRules: readonly RuleDeclaration[] = [
  declaration(MO_DISTRICT_NONPARTISAN),
  declaration(MO_DISTRICT_HOSPITAL),
  declaration(MO_DISTRICT_AMBULANCE),
];

const suite: StateSuiteInput = {
  state: 'MO',
  rules,
  fixtures: MO_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mo.gov', 'revisor.mo.gov'],
  // Every board of the family is elected on a nonpartisan ballot (115.124, 233.040).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const WATER: OfficeRef = fixtureOffice('MO', WATER_SUPPLY_DIRECTORS, 'hand');
const HOSPITAL: OfficeRef = fixtureOffice('MO', HOSPITAL_DIRECTORS, 'hand');
const AMBULANCE: OfficeRef = fixtureOffice('MO', AMBULANCE_DIRECTORS, 'hand');
const ROAD: OfficeRef = fixtureOffice('MO', ROAD_COMMISSIONERS, 'hand');

function april(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('MO special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...moSpecialDistrictsPart.schedules, ...moSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      MO_DISTRICT_APRIL,
      MO_DISTRICT_YEARS_UNSTATED,
      MO_DISTRICT_NONPARTISAN,
      MO_DISTRICT_HOSPITAL,
      MO_DISTRICT_AMBULANCE,
    ]);
    for (const id of ids) {
      expect(id.startsWith('mo_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MO_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('MO', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('boards are elected at the April election of each year', () => {
    // 115.121.3: the first Tuesday after the first Monday in April. 2028: Monday 3 April, so
    // Tuesday 4 April; 2030: Monday 1 April, so Tuesday 2 April.
    expect(rules.contests({ office: ROAD, year: 2028 })).toMatchObject([
      { date: '2028-04-04', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(aprilElectionDay(2030)).toBe('2030-04-02');
    expect(rules.contests({ office: WATER, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-04-03',
    ]);
    expect(rules.contests({ office: HOSPITAL, year: 2028 })[0]?.dateCitation.citation).toBe(
      'RSMo 115.121.3',
    );
  });

  it('a board with no stated term has no contest', () => {
    const nursingHome: OfficeRef = {
      ...ROAD,
      templateKey: 'nursing-home-district-directors',
      schedule: MO_DISTRICT_YEARS_UNSTATED,
      termYears: null,
    };
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: nursingHome, year })).toEqual([]);
    }
  });

  it('the April window counts Tuesdays', () => {
    // 2026 (the 2021 text): the seventeenth Tuesday before 7 April 2026 is 9 December 2025 and
    // the fourteenth is 30 December 2025, closing at 5:00 p.m.
    const [track2026] = rules.filingTracks({ office: WATER, contest: april('2026-04-07') });
    expect(track2026?.opensOn?.value).toBe('2025-12-09');
    expect(track2026?.closesOn.value).toBe('2025-12-30');
    expect(track2026?.closesTime?.value).toBe('17:00');
    expect(track2026?.withdrawalDeadline?.value).toBe('2026-02-10');
    expect(track2026?.withdrawalDeadline?.citation.citation).toBe('RSMo 115.127.6');
    expect(track2026?.closesOn.citation.quote).toContain('the fourteenth Tuesday prior');
    // 2027 (the 2026 text): the sixteenth Tuesday before 6 April 2027 is 15 December 2026 and
    // the thirteenth is 5 January 2027.
    const [track2027] = rules.filingTracks({ office: WATER, contest: april('2027-04-06') });
    expect(track2027?.opensOn?.value).toBe('2026-12-15');
    expect(track2027?.closesOn.value).toBe('2027-01-05');
    expect(track2027?.withdrawalDeadline?.value).toBe('2027-02-09');
    expect(track2027?.closesOn.citation.quote).toContain('the thirteenth Tuesday prior');
    expect(track2027?.closesTime?.value).toBe('17:00');
  });

  it('the closing day moves past New Year’s Day', () => {
    // 2030: the thirteenth Tuesday before Tuesday 2 April is Tuesday 1 January, a holiday, so
    // filing closes at 5:00 p.m. on Wednesday 2 January (115.127.5, 2026 text).
    expect(weekdayOf('2030-01-01')).toBe(TUESDAY);
    const [track] = rules.filingTracks({ office: ROAD, contest: april('2030-04-02') });
    expect(track?.closesOn.value).toBe('2030-01-02');
    expect(weekdayOf('2030-01-02')).toBe(WEDNESDAY);
    expect(track?.opensOn?.value).toBe('2029-12-11');
    // 2029: the thirteenth Tuesday before 3 April is 2 January, no holiday.
    const [track2029] = rules.filingTracks({ office: ROAD, contest: april('2029-04-03') });
    expect(track2029?.closesOn.value).toBe('2029-01-02');
  });

  it('each board files where its statute says', () => {
    const contest = april('2026-04-07');
    expect(rules.filingTracks({ office: WATER, contest })[0]?.whereToFile?.value).toBe(
      'the special district or election authority conducting the election',
    );
    const hospital = rules.filingTracks({ office: HOSPITAL, contest })[0]?.whereToFile;
    expect(hospital?.value).toBe('the secretary of the board of directors of the district');
    expect(hospital?.citation.citation).toBe('RSMo 206.090.2');
    const ambulance2026 = rules.filingTracks({ office: AMBULANCE, contest })[0]?.whereToFile;
    expect(ambulance2026?.citation.citation).toBe('RSMo 190.050.3');
    const ambulance2027 = rules.filingTracks({ office: AMBULANCE, contest: april('2027-04-06') })[0]
      ?.whereToFile;
    expect(ambulance2027?.citation.citation).toBe('RSMo 190.050.2');
    expect(ambulance2027?.value).toContain('county clerk');
  });

  it('fire protection district boards carry the $100 statutory filing fee and district headquarters filing location', () => {
    const fireBoard: OfficeRef = {
      ...WATER,
      templateKey: 'fire-protection-district-board',
      officeTypeId: 'fire-district-board',
      termYears: 6,
    };
    const [track2027] = rules.filingTracks({ office: fireBoard, contest: april('2027-04-06') });
    expect(track2027?.opensOn?.value).toBe('2026-12-15');
    expect(track2027?.closesOn.value).toBe('2027-01-05');
    expect(track2027?.closesTime?.value).toBe('17:00');
    expect(track2027?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track2027?.fee?.citation.citation).toBe('RSMo 321.130, 321.210, 115.357.1(2)');
    expect(track2027?.fee?.citation.sourceUrl).toBe(
      'https://revisor.mo.gov/main/OneSection.aspx?section=321.210',
    );
    expect(track2027?.fee?.citation.quote).toContain(
      'paying a filing fee equal to the amount of a candidate for county office as set forth under section 115.357',
    );
    expect(track2027?.whereToFile?.value).toContain('headquarters of the fire protection district');
    expect(track2027?.whereToFile?.citation.citation).toBe('RSMo 321.130, 321.210');
  });

  it('Kansas City Main Street Rail TDD opens Dec 15, closes Jan 5 at 5 p.m., carries the $5 statutory fee, and files at KCEB', () => {
    const railBoard: OfficeRef = {
      ...WATER,
      jurisdictionKey: MO_KC_MAIN_STREET_RAIL_TDD,
      templateKey: 'kansas-city-main-street-rail-tdd-directors',
      officeTypeId: 'special-district-other',
      termYears: 3,
    };
    expect(rules.contests({ office: railBoard, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-06',
    ]);
    const [track2027] = rules.filingTracks({ office: railBoard, contest: april('2027-04-06') });
    expect(track2027?.opensOn?.value).toBe('2026-12-15');
    expect(track2027?.closesOn.value).toBe('2027-01-05');
    expect(track2027?.closesTime?.value).toBe('17:00');
    expect(track2027?.fee?.value).toEqual({ kind: 'fixed', cents: 500 });
    expect(track2027?.fee?.citation.citation).toBe('RSMo 238.220');
    expect(track2027?.whereToFile?.value).toContain('Kansas City Board of Election Commissioners');
    expect(track2027?.whereToFile?.value).toContain('December 31');
    expect(track2027?.whereToFile?.citation.sourceUrl).toBe(
      'https://kceb.org/tdd-candidate-filing/',
    );
  });

  it('no track for a contest that is not the April election', () => {
    expect(
      rules.filingTracks({
        office: WATER,
        contest: { date: '2026-08-04', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: WATER, contest: april('2026-11-03') })).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2026-01-05', '2026-12-01']) {
      for (const officeTypeId of moSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'MO');
            }).not.toThrow();
            expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
              ['check_eligibility', null],
              ['choose_ballot_line', null],
              ['collect_signatures', 'petition_due'],
              ['prepare_declaration', 'closes_on'],
              ['pay_filing_fee', 'closes_on'],
              ['file_paperwork', 'closes_on'],
              ['confirm_on_ballot', null],
            ]);
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    const before = rules.runPlan('water-district-board', 'nonpartisan', '2026-01-05');
    const after = rules.runPlan('water-district-board', 'nonpartisan', '2026-12-01');
    expect(before?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'the fourteenth Tuesday prior',
    );
    expect(after?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'the thirteenth Tuesday prior',
    );
    const firePlan = rules.runPlan('fire-district-board', 'nonpartisan', '2026-12-01');
    expect(firePlan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'RSMo 321.130, 321.210, 115.357.1(2)',
    );
    expect(rules.runPlan('library-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('water-district-board', 'nonpartisan', '2021-08-27')).toBeNull();
  });

  it('the 2026 calendar row holds the April window', () => {
    expect(APRIL_2026).toContain('December 9, 2025 December 30, 2025');
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(MO_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
