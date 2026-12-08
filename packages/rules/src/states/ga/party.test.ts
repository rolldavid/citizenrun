import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { GA_PARTY_FIXTURES } from '../../__fixtures__/ga/party/index.ts';
import { COUNTY_EXECUTIVE_COMMITTEE_MEMBER } from '../../__fixtures__/ga/party/offices.ts';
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
  COUNTY_COMMITTEE,
  FIRST_SERVED_YEAR,
  GA_PARTY_COUNTY_EXECUTIVE,
  GA_PARTY_NO_FILING,
  PARTY_RULE_PRIMARY,
  gaPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('GA', gaPartyPart);

const member: OfficeRef = fixtureOffice(
  'GA',
  COUNTY_EXECUTIVE_COMMITTEE_MEMBER,
  'county executive committee member',
);

const SUITE: StateSuiteInput = {
  state: 'GA',
  rules,
  fixtures: GA_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['dlg.usg.edu'],
  // A county executive committee member is selected as the party's state executive committee
  // determines, never on a partisan ballot by the code's terms (§ 21-2-111(a)).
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
 * Contests a caller may ask about: the 19 May 2026 general primary of the county boards' sample
 * ballots, with each party key of the fragment, and the November general.
 */
const CONTESTS_2026: readonly ContestRef[] = ['democratic', 'republican'].flatMap(
  (party): ContestRef[] => [
    { date: '2026-05-19', kind: 'primary', party },
    { date: '2026-11-03', kind: 'general', party: null },
  ],
);

describe('Georgia party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(GA_PARTY_FIXTURES).toEqual([]);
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
      // county boards' 2026 Democratic or Republican general primary sample ballots.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: member, year })).toEqual([]);
        expect(
          rules.contests({ office: { ...member, officeTypeId: 'party-precinct-committee' }, year }),
        ).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ga/party.yaml names each id.
    expect(gaPartyPart.family).toBe('party');
    expect(gaPartyPart.schedules).toEqual([GA_PARTY_COUNTY_EXECUTIVE]);
    expect(gaPartyPart.trackSets).toEqual([GA_PARTY_NO_FILING]);
    for (const id of [...gaPartyPart.schedules, ...gaPartyPart.trackSets]) {
      expect(id).toMatch(/^ga_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(gaPartyPart.schedules);
    expect(rules.trackSets).toEqual(gaPartyPart.trackSets);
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
    expect(gaPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'GA');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party committees follow the code', () => {
    // The rules rest on Ga. L. 2001, p. 240, §§ 6 and 7 (Act 165, H.B. 479), which wrote
    // § 21-2-111(a) and § 21-2-131(a)(3) as they read.
    expect(COMMITTEE_SELECTION.quote).toContain(
      'selected in the manner determined by the state executive committee',
    );
    expect(COUNTY_COMMITTEE.quote).toContain(
      'a county executive committee in each county in which it holds a primary',
    );
    expect(PARTY_RULE_PRIMARY.quote).toContain('according to party rule');
    expect(
      [COMMITTEE_SELECTION, COUNTY_COMMITTEE, PARTY_RULE_PRIMARY].map((b) => [
        new URL(b.sourceUrl).hostname,
        b.citation,
      ]),
    ).toEqual([
      ['dlg.usg.edu', 'O.C.G.A. § 21-2-111(a)'],
      ['dlg.usg.edu', 'O.C.G.A. § 21-2-111(a)'],
      ['dlg.usg.edu', 'O.C.G.A. § 21-2-131(a)(3)'],
    ]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'GA', year, holidays: [] });
    expect(() =>
      gaPartyPart.contests(
        { office: { ...member, schedule: 'ga_general_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('GA party: unknown schedule ga_general_primary'));
    expect(() =>
      gaPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ga_partisan' },
          contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('GA party: unknown track set ga_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });
});
