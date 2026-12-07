import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { HI_PARTY_FIXTURES } from '../../__fixtures__/hi/party/index.ts';
import { COUNTY_COMMITTEE_OFFICER } from '../../__fixtures__/hi/party/offices.ts';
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
  FIRST_SERVED_YEAR,
  HI_PARTY_MEETING,
  HI_PARTY_NO_FILING,
  OFFICERS_LISTED,
  PARTY_ORGANIZATION,
  PARTY_RULES,
  PRIMARY_NOMINATES,
  hiPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('HI', hiPartyPart);

const officer: OfficeRef = fixtureOffice(
  'HI',
  COUNTY_COMMITTEE_OFFICER,
  'county committee officer',
);

const SUITE: StateSuiteInput = {
  state: 'HI',
  rules,
  fixtures: HI_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['data.capitol.hawaii.gov', 'elections.hawaii.gov'],
  // The party offices are the parties' own committee officers, never on a partisan ballot
  // (HRS §§ 11-61(a), 11-64).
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
 * Contests a caller may ask about: the 2026 primary (the second Saturday of August, HRS § 12-2) and
 * general with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = [
  'democratic',
  'green',
  'libertarian',
  'republican',
].flatMap((party): ContestRef[] => [
  { date: '2026-08-08', kind: 'primary', party },
  { date: '2026-11-03', kind: 'general', party: null },
]);

describe('Hawaii party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(HI_PARTY_FIXTURES).toEqual([]);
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

  it('party committee officers have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: each party chooses its county committee
      // officers under its own rules, and no public election does.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: officer, year })).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/hi/party.yaml names each id.
    expect(hiPartyPart.family).toBe('party');
    expect(hiPartyPart.schedules).toEqual([HI_PARTY_MEETING]);
    expect(hiPartyPart.trackSets).toEqual([HI_PARTY_NO_FILING]);
    for (const id of [...hiPartyPart.schedules, ...hiPartyPart.trackSets]) {
      expect(id).toMatch(/^hi_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(hiPartyPart.schedules);
    expect(rules.trackSets).toEqual(hiPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        const kinds = rules.filingTracks({ office: officer, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a party office.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: officer, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(hiPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'HI');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party offices follow the code', () => {
    // The rules rest on the Revised Statutes read from the Legislature's own host.
    expect(PARTY_ORGANIZATION.quote).toContain(
      'a regularly constituted central committee and county committees in each county other than Kalawao',
    );
    expect(PARTY_RULES.quote).toContain('All parties must file their rules');
    expect(OFFICERS_LISTED.quote).toContain(
      'officers of the central committee and of the respective county committees',
    );
    expect(PRIMARY_NOMINATES.quote).toContain('All candidates for elective office');
    for (const basis of [PARTY_ORGANIZATION, PARTY_RULES, OFFICERS_LISTED, PRIMARY_NOMINATES]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('data.capitol.hawaii.gov');
      expect(basis.citation).toMatch(/^HRS § 1[12]-\d+/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'HI', year, holidays: [] });
    expect(() =>
      hiPartyPart.contests(
        { office: { ...officer, schedule: 'hi_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('HI party: unknown schedule hi_primary'));
    expect(() =>
      hiPartyPart.filingTracks(
        {
          office: { ...officer, trackSet: 'hi_partisan' },
          contest: { date: '2026-08-08', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('HI party: unknown track set hi_partisan'));
    expect(() => rules.contests({ office: officer, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: officer, year: 2101 })).toThrow(RangeError);
  });
});
