import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KY_PARTY_FIXTURES } from '../../__fixtures__/ky/party/index.ts';
import { COUNTY_EXECUTIVE_COMMITTEE_MEMBER } from '../../__fixtures__/ky/party/offices.ts';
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
  CONTENDING_COMMITTEES,
  COUNTY_COMMITTEE,
  FIRST_SERVED_YEAR,
  KY_PARTY_COUNTY_EXECUTIVE,
  KY_PARTY_NO_FILING,
  PARTY_SELF_GOVERNED,
  PRIMARY_NOMINATES,
  kyPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('KY', kyPartyPart);

const member: OfficeRef = fixtureOffice(
  'KY',
  COUNTY_EXECUTIVE_COMMITTEE_MEMBER,
  'county executive committee member',
);

const SUITE: StateSuiteInput = {
  state: 'KY',
  rules,
  fixtures: KY_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  // A county executive committee member is chosen under the party's own authority, never on a
  // partisan ballot by the code's terms (KRS 118.015(1)).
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
 * Contests a caller may ask about: the 19 May 2026 primary of the State Board of Elections' 2026
 * calendar, with each party key of the fragment, and the 3 November general.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-05-19', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Kentucky party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(KY_PARTY_FIXTURES).toEqual([]);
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
      // The plain case of PIPE-rules-fixtures rule 7: the State Board's Election Schedule 2026-2036
      // and its 2026 calendar list no party office among the offices on a ballot.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: member, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...member, officeTypeId: 'party-precinct-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ky/party.yaml names each id.
    expect(kyPartyPart.family).toBe('party');
    expect(kyPartyPart.schedules).toEqual([KY_PARTY_COUNTY_EXECUTIVE]);
    expect(kyPartyPart.trackSets).toEqual([KY_PARTY_NO_FILING]);
    for (const id of [...kyPartyPart.schedules, ...kyPartyPart.trackSets]) {
      expect(id).toMatch(/^ky_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(kyPartyPart.schedules);
    expect(rules.trackSets).toEqual(kyPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of CONTESTS_2026) {
        const kinds = rules.filingTracks({ office: member, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No paper is filed with an election officer for a county executive committee seat.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: member, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(kyPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'KY');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    expect(PARTY_SELF_GOVERNED.quote).toContain(
      'having a constituted authority for its government and regulation',
    );
    expect(COUNTY_COMMITTEE.quote).toContain(
      'submitted by the county executive committee of each political party',
    );
    expect(CONTENDING_COMMITTEES.quote).toContain(
      'recognized by the written certificate of the chair of the state central committee',
    );
    expect(PRIMARY_NOMINATES.quote).toContain(
      'nominate all of its candidates for elective offices',
    );
    expect(
      [PARTY_SELF_GOVERNED, COUNTY_COMMITTEE, CONTENDING_COMMITTEES, PRIMARY_NOMINATES].map((b) => [
        new URL(b.sourceUrl).hostname,
        b.citation,
      ]),
    ).toEqual([
      ['apps.legislature.ky.gov', 'KRS 118.015(1)'],
      ['apps.legislature.ky.gov', 'KRS 117.035(2)(a)3.'],
      ['apps.legislature.ky.gov', 'KRS 117.045(2)'],
      ['apps.legislature.ky.gov', 'KRS 118.105(1)'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'KY', year, holidays: [] });
    expect(() =>
      kyPartyPart.contests(
        { office: { ...member, schedule: 'ky_statewide' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('KY party: unknown schedule ky_statewide'));
    expect(() =>
      kyPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ky_partisan' },
          contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('KY party: unknown track set ky_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });
});
