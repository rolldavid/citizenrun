import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MA_MUNICIPAL_FIXTURES } from '../../__fixtures__/ma/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput, SuiteProblem } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MA_CONFIRMED_TOWN_ELECTIONS,
  MA_MUNI_CITY_CHARTER,
  MA_MUNI_CITY_NOMINATION,
  MA_MUNI_RUN_PLAN_FROM,
  MA_MUNI_RUN_PLAN_TYPES,
  MA_MUNI_TOWN_ANNUAL,
  MA_MUNI_TOWN_NOMINATION,
  maMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('MA', maMunicipalPart);

const suite: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_MUNICIPAL_FIXTURES,
  // No (track set, track) pair is exercised: the track sets give no track (rule 7).
  declaredRules: [],
  officialHosts: ['malegislature.gov'],
  // Boston's charter bars party designations; no other office of the fragment is cited partisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MA',
    templateKey: 'town-clerk',
    officeTypeId: 'township-officer',
    jurisdictionKind: 'township',
    countyGeoid: '25027',
    partisan: null,
    schedule: MA_MUNI_TOWN_ANNUAL,
    trackSet: MA_MUNI_TOWN_NOMINATION,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: 10000,
    derivedCycle: null,
    ...overrides,
  };
}

const TOWN_CLERK = office({});
const SELECT_BOARD = office({ templateKey: 'town-select-board', officeTypeId: 'township-board' });
const MODERATOR = office({ templateKey: 'town-moderator' });
const BOSTON_MAYOR = office({
  templateKey: 'boston-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  countyGeoid: '25025',
  partisan: false,
  schedule: MA_MUNI_CITY_CHARTER,
  trackSet: MA_MUNI_CITY_NOMINATION,
  termYears: 4,
  population: 673458,
});
const CITY_COUNCIL = office({
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: MA_MUNI_CITY_CHARTER,
  trackSet: MA_MUNI_CITY_NOMINATION,
});
const OFFICES = [TOWN_CLERK, SELECT_BOARD, MODERATOR, BOSTON_MAYOR, CITY_COUNCIL];

