import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_PARTY_FIXTURES } from '../../__fixtures__/mn/party/index.ts';
import { CONVENTION_DELEGATE, PRECINCT_CHAIR } from '../../__fixtures__/mn/party/offices.ts';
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
  CAUCUS_BUSINESS,
  CAUCUS_RESULTS,
  FIRST_SERVED_YEAR,
  MN_PARTY_NO_FILING,
  MN_PARTY_PRECINCT_CAUCUS,
  PRECINCT_CAUCUS,
  mnPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MN', mnPartyPart);

const chair: OfficeRef = fixtureOffice('MN', PRECINCT_CHAIR, 'precinct chair');
const delegate: OfficeRef = fixtureOffice('MN', CONVENTION_DELEGATE, 'convention delegate');

const SUITE: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['www.revisor.mn.gov', 'sos.mn.gov'],
  // The party offices are elected at the parties' precinct caucuses, never on a partisan ballot
  // (202A.14).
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
 * Contests a caller may ask about: the 2026 state primary (11 August 2026) and general (3 November
 * 2026) with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic_farmer_labor', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-08-11', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Minnesota party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(MN_PARTY_FIXTURES).toEqual([]);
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

  it('caucus offices have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: the caucuses of 27 February 2024 and
      // 3 February 2026 elected precinct officers and delegates, and neither was a public election.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: chair, year })).toEqual([]);
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...chair, officeTypeId: 'party-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/mn/party.yaml names each id.
    expect(mnPartyPart.family).toBe('party');
    expect(mnPartyPart.schedules).toEqual([MN_PARTY_PRECINCT_CAUCUS]);
    expect(mnPartyPart.trackSets).toEqual([MN_PARTY_NO_FILING]);
    for (const id of [...mnPartyPart.schedules, ...mnPartyPart.trackSets]) {
      expect(id).toMatch(/^mn_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(mnPartyPart.schedules);
    expect(rules.trackSets).toEqual(mnPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        for (const office of [chair, delegate]) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a caucus office.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(mnPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'MN');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on the statute texts read from the Revisor of Statutes' site.
    expect(PRECINCT_CAUCUS.quote).toContain(
      'there shall be held for every election precinct a party caucus',
    );
    expect(CAUCUS_BUSINESS.quote).toContain('the election of a chair');
    expect(CAUCUS_BUSINESS.quote).toContain(
      'the election of delegates to county or district conventions',
    );
    expect(CAUCUS_RESULTS.quote).toContain('shall certify the names to the chair of the county');
    for (const basis of [PRECINCT_CAUCUS, CAUCUS_BUSINESS, CAUCUS_RESULTS]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('www.revisor.mn.gov');
      expect(basis.citation).toMatch(/^Minn\. Stat\. 202A\.1\d, subd\. \d/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MN', year, holidays: [] });
    expect(() =>
      mnPartyPart.contests(
        { office: { ...chair, schedule: 'mn_state_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('MN party: unknown schedule mn_state_primary_general'));
    expect(() =>
      mnPartyPart.filingTracks(
        {
          office: { ...chair, trackSet: 'mn_partisan' },
          contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MN party: unknown track set mn_partisan'));
    expect(() => rules.contests({ office: chair, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: chair, year: 2101 })).toThrow(RangeError);
  });
});
