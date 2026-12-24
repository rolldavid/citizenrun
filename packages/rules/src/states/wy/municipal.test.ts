// Wyoming's municipal family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections (W.S. 22-2-104, 22-23-201, 22-23-202, 22-23-302) and the
// published notices and calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WY_MUNICIPAL_FIXTURES } from '../../__fixtures__/wy/municipal/index.ts';
import { CHEYENNE_COUNCIL, PINEDALE_COUNCIL } from '../../__fixtures__/wy/municipal/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wy/municipal/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { wyHolidays } from './holidays.ts';
import {
  WY_MUNICIPAL_RUN_PLAN_TYPES,
  WY_MUNI_CHARTER,
  WY_MUNI_GENERAL,
  WY_MUNI_NONPARTISAN,
  WY_MUNI_TOWN_MAY,
  wyMunicipalPart,
  wyTownMayDay,
} from './municipal.ts';

const rules = partRulesForTest('WY', wyMunicipalPart, wyHolidays);

/**
 * The one rule the fixtures exercise. The primary is the first Tuesday after the third Monday in
 * August (August 16 to 22), so the application opens 96 days before it on a Thursday, May 12 to 18,
 * and closes 81 days before it on a Friday, May 27 to June 2 (22-23-302). W.S. 8-4-101 names no
 * holiday on any of those days (Memorial Day is the last Monday in May), so 22-2-110 never moves
 * them. The May town election has no track (its ordinance nominates), so it declares nothing.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wy.wy_muni_nonpartisan.nonpartisan',
    trackSet: WY_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The municipal application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); W.S. 8-4-101 names no holiday on those days.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures: WY_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov', 'cheyennecity.org', 'cityoflaramie.org'],
  // Every municipal office is nonpartisan (W.S. 22-23-102).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(partial: FixtureOffice): OfficeRef {
  return {
    state: 'WY',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const council = office(CHEYENNE_COUNCIL);
const mayor = office({ ...CHEYENNE_COUNCIL, templateKey: 'town-mayor', officeTypeId: 'mayor' });
const pinedale = office(PINEDALE_COUNCIL);

const primary = (date: string): ContestRef => ({ date, kind: 'primary', party: null });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

describe('Wyoming municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the published 2024 and 2026 calendars are present', checkCyclesPresent],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...wyMunicipalPart.schedules, ...wyMunicipalPart.trackSets];
    expect(ids).toEqual([WY_MUNI_GENERAL, WY_MUNI_TOWN_MAY, WY_MUNI_NONPARTISAN, WY_MUNI_CHARTER]);
    for (const id of ids) {
      expect(id.startsWith('wy_muni_'), id).toBe(true);
    }
    expect(wyMunicipalPart.family).toBe('municipal');
    // That the fragment names each id, and only these, is the expansion test's check.
  });

  it('one track of each kind', () => {
    for (const fixture of WY_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    const kinds = (of: OfficeRef, contest: ContestRef) =>
      rules.filingTracks({ office: of, contest }).map((t) => t.track);
    expect(kinds(council, primary('2028-08-15'))).toEqual(['nonpartisan']);
    expect(kinds(council, general('2028-11-07'))).toEqual([]);
    expect(kinds(pinedale, general('2026-05-05'))).toEqual([]);
  });

  it('municipal elections are held with the statewide primary and general', () => {
    // 22-23-201(a) with 22-2-104: the first Tuesday after the third Monday in August and the
    // Tuesday next following the first Monday in November of each even year. 2028: the third Monday
    // in August is the 21st and the first Monday in November the 6th.
    expect(dates(council, 2028)).toEqual(['2028-08-22 primary null', '2028-11-07 general null']);
    expect(dates(council, 2024)).toEqual(['2024-08-20 primary null', '2024-11-05 general null']);
    expect(dates(council, 2027)).toEqual([]);
    expect(rules.contests({ office: council, year: 2028 }).map((c) => c.electsOutright)).toEqual([
      false,
      false,
    ]);
    // A mayor's schedule is the same; which of its years elect it is its stagger's or its cycle's
    // (D-923), never the module's.
    expect(dates(mayor, 2026)).toEqual(dates(council, 2026));
  });

  it('a charter town elects in May every year the calendar lists', () => {
    // 22-23-202(a)(iii): the Tuesday next following the first Monday in May. 2027: the first
    // Monday in May is the 3rd; 2028: the 1st.
    expect(wyTownMayDay(2027)).toBe('2027-05-04');
    expect(dates(pinedale, 2028)).toEqual(['2028-05-02 general null']);
    expect(dates(pinedale, 2027)).toEqual(['2027-05-04 general null']);
    expect(rules.contests({ office: pinedale, year: 2028 })[0]?.dateCitation.citation).toBe(
      'W.S. 22-23-202(a)(iii)',
    );
  });

  it('nonpartisan offices have their own period', () => {
    // 2028 worked by hand: August 22 less 96 days is Thursday May 18; less 81, Friday June 2.
    const [track] = rules.filingTracks({ office: council, contest: primary('2028-08-22') });
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime,
      track?.fee?.value,
      track?.whereToFile?.value,
      track?.signatures?.value,
    ]).toEqual([
      'nonpartisan',
      '2028-05-18',
      '2028-06-02',
      null,
      { kind: 'fixed', cents: 2_500 },
      'the municipal clerk',
      { kind: 'none' },
    ]);
    expect(track?.closesOn.citation.citation).toBe('W.S. 22-23-302');
  });

  it('no closing hour without a source', () => {
    for (const fixture of WY_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('a charter town files as its ordinance provides', () => {
    expect(rules.filingTracks({ office: pinedale, contest: general('2026-05-05') })).toEqual([]);
  });

  it('no canvass date is given', () => {
    expect(
      rules.certificationDate({ office: council, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(wyMunicipalPart.runPlanOfficeTypes).toEqual(WY_MUNICIPAL_RUN_PLAN_TYPES);
    expect(WY_MUNICIPAL_RUN_PLAN_TYPES).toEqual(['mayor', 'city-council']);
    const tracks: readonly (TrackKind | null)[] = [
      'nonpartisan',
      'party_primary',
      'independent',
      null,
    ];
    for (const type of WY_MUNICIPAL_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = wyMunicipalPart.runPlan(type, track, '2026-05-14');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'WY');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['register_committee', null],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('W.S. 22-23-302');
        expect(plan.steps[4]?.note?.ruleCitation).toBe('W.S. 22-25-101(b)');
      }
    }
    expect(wyMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-05-14')).toBeNull();
  });
});
