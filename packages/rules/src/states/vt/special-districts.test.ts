// Vermont's special-district part alone (D-951), on the federal holiday list: the Edward Farrar
// Utility District's published annual meetings through the shared checker, and the part's own cases
// worked by hand from 20 V.S.A. chapter 171 and 24 V.S.A. App. ch. 705.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { VT_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/vt/special-districts/index.ts';
import { OFFICES } from '../../__fixtures__/vt/special-districts/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  EFUD_BALLOT,
  EFUD_MEETING_DAY,
  FIRE_BOARD_TYPE,
  FIRE_ELECTED_AT_MEETING,
  FIRE_MEETING_DAY,
  FIRST_SERVED_YEAR,
  VT_DISTRICT_EFUD_BALLOT,
  VT_DISTRICT_EFUD_MEETING,
  VT_DISTRICT_FIRE_FLOOR,
  VT_DISTRICT_FIRE_MEETING,
  WATER_BOARD_TYPE,
  efudMeetingDay,
  fireMeetingDefaultDay,
  vtSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('VT', vtSpecialDistrictsPart);

const efudOneYear: OfficeRef = fixtureOffice('VT', OFFICES.efudOneYear, 'efud-one-year');
const efudThreeYear: OfficeRef = fixtureOffice('VT', OFFICES.efudThreeYear, 'efud-three-year');
const prudentialCommittee: OfficeRef = fixtureOffice(
  'VT',
  {
    templateKey: 'fire-prudential-committee',
    officeTypeId: FIRE_BOARD_TYPE,
    jurisdictionKind: 'special_district',
    schedule: VT_DISTRICT_FIRE_MEETING,
    trackSet: VT_DISTRICT_FIRE_FLOOR,
    termYears: 3,
    staggerGroup: 'A',
    countyGeoid: '50021',
    partisan: null,
    payAnnualCents: null,
    population: null,
  },
  'fire-prudential-committee',
);

const SUITE: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['legislature.vermont.gov', 'waterburyvt.com'],
  // The family's offices are on no party's ballot.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];
const FAMILY_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
];
/** The utility district's annual meetings, worked by hand: the second Wednesday of May. */
const EFUD_MEETINGS: Readonly<Record<number, string>> = {
  2019: '2019-05-08',
  2024: '2024-05-08',
  2025: '2025-05-14',
  2026: '2026-05-13',
  2027: '2027-05-12',
  2028: '2028-05-10',
};

