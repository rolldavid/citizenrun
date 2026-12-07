import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CO_PARTY_FIXTURES } from '../../__fixtures__/co/party/index.ts';
import {
  COUNTY_ASSEMBLY_DELEGATE,
  PRECINCT_COMMITTEEPERSON,
} from '../../__fixtures__/co/party/offices.ts';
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
  CAUCUS_RESULTS,
  CAUCUS_WINDOW,
  COMMITTEEPERSONS,
  CO_PARTY_CAUCUS,
  CO_PARTY_NO_FILING,
  FIRST_SERVED_YEAR,
  PRECINCT_CAUCUS,
  coPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('CO', coPartyPart);

const committeeperson: OfficeRef = fixtureOffice(
  'CO',
  PRECINCT_COMMITTEEPERSON,
  'precinct committeeperson',
);
const delegate: OfficeRef = fixtureOffice(
  'CO',
  COUNTY_ASSEMBLY_DELEGATE,
  'county assembly delegate',
);

const SUITE: StateSuiteInput = {
  state: 'CO',
  rules,
  fixtures: CO_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['olls.info'],
  // The party offices are elected at the parties' precinct caucuses, never on a partisan ballot
  // (1-3-102).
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
 * Contests a caller may ask about: the 2026 state primary (30 June 2026) and general (3 November
 * 2026) of the Secretary of State's 2026 election calendar, with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-06-30', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Colorado party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(CO_PARTY_FIXTURES).toEqual([]);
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

  it('caucus seats have no contest', async () => {
    await eachZone(() => {
      // D-318: the caucuses of March 2024 and March 2026 elected precinct committeepersons and
      // county assembly delegates, and none was a public election; no year gives a contest.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: committeeperson, year })).toEqual([]);
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...committeeperson, officeTypeId: 'party-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/co/party.yaml names each id.
    expect(coPartyPart.family).toBe('party');
    expect(coPartyPart.schedules).toEqual([CO_PARTY_CAUCUS]);
    expect(coPartyPart.trackSets).toEqual([CO_PARTY_NO_FILING]);
    for (const id of [...coPartyPart.schedules, ...coPartyPart.trackSets]) {
      expect(id).toMatch(/^co_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(coPartyPart.schedules);
    expect(rules.trackSets).toEqual(coPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        for (const office of [committeeperson, delegate]) {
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
    expect(coPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'CO');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on the statute texts of the Colorado Revised Statutes, title 1.
    expect(PRECINCT_CAUCUS.quote).toContain(
      'Precinct committeepersons and delegates to county assemblies must be elected at precinct caucuses',
    );
    expect(CAUCUS_WINDOW.quote).toContain('in each even-numbered year');
    expect(COMMITTEEPERSONS.quote).toContain('shall also elect two precinct committeepersons');
    expect(CAUCUS_RESULTS.quote).toContain(
      'certified to the county assembly of the political party',
    );
    for (const basis of [PRECINCT_CAUCUS, CAUCUS_WINDOW, COMMITTEEPERSONS, CAUCUS_RESULTS]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('olls.info');
      expect(basis.citation).toMatch(/^C\.R\.S\. 1-3-102\(\d\)\(a\)/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'CO', year, holidays: [] });
    expect(() =>
      coPartyPart.contests(
        { office: { ...committeeperson, schedule: 'co_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('CO party: unknown schedule co_primary'));
    expect(() =>
      coPartyPart.filingTracks(
        {
          office: { ...committeeperson, trackSet: 'co_major_party' },
          contest: { date: '2026-06-30', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('CO party: unknown track set co_major_party'));
    expect(() => rules.contests({ office: committeeperson, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeperson, year: 2101 })).toThrow(RangeError);
  });
});
