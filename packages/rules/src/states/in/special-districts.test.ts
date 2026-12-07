// Indiana's special-district part alone (D-950), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases. The family's fragment writes no office (no
// district board of Indiana is elected by the registered voters at a public election), so the part
// declares no id and answers no run plan.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  IN_SPECIAL_DISTRICTS_FIXTURES,
  IN_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/in/special-districts/index.ts';
import { composeStateRules } from '../../compose.ts';
import type { StateRulesPart } from '../../compose.ts';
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
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { inSpecialDistrictsPart } from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none. */
const rules = partRulesForTest('IN', inSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'IN',
  rules,
  fixtures: IN_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['www.in.gov', 'iga.in.gov'],
  // The fragment elects no office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** The office types of the special-district family (README "Family packages"). */
const FAMILY_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
] as const;
const TRACKS: readonly (TrackKind | null)[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
  null,
];

/**
 * A district office as another family's id would reach the part: the part owns no id, so whatever
 * it is asked about is not its own.
 */
const STRAY: OfficeRef = {
  state: 'IN',
  templateKey: 'stray',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  countyGeoid: null,
  partisan: false,
  schedule: 'in_school_board',
  trackSet: 'in_school_board',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Indiana special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    // No office of the family has a contest, so no official calendar publishes a date of it
    // (D-380): no fixture, no case and no declaration, and every check but the cycle check passes
    // on that empty set.
    expect(IN_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
    expect(IN_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(SUITE),
        ...checkCitesStatute(SUITE),
        ...checkValidFrom(SUITE),
        ...checkThreeYearsAndRoll(SUITE),
        ...checkOfficialSource(SUITE),
        ...checkPartyAndIndependent(SUITE),
        ...(await checkZoneProof(SUITE)),
      ]).toEqual([]);
    });
    // The 2024 and 2026 calendars are the state test's to hold: this family has no contest in
    // either, so the presence check reports both years here and passes on the state's fixtures.
    expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2024',
      'no fixture holds a contest or case dated in 2026',
    ]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/in/special-districts.yaml names no id.
    expect(inSpecialDistrictsPart.family).toBe('special-districts');
    expect(inSpecialDistrictsPart.schedules).toEqual([]);
    expect(inSpecialDistrictsPart.trackSets).toEqual([]);
    for (const id of [...inSpecialDistrictsPart.schedules, ...inSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^in_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('composes beside parts that own other ids', () => {
    // An empty part claims nothing, so it never collides with another family at registration.
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['in_school_board'],
      trackSets: ['in_school_board'],
      runPlanOfficeTypes: ['special-district-other'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'IN',
      holidays: federalHolidayCalendar('IN'),
      parts: [inSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual(['in_school_board']);
    expect(composed.trackSets).toEqual(['in_school_board']);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of [
        ...IN_SPECIAL_DISTRICTS_FIXTURES,
        ...IN_SPECIAL_DISTRICTS_STATE_FIXTURES,
      ]) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('IN', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
      // Composed, an id the part does not own answers nothing.
      expect(rules.filingTracks({ office: STRAY, contest: GENERAL_2026 })).toEqual([]);
      expect(rules.contests({ office: STRAY, year: 2026 })).toEqual([]);
      expect(rules.certificationDate({ office: STRAY, contest: GENERAL_2026 })).toBeNull();
    });
  });

  it('run plans pass the shared check', () => {
    // No office type of the family has an office in the fragment, so the part answers no run plan
    // and the API uses the generic template.
    expect(inSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'IN');
        }
        expect(inSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('IN');
    expect(() => inSpecialDistrictsPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('IN special districts: unknown schedule in_school_board'),
    );
    expect(() =>
      inSpecialDistrictsPart.filingTracks({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('IN special districts: unknown track set in_school_board'));
    expect(() =>
      inSpecialDistrictsPart.certificationDate({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('IN special districts: unknown schedule in_school_board'));
  });
});
