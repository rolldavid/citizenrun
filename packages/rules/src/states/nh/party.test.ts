import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_PARTY_FIXTURES, NH_PARTY_STATE_TEST_CASES } from '../../__fixtures__/nh/party/index.ts';
import { COUNTY_COMMITTEE_MEMBER } from '../../__fixtures__/nh/party/offices.ts';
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
  CONVENTION_WINDOW,
  COUNTY_COMMITTEE,
  DELEGATE_DISTRICTS,
  FIRST_SERVED_YEAR,
  LOCAL_ORGANIZATION,
  NH_PARTY_NO_FILING,
  NH_PARTY_NO_PUBLIC_ELECTION,
  PARTY_RULES_ALTERNATIVE,
  STATE_DELEGATES,
  nhPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NH', nhPartyPart);

const county: OfficeRef = fixtureOffice('NH', COUNTY_COMMITTEE_MEMBER, 'county committee');

const SUITE: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['gc.nh.gov', 'sos.nh.gov'],
  // The county committee is determined at a party convention, never on a partisan ballot
  // (RSA 667:22).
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
const PARTIES = ['democratic', 'republican'];
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/**
 * Contests a caller may ask about: the 2026 state primary (8 September 2026, the second Tuesday in
 * September) with each party key of the fragment, and the 2026 general (3 November 2026).
 */
const PRIMARY_2026 = '2026-09-08';
const CONTESTS: readonly ContestRef[] = [
  ...PARTIES.map((party): ContestRef => ({ date: PRIMARY_2026, kind: 'primary', party })),
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('New Hampshire party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No official calendar publishes a date for an office with no public election (D-380), so
      // the family has no fixture, no case and no declaration; every check but the cycle check
      // passes on that empty set.
      expect(NH_PARTY_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: county, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('no case needs the state test', () => {
    expect(NH_PARTY_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nh/party.yaml names each id.
    expect(nhPartyPart.family).toBe('party');
    expect(nhPartyPart.schedules).toEqual([NH_PARTY_NO_PUBLIC_ELECTION]);
    expect(nhPartyPart.trackSets).toEqual([NH_PARTY_NO_FILING]);
    for (const id of [...nhPartyPart.schedules, ...nhPartyPart.trackSets]) {
      expect(id).toMatch(/^nh_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nhPartyPart.schedules);
    expect(rules.trackSets).toEqual(nhPartyPart.trackSets);
    expect(nhPartyPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS) {
        const kinds = rules.filingTracks({ office: county, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a convention-chosen seat.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: county, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(nhPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-03');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NH');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party seats file for the primary only where the code puts them on the ballot', () => {
    // The brief's case: the county committee is not on the primary ballot (RSA 667:22), so the
    // 2026 primary gives it no party_primary track and no independent track.
    for (const party of PARTIES) {
      const tracks = rules.filingTracks({
        office: county,
        contest: { date: PRIMARY_2026, kind: 'primary', party },
      });
      expect(tracks).toEqual([]);
    }
    // The office on the primary ballot is the delegate to the state convention, elected by state
    // representative district (RSA 653:6, 662:6), which this part does not serve.
    expect(STATE_DELEGATES.quote).toContain(
      'the voters in each state representative district shall elect delegates',
    );
    expect(DELEGATE_DISTRICTS.quote).toContain(
      'in the same manner and in the same proportion as state representative districts',
    );
  });

  it('party seats chosen at a convention have no contest', () => {
    // RSA 667:21, I gives a window the state chairman calls in, never a date.
    expect(CONVENTION_WINDOW.quote).toContain(
      'Not earlier than the third Tuesday of September following any primary, and not later than the last Tuesday of October',
    );
    expect(PARTY_RULES_ALTERNATIVE.quote).toContain('provide for an alternative method');
    expect(COUNTY_COMMITTEE.quote).toContain(
      'shall determine the membership of a county committee for their party either in said state convention or in county convention',
    );
    expect(LOCAL_ORGANIZATION.quote).toContain(
      'may effect such an organization as they may deem expedient',
    );
    for (const basis of [CONVENTION_WINDOW, PARTY_RULES_ALTERNATIVE, COUNTY_COMMITTEE]) {
      expect(basis.sourceUrl).toBe('https://gc.nh.gov/rsa/html/LXIII/667/667-mrg.htm');
      expect(basis.citation).toMatch(/^RSA 667:2[12]/);
    }
    // The primary years and the years between hold no contest.
    for (const year of [2024, 2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: county, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NH', year, holidays: [] });
    expect(() =>
      nhPartyPart.contests(
        { office: { ...county, schedule: 'nh_county_biennial' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NH party: unknown schedule nh_county_biennial'));
    expect(() =>
      nhPartyPart.filingTracks(
        {
          office: { ...county, trackSet: 'nh_county_partisan' },
          contest: { date: PRIMARY_2026, kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('NH party: unknown track set nh_county_partisan'));
    expect(() => rules.contests({ office: county, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: county, year: 2101 })).toThrow(RangeError);
  });
});
