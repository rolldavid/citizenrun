// Arkansas's special-district part alone (D-950), on the federal holiday list. The one elected
// office of the fragment, a conservation district's three elected directors, has no published
// election date or filing rule on a government host, so its schedule and track set answer nothing
// (P6 item 9) and the family holds no fixture. That every id is named by the fragment is checked by
// the family's expansion test, which loads the fragment.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AR_SPECIAL_DISTRICTS_FIXTURES,
  AR_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ar/special-districts/index.ts';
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
import {
  AR_DISTRICT_CONSERVATION,
  AR_DISTRICT_CONSERVATION_TYPE,
  arSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('AR', arSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'AR',
  rules,
  fixtures: AR_SPECIAL_DISTRICTS_FIXTURES,
  // No fixture exercises a (track set, track) pair, so none is declared.
  declaredRules: [],
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'],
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

const TRACK_KINDS: readonly (TrackKind | null)[] = [
  null,
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

function directors(
  schedule = AR_DISTRICT_CONSERVATION,
  trackSet = AR_DISTRICT_CONSERVATION,
): OfficeRef {
  return fixtureOffice(
    'AR',
    {
      templateKey: 'conservation-district-elected-directors',
      officeTypeId: AR_DISTRICT_CONSERVATION_TYPE,
      jurisdictionKind: 'special_district',
      schedule,
      trackSet,
      termYears: null,
      staggerGroup: null,
      countyGeoid: '05119',
      partisan: null,
      payAnnualCents: null,
      population: null,
    },
    'hand',
  );
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('AR special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(AR_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
    expect(AR_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    // The 2024 and 2026 calendars are the state test's to hold: no calendar of this family's
    // elections was found, so the presence check reports both years here.
    expect(checkCyclesPresent(suite).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2024',
      'no fixture holds a contest or case dated in 2026',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...arSpecialDistrictsPart.schedules, ...arSpecialDistrictsPart.trackSets];
    expect(ids).toEqual(['ar_district_conservation', 'ar_district_conservation']);
    for (const id of ids) {
      expect(id.startsWith('ar_district_'), id).toBe(true);
    }
    expect(arSpecialDistrictsPart.family).toBe('special-districts');
    expect(arSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
  });

  it('the conservation directors have no contest and no track', () => {
    // P6 item 9: no source on a government host states the date or the filing.
    const office = directors();
    for (const year of [2022, 2024, 2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office, year }), String(year)).toEqual([]);
    }
    expect(rules.filingTracks({ office, contest: general('2026-11-03') })).toEqual([]);
    expect(rules.certificationDate({ office, contest: general('2026-11-03') })).toBeNull();
  });

  it('one track of each kind', () => {
    const office = directors();
    for (const year of [2024, 2026, 2028]) {
      for (const contest of rules.contests({ office, year })) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size, String(year)).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    // The part declares no run-plan office type, so every type of the family falls to the generic
    // template: no answer here for any track.
    expect(arSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACK_KINDS) {
        expect(rules.runPlan(officeTypeId, track, '2026-01-05'), officeTypeId).toBeNull();
      }
    }
  });

  it('an id the part does not export is refused', () => {
    const calendar = () => ({ state: 'AR', year: 2026, holidays: [] });
    const office = directors('ar_district_unknown', 'ar_district_unknown');
    expect(() => arSpecialDistrictsPart.contests({ office, year: 2026 }, calendar)).toThrow(
      RangeError,
    );
    expect(() =>
      arSpecialDistrictsPart.filingTracks({ office, contest: general('2026-11-03') }, calendar),
    ).toThrow(RangeError);
  });
});
