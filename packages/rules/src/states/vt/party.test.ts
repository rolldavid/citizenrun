import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { VT_PARTY_FIXTURES } from '../../__fixtures__/vt/party/index.ts';
import {
  COUNTY_COMMITTEE_MEMBER,
  TOWN_COMMITTEE_MEMBER,
} from '../../__fixtures__/vt/party/offices.ts';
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
  CAUCUS_DAY,
  COUNTY_DELEGATES,
  FIRST_MEETING,
  FIRST_SERVED_YEAR,
  ORGANIZE_BIENNIALLY,
  TOWN_CAUCUS,
  VT_PARTY_NO_FILING,
  VT_PARTY_NO_PUBLIC_ELECTION,
  vtPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('VT', vtPartyPart);

const town: OfficeRef = fixtureOffice('VT', TOWN_COMMITTEE_MEMBER, 'town committee');
const county: OfficeRef = fixtureOffice('VT', COUNTY_COMMITTEE_MEMBER, 'county committee');

const SUITE: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['legislature.vermont.gov', 'sos.vermont.gov', 'outside.vermont.gov'],
  // The party offices are chosen at town caucuses and committee meetings, never on a partisan
  // ballot (§§ 2304, 2305).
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
const FAMILY_TYPES = ['party-precinct-committee', 'party-committee'];
const PARTIES = ['democratic', 'progressive', 'republican'];
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/**
 * Contests a caller may ask about: the 2026 primary (11 August 2026, the second Tuesday in August)
 * with each party key of the fragment, and the 2026 general (3 November 2026).
 */
const CONTESTS: readonly ContestRef[] = [
  ...PARTIES.map((party): ContestRef => ({ date: '2026-08-11', kind: 'primary', party })),
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Vermont party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No official calendar publishes a date for an office with no public election (D-380), so
      // the family has no fixture, no case and no declaration; every check but the cycle check
      // passes on that empty set.
      expect(VT_PARTY_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: town, year })).toEqual([]);
        expect(rules.contests({ office: county, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/vt/party.yaml names each id.
    expect(vtPartyPart.family).toBe('party');
    expect(vtPartyPart.schedules).toEqual([VT_PARTY_NO_PUBLIC_ELECTION]);
    expect(vtPartyPart.trackSets).toEqual([VT_PARTY_NO_FILING]);
    for (const id of [...vtPartyPart.schedules, ...vtPartyPart.trackSets]) {
      expect(id).toMatch(/^vt_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(vtPartyPart.schedules);
    expect(rules.trackSets).toEqual(vtPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of [town, county]) {
        for (const contest of CONTESTS) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a caucus or committee seat.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(vtPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'VT');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party seats chosen at caucus have no contest', () => {
    // § 2302(a) gives a window in odd-numbered years, never a date: each State chair sets the day.
    expect(CAUCUS_DAY.quote).toBe(
      'The date shall be between September 10 and September 30, inclusive, in each odd-numbered year.',
    );
    expect(ORGANIZE_BIENNIALLY.quote).toContain('shall organize biennially');
    expect(TOWN_CAUCUS.quote).toContain(
      'shall meet in caucus and proceed to elect a town committee',
    );
    expect(FIRST_MEETING.quote).toContain('shall elect committee officers and delegates');
    expect(COUNTY_DELEGATES.quote).toContain('at least two delegates');
    for (const basis of [
      ORGANIZE_BIENNIALLY,
      CAUCUS_DAY,
      TOWN_CAUCUS,
      FIRST_MEETING,
      COUNTY_DELEGATES,
    ]) {
      expect(basis.sourceUrl).toBe('https://legislature.vermont.gov/statutes/fullchapter/17/045');
      expect(basis.citation).toMatch(/^17 V\.S\.A\. § 230\d/);
    }
    // The brief's case: 2024 to 2028, the caucus years 2025 and 2027 included, hold no contest.
    for (const year of [2024, 2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: town, year })).toEqual([]);
      expect(rules.contests({ office: county, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'VT', year, holidays: [] });
    expect(() =>
      vtPartyPart.contests(
        { office: { ...town, schedule: 'vt_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('VT party: unknown schedule vt_primary_general'));
    expect(() =>
      vtPartyPart.filingTracks(
        {
          office: { ...town, trackSet: 'vt_party' },
          contest: { date: '2026-08-11', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('VT party: unknown track set vt_party'));
    expect(() => rules.contests({ office: town, year: FIRST_SERVED_YEAR - 1 })).toThrow(RangeError);
    expect(() => rules.contests({ office: town, year: 2101 })).toThrow(RangeError);
  });
});
