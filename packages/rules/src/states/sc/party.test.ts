import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SC_PARTY_FIXTURES } from '../../__fixtures__/sc/party/index.ts';
import { COUNTY_CHAIRMAN, STATE_COMMITTEE_MEMBER } from '../../__fixtures__/sc/party/offices.ts';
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
  CONVENTION_DATE,
  COUNTY_CONVENTION_ELECTS,
  FIRST_SERVED_YEAR,
  SC_PARTY_COUNTY_CONVENTION,
  SC_PARTY_NO_FILING,
  STATE_COMMITTEE_TERM,
  scPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('SC', scPartyPart);

const chairman: OfficeRef = fixtureOffice('SC', COUNTY_CHAIRMAN, 'county chairman');
const member: OfficeRef = fixtureOffice('SC', STATE_COMMITTEE_MEMBER, 'state committee member');

const SUITE: StateSuiteInput = {
  state: 'SC',
  rules,
  fixtures: SC_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['www.scstatehouse.gov', 'scvotes.gov'],
  // The county chairman and the state committee member are elected by the county convention
  // (§ 7-9-80), never on a partisan ballot.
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
const PARTIES = [
  'alliance',
  'constitution',
  'democratic',
  'forward',
  'green',
  'libertarian',
  'republican',
  'united_citizens',
  'workers',
];
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/**
 * Contests a caller may ask about, worked by hand from § 7-13-15: the 2026 primary on the second
 * Tuesday in June (9 June 2026), its second primary two weeks later (23 June 2026) and the general
 * election (3 November 2026), with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = PARTIES.flatMap((party): ContestRef[] => [
  { date: '2026-06-09', kind: 'primary', party },
  { date: '2026-06-23', kind: 'primary_runoff', party },
  { date: '2026-11-03', kind: 'general', party: null },
]);

describe('South Carolina party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(SC_PARTY_FIXTURES).toEqual([]);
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

  it('county convention offices have no contest in any year', async () => {
    await eachZone(() => {
      // No party office is on a public ballot: the county convention elects them (§ 7-9-80).
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: chairman, year })).toEqual([]);
        expect(rules.contests({ office: member, year })).toEqual([]);
        expect(
          rules.contests({
            office: { ...chairman, officeTypeId: 'party-precinct-committee' },
            year,
          }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/sc/party.yaml names each id.
    expect(scPartyPart.family).toBe('party');
    expect(scPartyPart.schedules).toEqual([SC_PARTY_COUNTY_CONVENTION]);
    expect(scPartyPart.trackSets).toEqual([SC_PARTY_NO_FILING]);
    for (const id of [...scPartyPart.schedules, ...scPartyPart.trackSets]) {
      expect(id).toMatch(/^sc_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(scPartyPart.schedules);
    expect(rules.trackSets).toEqual(scPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of [chairman, member]) {
        for (const contest of CONTESTS_2026) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a county convention office.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('a runoff takes no filing', () => {
    for (const contest of CONTESTS_2026.filter((c) => c.kind === 'primary_runoff')) {
      expect(rules.filingTracks({ office: chairman, contest })).toEqual([]);
    }
  });

  it('no write-in track without a filing rule', () => {
    for (const office of [chairman, member]) {
      for (const contest of CONTESTS_2026) {
        expect(
          rules.filingTracks({ office, contest }).filter((t) => t.track === 'write_in'),
        ).toEqual([]);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(scPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'SC');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on Title 7, Chapter 9 of the Code of Laws on the General Assembly's host.
    expect(COUNTY_CONVENTION_ELECTS.quote).toContain(
      'elect the county chairman, the county vice-chairman and a member of the state committee',
    );
    expect(CONVENTION_DATE.quote).toContain('The county committee shall set the date');
    expect(STATE_COMMITTEE_TERM.quote).toContain('shall continue in office for two years');
    expect(
      [COUNTY_CONVENTION_ELECTS, CONVENTION_DATE, STATE_COMMITTEE_TERM].map((b) => [
        new URL(b.sourceUrl).hostname,
        b.citation,
      ]),
    ).toEqual([
      ['www.scstatehouse.gov', 'S.C. Code § 7-9-80'],
      ['www.scstatehouse.gov', 'S.C. Code § 7-9-70'],
      ['www.scstatehouse.gov', 'S.C. Code § 7-9-90'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'SC', year, holidays: [] });
    expect(() =>
      scPartyPart.contests(
        { office: { ...chairman, schedule: 'sc_county_council' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('SC party: unknown schedule sc_county_council'));
    expect(() =>
      scPartyPart.filingTracks(
        {
          office: { ...chairman, trackSet: 'sc_partisan' },
          contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('SC party: unknown track set sc_partisan'));
    expect(() => rules.contests({ office: chairman, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: chairman, year: 2101 })).toThrow(RangeError);
  });
});
