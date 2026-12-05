import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ME_PARTY_FIXTURES } from '../../__fixtures__/me/party/index.ts';
import {
  COUNTY_COMMITTEE_MEMBER,
  MUNICIPAL_COMMITTEE_MEMBER,
} from '../../__fixtures__/me/party/offices.ts';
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
  CAUCUS_ELECTS_COMMITTEE,
  CAUCUS_TIME,
  COUNTY_COMMITTEE,
  FIRST_SERVED_YEAR,
  ME_PARTY_NO_FILING,
  ME_PARTY_NO_PUBLIC_ELECTION,
  MUNICIPAL_CAUCUS,
  PARTY_MEMBERS_GOVERN,
  mePartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('ME', mePartyPart);

const municipal: OfficeRef = fixtureOffice('ME', MUNICIPAL_COMMITTEE_MEMBER, 'municipal committee');
const county: OfficeRef = fixtureOffice('ME', COUNTY_COMMITTEE_MEMBER, 'county committee');

const SUITE: StateSuiteInput = {
  state: 'ME',
  rules,
  fixtures: ME_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['legislature.maine.gov', 'lldc.mainelegislature.org'],
  // The party offices are chosen at caucuses and conventions, never on a partisan ballot (§311, §321).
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
const PARTIES = ['democratic', 'green_independent', 'libertarian', 'republican'];
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/**
 * Contests a caller may ask about: the 2024 and 2026 primaries (11 June 2024 and 9 June 2026, the
 * Secretary of State's Candidate's Guides) and the 2026 general, with each party key of the fragment.
 */
const CONTESTS: readonly ContestRef[] = [
  ...PARTIES.map((party): ContestRef => ({ date: '2024-06-11', kind: 'primary', party })),
  ...PARTIES.map((party): ContestRef => ({ date: '2026-06-09', kind: 'primary', party })),
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Maine party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No official calendar publishes a date for an office with no public election (D-380), so
      // the family has no fixture, no case and no declaration; every check but the cycle check
      // passes on that empty set.
      expect(ME_PARTY_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: municipal, year })).toEqual([]);
        expect(rules.contests({ office: county, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/me/party.yaml names each id.
    expect(mePartyPart.family).toBe('party');
    expect(mePartyPart.schedules).toEqual([ME_PARTY_NO_PUBLIC_ELECTION]);
    expect(mePartyPart.trackSets).toEqual([ME_PARTY_NO_FILING]);
    for (const id of [...mePartyPart.schedules, ...mePartyPart.trackSets]) {
      expect(id).toMatch(/^me_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(mePartyPart.schedules);
    expect(rules.trackSets).toEqual(mePartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of [municipal, county]) {
        for (const contest of CONTESTS) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a caucus or convention seat.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(mePartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'ME');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('caucus parties get no election', () => {
    // §311(2) gives a window, never a date: each committee calls its own caucus day.
    expect(CAUCUS_TIME.quote).toBe(
      'A biennial municipal caucus of any party must be held during the general election year before March 20th.',
    );
    expect(MUNICIPAL_CAUCUS.quote).toContain('may be held by any political party');
    expect(CAUCUS_ELECTS_COMMITTEE.quote).toContain(
      'call a special caucus for the purpose of electing the committee',
    );
    expect(PARTY_MEMBERS_GOVERN.quote).toContain(
      'shall determine the method of election, the terms of office',
    );
    expect(COUNTY_COMMITTEE.quote).toContain('from persons nominated at municipal caucuses');
    for (const basis of [
      MUNICIPAL_CAUCUS,
      CAUCUS_TIME,
      CAUCUS_ELECTS_COMMITTEE,
      PARTY_MEMBERS_GOVERN,
      COUNTY_COMMITTEE,
    ]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('legislature.maine.gov');
      expect(basis.citation).toMatch(/^21-A M\.R\.S\. §3\d{2}/);
    }
    // The caucus window of each general election year holds no contest.
    for (const year of [2024, 2026, 2028]) {
      expect(rules.contests({ office: municipal, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'ME', year, holidays: [] });
    expect(() =>
      mePartyPart.contests(
        { office: { ...municipal, schedule: 'me_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ME party: unknown schedule me_primary_general'));
    expect(() =>
      mePartyPart.filingTracks(
        {
          office: { ...municipal, trackSet: 'me_party' },
          contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('ME party: unknown track set me_party'));
    expect(() => rules.contests({ office: municipal, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: municipal, year: 2101 })).toThrow(RangeError);
  });
});
