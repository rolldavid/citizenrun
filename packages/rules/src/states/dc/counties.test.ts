// The District of Columbia's counties part alone (D-951), on the federal holiday list: the empty
// fixture set through the shared checker, and the part's own cases. The District elects no county
// office, so the part declares no id, answers no run plan and gives no county pay.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DC_COUNTIES_FIXTURES,
  DC_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/dc/counties/index.ts';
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
import { dcCountiesPart } from './counties.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('DC', dcCountiesPart);

const SUITE: StateSuiteInput = {
  state: 'DC',
  rules,
  fixtures: DC_COUNTIES_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['dcboe.org', 'code.dccouncil.gov'],
  // The fragment elects no office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FAMILY_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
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
  state: 'DC',
  templateKey: 'stray',
  officeTypeId: 'county-row-other',
  jurisdictionKind: 'city',
  countyGeoid: '11001',
  partisan: true,
  schedule: 'dc_mayor',
  trackSet: 'dc_partisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('District of Columbia counties part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No office of the family has a contest, so no official calendar publishes a date of it
      // (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(DC_COUNTIES_FIXTURES).toEqual([]);
      expect(DC_COUNTIES_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/dc/counties.yaml names no id.
    expect(dcCountiesPart.family).toBe('counties');
    expect(dcCountiesPart.schedules).toEqual([]);
    expect(dcCountiesPart.trackSets).toEqual([]);
    for (const id of [...dcCountiesPart.schedules, ...dcCountiesPart.trackSets]) {
      expect(id).toMatch(/^dc_county_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('gives no county pay', () => {
    // county_pay is local (D-317): no part gives countyPay, and the composed module answers null.
    expect(dcCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: STRAY, year: 2026 })).toBeNull();
  });

  it('composes beside parts that own other ids', () => {
    // An empty part claims nothing, so it never collides with another family at registration.
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['dc_mayor'],
      trackSets: ['dc_partisan'],
      runPlanOfficeTypes: ['mayor'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'DC',
      holidays: federalHolidayCalendar('DC'),
      parts: [dcCountiesPart, other],
    });
    expect(composed.schedules).toEqual(['dc_mayor']);
    expect(composed.trackSets).toEqual(['dc_partisan']);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of DC_COUNTIES_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('DC', fixtureCase.office, fixtureCase.id),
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
    expect(dcCountiesPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'DC');
        }
        expect(dcCountiesPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('DC');
    expect(() => dcCountiesPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('DC counties: unknown schedule dc_mayor'),
    );
    expect(() =>
      dcCountiesPart.filingTracks({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('DC counties: unknown track set dc_partisan'));
    expect(() =>
      dcCountiesPart.certificationDate({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('DC counties: unknown schedule dc_mayor'));
  });
});
