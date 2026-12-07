import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ME_MUNICIPAL_FIXTURES } from '../../__fixtures__/me/municipal/index.ts';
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
  ME_MUNI_LOCAL_DATE,
  ME_MUNI_LOCAL_FILING,
  ME_MUNI_RUN_PLAN_FROM,
  ME_MUNI_RUN_PLAN_TYPES,
  meMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('ME', meMunicipalPart);

const suite: StateSuiteInput = {
  state: 'ME',
  rules,
  fixtures: ME_MUNICIPAL_FIXTURES,
  // No (track set, track) pair is exercised: the track set gives no track (rule 7).
  declaredRules: [],
  officialHosts: ['legislature.maine.gov'],
  // Town and city offices are nominated by papers or caucus as each town accepts (30-A M.R.S. 2528)
  // or as each charter permits (2553); the template leaves `partisan` not known.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'ME',
    templateKey: 'town-select-board',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    countyGeoid: '23013',
    partisan: null,
    schedule: ME_MUNI_LOCAL_DATE,
    trackSet: ME_MUNI_LOCAL_FILING,
    staggerGroup: null,
    termYears: 1,
    payAnnualCents: null,
    population: 1452,
    derivedCycle: null,
    ...overrides,
  };
}

const SELECT_BOARD = office({});
const MODERATOR = office({
  templateKey: 'town-meeting-moderator',
  officeTypeId: 'township-officer',
  termYears: null,
});
const PLANTATION_ASSESSORS = office({ templateKey: 'plantation-assessors', population: 50 });
const PLANTATION_CLERK = office({
  templateKey: 'plantation-clerk',
  officeTypeId: 'township-officer',
  population: 50,
});
const CITY_COUNCIL = office({
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  termYears: null,
  population: 7060,
});
const OFFICES = [SELECT_BOARD, MODERATOR, PLANTATION_ASSESSORS, PLANTATION_CLERK, CITY_COUNCIL];

describe('Maine municipal family', () => {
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
      expect(ME_MUNICIPAL_FIXTURES).toEqual([]);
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
    expect(meMunicipalPart.family).toBe('municipal');
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...meMunicipalPart.schedules, ...meMunicipalPart.trackSets]) {
      expect(id.startsWith('me_muni_'), id).toBe(true);
    }
  });

  it('town offices have no computed election', () => {
    // Each town designates the day of its election (30-A M.R.S. 2528(3)(A)); each city's charter
    // calls its own (2551): no contest in any year (D-330).
    for (const target of OFFICES) {
      for (let year = 2024; year <= 2030; year += 1) {
        expect(
          rules.contests({ office: target, year }),
          `${target.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });

  it('one track of each kind', () => {
    // The track set gives no track for any contest it could be asked about, so no kind repeats.
    const asked: readonly ContestRef[] = [
      { date: '2026-06-09', kind: 'general', party: null },
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2027-03-06', kind: 'general', party: null },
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
    expect(() =>
      meMunicipalPart.contests(
        { office: office({ schedule: 'me_muni_other' }), year: 2026 },
        (year) => ({ state: 'ME', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      meMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'me_muni_other' }),
          contest: { date: '2026-11-03', kind: 'general', party: null },
        },
        (year) => ({ state: 'ME', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan', 'write_in'];
    for (const type of ME_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-12-04');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'ME');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          // Every step keeps its generic anchor.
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
    // Before the quoted text was in force, and for a type the part does not answer: no plan.
    expect(rules.runPlan('township-board', null, '2021-10-17')).toBeNull();
    expect(ME_MUNI_RUN_PLAN_FROM).toBe('2021-10-18');
    expect(rules.runPlan('mayor', null, '2026-12-04')).toBeNull();
  });

  it("a town's run plan quotes its nomination papers", () => {
    const plan = rules.runPlan('township-board', null, '2026-12-04');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: '30-A M.R.S. 2526(3)',
      choose_ballot_line: null,
      collect_signatures: '30-A M.R.S. 2528(4)(A)(1)',
      prepare_declaration: '30-A M.R.S. 2528(4)(C)',
      pay_filing_fee: null,
      file_paperwork: '30-A M.R.S. 2528(4)(C)',
      confirm_on_ballot: null,
    });
    const filing = plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote;
    expect(filing).toContain('by the 60th day prior to election day');
  });

  it("a city's run plan quotes its nomination petition", () => {
    const plan = rules.runPlan('city-council', null, '2026-12-04');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: null,
      choose_ballot_line: null,
      collect_signatures: '30-A M.R.S. 2553',
      prepare_declaration: null,
      pay_filing_fee: null,
      file_paperwork: '30-A M.R.S. 2553',
      confirm_on_ballot: null,
    });
    const filing = plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote;
    expect(filing).toContain('at least 14 days before election day');
  });
});
