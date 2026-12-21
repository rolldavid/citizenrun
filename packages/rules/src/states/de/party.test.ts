// Delaware's party family part. Every expected value is written by hand from 15 Del. C. §§ 101(9),
// 101(11)c., 101(21), 3113 and 3301(d), never from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DE_PARTY_FIXTURES } from '../../__fixtures__/de/party/index.ts';
import { COUNTY_COMMITTEE_MEMBER } from '../../__fixtures__/de/party/offices.ts';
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
  COUNTY_COMMITTEE,
  COUNTY_COMMITTEE_CERTIFIES,
  DE_PARTY_COUNTY_COMMITTEE,
  DE_PARTY_NO_FILING,
  FIRST_SERVED_YEAR,
  LAST_SERVED_YEAR,
  PARTY_OFFICERS_BY_CONVENTION,
  PRIMARY_NOMINATES_ONLY,
  STATE_COMMITTEE_BY_CONVENTION,
  dePartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('DE', dePartyPart);

const member: OfficeRef = fixtureOffice('DE', COUNTY_COMMITTEE_MEMBER, 'county committee member');

const SUITE: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['elections.delaware.gov', 'delcode.delaware.gov'],
  // A county committee member is chosen at the party's own meetings and conventions, never on a
  // ballot (15 Del. C. §§ 101(9), 3113).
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
 * Contests a caller may ask about: the 15 September 2026 state primary of each major party and the
 * 3 November 2026 general (the Department of Elections' 2026 calendar).
 */
const CONTESTS_2026: readonly ContestRef[] = [
  { date: '2026-09-15', kind: 'primary', party: 'democratic' },
  { date: '2026-09-15', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Delaware party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(DE_PARTY_FIXTURES).toEqual([]);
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

  it('county committee seats have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: no party office is on a public ballot.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: member, year }), String(year)).toEqual([]);
      }
      expect(rules.contests({ office: member, year: LAST_SERVED_YEAR })).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/de/party.yaml names each id.
    expect(dePartyPart.family).toBe('party');
    expect(dePartyPart.schedules).toEqual([DE_PARTY_COUNTY_COMMITTEE]);
    expect(dePartyPart.trackSets).toEqual([DE_PARTY_NO_FILING]);
    for (const id of [...dePartyPart.schedules, ...dePartyPart.trackSets]) {
      expect(id).toMatch(/^de_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(dePartyPart.schedules);
    expect(rules.trackSets).toEqual(dePartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        const kinds = rules.filingTracks({ office: member, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a county committee seat; in particular the
        // state primary carries no party_primary track for it (§ 101(11)c.).
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: member, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(dePartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'DE');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    expect(PARTY_OFFICERS_BY_CONVENTION.quote).toContain(
      'for offices within a particular political party',
    );
    expect(PARTY_OFFICERS_BY_CONVENTION.quote).toContain('may be by convention');
    expect(STATE_COMMITTEE_BY_CONVENTION.quote).toContain(
      'elects a state committee and officers of a state committee, by a state convention',
    );
    expect(COUNTY_COMMITTEE.quote).toContain(
      'regularly organized and constituted county committee',
    );
    expect(PRIMARY_NOMINATES_ONLY.quote).toContain(
      'to determine the nominees of that political party for offices at a general election',
    );
    expect(COUNTY_COMMITTEE_CERTIFIES.quote).toContain(
      'the county committee of each political party eligible to place candidates on the ballot',
    );
    expect(
      [
        PARTY_OFFICERS_BY_CONVENTION,
        STATE_COMMITTEE_BY_CONVENTION,
        COUNTY_COMMITTEE,
        PRIMARY_NOMINATES_ONLY,
        COUNTY_COMMITTEE_CERTIFIES,
      ].map((b) => [new URL(b.sourceUrl).hostname, b.citation]),
    ).toEqual([
      ['delcode.delaware.gov', '15 Del. C. § 3113'],
      ['delcode.delaware.gov', '15 Del. C. § 101(21)'],
      ['delcode.delaware.gov', '15 Del. C. § 101(9)'],
      ['delcode.delaware.gov', '15 Del. C. § 101(11)c.'],
      ['delcode.delaware.gov', '15 Del. C. § 3301(d)'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'DE', year, holidays: [] });
    expect(() =>
      dePartyPart.contests(
        { office: { ...member, schedule: 'de_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('DE party: unknown schedule de_primary_general'));
    expect(() =>
      dePartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'de_partisan' },
          contest: { date: '2026-09-15', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('DE party: unknown track set de_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      new RangeError('DE party: no rules for 2020'),
    );
    expect(() => rules.contests({ office: member, year: LAST_SERVED_YEAR + 1 })).toThrow(
      RangeError,
    );
  });
});
