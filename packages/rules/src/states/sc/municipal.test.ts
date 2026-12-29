import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SC_MUNICIPAL_FIXTURES } from '../../__fixtures__/sc/municipal/index.ts';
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
  SC_MUNI_EVEN_APRIL,
  SC_MUNI_EVEN_NOVEMBER,
  SC_MUNI_LOCAL_DATE,
  SC_MUNI_LOCAL_FILING,
  SC_MUNI_ODD_APRIL,
  SC_MUNI_ODD_NOVEMBER,
  SC_MUNI_ODD_NOVEMBER_4YR,
  SC_MUNI_RUN_PLAN_2027,
  SC_MUNI_RUN_PLAN_FROM,
  SC_MUNI_RUN_PLAN_TYPES,
  scMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('SC', scMunicipalPart);

const suite: StateSuiteInput = {
  state: 'SC',
  rules,
  fixtures: SC_MUNICIPAL_FIXTURES,
  // No (track set, track) pair is exercised: the track set gives no track (rule 7).
  declaredRules: [],
  officialHosts: ['www.scstatehouse.gov'],
  // Each municipality chooses nonpartisan elections or party nominations by ordinance
  // (S.C. Code § 5-15-60); no office type of the family is partisan for every unit.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'SC',
    templateKey: 'mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '45019',
    partisan: null,
    schedule: SC_MUNI_LOCAL_DATE,
    trackSet: SC_MUNI_LOCAL_FILING,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: 157665,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const CHARLESTON_COUNCIL = office({
  templateKey: 'charleston-council',
  officeTypeId: 'city-council',
  partisan: false,
});
const CHARLESTON_CPW = office({
  templateKey: 'charleston-commissioner-of-public-works',
  officeTypeId: 'city-officer',
  partisan: false,
  termYears: 6,
});
const NORTH_CHARLESTON_COUNCIL = office({
  templateKey: 'north-charleston-council',
  officeTypeId: 'city-council',
  partisan: false,
  termYears: 4,
  population: 126005,
});
const COLUMBIA_AT_LARGE = office({
  templateKey: 'columbia-council-at-large',
  officeTypeId: 'city-council',
  countyGeoid: '45079',
  population: 144788,
});
const PLACEHOLDER_COUNCIL = office({
  templateKey: 'city-council-placeholder',
  officeTypeId: 'city-council',
  population: 626,
});
const OFFICES = [
  MAYOR,
  CHARLESTON_COUNCIL,
  CHARLESTON_CPW,
  NORTH_CHARLESTON_COUNCIL,
  COLUMBIA_AT_LARGE,
  PLACEHOLDER_COUNCIL,
];

const STEP_IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];

