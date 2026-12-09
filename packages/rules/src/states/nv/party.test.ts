import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NV_PARTY_FIXTURES } from '../../__fixtures__/nv/party/index.ts';
import {
  CENTRAL_COMMITTEE_MEMBER,
  CONVENTION_DELEGATE,
} from '../../__fixtures__/nv/party/offices.ts';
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
  FIRST_SERVED_YEAR,
  NV_PARTY_MEETING,
  NV_PARTY_NO_FILING,
  PRECINCT_MEETING,
  VACANCY_DESIGNATION,
  nvPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NV', nvPartyPart);

const delegate: OfficeRef = fixtureOffice('NV', CONVENTION_DELEGATE, 'convention delegate');
const member: OfficeRef = fixtureOffice('NV', CENTRAL_COMMITTEE_MEMBER, 'central committee member');

const SUITE: StateSuiteInput = {
  state: 'NV',
  rules,
  fixtures: NV_PARTY_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['www.leg.state.nv.us', 'www.clarkcountynv.gov'],
  // The party offices are chosen at the parties' own meetings, never on a partisan ballot
  // (NRS 293.168(2)).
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
 * Contests a caller may ask about: a primary and a general of 2026, once with no party and once with
 * each party key of the fragment.
 */
const CONTESTS_2026: readonly ContestRef[] = (['primary', 'general'] as const).flatMap((kind) => {
  const date = kind === 'primary' ? '2026-06-09' : '2026-11-03';
  return [
    { date, kind, party: null },
    ...['democratic', 'republican'].map((party): ContestRef => ({ date, kind, party })),
  ];
});

describe('Nevada party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // A schedule and a track set that yield nothing by statute have no fixture
      // (PIPE-rules-fixtures rule 7); every check but the cycle check passes on the empty set.
      expect(NV_PARTY_FIXTURES).toEqual([]);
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
      // The plain case of PIPE-rules-fixtures rule 7: the parties' own meetings choose their
      // delegates and central committee members, and none is a public election.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: delegate, year })).toEqual([]);
        expect(rules.contests({ office: member, year })).toEqual([]);
      }
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nv/party.yaml names each id.
    expect(nvPartyPart.family).toBe('party');
    expect(nvPartyPart.schedules).toEqual([NV_PARTY_MEETING]);
    expect(nvPartyPart.trackSets).toEqual([NV_PARTY_NO_FILING]);
    for (const id of [...nvPartyPart.schedules, ...nvPartyPart.trackSets]) {
      expect(id).toMatch(/^nv_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nvPartyPart.schedules);
    expect(rules.trackSets).toEqual(nvPartyPart.trackSets);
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

  it('a runoff follows its contest', () => {
    // The brief's runoff cases, for this family: no schedule of the part gives a contest, so none
    // is a runoff and none takes a filing.
    for (const year of [2024, 2025, 2026, 2027]) {
      for (const office of [delegate, member]) {
        const kinds = rules.contests({ office, year }).map((c) => c.kind);
        expect(kinds.filter((k) => k === 'primary_runoff' || k === 'general_runoff')).toEqual([]);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nvPartyPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-02');
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NV');
        }
        // The part answers none: the office has no track and no public election.
        expect(plan).toBeNull();
      }
    }
  });

  it('party offices follow the code', () => {
    // The rules rest on chapter 293 of the Nevada Revised Statutes, read on the Legislature's host.
    expect(PRECINCT_MEETING.quote).toContain(
      'held to elect delegates and alternates for a state or county convention',
    );
    expect(CENTRAL_COMMITTEE.quote).toContain('the county or the state authority');
    expect(VACANCY_DESIGNATION.quote).toContain('designated by the party central committee');
    for (const basis of [PRECINCT_MEETING, CENTRAL_COMMITTEE, VACANCY_DESIGNATION]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('www.leg.state.nv.us');
      expect(basis.citation).toMatch(/^NRS 293\.\d{3}(\(\d+\))?$/);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NV', year, holidays: [] });
    expect(() =>
      nvPartyPart.contests(
        { office: { ...delegate, schedule: 'nv_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NV party: unknown schedule nv_primary'));
    expect(() =>
      nvPartyPart.filingTracks(
        {
          office: { ...delegate, trackSet: 'nv_partisan' },
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(new RangeError('NV party: unknown track set nv_partisan'));
    expect(() => rules.contests({ office: delegate, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: delegate, year: 2101 })).toThrow(RangeError);
  });
});
