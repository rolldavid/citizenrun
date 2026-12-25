// Utah's special-district part alone (D-951), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases. The family's fragment writes no office, so
// the part declares no id and answers no run plan.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { UT_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/ut/special-districts/index.ts';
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
import { utSpecialDistrictsPart } from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('UT', utSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures: UT_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['vote.utah.gov', 'le.utah.gov'],
  // The fragment elects no office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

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
  state: 'UT',
  templateKey: 'stray',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  countyGeoid: null,
  partisan: false,
  schedule: 'ut_municipal',
  trackSet: 'ut_nonpartisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2025: ContestRef = { date: '2025-11-04', kind: 'general', party: null };

describe('Utah special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No office of the family has a contest, so no official calendar publishes a date of it
      // (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(UT_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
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
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ut/special-districts.yaml names no id.
    expect(utSpecialDistrictsPart.family).toBe('special-districts');
    expect(utSpecialDistrictsPart.schedules).toEqual(['ut_district_local']);
    expect(utSpecialDistrictsPart.trackSets).toEqual(['ut_district_local']);
    for (const id of [...utSpecialDistrictsPart.schedules, ...utSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^ut_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(['ut_district_local']);
    expect(rules.trackSets).toEqual(['ut_district_local']);
  });

  it('composes beside parts that own other ids', () => {
    // An empty part claims nothing, so it never collides with another family at registration.
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['ut_municipal'],
      trackSets: ['ut_nonpartisan'],
      runPlanOfficeTypes: ['special-district-other'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'UT',
      holidays: federalHolidayCalendar('UT'),
      parts: [utSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual(['ut_district_local', 'ut_municipal']);
    expect(composed.trackSets).toEqual(['ut_district_local', 'ut_nonpartisan']);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of UT_SPECIAL_DISTRICTS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('UT', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
      // Composed, an id the part does not own answers nothing.
      expect(rules.filingTracks({ office: STRAY, contest: GENERAL_2025 })).toEqual([]);
      expect(rules.contests({ office: STRAY, year: 2025 })).toEqual([]);
      expect(rules.certificationDate({ office: STRAY, contest: GENERAL_2025 })).toBeNull();
    });
  });

  it('run plans pass the shared check', () => {
    // No office type of the family has an office in the fragment, so the part answers no run plan
    // and the API uses the generic template.
    expect(utSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'UT');
        }
        expect(utSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('UT');
    expect(() => utSpecialDistrictsPart.contests({ office: STRAY, year: 2025 }, holidays)).toThrow(
      new RangeError('UT special districts: unknown schedule ut_municipal'),
    );
    expect(() =>
      utSpecialDistrictsPart.filingTracks({ office: STRAY, contest: GENERAL_2025 }, holidays),
    ).toThrow(new RangeError('UT special districts: unknown track set ut_nonpartisan'));
    expect(() =>
      utSpecialDistrictsPart.certificationDate({ office: STRAY, contest: GENERAL_2025 }, holidays),
    ).toThrow(new RangeError('UT special districts: unknown schedule ut_municipal'));
  });
});
