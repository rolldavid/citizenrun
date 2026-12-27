// Rhode Island's special-districts part alone (D-951), on the federal holiday list: the empty
// fixture set through the shared checker, and the part's own cases. The fragment elects no office
// (its blocks are boards no public electorate chooses; every other district takes a placeholder office with no
// schedule), so the part declares no id and answers no run plan.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  RI_SPECIAL_DISTRICTS_FIXTURES,
  RI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ri/special-districts/index.ts';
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
import { riSpecialDistrictsPart } from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('RI', riSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'RI',
  rules,
  fixtures: RI_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['webserver.rilegislature.gov', 'vote.sos.ri.gov', 'elections.ri.gov'],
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
 * An office as another family's id would reach the part: the part owns no id, so whatever it is
 * asked about is not its own.
 */
const STRAY: OfficeRef = {
  state: 'RI',
  templateKey: 'stray',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  countyGeoid: '44007',
  partisan: null,
  schedule: 'ri_muni_november',
  trackSet: 'ri_muni_partisan',
  staggerGroup: null,
  termYears: 1,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Rhode Island special-districts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No office of the family has a contest, so no official calendar publishes a date of it
      // (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(RI_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
      expect(RI_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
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

  it('ids carry the family prefix and compute 2027 fire district dates and filing deadlines', () => {
    const expectedIds = [
      'ri_district_western_coventry',
      'ri_district_richmond_carolina',
      'ri_district_portsmouth_water_fire',
      'ri_district_charlestown_fire',
    ];
    expect(riSpecialDistrictsPart.family).toBe('special-districts');
    expect(riSpecialDistrictsPart.schedules).toEqual(expectedIds);
    expect(riSpecialDistrictsPart.trackSets).toEqual(expectedIds);
    for (const id of [...riSpecialDistrictsPart.schedules, ...riSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^ri_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(expectedIds);
    expect(rules.trackSets).toEqual(expectedIds);

    const wcfdOffice: OfficeRef = {
      ...STRAY,
      templateKey: 'western-coventry-fire-board',
      schedule: 'ri_district_western_coventry',
      trackSet: 'ri_district_western_coventry',
      termYears: 3,
    };
    expect(rules.contests({ office: wcfdOffice, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-05',
    ]);
    const wcfdTracks = rules.filingTracks({
      office: wcfdOffice,
      contest: { date: '2027-04-05', kind: 'general', party: null },
    });
    expect(wcfdTracks[0]?.opensOn?.value).toBe('2026-12-01');
    expect(wcfdTracks[0]?.closesOn.value).toBe('2026-12-31');

    const rcfdOffice: OfficeRef = {
      ...STRAY,
      templateKey: 'richmond-carolina-fire-board',
      schedule: 'ri_district_richmond_carolina',
      trackSet: 'ri_district_richmond_carolina',
      termYears: 3,
    };
    expect(rules.contests({ office: rcfdOffice, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-06-07',
    ]);
    const rcfdTracks = rules.filingTracks({
      office: rcfdOffice,
      contest: { date: '2027-06-07', kind: 'general', party: null },
    });
    expect(rcfdTracks[0]?.closesOn.value).toBe('2027-05-08');
    expect(rcfdTracks[0]?.closesTime?.value).toBe('16:30');

    const pwfdOffice: OfficeRef = {
      ...STRAY,
      templateKey: 'portsmouth-water-fire-board',
      schedule: 'ri_district_portsmouth_water_fire',
      trackSet: 'ri_district_portsmouth_water_fire',
      termYears: 3,
    };
    expect(rules.contests({ office: pwfdOffice, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-06-09',
    ]);
    const pwfdTracks = rules.filingTracks({
      office: pwfdOffice,
      contest: { date: '2027-06-09', kind: 'general', party: null },
    });
    expect(pwfdTracks[0]?.closesOn.value).toBe('2027-05-10');
    expect(pwfdTracks[0]?.closesTime?.value).toBe('16:00');
    expect(pwfdTracks[0]?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
  });

  it('composes beside parts that own other ids', () => {
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['ri_muni_november'],
      trackSets: ['ri_muni_partisan'],
      runPlanOfficeTypes: ['township-board'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'RI',
      holidays: federalHolidayCalendar('RI'),
      parts: [riSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual([
      'ri_district_western_coventry',
      'ri_district_richmond_carolina',
      'ri_district_portsmouth_water_fire',
      'ri_district_charlestown_fire',
      'ri_muni_november',
    ]);
    expect(composed.trackSets).toEqual([
      'ri_district_western_coventry',
      'ri_district_richmond_carolina',
      'ri_district_portsmouth_water_fire',
      'ri_district_charlestown_fire',
      'ri_muni_partisan',
    ]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of RI_SPECIAL_DISTRICTS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('RI', fixtureCase.office, fixtureCase.id),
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
    expect(riSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'RI');
        }
        expect(riSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('RI');
    expect(() => riSpecialDistrictsPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('RI special districts: unknown schedule ri_muni_november'),
    );
    expect(() =>
      riSpecialDistrictsPart.filingTracks({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('RI special districts: unknown track set ri_muni_partisan'));
    expect(() =>
      riSpecialDistrictsPart.certificationDate({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('RI special districts: unknown schedule ri_muni_november'));
  });
});
