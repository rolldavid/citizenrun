import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OK_PARTY_FIXTURES } from '../../__fixtures__/ok/party/index.ts';
import {
  COUNTY_CENTRAL_COMMITTEE_CHAIR,
  COUNTY_CENTRAL_COMMITTEE_MEMBER,
} from '../../__fixtures__/ok/party/offices.ts';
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
  CHAIR_OF_COMMITTEE,
  COMMITTEE_MAY_NOT_EXIST,
  COMMITTEE_MEMBERS,
  COUNTY_CHAIR,
  FIRST_SERVED_YEAR,
  LAST_SERVED_YEAR,
  OK_PARTY_COUNTY_CENTRAL_COMMITTEE,
  OK_PARTY_NO_FILING,
  PRIMARY_NOMINATES,
  okPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('OK', okPartyPart);

const chair: OfficeRef = fixtureOffice('OK', COUNTY_CENTRAL_COMMITTEE_CHAIR, 'county chair');
const member: OfficeRef = fixtureOffice(
  'OK',
  COUNTY_CENTRAL_COMMITTEE_MEMBER,
  'county central committee member',
);
const OFFICES = [chair, member];

const SUITE: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures: OK_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['oklahoma.gov', 'oklegislature.gov'],
  // A county chair or committee member is chosen as the party determines, never on a partisan
  // ballot by the code's terms (26 O.S. §§ 1-102, 2-111).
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
 * Contests a caller may ask about: the 16 June 2026 primary and 25 August 2026 runoff primary of
 * the State Election Board's 2026 statutory dates, with each party key of the fragment, and the
 * 3 November general.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'libertarian', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-06-16', kind: 'primary', party },
    { date: '2026-08-25', kind: 'primary_runoff', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Oklahoma party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(OK_PARTY_FIXTURES).toEqual([]);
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

  it('county central committee offices have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: the State Election Board's 2026 statutory
      // dates and deadlines list no party office among the offices on a ballot.
      for (const year of SERVED_YEARS) {
        for (const office of OFFICES) {
          expect(rules.contests({ office, year })).toEqual([]);
        }
        expect(
          rules.contests({ office: { ...member, officeTypeId: 'party-precinct-committee' }, year }),
        ).toEqual([]);
      }
      expect(rules.contests({ office: chair, year: LAST_SERVED_YEAR })).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ok/party.yaml names each id.
    expect(okPartyPart.family).toBe('party');
    expect(okPartyPart.schedules).toEqual([OK_PARTY_COUNTY_CENTRAL_COMMITTEE]);
    expect(okPartyPart.trackSets).toEqual([OK_PARTY_NO_FILING]);
    for (const id of [...okPartyPart.schedules, ...okPartyPart.trackSets]) {
      expect(id).toMatch(/^ok_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(okPartyPart.schedules);
    expect(rules.trackSets).toEqual(okPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of OFFICES) {
        for (const contest of CONTESTS_2026) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // No paper is filed with an election officer for a county chair or committee seat, and a
          // runoff primary takes no filing of its own.
          expect(kinds).toEqual([]);
          expect(rules.certificationDate({ office, contest })).toBeNull();
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(okPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'OK');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    expect(COMMITTEE_MAY_NOT_EXIST.quote).toContain(
      'if there is no county central committee for a party in a county',
    );
    expect(COUNTY_CHAIR.quote).toContain('the county chair of each political party');
    expect(CHAIR_OF_COMMITTEE.quote).toContain('the chair of the county central committees');
    expect(COMMITTEE_MEMBERS.quote).toContain(
      'at least two members of each county central committee',
    );
    expect(PRIMARY_NOMINATES.quote).toContain(
      'shall nominate its candidates for the offices to be filled at the next succeeding General Election',
    );
    expect(
      [
        COMMITTEE_MAY_NOT_EXIST,
        COUNTY_CHAIR,
        CHAIR_OF_COMMITTEE,
        COMMITTEE_MEMBERS,
        PRIMARY_NOMINATES,
      ].map((b) => [new URL(b.sourceUrl).hostname, b.citation]),
    ).toEqual([
      ['oklegislature.gov', '26 O.S. § 2-111'],
      ['oklegislature.gov', '26 O.S. § 9-115'],
      ['oklegislature.gov', '26 O.S. § 14-115.5(B)'],
      ['oklegislature.gov', '26 O.S. § 2-111'],
      ['oklegislature.gov', '26 O.S. § 1-102'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'OK', year, holidays: [] });
    expect(() =>
      okPartyPart.contests(
        { office: { ...member, schedule: 'ok_quadrennial' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('OK party: unknown schedule ok_quadrennial'));
    expect(() =>
      okPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ok_partisan' },
          contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('OK party: unknown track set ok_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      new RangeError('OK party: no rules for 2020'),
    );
    expect(() => rules.contests({ office: member, year: LAST_SERVED_YEAR + 1 })).toThrow(
      RangeError,
    );
  });
});
