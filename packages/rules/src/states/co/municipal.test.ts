import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CO_MUNICIPAL_FIXTURES } from '../../__fixtures__/co/municipal/index.ts';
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
import {
  CO_MUNICIPAL_ELECTION_DATES,
  CO_MUNICIPAL_ELECTION_DATES_BY_NAME,
} from './election-dates.ts';
import {
  CO_MUNI_CHARTER,
  CO_MUNI_CITY,
  CO_MUNI_CITY_PETITION,
  CO_MUNI_TOWN,
  CO_MUNI_TOWN_PETITION,
  CO_MUNI_UNANCHORED,
  coMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('CO', coMunicipalPart);

// The fixtures publish the regular election's date only: no calendar the fetcher could read states
// the nomination petition's dates, so no (track set, track) pair is exercised and none is declared.
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'CO',
  rules,
  fixtures: CO_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['olls.info', 'wellingtoncolorado.gov', 'townoflyons.com'],
  // Municipal candidates are nominated "without regard to affiliation" (C.R.S. 31-10-302(1)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'CO',
    templateKey: 'town-trustees-5',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: CO_MUNI_TOWN,
    trackSet: CO_MUNI_TOWN_PETITION,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const TOWN_TRUSTEES = office({});
const CITY_MAYOR = office({
  templateKey: 'statutory-city-mayor',
  officeTypeId: 'mayor',
  schedule: CO_MUNI_CITY,
  trackSet: CO_MUNI_CITY_PETITION,
});
const DENVER_MAYOR = office({
  templateKey: 'denver-mayor',
  officeTypeId: 'mayor',
  schedule: CO_MUNI_UNANCHORED,
  trackSet: CO_MUNI_CHARTER,
  termYears: 4,
});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function petition(target: OfficeRef, date: string) {
  const tracks = rules.filingTracks({ office: target, contest: general(date) });
  return tracks.map((t) => [
    t.track,
    t.petitionOpens?.value,
    t.petitionDue?.value,
    t.closesOn.value,
    t.signatures?.value,
  ]);
}

describe('Colorado municipal family', () => {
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
    const ids = [...coMunicipalPart.schedules, ...coMunicipalPart.trackSets];
    expect(ids).toEqual([
      'co_muni_town',
      'co_muni_city',
      'co_muni_unanchored',
      'co_muni_town_petition',
      'co_muni_city_petition',
      'co_muni_charter',
    ]);
    for (const id of ids) {
      expect(id.startsWith('co_muni_'), id).toBe(true);
    }
    expect(coMunicipalPart.family).toBe('municipal');
    // That each is named by an entry of the fragment is checked by the family expansion test.
  });

  it('one track of each kind', () => {
    for (const target of [TOWN_TRUSTEES, CITY_MAYOR, DENVER_MAYOR]) {
      for (const year of [2024, 2025, 2026, 2027, 2028, 2029, 2030]) {
        for (const contest of rules.contests({ office: target, year })) {
          const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
          expect(new Set(kinds).size, `${target.templateKey} ${contest.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it("a statutory town's regular election is the first Tuesday of April in even years", () => {
    // C.R.S. 31-1-101(10)(a): 2022, 2024 and 2026 as the fixtures publish them; 2028 computed.
    expect(contestsOf(TOWN_TRUSTEES, 2024)).toEqual([['2024-04-02', 'general', null]]);
    expect(contestsOf(TOWN_TRUSTEES, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(TOWN_TRUSTEES, 2028)).toEqual([['2028-04-04', 'general', null]]);
    expect(contestsOf(TOWN_TRUSTEES, 2027)).toEqual([]);
  });

  it("a statutory city's regular election is the first Tuesday of November in odd years", () => {
    // C.R.S. 31-1-101(10)(a): the first Tuesday, not the Tuesday after the first Monday (2033).
    expect(contestsOf(CITY_MAYOR, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(contestsOf(CITY_MAYOR, 2029)).toEqual([['2029-11-06', 'general', null]]);
    expect(contestsOf(CITY_MAYOR, 2033)).toEqual([['2033-11-01', 'general', null]]);
    expect(contestsOf(CITY_MAYOR, 2028)).toEqual([]);
  });

  it('a charter office with no cited cycle or jurisdiction key has no contest', () => {
    for (const year of [2025, 2026, 2027, 2028, 2029]) {
      expect(contestsOf(DENVER_MAYOR, year)).toEqual([]);
    }
    expect(rules.filingTracks({ office: DENVER_MAYOR, contest: general('2027-04-06') })).toEqual(
      [],
    );
  });

  it('resolves all 271 verified Colorado municipal election dates for charter cities and November-voting towns', () => {
    expect(CO_MUNICIPAL_ELECTION_DATES.size).toBe(271);
    expect(CO_MUNICIPAL_ELECTION_DATES_BY_NAME.size).toBe(271);

    // Charter municipalities: Denver (quadrennial April odd), Boulder (November even),
    // Aurora (November odd), Aspen (March odd), Ophir (January each), Mountain Village (June odd).
    const denver = office({
      ...DENVER_MAYOR,
      jurisdictionKey: 'census:194647',
    });
    expect(contestsOf(denver, 2026)).toEqual([]);
    expect(contestsOf(denver, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(denver, 2029)).toEqual([]);
    expect(contestsOf(denver, 2031)).toEqual([['2031-04-01', 'general', null]]);

    const boulder = office({
      ...DENVER_MAYOR,
      templateKey: 'boulder-council',
      jurisdictionKey: 'census:161337',
    });
    expect(contestsOf(boulder, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(boulder, 2027)).toEqual([]);
    expect(contestsOf(boulder, 2028)).toEqual([['2028-11-07', 'general', null]]);

    const ophir = office({
      ...DENVER_MAYOR,
      templateKey: 'ophir-mayor',
      jurisdictionKey: 'census:161416',
    });
    expect(contestsOf(ophir, 2027)).toEqual([['2027-01-05', 'general', null]]);

    const aspen = office({
      ...DENVER_MAYOR,
      templateKey: 'aspen-mayor',
      jurisdictionKey: 'census:161403',
    });
    expect(contestsOf(aspen, 2027)).toEqual([['2027-03-02', 'general', null]]);
    expect(contestsOf(aspen, 2028)).toEqual([]);

    const mountainVillage = office({
      ...DENVER_MAYOR,
      templateKey: 'mountain-village-council',
      jurisdictionKey: 'census:123758',
    });
    expect(contestsOf(mountainVillage, 2027)).toEqual([['2027-06-29', 'general', null]]);

    // Statutory towns that opted into November elections override the April statutory default.
    const buenaVista = office({
      jurisdictionKey: 'census:101385',
      schedule: CO_MUNI_TOWN,
    });
    expect(contestsOf(buenaVista, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(buenaVista, 2028)).toEqual([['2028-11-07', 'general', null]]);

    // Severance votes in November of odd years.
    const severance = office({
      jurisdictionKey: 'census:123764',
      schedule: CO_MUNI_TOWN,
    });
    expect(contestsOf(severance, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(contestsOf(severance, 2028)).toEqual([]);

    // Akron and Timnath keep April 2026 and switch to November starting in 2028.
    const akron = office({
      jurisdictionKey: 'census:123760',
      schedule: CO_MUNI_TOWN,
    });
    expect(contestsOf(akron, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(akron, 2028)).toEqual([['2028-11-07', 'general', null]]);
  });

  it('the nomination petition runs from the 91st to the 71st day before the election', () => {
    // C.R.S. 31-10-302(2), (6): 2026 Tuesday January 6 to Monday January 26; 2028 Tuesday January 4
    // to Monday January 24. Ten signers in a town, twenty-five in a city.
    expect(petition(TOWN_TRUSTEES, '2026-04-07')).toEqual([
      ['nonpartisan', '2026-01-06', '2026-01-26', '2026-01-26', { kind: 'fixed', count: 10 }],
    ]);
    expect(petition(TOWN_TRUSTEES, '2028-04-04')).toEqual([
      ['nonpartisan', '2028-01-04', '2028-01-24', '2028-01-24', { kind: 'fixed', count: 10 }],
    ]);
    // A statutory town such as Nederland (town-trustees-5) voting on 2028-04-04 closes filing 71
    // days before the election on 2028-01-24, never in December 2026 (>15 months prior).
    const [nederlandTrack] = rules.filingTracks({
      office: office({ templateKey: 'town-trustees-5' }),
      contest: general('2028-04-04'),
    });
    expect(nederlandTrack?.closesOn.value).toBe('2028-01-24');
    expect(nederlandTrack?.petitionOpens?.value).toBe('2028-01-04');
    expect(petition(CITY_MAYOR, '2027-11-02')).toEqual([
      ['nonpartisan', '2027-08-03', '2027-08-23', '2027-08-23', { kind: 'fixed', count: 25 }],
    ]);
    const [track] = rules.filingTracks({ office: TOWN_TRUSTEES, contest: general('2026-04-07') });
    expect(track?.whereToFile?.value).toBe('the clerk');
    expect(track?.closesOn.citation.citation).toBe('C.R.S. 31-10-302(6)');
    expect(track?.withdrawalDeadline?.value).toBe('2026-02-03');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('C.R.S. 31-10-303(1)');
    expect(track?.closesTime).toBeNull();
    expect(track?.opensOn).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it('a filing day on a legal holiday moves to the preceding business day', () => {
    // Worked by hand, never a fixture (D-380): April 2, 2030 less 71 days is Monday, January 21,
    // 2030, the third Monday of January (Martin Luther King, Jr. Day), so the petition is due on
    // Friday, January 18 (C.R.S. 31-10-103).
    const [track] = rules.filingTracks({ office: TOWN_TRUSTEES, contest: general('2030-04-02') });
    expect(track?.petitionDue?.value).toBe('2030-01-18');
    expect(track?.closesOn.value).toBe('2030-01-18');
    expect(track?.closesOn.citation.citation).toBe('C.R.S. 31-10-103');
  });

  it('certification follows the 15-day Municipal Election Code canvass and 22-day November coordinated canvass', () => {
    const april = rules.certificationDate({
      office: TOWN_TRUSTEES,
      contest: general('2026-04-07'),
    });
    expect(april?.value).toBe('2026-04-22');
    expect(april?.citation.citation).toBe('C.R.S. §§ 31-10-1201, 31-10-1205, 31-10-1207');
    const nov = rules.certificationDate({ office: CITY_MAYOR, contest: general('2025-11-04') });
    expect(nov?.value).toBe('2025-11-26');
    expect(nov?.citation.citation).toBe('C.R.S. § 1-10-102(1)');
  });

  it('run plans pass the shared check', () => {
    expect(coMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'city-officer']);
    const tracks: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', 'independent', null];
    for (const type of coMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = coMunicipalPart.runPlan(type, track, '2026-01-06');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'CO');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('C.R.S. 31-10-302(6)');
      }
    }
    expect(coMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-01-06')).toBeNull();
    expect(coMunicipalPart.runPlan('mayor', 'nonpartisan', '2018-01-01')).toBeNull();
  });
});
