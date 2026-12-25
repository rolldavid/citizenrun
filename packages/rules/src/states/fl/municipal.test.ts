import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FL_MUNICIPAL_FIXTURES } from '../../__fixtures__/fl/municipal/index.ts';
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
  FL_MUNI_CHARTER,
  FL_MUNI_LOCAL_FILING,
  FL_MUNI_RUN_PLAN_FROM,
  FL_MUNI_RUN_PLAN_TYPES,
  flMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('FL', flMunicipalPart);

const suite: StateSuiteInput = {
  state: 'FL',
  rules,
  fixtures: FL_MUNICIPAL_FIXTURES,
  // No (track set, track) pair is exercised: the track set gives no track (rule 7).
  declaredRules: [],
  officialHosts: ['www.leg.state.fl.us', 'www.flsenate.gov'],
  // Each municipality's charter decides whether its elections carry party labels; no office type
  // of the family is partisan for every unit (the fragment's `partisan` is null throughout).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'FL',
    templateKey: 'jacksonville-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '12031',
    partisan: null,
    schedule: FL_MUNI_CHARTER,
    trackSet: FL_MUNI_LOCAL_FILING,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: 1009833,
    derivedCycle: null,
    ...overrides,
  };
}

const OFFICES: readonly OfficeRef[] = [
  office({}),
  office({ templateKey: 'jacksonville-council-district', officeTypeId: 'city-council' }),
  office({ templateKey: 'miami-commission', officeTypeId: 'city-council', countyGeoid: '12086' }),
  office({
    templateKey: 'tampa-council-district-4',
    officeTypeId: 'city-council',
    countyGeoid: '12057',
  }),
  office({ templateKey: 'orlando-mayor', countyGeoid: '12095', population: 334854 }),
];

const STEP_IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'register_committee',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];

describe('Florida municipal family', () => {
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
      expect(FL_MUNICIPAL_FIXTURES).toEqual([]);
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
    expect(flMunicipalPart.family).toBe('municipal');
    expect([...flMunicipalPart.schedules, ...flMunicipalPart.trackSets]).toEqual([
      'fl_muni_charter',
      'fl_muni_local_filing',
    ]);
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...flMunicipalPart.schedules, ...flMunicipalPart.trackSets]) {
      expect(id.startsWith('fl_muni_'), id).toBe(true);
    }
  });

  it('a charter date gives no contest', () => {
    // The governing body sets its election days by charter or ordinance (s. 100.3605(2)): no
    // contest in any year (D-330).
    for (const target of OFFICES) {
      for (let year = 2024; year <= 2031; year += 1) {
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
      { date: '2025-11-04', kind: 'general', party: null },
      { date: '2025-12-09', kind: 'general_runoff', party: null },
      { date: '2027-03-21', kind: 'primary', party: null },
      { date: '2027-05-16', kind: 'general', party: null },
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
    const holidays = (year: number) => ({ state: 'FL', year, holidays: [] });
    expect(() =>
      flMunicipalPart.contests(
        { office: office({ schedule: 'fl_muni_other' }), year: 2027 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      flMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'fl_muni_other' }),
          contest: { date: '2027-11-02', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan', 'independent', 'write_in'];
    for (const type of FL_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        for (const on of ['2026-12-14', '2027-06-01']) {
          const plan = rules.runPlan(type, track, on);
          expect(plan, `${type} ${String(track)} ${on}`).not.toBeNull();
          if (plan !== null) {
            assertRunPlanTemplate(plan, 'FL');
            expect(plan.steps.map((s) => s.id)).toEqual(STEP_IDS);
            expect(plan.steps.map((s) => s.anchor)).toEqual([
              null,
              null,
              'petition_due',
              'closes_on',
              null,
              'closes_on',
              'closes_on',
              null,
            ]);
            expect(plan.validFrom).toBe('2026-12-14');
          }
        }
      }
    }
    // Before the quoted text was read, and for a type the part does not answer: no plan.
    expect(FL_MUNI_RUN_PLAN_FROM).toBe('2026-12-14');
    expect(rules.runPlan('mayor', null, '2026-12-13')).toBeNull();
    expect(rules.runPlan('township-board', null, '2026-12-14')).toBeNull();
    expect(rules.runPlan('city-officer', null, '2026-12-14')).toBeNull();
    expect(rules.runPlan('county-commission', 'party_primary', '2026-12-14')).toBeNull();
  });

  it("a council candidate's run plan quotes the general law", () => {
    const plan = rules.runPlan('city-council', null, '2026-12-14');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: 's. 99.012(3)(a), F.S.',
      choose_ballot_line: 'Art. VIII, § 2(b), Fla. Const.',
      collect_signatures: null,
      prepare_declaration: 's. 106.023(3), F.S. (ch. 2026-26, s. 27, effective April 1, 2026)',
      register_committee: 's. 106.021(1)(a), F.S.',
      pay_filing_fee: null,
      file_paperwork: 's. 100.3605(2), F.S.',
      confirm_on_ballot: null,
    });
    const register = plan?.steps.find((s) => s.id === 'register_committee');
    expect([register?.when, register?.formKinds]).toEqual(['always', ['finance_registration']]);
    expect(register?.note?.quote).toContain('before qualifying for office');
  });
});
