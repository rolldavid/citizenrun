import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MS_PARTY_FIXTURES } from '../../__fixtures__/ms/party/index.ts';
import { COUNTY_EXECUTIVE_COMMITTEE_MEMBER } from '../../__fixtures__/ms/party/offices.ts';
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
  COMMITTEE_SELECTION,
  FIRST_SERVED_YEAR,
  MS_PARTY_COUNTY_EXECUTIVE,
  MS_PARTY_NO_FILING,
  STATE_CONVENTION,
  TEMPORARY_COMMITTEE,
  msPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MS', msPartyPart);

const member: OfficeRef = fixtureOffice(
  'MS',
  COUNTY_EXECUTIVE_COMMITTEE_MEMBER,
  'county executive committee member',
);

const SUITE: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures: MS_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['billstatus.ls.state.ms.us', 'www.sos.ms.gov'],
  // A county executive committee member is selected as the party determines, never on a partisan
  // ballot (§ 23-15-1053).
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
 * Contests a caller may ask about: the 2027 primary (3 August 2027), its runoff (31 August 2027) and
 * the general (2 November 2027), with each party key of the fragment.
 */
const CONTESTS_2027: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2027-08-03', kind: 'primary', party },
    { date: '2027-08-31', kind: 'primary_runoff', party },
    { date: '2027-11-02', kind: 'general', party: null },
  ],
);

describe('Mississippi party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(MS_PARTY_FIXTURES).toEqual([]);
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

  it('county executive committees have no contest in any year', async () => {
    await eachZone(() => {
      // The plain case of PIPE-rules-fixtures rule 7: no county executive committee seat was on the
      // Secretary of State's 2023 Democratic or Republican statewide primary sample ballot.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: member, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...member, officeTypeId: 'party-precinct-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ms/party.yaml names each id.
    expect(msPartyPart.family).toBe('party');
    expect(msPartyPart.schedules).toEqual([MS_PARTY_COUNTY_EXECUTIVE]);
    expect(msPartyPart.trackSets).toEqual([MS_PARTY_NO_FILING]);
    for (const id of [...msPartyPart.schedules, ...msPartyPart.trackSets]) {
      expect(id).toMatch(/^ms_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(msPartyPart.schedules);
    expect(rules.trackSets).toEqual(msPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2027) {
        const kinds = rules.filingTracks({ office: member, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a county executive committee seat.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: member, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(msPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2027-01-04');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'MS');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on the statute texts: Laws 2017, ch. 441 on the Legislature's bill status host,
    // and the Secretary of State's political party pamphlet, which sets out § 23-15-1054.
    expect(COMMITTEE_SELECTION.quote).toContain(
      'the State Executive Committee of each political party shall determine the method and procedures',
    );
    expect(STATE_CONVENTION.quote).toContain(
      'the state convention that selected them as members of the state executive committee',
    );
    expect(TEMPORARY_COMMITTEE.quote).toContain(
      'shall select a temporary county executive committee',
    );
    expect(
      [COMMITTEE_SELECTION, STATE_CONVENTION, TEMPORARY_COMMITTEE].map((b) => [
        new URL(b.sourceUrl).hostname,
        b.citation,
      ]),
    ).toEqual([
      ['billstatus.ls.state.ms.us', 'Miss. Code Ann. § 23-15-1053'],
      ['billstatus.ls.state.ms.us', 'Miss. Code Ann. § 23-15-1057(1)'],
      ['www.sos.ms.gov', 'Miss. Code Ann. § 23-15-1054(1)'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MS', year, holidays: [] });
    expect(() =>
      msPartyPart.contests(
        { office: { ...member, schedule: 'ms_state_county' }, year: 2027 },
        holidays,
      ),
    ).toThrow(new RangeError('MS party: unknown schedule ms_state_county'));
    expect(() =>
      msPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ms_partisan' },
          contest: { date: '2027-08-03', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MS party: unknown track set ms_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });
});
