import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { UT_PARTY_FIXTURES } from '../../__fixtures__/ut/party/index.ts';
import { CONVENTION_DELEGATE, COUNTY_PARTY_OFFICER } from '../../__fixtures__/ut/party/offices.ts';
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
  CONVENTION,
  FIRST_SERVED_YEAR,
  OFFICERS_REPORTED,
  OFFICER_SELECTION,
  UT_PARTY_CONVENTION,
  UT_PARTY_NO_FILING,
  utPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('UT', utPartyPart);

const delegate: OfficeRef = fixtureOffice('UT', CONVENTION_DELEGATE, 'convention delegate');
const officer: OfficeRef = fixtureOffice('UT', COUNTY_PARTY_OFFICER, 'county party officer');

const SUITE: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures: UT_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['le.utah.gov', 'vote.utah.gov'],
  // The party offices are selected at the parties' own meetings, never on a partisan ballot
  // (20A-1-102(14)).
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
 * Contests a caller may ask about: the 2026 regular primary (23 June 2026, the Lieutenant
 * Governor's 2026 candidate manual) and general (3 November 2026) with each party key of the
 * fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-06-23', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Utah party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(UT_PARTY_FIXTURES).toEqual([]);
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

  it('party meeting offices have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: the parties' caucuses and conventions select
      // their delegates and officers, and none is a public election.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(rules.contests({ office: officer, year })).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ut/party.yaml names each id.
    expect(utPartyPart.family).toBe('party');
    expect(utPartyPart.schedules).toEqual([UT_PARTY_CONVENTION]);
    expect(utPartyPart.trackSets).toEqual([UT_PARTY_NO_FILING]);
    for (const id of [...utPartyPart.schedules, ...utPartyPart.trackSets]) {
      expect(id).toMatch(/^ut_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(utPartyPart.schedules);
    expect(rules.trackSets).toEqual(utPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        for (const office of [delegate, officer]) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a party office.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(utPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'UT');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party offices follow the code', () => {
    // The rules rest on the Election Code texts read from the Legislature's site.
    expect(CONVENTION.quote).toContain('at which party officers and delegates are selected');
    expect(OFFICER_SELECTION.quote).toContain('a procedure for selecting party officers');
    expect(OFFICERS_REPORTED.quote).toContain('after the officers are selected');
    for (const basis of [CONVENTION, OFFICER_SELECTION, OFFICERS_REPORTED]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('le.utah.gov');
      expect(basis.citation).toMatch(/^Utah Code 20A-[18]-\d{3}\(\d+\)/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'UT', year, holidays: [] });
    expect(() =>
      utPartyPart.contests(
        { office: { ...delegate, schedule: 'ut_regular' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('UT party: unknown schedule ut_regular'));
    expect(() =>
      utPartyPart.filingTracks(
        {
          office: { ...delegate, trackSet: 'ut_qpp' },
          contest: { date: '2026-06-23', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('UT party: unknown track set ut_qpp'));
    expect(() => rules.contests({ office: delegate, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: delegate, year: 2101 })).toThrow(RangeError);
  });
});
