import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NE_PARTY_FIXTURES } from '../../__fixtures__/ne/party/index.ts';
import { COUNTY_CONVENTION_DELEGATE } from '../../__fixtures__/ne/party/offices.ts';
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
  CONVENTION_QUOTA,
  COUNTY_CONVENTIONS,
  FIRST_SERVED_YEAR,
  NE_PARTY_NO_FILING,
  NE_PARTY_NO_PUBLIC_ELECTION,
  PRIMARY_PURPOSES,
  nePartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NE', nePartyPart);

const delegate: OfficeRef = fixtureOffice('NE', COUNTY_CONVENTION_DELEGATE, 'county delegate');

const SUITE: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures: NE_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['nebraskalegislature.gov', 'sos.nebraska.gov'],
  // The party offices are chosen at party conventions, never on a partisan ballot (32-707).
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
/** A contest a caller may ask about: the 2026 statewide primary, with each party key of the fragment. */
const PRIMARY_2026: readonly ContestRef[] = [
  'republican',
  'democratic',
  'libertarian',
  'legal_marijuana_now',
  'nebraska_working_people',
  'america_first',
].map((party) => ({ date: '2026-05-12', kind: 'primary', party }));

describe('Nebraska party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No official calendar publishes a date for an office with no public election (D-380), so
      // the family has no fixture, no case and no declaration; every check but the cycle check
      // passes on that empty set.
      expect(NE_PARTY_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...delegate, officeTypeId: 'party-committee' }, year }),
        ).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ne/party.yaml names each id.
    expect(nePartyPart.family).toBe('party');
    expect(nePartyPart.schedules).toEqual([NE_PARTY_NO_PUBLIC_ELECTION]);
    expect(nePartyPart.trackSets).toEqual([NE_PARTY_NO_FILING]);
    for (const id of [...nePartyPart.schedules, ...nePartyPart.trackSets]) {
      expect(id).toMatch(/^ne_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nePartyPart.schedules);
    expect(rules.trackSets).toEqual(nePartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of PRIMARY_2026) {
        const kinds = rules.filingTracks({ office: delegate, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a convention delegate.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: delegate, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(nePartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NE');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on the three statute texts read from the Legislature's site.
    expect(PRIMARY_PURPOSES.quote).not.toMatch(/delegates/);
    expect(PRIMARY_PURPOSES.quote).toContain('in each presidential election year');
    expect(COUNTY_CONVENTIONS.quote).toContain('may conduct county conventions');
    expect(CONVENTION_QUOTA.quote).toContain('as established by the political party');
    for (const basis of [PRIMARY_PURPOSES, COUNTY_CONVENTIONS, CONVENTION_QUOTA]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('nebraskalegislature.gov');
      expect(basis.citation).toMatch(/^Neb\. Rev\. Stat\. 32-\d{3}/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NE', year, holidays: [] });
    expect(() =>
      nePartyPart.contests(
        { office: { ...delegate, schedule: 'ne_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NE party: unknown schedule ne_general'));
    expect(() =>
      nePartyPart.filingTracks(
        {
          office: { ...delegate, trackSet: 'ne_partisan' },
          contest: { date: '2026-05-12', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('NE party: unknown track set ne_partisan'));
    expect(() => rules.contests({ office: delegate, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: delegate, year: 2101 })).toThrow(RangeError);
  });
});