describe('Massachusetts municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    it('has no fixture, because no contest is computed', () => {
      expect(MA_MUNICIPAL_FIXTURES).toEqual([]);
    });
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
    expect(maMunicipalPart.family).toBe('municipal');
    expect(maMunicipalPart.schedules).toEqual(['ma_muni_city_charter', 'ma_muni_town_annual']);
    expect(maMunicipalPart.trackSets).toEqual([
      'ma_muni_city_nomination',
      'ma_muni_town_nomination',
    ]);
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...maMunicipalPart.schedules, ...maMunicipalPart.trackSets]) {
      expect(id.startsWith('ma_muni_'), id).toBe(true);
    }
  });

  it('town annual elections are left to the town unless confirmed by place key', () => {
    // A town's annual meeting falls in February to June on the day its by-law sets (c. 39, § 9);
    // a city's election is its charter's (D-330): no contest in any year for unconfirmed places.
    for (const target of OFFICES) {
      for (let year = 2024; year <= 2030; year += 1) {
        expect(
          rules.contests({ office: target, year }),
          `${target.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });

  it('emits confirmed 2027 town elections for Burlington and Needham with verified nomination dates', () => {
    expect(MA_CONFIRMED_TOWN_ELECTIONS.get('census:208267')?.[0]).toMatchObject({
      town: 'Burlington',
      date: '2027-04-03',
      papersOpenOn: '2027-01-04',
      papersDueOn: null,
    });
    expect(MA_CONFIRMED_TOWN_ELECTIONS.get('census:204629')?.[0]).toMatchObject({
      town: 'Needham',
      date: '2027-04-13',
      papersOpenOn: '2027-01-04',
      papersDueOn: '2027-02-23',
    });

    const burlington = office({
      templateKey: 'town-select-board',
      officeTypeId: 'township-board',
      jurisdictionKey: 'census:208267',
    });
    const burlingtonContests = rules.contests({ office: burlington, year: 2027 });
    expect(burlingtonContests).toHaveLength(1);
    expect(burlingtonContests[0]).toMatchObject({
      date: '2027-04-03',
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    // Closing day of Burlington is not printed: leave filing track empty in rules rather than guessing.
    expect(
      rules.filingTracks({
        office: burlington,
        contest: { date: '2027-04-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(rules.contests({ office: burlington, year: 2026 })).toEqual([]);

    const needham = office({
      templateKey: 'town-select-board',
      officeTypeId: 'township-board',
      jurisdictionKey: 'census:204629',
    });
    const needhamContests = rules.contests({ office: needham, year: 2027 });
    expect(needhamContests).toHaveLength(1);
    expect(needhamContests[0]).toMatchObject({
      date: '2027-04-13',
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    const needhamTracks = rules.filingTracks({
      office: needham,
      contest: { date: '2027-04-13', kind: 'general', party: null },
    });
    expect(needhamTracks).toHaveLength(1);
    expect(needhamTracks[0]).toMatchObject({
      track: 'nonpartisan',
      opensOn: { value: '2027-01-04' },
      closesOn: { value: '2027-02-23' },
      petitionOpens: { value: '2027-01-04' },
      petitionDue: { value: '2027-02-23' },
      whereToFile: { value: 'Town Clerk, Town of Needham' },
    });
  });

  it('one track of each kind', () => {
    // The track sets give no track for any contest they could be asked about, so no kind repeats.
    const asked: readonly ContestRef[] = [
      { date: '2025-11-04', kind: 'general', party: null },
      { date: '2026-04-07', kind: 'general', party: null },
      { date: '2027-09-14', kind: 'primary', party: null },
    ];
    for (const target of OFFICES) {
      for (const contest of asked) {
        const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
        expect(kinds).toEqual([]);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(rules.certificationDate({ office: target, contest })).toBeNull();
      }
    }
  });

  it('unknown ids are refused', () => {
    const calendar = (year: number) => ({ state: 'MA', year, holidays: [] });
    expect(() =>
      maMunicipalPart.contests(
        { office: office({ schedule: 'ma_muni_other' }), year: 2026 },
        calendar,
      ),
    ).toThrow(RangeError);
    expect(() =>
      maMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'ma_muni_other' }),
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        calendar,
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan', 'write_in'];
    for (const type of MA_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-12-07');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'MA');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          // Every step keeps its generic anchor: the signature step on the registrars' deadline.
          expect(plan.steps.map((s) => s.anchor)).toEqual([
            null,
            null,
            'petition_due',
            'closes_on',
            'closes_on',
            'closes_on',
            null,
          ]);
        }
      }
    }
    // Before the quoted text was read in force, and for a type the part does not answer: no plan.
    expect(MA_MUNI_RUN_PLAN_FROM).toBe('2026-12-07');
    expect(rules.runPlan('township-board', null, '2026-12-06')).toBeNull();
    expect(rules.runPlan('city-officer', null, '2026-12-07')).toBeNull();
  });

  it("a town's run plan quotes its two nomination deadlines", () => {
    const plan = rules.runPlan('township-officer', null, '2026-12-07');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MA');
    }
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: 'M.G.L. c. 41, § 1',
      choose_ballot_line: null,
      collect_signatures: 'M.G.L. c. 53, § 7',
      prepare_declaration: null,
      pay_filing_fee: null,
      file_paperwork: 'M.G.L. c. 53, § 10',
      confirm_on_ballot: null,
    });
    const step = (id: string) => plan?.steps.find((s) => s.id === id)?.note?.quote ?? '';
    // First the local registrars' certification, then the filing with the town clerk.
    expect(step('collect_signatures')).toContain(
      'of the fourteenth day preceding the day on which it must be filed with the city or town clerk',
    );
    expect(step('file_paperwork')).toContain(
      'shall be the thirty-fifth day preceding the date of the election',
    );
  });

  it("a city's run plan quotes its two nomination deadlines", () => {
    const plan = rules.runPlan('mayor', null, '2026-12-07');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MA');
    }
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: null,
      choose_ballot_line: null,
      collect_signatures: 'M.G.L. c. 53, § 7',
      prepare_declaration: null,
      pay_filing_fee: null,
      file_paperwork: 'M.G.L. c. 53, § 10',
      confirm_on_ballot: null,
    });
    expect(plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'In any city, except Boston',
    );
  });
});
