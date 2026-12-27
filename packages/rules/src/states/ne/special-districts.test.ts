// Nebraska's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 32-401, 32-403, 32-606, 32-615,
// 39-1606 and 25-2221.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NE_SPECIAL_DISTRICTS_FIXTURES,
  NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/ne/special-districts/index.ts';
import {
  HOSPITAL_DISTRICT_DIRECTOR,
  METROPOLITAN_UTILITIES_DIRECTOR,
} from '../../__fixtures__/ne/special-districts/offices.ts';
import { FRIDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NE_DISTRICT_ANNUAL_MEETING,
  NE_DISTRICT_NONPARTISAN,
  NE_DISTRICT_NO_PAPERS,
  NE_DISTRICT_PARENT_ELECTION,
  NE_DISTRICT_ROAD_IMPROVEMENT,
  NE_DISTRICT_ROAD_TRUSTEE,
  NE_DISTRICT_SID,
  NE_DISTRICT_SID_TRUSTEE,
  neSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('NE', neSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ne.ne_district_nonpartisan.incumbent',
    trackSet: NE_DISTRICT_NONPARTISAN,
    track: 'incumbent',
    rolled: {
      caseId: 'ne-2026-primary-hospitalDistrictDirectors',
      field: 'closesOn',
      unrolled: '2026-02-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_district_nonpartisan.nonpartisan',
    trackSet: NE_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ne-2026-primary-hospitalDistrictDirectors',
      field: 'closesOn',
      unrolled: '2026-03-01',
      direction: 'next_business_day',
    },
  },
  {
    // On the federal list only: 25-2221's Arbor Day, the last Friday in April, can be the second
    // Friday before the May primary (2022), so the state test declares the 2022 roll instead.
    id: 'ne.ne_district_nonpartisan.write_in',
    trackSet: NE_DISTRICT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in affidavit is due the second Friday before a Tuesday election (32-615(1)): April 29 to May 5 before the primary and October 23 to 29 before the general, Fridays no federal holiday reaches',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures: NE_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  // Every board of this family is elected on the nonpartisan ballot, or at a meeting.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: typeof HOSPITAL_DISTRICT_DIRECTOR, id: string): OfficeRef {
  return fixtureOffice('NE', fixture, id);
}

function tracksOf(of: OfficeRef, contest: ContestRef): [TrackKind, string | null, string][] {
  return rules
    .filingTracks({ office: of, contest })
    .map((t: TrackOut) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]);
}

const HOSPITAL = office(HOSPITAL_DISTRICT_DIRECTOR, 'hand');
const MUD = office(METROPOLITAN_UTILITIES_DIRECTOR, 'hand');

