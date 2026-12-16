import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AK_PARTY_FIXTURES } from '../../__fixtures__/ak/party/index.ts';
import {
  PARTY_DISTRICT_COMMITTEE_MEMBER,
  PRECINCT_PARTY_COMMITTEE_MEMBER,
} from '../../__fixtures__/ak/party/offices.ts';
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
  AK_PARTY_COMMITTEE,
  AK_PARTY_NO_FILING,
  FIRST_SERVED_YEAR,
  LAST_SERVED_YEAR,
  PARTY_BYLAWS,
  PARTY_DISTRICT_COMMITTEE,
  PRECINCT_COMMITTEE_IF_ORGANIZED,
  PRIMARY_NOMINATES_NO_PARTY,
  STATE_CHAIRPERSON,
  akPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('AK', akPartyPart);

const precinct: OfficeRef = fixtureOffice(
  'AK',
  PRECINCT_PARTY_COMMITTEE_MEMBER,
  'precinct committee member',
);
const district: OfficeRef = fixtureOffice(
  'AK',
  PARTY_DISTRICT_COMMITTEE_MEMBER,
  'party district committee member',
);
const OFFICES = [precinct, district];

const SUITE: StateSuiteInput = {
  state: 'AK',
  rules,
  fixtures: AK_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['elections.alaska.gov', 'akleg.gov'],
  // A precinct or district committee member is chosen under the party's own bylaws, never on a
  // ballot (AS 15.10.170(a), 15.80.008(a)(2)).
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
 * Contests a caller may ask about: the 18 August 2026 primary, which carries no party (AS 15.25.010),
 * and the 3 November 2026 general.
 */
const CONTESTS_2026: readonly ContestRef[] = [
  { date: '2026-08-18', kind: 'primary', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Alaska party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(AK_PARTY_FIXTURES).toEqual([]);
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

  it('party committee seats have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: no party office is on a public ballot.
      for (const year of SERVED_YEARS) {
        for (const office of OFFICES) {
          expect(rules.contests({ office, year })).toEqual([]);
        }
      }
      expect(rules.contests({ office: precinct, year: LAST_SERVED_YEAR })).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ak/party.yaml names each id.
    expect(akPartyPart.family).toBe('party');
    expect(akPartyPart.schedules).toEqual([AK_PARTY_COMMITTEE]);
    expect(akPartyPart.trackSets).toEqual([AK_PARTY_NO_FILING]);
    for (const id of [...akPartyPart.schedules, ...akPartyPart.trackSets]) {
      expect(id).toMatch(/^ak_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(akPartyPart.schedules);
    expect(rules.trackSets).toEqual(akPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of OFFICES) {
        for (const contest of CONTESTS_2026) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a party committee seat; in particular
          // no party_primary track exists under the top-four primary.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(akPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'AK');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    expect(PRECINCT_COMMITTEE_IF_ORGANIZED.quote).toContain(
      'where an organized precinct committee exists',
    );
    expect(PARTY_DISTRICT_COMMITTEE.quote).toContain(
      'a region representing an area larger than a precinct and smaller than the state',
    );
    expect(STATE_CHAIRPERSON.quote).toContain(
      'elected as the highest ranking statewide party executive',
    );
    expect(PARTY_BYLAWS.quote).toContain('submits bylaws to the director');
    expect(PRIMARY_NOMINATES_NO_PARTY.quote).toContain(
      'does not serve to determine the nominee of a political party',
    );
    expect(
      [
        PRECINCT_COMMITTEE_IF_ORGANIZED,
        PARTY_DISTRICT_COMMITTEE,
        STATE_CHAIRPERSON,
        PARTY_BYLAWS,
        PRIMARY_NOMINATES_NO_PARTY,
      ].map((b) => [new URL(b.sourceUrl).hostname, b.citation]),
    ).toEqual([
      ['www.akleg.gov', 'AS 15.10.170(a)'],
      ['www.akleg.gov', 'AS 15.80.010(25)'],
      ['www.akleg.gov', 'AS 15.80.010(41)'],
      ['www.akleg.gov', 'AS 15.80.008(a)(2)'],
      ['www.akleg.gov', 'AS 15.25.010'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'AK', year, holidays: [] });
    expect(() =>
      akPartyPart.contests(
        { office: { ...precinct, schedule: 'ak_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('AK party: unknown schedule ak_primary'));
    expect(() =>
      akPartyPart.filingTracks(
        {
          office: { ...precinct, trackSet: 'ak_top_four' },
          contest: { date: '2026-08-18', kind: 'primary', party: null },
        },
        holidays,
      ),
    ).toThrow(new RangeError('AK party: unknown track set ak_top_four'));
    expect(() => rules.contests({ office: precinct, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      new RangeError('AK party: no rules for 2020'),
    );
    expect(() => rules.contests({ office: district, year: LAST_SERVED_YEAR + 1 })).toThrow(
      RangeError,
    );
  });
});
