import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_PARTY_FIXTURES } from '../../__fixtures__/nm/party/index.ts';
import {
  CENTRAL_COMMITTEE_MEMBER,
  CONVENTION_DELEGATE,
} from '../../__fixtures__/nm/party/offices.ts';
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
  CENTRAL_COMMITTEE,
  DELEGATES,
  FIRST_SERVED_YEAR,
  MEETINGS,
  NM_PARTY_MEETING,
  NM_PARTY_NO_FILING,
  PARTY_RULES,
  nmPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NM', nmPartyPart);

const delegate: OfficeRef = fixtureOffice('NM', CONVENTION_DELEGATE, 'convention delegate');
const member: OfficeRef = fixtureOffice('NM', CENTRAL_COMMITTEE_MEMBER, 'central committee member');

const SUITE: StateSuiteInput = {
  state: 'NM',
  rules,
  fixtures: NM_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['nmonesource.com', 'www.sos.nm.gov'],
  // The party offices are elected at the parties' own meetings, never on a partisan ballot
  // (§ 1-7-3(H)).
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
 * Contests a caller may ask about: the 2026 general election (3 November 2026, the Secretary of
 * State's party information page), once with no party and once with each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = [
  { date: '2026-11-03', kind: 'general', party: null },
  ...['democratic', 'republican'].map((party): ContestRef => ({
    date: '2026-11-03',
    kind: 'general',
    party,
  })),
];

describe('New Mexico party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(NM_PARTY_FIXTURES).toEqual([]);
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
      // The plain case of PIPE-rules-fixtures rule 7: the parties' own meetings elect their
      // delegates and central committee members, and none is a public election.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(rules.contests({ office: member, year })).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nm/party.yaml names each id.
    expect(nmPartyPart.family).toBe('party');
    expect(nmPartyPart.schedules).toEqual([NM_PARTY_MEETING]);
    expect(nmPartyPart.trackSets).toEqual([NM_PARTY_NO_FILING]);
    for (const id of [...nmPartyPart.schedules, ...nmPartyPart.trackSets]) {
      expect(id).toMatch(/^nm_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nmPartyPart.schedules);
    expect(rules.trackSets).toEqual(nmPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        for (const office of [delegate, member]) {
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
    expect(nmPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NM');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party offices follow the code', () => {
    // The rules rest on the Election Code texts read from the Compilation Commission's site.
    expect(MEETINGS.quote).toContain('meetings to elect any party officers, including delegates');
    expect(PARTY_RULES.quote).toContain(
      'a method for selection of state central committee members',
    );
    expect(DELEGATES.quote).toContain('elected according to state party rules');
    expect(CENTRAL_COMMITTEE.quote).toContain(
      'as provided for in the rules of the respective party',
    );
    for (const basis of [MEETINGS, PARTY_RULES, DELEGATES, CENTRAL_COMMITTEE]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('nmonesource.com');
      expect(basis.citation).toMatch(/^NMSA 1978, § 1-[78]-\d+(\.\d+)?\([A-Z]\)$/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NM', year, holidays: [] });
    expect(() =>
      nmPartyPart.contests(
        { office: { ...delegate, schedule: 'nm_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NM party: unknown schedule nm_primary'));
    expect(() =>
      nmPartyPart.filingTracks(
        {
          office: { ...delegate, trackSet: 'nm_partisan' },
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(new RangeError('NM party: unknown track set nm_partisan'));
    expect(() => rules.contests({ office: delegate, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: delegate, year: 2101 })).toThrow(RangeError);
  });
});