describe('Vermont special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
    expect(VT_SPECIAL_DISTRICTS_FIXTURES.flatMap((f) => f.contests.map((c) => c.id))).toEqual([
      'vt-2024-efud-one-year',
      'vt-2024-efud-three-year',
      'vt-2025-efud-one-year',
      'vt-2025-efud-three-year',
      'vt-2026-efud-one-year',
      'vt-2026-efud-three-year',
    ]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/vt/special-districts.yaml names each id.
    expect(vtSpecialDistrictsPart.family).toBe('special-districts');
    expect(vtSpecialDistrictsPart.schedules).toEqual([
      VT_DISTRICT_FIRE_MEETING,
      VT_DISTRICT_EFUD_MEETING,
    ]);
    expect(vtSpecialDistrictsPart.trackSets).toEqual([
      VT_DISTRICT_FIRE_FLOOR,
      VT_DISTRICT_EFUD_BALLOT,
    ]);
    for (const id of [...vtSpecialDistrictsPart.schedules, ...vtSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^vt_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(vtSpecialDistrictsPart.schedules);
    expect(rules.trackSets).toEqual(vtSpecialDistrictsPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of VT_SPECIAL_DISTRICTS_FIXTURES) {
        for (const contest of fixture.contests) {
          const office = fixtureOffice('VT', contest.office, contest.id);
          for (const ref of contest.expect) {
            const kinds = rules.filingTracks({ office, contest: ref }).map((t) => t.track);
            expect(new Set(kinds).size).toBe(kinds.length);
            // The charter states no filing, so no deadline is given (no closing hour either).
            expect(kinds).toEqual([]);
            expect(rules.certificationDate({ office, contest: ref })).toBeNull();
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(vtSpecialDistrictsPart.runPlanOfficeTypes).toEqual([FIRE_BOARD_TYPE, WATER_BOARD_TYPE]);
    const answered: [string, TrackKind | null][] = [];
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-04-01');
        if (plan === null) {
          continue;
        }
        assertRunPlanTemplate(plan, 'VT');
        answered.push([officeTypeId, track]);
      }
    }
    // A plan for a candidate with no track, for each board; nothing else.
    expect(answered).toEqual([
      [WATER_BOARD_TYPE, null],
      [FIRE_BOARD_TYPE, null],
    ]);
    expect(rules.runPlan(FIRE_BOARD_TYPE, null, '2018-12-31')).toBeNull();
  });

  it('the run plans quote the sections', () => {
    const fire = rules.runPlan(FIRE_BOARD_TYPE, null, '2026-04-01');
    const efud = rules.runPlan(WATER_BOARD_TYPE, null, '2026-04-01');
    if (fire === null || efud === null) {
      throw new Error('a board has no run plan');
    }
    for (const plan of [fire, efud]) {
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.offsetDays])).toEqual([
        ['check_eligibility', 'always', null, 0],
        ['choose_ballot_line', 'partisan', null, 0],
        ['collect_signatures', 'signatures', 'petition_due', 0],
        ['prepare_declaration', 'always', 'closes_on', 0],
        ['pay_filing_fee', 'fee', 'closes_on', 0],
        ['file_paperwork', 'always', 'closes_on', 0],
        ['confirm_on_ballot', 'always', null, 0],
      ]);
    }
    const noteOf = (steps: typeof fire.steps, id: string) =>
      steps.find((s) => s.id === id)?.note?.quote ?? null;
    expect(noteOf(fire.steps, 'file_paperwork')).toBe(FIRE_ELECTED_AT_MEETING.quote);
    expect(noteOf(fire.steps, 'confirm_on_ballot')).toBe(FIRE_MEETING_DAY.quote);
    expect(noteOf(efud.steps, 'confirm_on_ballot')).toBe(EFUD_BALLOT.quote);
    expect(noteOf(efud.steps, 'file_paperwork')).toBeNull();
  });

  it('the utility district meets on the second Wednesday of May', () => {
    for (const [year, date] of Object.entries(EFUD_MEETINGS)) {
      expect(efudMeetingDay(Number(year))).toBe(date);
      for (const office of [efudOneYear, efudThreeYear]) {
        expect(rules.contests({ office, year: Number(year) })).toEqual([
          {
            date,
            kind: 'general',
            party: null,
            dateCitation: EFUD_MEETING_DAY,
            electsOutright: false,
          },
        ]);
      }
    }
    expect(EFUD_MEETING_DAY.quote).toContain('second Wednesday of May, commencing on May 8, 2019');
  });

  it('a fire district meeting gives no contest without a published notice', () => {
    // § 2483's default is the second Monday in January, which a district may change; no dated
    // notice was found on an official host, so no contest is given (D-330, D-380).
    expect(fireMeetingDefaultDay(2025)).toBe('2025-01-13');
    expect(fireMeetingDefaultDay(2026)).toBe('2026-01-12');
    for (let year = FIRST_SERVED_YEAR; year <= 2032; year += 1) {
      expect(rules.contests({ office: prudentialCommittee, year })).toEqual([]);
    }
    const general: ContestRef = { date: '2026-01-12', kind: 'general', party: null };
    expect(rules.filingTracks({ office: prudentialCommittee, contest: general })).toEqual([]);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Vermont row (basis computed_from_statute) opens 2028-04-24.
    const text = JSON.stringify(VT_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toContain('2028-04-24');
    expect(text.match(/202[789]-\d\d-\d\d/g)).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'VT', year, holidays: [] });
    expect(() =>
      vtSpecialDistrictsPart.contests(
        { office: { ...efudOneYear, schedule: 'vt_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('VT special districts: unknown schedule vt_primary_general'));
    expect(() =>
      vtSpecialDistrictsPart.filingTracks(
        {
          office: { ...efudOneYear, trackSet: 'vt_party' },
          contest: { date: '2026-05-13', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(new RangeError('VT special districts: unknown track set vt_party'));
    expect(() => rules.contests({ office: efudOneYear, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: prudentialCommittee, year: 2101 })).toThrow(RangeError);
  });
});
