// New Hampshire's special-district part alone (D-951), on the federal holiday list: the empty fixture
// set through the shared checker, and the part's own cases worked by hand from RSA 670.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/nh/special-districts/index.ts';
import {
  VILLAGE_FIRE_CLERK,
  VILLAGE_WATER_COMMISSIONERS,
} from '../../__fixtures__/nh/special-districts/offices.ts';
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
  DECLARATION,
  DOMICILE,
  FIRE_BOARD_TYPE,
  FIRST_SERVED_YEAR,
  MEETING_WINDOW,
  NH_DISTRICT_VILLAGE_MEETING,
  NH_DISTRICT_VILLAGE_NOMINATION,
  OFFICERS_ELECTED,
  OTHER_TYPE,
  WATER_BOARD_TYPE,
  nhSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NH', nhSpecialDistrictsPart);

const commissioners: OfficeRef = fixtureOffice('NH', VILLAGE_WATER_COMMISSIONERS, 'commissioners');
const clerk: OfficeRef = fixtureOffice('NH', VILLAGE_FIRE_CLERK, 'clerk');

const SUITE: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['gc.nh.gov'],
  // No village district may adopt a partisan ballot (RSA 670:7).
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
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/** Dates a caller may ask about: the March town election and a day inside the meeting window. */
const ASKED: readonly ContestRef[] = [
  { date: '2026-03-10', kind: 'general', party: null },
  { date: '2026-04-15', kind: 'general', party: null },
];

describe('New Hampshire special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // Each district sets its own meeting day inside RSA 670:1's window, so no official calendar
      // publishes a date of the family (D-380): no fixture, no case and no declaration, and every
      // check but the cycle check passes on that empty set.
      expect(NH_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
      // The cycle check asks for a 2024 and a 2026 date that no calendar can give this family.
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
      // What the empty set stands for: the part gives no contest in any year it serves.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: commissioners, year })).toEqual([]);
        expect(rules.contests({ office: clerk, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nh/special-districts.yaml names each id.
    expect(nhSpecialDistrictsPart.family).toBe('special-districts');
    expect(nhSpecialDistrictsPart.schedules).toEqual([NH_DISTRICT_VILLAGE_MEETING]);
    expect(nhSpecialDistrictsPart.trackSets).toEqual([NH_DISTRICT_VILLAGE_NOMINATION]);
    for (const id of [...nhSpecialDistrictsPart.schedules, ...nhSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^nh_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nhSpecialDistrictsPart.schedules);
    expect(rules.trackSets).toEqual(nhSpecialDistrictsPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of [commissioners, clerk]) {
        for (const contest of ASKED) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // Nomination at the meeting by default; no deadline (and no closing hour) is given.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('a village meeting files nothing when nominations are from the floor', () => {
    const meeting: ContestRef = { date: '2026-03-17', kind: 'general', party: null };
    expect(rules.filingTracks({ office: commissioners, contest: meeting })).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    expect(nhSpecialDistrictsPart.runPlanOfficeTypes).toEqual([
      FIRE_BOARD_TYPE,
      WATER_BOARD_TYPE,
      OTHER_TYPE,
    ]);
    const answered: [string, TrackKind | null][] = [];
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan === null) {
          continue;
        }
        assertRunPlanTemplate(plan, 'NH');
        answered.push([officeTypeId, track]);
      }
    }
    // A plan for a candidate with no track, for each village district office type; nothing else.
    expect(answered).toEqual([
      [WATER_BOARD_TYPE, null],
      [FIRE_BOARD_TYPE, null],
      [OTHER_TYPE, null],
    ]);
    expect(rules.runPlan(FIRE_BOARD_TYPE, null, '2019-12-31')).toBeNull();
  });

  it('the run plan quotes the sections', () => {
    const plan = rules.runPlan(OTHER_TYPE, null, '2026-02-01');
    if (plan === null) {
      throw new Error('a village district office has no run plan');
    }
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.offsetDays])).toEqual([
      ['check_eligibility', 'always', null, 0],
      ['choose_ballot_line', 'partisan', null, 0],
      ['collect_signatures', 'signatures', 'petition_due', 0],
      ['prepare_declaration', 'always', 'closes_on', 0],
      ['pay_filing_fee', 'fee', 'closes_on', 0],
      ['file_paperwork', 'always', 'closes_on', 0],
      ['confirm_on_ballot', 'always', null, 0],
    ]);
    const noteOf = (id: string) => plan.steps.find((s) => s.id === id)?.note?.quote ?? null;
    expect(noteOf('check_eligibility')).toBe(DOMICILE.quote);
    expect(noteOf('file_paperwork')).toBe(DECLARATION.quote);
    expect(noteOf('confirm_on_ballot')).toBe(MEETING_WINDOW.quote);
    expect(noteOf('collect_signatures')).toBeNull();
  });

  it('the annual meeting has no statewide date', () => {
    // RSA 670:1: between January 1 and May 1, on the district's own day (D-330).
    for (const basis of [MEETING_WINDOW, OFFICERS_ELECTED, DOMICILE, DECLARATION]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('gc.nh.gov');
    }
    expect(MEETING_WINDOW.quote).toContain('between January 1 and May 1 of each year');
    expect(OFFICERS_ELECTED.quote).toContain('a moderator, a clerk, 3 commissioners, a treasurer');
    for (const year of [2024, 2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: commissioners, year })).toEqual([]);
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's New Hampshire row (basis computed_from_statute) opens 2028-01-26.
    const text = JSON.stringify(NH_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toContain('2028-01-26');
    expect(text.match(/202[789]-\d\d-\d\d/g)).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NH', year, holidays: [] });
    expect(() =>
      nhSpecialDistrictsPart.contests(
        { office: { ...commissioners, schedule: 'nh_state' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NH special districts: unknown schedule nh_state'));
    expect(() =>
      nhSpecialDistrictsPart.filingTracks(
        { office: { ...commissioners, trackSet: 'nh_party' }, contest: ASKED[0] as ContestRef },
        holidays,
      ),
    ).toThrow(new RangeError('NH special districts: unknown track set nh_party'));
    expect(() => rules.contests({ office: commissioners, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: clerk, year: 2101 })).toThrow(RangeError);
  });
});