describe('NE special-district rules', () => {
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
    const ids = [...neSpecialDistrictsPart.schedules, ...neSpecialDistrictsPart.trackSets];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(id.startsWith('ne_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of [
      ...NE_SPECIAL_DISTRICTS_FIXTURES,
      ...NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('NE', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('incumbents and others have separate deadlines, rolled in 2026', () => {
    // 15 February 2026 was a Sunday and 16 February Washington's Birthday; 1 March was a Sunday.
    const tracks = rules.filingTracks({
      office: HOSPITAL,
      contest: { date: '2026-05-12', kind: 'general', party: null },
    });
    expect(tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['nonpartisan', '2026-01-05', '2026-03-02'],
      ['write_in', '2026-01-05', '2026-05-01'],
    ]);
    expect(tracks[0]?.closesOn.citation.quote).toContain('between January 5 and February 15');
    expect(tracks[1]?.closesOn.citation.quote).toContain('between January 5 and March 1');
    expect(rules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-02-16');
  });

  it('no roll in 2024', () => {
    expect(tracksOf(MUD, { date: '2024-05-14', kind: 'primary', party: null })).toEqual([
      ['incumbent', '2024-01-05', '2024-02-15'],
      ['nonpartisan', '2024-01-05', '2024-03-01'],
      ['write_in', '2024-01-05', '2024-05-03'],
    ]);
  });

  it('a hospital district is elected at the statewide primary', () => {
    // 32-401(3) and 32-550: the district's general election is the statewide primary of each
    // even-numbered year, the first Tuesday after the second Monday in May.
    expect(rules.contests({ office: HOSPITAL, year: 2028 })).toMatchObject([
      { date: '2028-05-09', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: HOSPITAL, year: 2027 })).toEqual([]);
  });

  it('the utilities district nominates in May and elects in November', () => {
    // 2030: the second Monday in May is the 13th, so the primary is Tuesday 14 May; the first
    // Monday in November is the 4th, so the general is Tuesday 5 November.
    expect(
      rules.contests({ office: MUD, year: 2030 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2030-05-14', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    // Candidates nominated in May file nothing more for November but the write-in affidavit, due
    // the second Friday before the general: 25 October 2030.
    const general = rules.filingTracks({
      office: MUD,
      contest: { date: '2030-11-05', kind: 'general', party: null },
    });
    expect(general.map((t) => [t.track, t.closesOn.value])).toEqual([['write_in', '2030-10-25']]);
    expect(weekdayOf('2030-10-25')).toBe(FRIDAY);
  });

  it('the filing officer and fee follow the office', () => {
    const contest: ContestRef = { date: '2026-05-12', kind: 'primary', party: null };
    const [mud] = rules.filingTracks({ office: MUD, contest });
    expect(mud?.whereToFile?.value).toBe('the Secretary of State');
    expect(mud?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    const [hospital] = rules.filingTracks({
      office: HOSPITAL,
      contest: { ...contest, kind: 'general' },
    });
    expect(hospital?.whereToFile?.value).toBe('the election commissioner or county clerk');
    expect(hospital?.fee?.value).toEqual({ kind: 'none' });
    expect(hospital?.closesTime?.value).toBe('17:00');
    expect(hospital?.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
    expect(mud?.closesTime?.value).toBe('17:00');
  });

  it('a fire protection district and a city airport authority have no contest and file nothing', () => {
    for (const [schedule, officeTypeId] of [
      [NE_DISTRICT_ANNUAL_MEETING, 'fire-district-board'],
      [NE_DISTRICT_PARENT_ELECTION, 'special-district-other'],
    ] as const) {
      const of: OfficeRef = {
        ...HOSPITAL,
        schedule,
        officeTypeId,
        trackSet: NE_DISTRICT_NO_PAPERS,
      };
      for (const year of [2026, 2027, 2028]) {
        expect(rules.contests({ office: of, year }), `${schedule} ${String(year)}`).toEqual([]);
      }
      expect(
        rules.filingTracks({
          office: of,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    }
  });

  it('road improvement trustees file forty-five days before the September election', () => {
    const road: OfficeRef = {
      ...HOSPITAL,
      templateKey: 'road-improvement-trustees',
      officeTypeId: 'special-district-other',
      schedule: NE_DISTRICT_ROAD_IMPROVEMENT,
      trackSet: NE_DISTRICT_ROAD_TRUSTEE,
      termYears: 6,
    };
    // 39-1606(2): the first Tuesday after the second Monday in September of odd-numbered years.
    // 2027: the second Monday is 13 September, the election Tuesday 14 September; forty-five days
    // before it is Saturday 31 July, which 25-2221 moves to Monday 2 August.
    expect(rules.contests({ office: road, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
      ['2027-09-14', 'general'],
    ]);
    expect(rules.contests({ office: road, year: 2028 })).toEqual([]);
    const [trustee] = rules.filingTracks({
      office: road,
      contest: { date: '2027-09-14', kind: 'general', party: null },
    });
    expect([trustee?.track, trustee?.closesOn.value, trustee?.fee?.value]).toEqual([
      'nonpartisan',
      '2027-08-02',
      { kind: 'fixed', cents: 500 },
    ]);
  });

  it('sanitary and improvement trustees have district-specific cycles and file fifty days before election with no fee', () => {
    const sid: OfficeRef = {
      ...HOSPITAL,
      templateKey: 'sanitary-and-improvement-trustees',
      officeTypeId: 'water-district-board',
      schedule: NE_DISTRICT_SID,
      trackSet: NE_DISTRICT_SID_TRUSTEE,
      termYears: 2,
    };
    // 31-735(1): each district's biennial September cycle depends on its founding judgment date.
    for (const year of [2026, 2027, 2028]) {
      expect(rules.contests({ office: sid, year }), String(year)).toEqual([]);
    }
    // 2026-09-15 (first Tuesday after second Monday in September): 50 days before is Monday 2026-07-27.
    const [trustee] = rules.filingTracks({
      office: sid,
      contest: { date: '2026-09-15', kind: 'general', party: null },
    });
    expect([trustee?.track, trustee?.closesOn.value, trustee?.fee?.value]).toEqual([
      'nonpartisan',
      '2026-07-27',
      { kind: 'none' },
    ]);
    // 2027-09-14: 50 days before is Monday 2027-07-26.
    const [oddYearTrustee] = rules.filingTracks({
      office: sid,
      contest: { date: '2027-09-14', kind: 'general', party: null },
    });
    expect(oddYearTrustee?.closesOn.value).toBe('2027-07-26');
  });

  it('the 2022 primary write-in waits for the state holidays', () => {
    // Arbor Day (25-2221), 29 April 2022, is not on the federal list: the part alone gives the
    // Friday, and the calendar's Monday 2 May is the state test's case.
    const [stateCase] = NE_SPECIAL_DISTRICTS_STATE_FIXTURES.flatMap((f) => f.cases);
    expect(stateCase?.expect).toEqual([{ track: 'write_in', closesOn: '2022-05-02' }]);
    const writeIn = rules
      .filingTracks({
        office: HOSPITAL,
        contest: { date: '2022-05-10', kind: 'general', party: null },
      })
      .find((t) => t.track === 'write_in');
    expect(writeIn?.closesOn.value).toBe('2022-04-29');
    if (writeIn === undefined) {
      return;
    }
    const withArborDay = partRulesForTest('NE', neSpecialDistrictsPart, (year) => ({
      state: 'NE',
      year,
      holidays: [
        ...rules.holidays(year).holidays,
        { date: '2022-04-29', name: 'Arbor Day', citation: writeIn.closesOn.citation },
      ],
    }));
    const rolled = withArborDay
      .filingTracks({
        office: HOSPITAL,
        contest: { date: '2022-05-10', kind: 'general', party: null },
      })
      .find((t) => t.track === 'write_in');
    expect(rolled?.closesOn.value).toBe('2022-05-02');
  });

  it('run plans pass the shared check', () => {
    const on = '2026-01-05';
    for (const officeTypeId of neSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'incumbent', 'nonpartisan', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        if (officeTypeId === 'fire-district-board' && track !== null) {
          expect(template).toBeNull();
          continue;
        }
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NE');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('school-board', 'nonpartisan', on)).toBeNull();
    expect(rules.runPlan('hospital-district-board', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify([
      ...NE_SPECIAL_DISTRICTS_FIXTURES,
      ...NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]);
    expect(text).not.toMatch(/2027-12-|2028-0[1-3]-/);
  });
});
