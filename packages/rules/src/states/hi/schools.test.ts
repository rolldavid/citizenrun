// Hawaii's school and education part alone (D-951), on the federal holiday list: the empty fixture
// set through the shared checker, and the part's own cases. No school or education office is
// elected in Hawaii (Haw. Const. art. X, secs. 2, 3 and 6), so the part declares no id and answers
// no run plan.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  HI_SCHOOLS_FIXTURES,
  HI_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/hi/schools/index.ts';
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
import { hiSchoolsPart } from './schools.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('HI', hiSchoolsPart);

const SUITE: StateSuiteInput = {
  state: 'HI',
  rules,
  fixtures: HI_SCHOOLS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['elections.hawaii.gov', 'lrb.hawaii.gov'],
  // The fragment elects no office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FAMILY_TYPES = [
  'school-board',
  'community-college-board',
  'state-education-board',
  'school-superintendent',
  'university-regent',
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
  state: 'HI',
  templateKey: 'stray',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  schedule: 'hi_oha',
  trackSet: 'hi_nonpartisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Hawaii school and education part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No office of the family has a contest, so no official calendar publishes a date of it
      // (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(HI_SCHOOLS_FIXTURES).toEqual([]);
      expect(HI_SCHOOLS_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/hi/schools.yaml names no id.
    expect(hiSchoolsPart.family).toBe('schools');
    expect(hiSchoolsPart.schedules).toEqual([]);
    expect(hiSchoolsPart.trackSets).toEqual([]);
    for (const id of [...hiSchoolsPart.schedules, ...hiSchoolsPart.trackSets]) {
      expect(id).toMatch(/^hi_school_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
    expect(hiSchoolsPart.countyPay).toBeUndefined();
  });

  it('composes beside parts that own other ids', () => {
    // An empty part claims nothing, so it never collides with another family at registration.
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['hi_oha'],
      trackSets: ['hi_nonpartisan'],
      runPlanOfficeTypes: ['statewide-executive-other'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'HI',
      holidays: federalHolidayCalendar('HI'),
      parts: [hiSchoolsPart, other],
    });
    expect(composed.schedules).toEqual(['hi_oha']);
    expect(composed.trackSets).toEqual(['hi_nonpartisan']);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of HI_SCHOOLS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('HI', fixtureCase.office, fixtureCase.id),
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
    expect(hiSchoolsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'HI');
        }
        expect(hiSchoolsPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('HI');
    expect(() => hiSchoolsPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('HI schools: unknown schedule hi_oha'),
    );
    expect(() =>
      hiSchoolsPart.filingTracks({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('HI schools: unknown track set hi_nonpartisan'));
    expect(() =>
      hiSchoolsPart.certificationDate({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('HI schools: unknown schedule hi_oha'));
  });
});
