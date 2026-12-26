// Connecticut's special-districts part alone (D-951), on the federal holiday list: the empty
// fixture set through the shared checker, and the part's own cases. The fragment elects no office
// (its blocks are appointed boards; every other district takes a placeholder office with no
// schedule), so the part declares no id and answers no run plan.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CT_SPECIAL_DISTRICTS_FIXTURES,
  CT_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ct/special-districts/index.ts';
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
import { CT_SPECIAL_DISTRICT_SCHEDULES, ctSpecialDistrictsPart } from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('CT', ctSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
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
  state: 'CT',
  templateKey: 'stray',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  countyGeoid: '09110',
  partisan: null,
  schedule: 'ct_municipal_november',
  trackSet: 'ct_municipal_partisan',
  staggerGroup: null,
  termYears: 1,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Connecticut special-districts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No office of the family has a contest, so no official calendar publishes a date of it
      // (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(CT_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
      expect(CT_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/ct/special-districts.yaml names no id.
    expect(ctSpecialDistrictsPart.family).toBe('special-districts');
    expect(ctSpecialDistrictsPart.schedules).toEqual(['ct_district_meeting']);
    expect(ctSpecialDistrictsPart.trackSets).toEqual(['ct_district_meeting']);
    for (const id of [...ctSpecialDistrictsPart.schedules, ...ctSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^ct_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(['ct_district_meeting']);
    expect(rules.trackSets).toEqual(['ct_district_meeting']);
  });

  it('composes beside parts that own other ids', () => {
    // An empty part claims nothing, so it never collides with another family at registration.
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['ct_municipal_november'],
      trackSets: ['ct_municipal_partisan'],
      runPlanOfficeTypes: ['township-board'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'CT',
      holidays: federalHolidayCalendar('CT'),
      parts: [ctSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual(['ct_district_meeting', 'ct_municipal_november']);
    expect(composed.trackSets).toEqual(['ct_district_meeting', 'ct_municipal_partisan']);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of CT_SPECIAL_DISTRICTS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('CT', fixtureCase.office, fixtureCase.id),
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
    expect(ctSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered += 1;
          assertRunPlanTemplate(plan, 'CT');
        }
        expect(ctSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05')).toBeNull();
      }
    }
    expect(answered).toBe(0);
  });

  it('an id that reaches the part throws', () => {
    const holidays = federalHolidayCalendar('CT');
    expect(() => ctSpecialDistrictsPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('CT special districts: unknown schedule ct_municipal_november'),
    );
    expect(() =>
      ctSpecialDistrictsPart.filingTracks({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('CT special districts: unknown track set ct_municipal_partisan'));
    expect(() =>
      ctSpecialDistrictsPart.certificationDate({ office: STRAY, contest: GENERAL_2026 }, holidays),
    ).toThrow(new RangeError('CT special districts: unknown schedule ct_municipal_november'));
  });

  it('gives the six verified Connecticut districts their fixed election days under ct_district_meeting', () => {
    expect(CT_SPECIAL_DISTRICT_SCHEDULES.size).toBe(6);
    const districtOffice = (jurisdictionKey: string): OfficeRef => ({
      ...STRAY,
      templateKey: 'district-under-chapter-105-board',
      jurisdictionKey,
      schedule: 'ct_district_meeting',
      trackSet: 'ct_district_meeting',
    });

    // South Fire District (Middletown): annual first Monday in February (votes Feb 1, 2027).
    const southFire = districtOffice('census:144205');
    expect(rules.contests({ office: southFire, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-02-01',
    ]);
    expect(rules.contests({ office: southFire, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-02-07',
    ]);
    expect(rules.contests({ office: southFire, year: 2027 })[0]?.dateCitation).toMatchObject({
      sourceUrl: 'https://www.southfiredistrict.com/about/fire-commission/board-members/',
      quote: expect.stringContaining(
        'Elections are held the day of the Annual Meeting in February',
      ),
    });

    // Norwalk First, Second, Third, Sixth and Windham First vote in November of odd years.
    for (const key of [
      'census:144102',
      'census:144103',
      'census:124069',
      'census:144104',
      'census:101800',
    ]) {
      const dist = districtOffice(key);
      expect(rules.contests({ office: dist, year: 2026 }), key).toEqual([]);
      expect(
        rules.contests({ office: dist, year: 2027 }).map((c) => c.date),
        key,
      ).toEqual(['2027-11-02']);
      expect(rules.contests({ office: dist, year: 2027 })[0]?.dateCitation, key).toMatchObject({
        sourceUrl: 'https://www.cga.ct.gov/current/pub/chap_146.htm',
        quote: expect.stringContaining(
          'there shall be held in each municipality, biennially, a municipal election on the Tuesday after the first Monday of November of the odd-numbered years',
        ),
      });
      expect(
        rules.contests({ office: dist, year: 2029 }).map((c) => c.date),
        key,
      ).toEqual(['2029-11-06']);
    }

    // Other chapter 105 districts keep bylaw-set annual meetings with no statutory date.
    expect(rules.contests({ office: districtOffice('census:101766'), year: 2027 })).toEqual([]);
  });
});
