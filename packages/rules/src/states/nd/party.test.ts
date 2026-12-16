import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ND_PARTY_FIXTURES } from '../../__fixtures__/nd/party/index.ts';
import { PRECINCT_COMMITTEEMAN } from '../../__fixtures__/nd/party/offices.ts';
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
  CAUCUS_CALL,
  DISTRICT_CAUCUS,
  FIRST_SERVED_YEAR,
  ND_PARTY_CAUCUS,
  ND_PARTY_NO_FILING,
  PRECINCT_COMMITTEEMEN,
  ndPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('ND', ndPartyPart);

const committeeman: OfficeRef = fixtureOffice('ND', PRECINCT_COMMITTEEMAN, 'precinct committeeman');

const SUITE: StateSuiteInput = {
  state: 'ND',
  rules,
  fixtures: ND_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['ndlegis.gov', 'www.sos.nd.gov'],
  // The party office is elected at the legislative district party's caucus, never on a partisan
  // ballot (16.1-03-01, 16.1-03-03).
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
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/**
 * Contests a caller may ask about: the 2026 primary (9 June 2026, the second Tuesday in June) and
 * general (3 November 2026) with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = [
  'democratic_nonpartisan_league',
  'republican',
].flatMap((party): ContestRef[] => [
  { date: '2026-06-09', kind: 'primary', party },
  { date: '2026-11-03', kind: 'general', party: null },
]);

describe('North Dakota party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(ND_PARTY_FIXTURES).toEqual([]);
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
      // The cycle check asks for a 2024 and a 2026 date, and no contest of this family has one.
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('party seats chosen at caucus have no contest', async () => {
    await eachZone(() => {
      // The brief's case, 2024 to 2028 (D-318), and every other year to 2032: the caucuses of the
      // legislative district parties are the parties' own, never a public election.
      for (const year of [2024, 2025, 2026, 2027, 2028]) {
        expect(rules.contests({ office: committeeman, year })).toEqual([]);
      }
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: committeeman, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...committeeman, officeTypeId: 'party-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nd/party.yaml names each id.
    expect(ndPartyPart.family).toBe('party');
    expect(ndPartyPart.schedules).toEqual([ND_PARTY_CAUCUS]);
    expect(ndPartyPart.trackSets).toEqual([ND_PARTY_NO_FILING]);
    for (const id of [...ndPartyPart.schedules, ...ndPartyPart.trackSets]) {
      expect(id).toMatch(/^nd_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(ndPartyPart.schedules);
    expect(rules.trackSets).toEqual(ndPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        const kinds = rules.filingTracks({ office: committeeman, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a caucus office.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: committeeman, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(ndPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'ND');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on chapter 16.1-03 as the Legislative Assembly's site publishes it.
    expect(DISTRICT_CAUCUS.quote).toContain('a party caucus must be held by every legislative');
    expect(DISTRICT_CAUCUS.quote).toContain('may organize the caucus by precinct');
    expect(CAUCUS_CALL.quote).toContain('shall set the date and time for the party caucus');
    expect(PRECINCT_COMMITTEEMEN.quote).toContain(
      'is entitled to elect one precinct committeeman for each two hundred fifty votes',
    );
    for (const basis of [DISTRICT_CAUCUS, CAUCUS_CALL, PRECINCT_COMMITTEEMEN]) {
      expect(basis.sourceUrl).toBe('https://ndlegis.gov/cencode/t16-1c03.pdf');
      expect(basis.citation).toMatch(/^N\.D\.C\.C\. § 16\.1-03-0\d/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'ND', year, holidays: [] });
    expect(() =>
      ndPartyPart.contests(
        { office: { ...committeeman, schedule: 'nd_house' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ND party: unknown schedule nd_house'));
    expect(() =>
      ndPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'nd_partisan' },
          contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('ND party: unknown track set nd_partisan'));
    expect(() => rules.contests({ office: committeeman, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeman, year: 2101 })).toThrow(RangeError);
  });
});