describe('South Carolina municipal family', () => {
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
      expect(SC_MUNICIPAL_FIXTURES).toEqual([]);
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
    expect(scMunicipalPart.family).toBe('municipal');
    expect([...scMunicipalPart.schedules, ...scMunicipalPart.trackSets]).toEqual([
      'sc_muni_local_date',
      'sc_muni_odd_november',
      'sc_muni_odd_november_4yr',
      'sc_muni_odd_april',
      'sc_muni_even_november',
      'sc_muni_even_april',
      'sc_muni_local_filing',
    ]);
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...scMunicipalPart.schedules, ...scMunicipalPart.trackSets]) {
      expect(id.startsWith('sc_muni_'), id).toBe(true);
    }
  });

  it('municipal elections have no state default', () => {
    // Each governing body sets the time of its general elections by ordinance (§ 5-15-50); from
    // 2027 it chooses an April or a November day of odd years, or keeps an even-year day: no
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

  it('computes fixed municipal election dates under 2026 Act No. 213 from 2027', () => {
    const oddNov = office({ schedule: SC_MUNI_ODD_NOVEMBER });
    expect(rules.contests({ office: oddNov, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: oddNov, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(rules.contests({ office: oddNov, year: 2028 })).toEqual([]);
    expect(rules.contests({ office: oddNov, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-11-06',
    ]);

    const oddNov4 = office({ schedule: SC_MUNI_ODD_NOVEMBER_4YR });
    expect(rules.contests({ office: oddNov4, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: oddNov4, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-11-06',
    ]);
    expect(rules.contests({ office: oddNov4, year: 2031 })).toEqual([]);

    const oddApr = office({ schedule: SC_MUNI_ODD_APRIL });
    expect(rules.contests({ office: oddApr, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-06',
    ]);
    expect(rules.contests({ office: oddApr, year: 2028 })).toEqual([]);

    const evenNov = office({ schedule: SC_MUNI_EVEN_NOVEMBER });
    expect(rules.contests({ office: evenNov, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: evenNov, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);

    const evenApr = office({ schedule: SC_MUNI_EVEN_APRIL });
    expect(rules.contests({ office: evenApr, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: evenApr, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-04-04',
    ]);
  });

  it('one track of each kind and municipal canvass closes on the Saturday after election day', () => {
    // The track set gives no track for any contest it could be asked about, so no kind repeats.
    const asked: readonly [ContestRef, string][] = [
      [{ date: '2025-11-04', kind: 'general', party: null }, '2025-11-08'],
      [{ date: '2025-11-18', kind: 'general_runoff', party: null }, '2025-11-22'],
      [{ date: '2027-04-06', kind: 'general', party: null }, '2027-04-10'],
      [{ date: '2027-11-02', kind: 'general', party: null }, '2027-11-06'],
    ];
    for (const target of OFFICES) {
      for (const [contest, expectedCert] of asked) {
        const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
        expect(kinds).toEqual([]);
        expect(new Set(kinds).size).toBe(kinds.length);
        const cert = rules.certificationDate({ office: target, contest });
        expect(cert?.value, contest.date).toBe(expectedCert);
        expect(cert?.citation.citation).toBe('S.C. Code §§ 5-15-100, 5-15-175, 7-17-20');
      }
    }
  });

  it('no write-in track without a filing rule', () => {
    // Chapter 15 of Title 5 sets no write-in filing for municipal offices.
    const contest: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    for (const target of OFFICES) {
      const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
      expect(kinds).not.toContain('write_in');
    }
  });

  it('unknown ids are refused', () => {
    const holidays = (year: number) => ({ state: 'SC', year, holidays: [] });
    expect(() =>
      scMunicipalPart.contests(
        { office: office({ schedule: 'sc_muni_other' }), year: 2027 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      scMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'sc_muni_other' }),
          contest: { date: '2027-11-02', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan', 'independent', 'write_in'];
    for (const type of SC_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        for (const on of ['2026-12-08', '2027-06-01']) {
          const plan = rules.runPlan(type, track, on);
          expect(plan, `${type} ${String(track)} ${on}`).not.toBeNull();
          if (plan !== null) {
            assertRunPlanTemplate(plan, 'SC');
            expect(plan.steps.map((s) => s.id)).toEqual(STEP_IDS);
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
    }
    // Before the quoted text was in force, and for a type the part does not answer: no plan.
    expect(SC_MUNI_RUN_PLAN_FROM).toBe('2026-04-06');
    expect(rules.runPlan('mayor', null, '2026-04-05')).toBeNull();
    expect(rules.runPlan('township-board', null, '2026-12-08')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-12-08')).toBeNull();
  });

  it("a council candidate's run plan quotes the municipal nomination sections", () => {
    const plan = rules.runPlan('city-council', null, '2026-12-08');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: 'S.C. Code § 5-15-20',
      choose_ballot_line: 'S.C. Code § 5-15-60',
      collect_signatures: 'S.C. Code § 5-15-110',
      prepare_declaration: 'S.C. Code § 5-15-70',
      pay_filing_fee: null,
      file_paperwork: 'S.C. Code § 5-15-70',
      confirm_on_ballot: null,
    });
    const statement = plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote;
    expect(statement).toContain('not later than sixty days prior to the election');
    expect(plan?.validFrom).toBe('2026-04-06');
  });

  it('from 2027 a party nomination is limited to municipalities under 39,000', () => {
    const plan = rules.runPlan('mayor', null, SC_MUNI_RUN_PLAN_2027);
    const line = plan?.steps.find((s) => s.id === 'choose_ballot_line')?.note;
    expect(plan?.validFrom).toBe('2027-01-01');
    expect(line?.ruleCitation).toBe('S.C. Code § 5-15-60(B)(1)');
    expect(line?.quote).toContain(
      'only in municipalities with populations under thirty-nine thousand',
    );
    const before = rules.runPlan('mayor', null, '2026-12-31');
    expect(before?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'S.C. Code § 5-15-60',
    );
  });

  it("a commissioner of public works' run plan quotes the commission's section", () => {
    const plan = rules.runPlan('city-officer', null, '2026-12-08');
    const eligibility = plan?.steps.find((s) => s.id === 'check_eligibility')?.note;
    expect(eligibility?.ruleCitation).toBe('S.C. Code § 5-31-210');
    expect(eligibility?.sourceUrl).toBe('https://www.scstatehouse.gov/code/t05c031.php');
  });
});
