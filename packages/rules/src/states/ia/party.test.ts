import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IA_PARTY_FIXTURES } from '../../__fixtures__/ia/party/index.ts';
import {
  COUNTY_CONVENTION_DELEGATE,
  PRECINCT_COMMITTEE_MEMBER,
} from '../../__fixtures__/ia/party/offices.ts';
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
  CAUCUS_DATE,
  CAUCUS_RESULTS,
  COMMITTEE_MEMBERS,
  FIRST_SERVED_YEAR,
  IA_PARTY_COUNTY_CHAIR,
  IA_PARTY_NO_FILING,
  IA_PARTY_PRECINCT_CAUCUS,
  PRECINCT_CAUCUS,
  iaPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('IA', iaPartyPart);

const member: OfficeRef = fixtureOffice(
  'IA',
  PRECINCT_COMMITTEE_MEMBER,
  'precinct committee member',
);
const delegate: OfficeRef = fixtureOffice(
  'IA',
  COUNTY_CONVENTION_DELEGATE,
  'county convention delegate',
);

const SUITE: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures: IA_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['www.legis.iowa.gov'],
  // The party offices are elected at the parties' precinct caucuses, never on a partisan ballot
  // (§ 43.4(1)).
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
 * Contests a caller may ask about: the 2026 primary (2 June 2026, Johnson County's 2026 primary
 * page) and general (3 November 2026), with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-06-02', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Iowa party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(IA_PARTY_FIXTURES).toEqual([]);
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
      // D-318: the caucuses of 2024 and 2026 elected committee members and county convention
      // delegates, and none was a public election; no year gives a contest.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: member, year })).toEqual([]);
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(
          rules.contests({
            office: {
              ...member,
              officeTypeId: 'party-committee',
              schedule: IA_PARTY_COUNTY_CHAIR,
            },
            year,
          }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ia/party.yaml names each id.
    expect(iaPartyPart.family).toBe('party');
    expect(iaPartyPart.schedules).toEqual([IA_PARTY_PRECINCT_CAUCUS, IA_PARTY_COUNTY_CHAIR]);
    expect(iaPartyPart.trackSets).toEqual([IA_PARTY_NO_FILING]);
    for (const id of [...iaPartyPart.schedules, ...iaPartyPart.trackSets]) {
      expect(id).toMatch(/^ia_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(iaPartyPart.schedules);
    expect(rules.trackSets).toEqual(iaPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        for (const office of [member, delegate]) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a caucus office, so no write-in track
          // either.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(iaPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'IA');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on the texts of Iowa Code chapter 43 on the Legislature's site.
    expect(PRECINCT_CAUCUS.quote).toContain(
      'party committee members shall be elected at precinct caucuses',
    );
    expect(CAUCUS_DATE.quote).toContain('shall set the date for their caucuses');
    expect(COMMITTEE_MEMBERS.quote).toContain('be elected from each precinct');
    expect(CAUCUS_RESULTS.quote).toContain('certify to the county central committee the names');
    for (const basis of [PRECINCT_CAUCUS, CAUCUS_DATE, COMMITTEE_MEMBERS, CAUCUS_RESULTS]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('www.legis.iowa.gov');
      expect(basis.citation).toMatch(/^Iowa Code § 43\.(4\(\d\)|99)$/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'IA', year, holidays: [] });
    expect(() =>
      iaPartyPart.contests({ office: { ...member, schedule: 'ia_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('IA party: unknown schedule ia_primary'));
    expect(() =>
      iaPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ia_partisan' },
          contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('IA party: unknown track set ia_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });
});
