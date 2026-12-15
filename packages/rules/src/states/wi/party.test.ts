import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WI_PARTY_FIXTURES } from '../../__fixtures__/wi/party/index.ts';
import {
  COMMITTEEMAN_COMMITTEEWOMAN,
  COUNTY_COMMITTEE_OFFICER,
} from '../../__fixtures__/wi/party/offices.ts';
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
  COMBINED_MEETING,
  COMMITTEE_PAPERS,
  ELECTION_AT_MEETING,
  LAST_SERVED_YEAR,
  PARTIES_ELECT,
  WI_PARTY_MEETING,
  wiPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('WI', wiPartyPart);

const committeeman: OfficeRef = fixtureOffice('WI', COMMITTEEMAN_COMMITTEEWOMAN, 'committeeman');
const officer: OfficeRef = fixtureOffice('WI', COUNTY_COMMITTEE_OFFICER, 'county officer');
const OFFICES = [committeeman, officer];

const SUITE: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures: WI_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['docs.legis.wisconsin.gov', 'elections.wi.gov'],
  // The party offices are filled at the party's combined meeting, never on a ballot (8.17(5)(b)).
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
/** The years around the 2024 and 2026 cycles and the next window. */
const YEARS = Array.from({ length: 2032 - 2022 + 1 }, (_, i) => 2022 + i);
/**
 * Contests a caller may ask about: the partisan primaries of 13 August 2024 and 11 August 2026 and
 * the general election of 3 November 2026, with each party key of the fragment.
 */
const PARTIES = ['republican', 'democratic', 'constitution', 'libertarian', 'wisconsin_green'];
const ASKED: readonly ContestRef[] = [
  ...PARTIES.flatMap((party): ContestRef[] => [
    { date: '2024-08-13', kind: 'primary', party },
    { date: '2026-08-11', kind: 'primary', party },
  ]),
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Wisconsin party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No official calendar publishes a date for an office filled at a party meeting (D-380), so
      // the family has no fixture, no case and no declaration; every check but the cycle check
      // passes on that empty set.
      expect(WI_PARTY_FIXTURES).toEqual([]);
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
      // What the empty set stands for: the part gives no contest in any year.
      for (const year of YEARS) {
        for (const office of OFFICES) {
          expect(rules.contests({ office, year })).toEqual([]);
        }
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/wi/party.yaml names each id.
    expect(wiPartyPart.family).toBe('party');
    expect(wiPartyPart.schedules).toEqual([WI_PARTY_MEETING]);
    expect(wiPartyPart.trackSets).toEqual([WI_PARTY_MEETING]);
    for (const id of [...wiPartyPart.schedules, ...wiPartyPart.trackSets]) {
      expect(id).toMatch(/^wi_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(wiPartyPart.schedules);
    expect(rules.trackSets).toEqual(wiPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const office of OFFICES) {
        for (const contest of ASKED) {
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
    expect(wiPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'WI');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party seats chosen at a meeting have no contest and no track', async () => {
    await eachZone(() => {
      for (const office of OFFICES) {
        expect(office.schedule).toBe(WI_PARTY_MEETING);
        expect(office.trackSet).toBe(WI_PARTY_MEETING);
        expect(rules.contests({ office, year: 2026 })).toEqual([]);
        expect(
          rules.filingTracks({
            office,
            contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
          }),
        ).toEqual([]);
      }
    });
  });

  it('party committees follow the code', () => {
    // The rules rest on the statute texts read from the Legislature's site.
    expect(PARTIES_ELECT.quote).toContain(
      'shall elect their party committeemen and committeewomen',
    );
    expect(COMBINED_MEETING.quote).toContain('no sooner than 15 days after the partisan primary');
    expect(ELECTION_AT_MEETING.quote).toContain('shall be filled by election');
    expect(COMMITTEE_PAPERS.quote).toContain('shall be established by the county committee');
    for (const basis of [PARTIES_ELECT, COMBINED_MEETING, ELECTION_AT_MEETING, COMMITTEE_PAPERS]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('docs.legis.wisconsin.gov');
      expect(basis.citation).toMatch(/^Wis\. Stat\. 8\.17\(/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'WI', year, holidays: [] });
    expect(() =>
      wiPartyPart.contests(
        { office: { ...committeeman, schedule: 'wi_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('WI party: unknown schedule wi_general'));
    expect(() =>
      wiPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'wi_partisan' },
          contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('WI party: unknown track set wi_partisan'));
    expect(() => rules.contests({ office: committeeman, year: 2026.5 })).toThrow(RangeError);
    expect(() => rules.contests({ office: committeeman, year: LAST_SERVED_YEAR + 1 })).toThrow(
      RangeError,
    );
  });
});
