import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NV_MUNICIPAL_FIXTURES } from '../../__fixtures__/nv/municipal/index.ts';
import {
  checkCitesStatute,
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
  CITED_KEYS,
  IN_PART_KEYS,
  NO_WRITE_IN,
  NV_MUNI_CHARTER,
  NV_MUNI_GENERAL_LAW,
  NV_MUNI_NONPARTISAN,
  NV_MUNI_UNANCHORED,
  WINDOW,
  nvMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('NV', nvMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_muni_nonpartisan.nonpartisan',
    trackSet: NV_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // The window opens on the first Monday in March (March 1 to 7) and closes on the second Friday
    // after it, eleven days later (March 12 to 18). No holiday of Nevada's list (NRS 236.015) or of
    // the federal list falls in March, so neither date can move.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NRS 293C.175(2)(b) and 293C.145(3)(b) open the window on the first Monday in March (March 1 to 7) and close it on the second Friday after it (March 12 to 18), and no holiday of the state list falls in March',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NV',
  rules,
  fixtures: NV_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['reno.gov', 'www.reno.gov', 'www.bcnv.org', 'www.leg.state.nv.us'],
  // City and town officers are nonpartisan offices (NRS 293.195(1)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NV',
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: NV_MUNI_GENERAL_LAW,
    trackSet: NV_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: 9647,
    derivedCycle: null,
    ...overrides,
  };
}

const PLACEHOLDER = office({});
const charter = (templateKey: string, officeTypeId = 'city-council'): OfficeRef =>
  office({ templateKey, officeTypeId, schedule: NV_MUNI_CHARTER, population: null, termYears: 4 });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.electsOutright]);
}

function tracks(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const PRIMARY_2030: ContestRef = { date: '2030-06-11', kind: 'primary', party: null };
const GENERAL_2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };

describe('Nevada municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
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
    const ids = [...nvMunicipalPart.schedules, ...nvMunicipalPart.trackSets];
    expect(ids).toEqual([
      'nv_muni_general_law',
      'nv_muni_unanchored',
      'nv_muni_charter',
      'nv_muni_nonpartisan',
    ]);
    for (const id of ids) {
      expect(id.startsWith('nv_muni_'), id).toBe(true);
    }
    expect(nvMunicipalPart.family).toBe('municipal');
    // That the fragment names each id, and each cited key, is the expansion test's check.
  });

  it('one track of each kind', () => {
    for (const fixture of NV_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(office(fixtureCase.office), fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(tracks(PLACEHOLDER, GENERAL_2030).map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it('a general-law council is elected each even November from 2022, by its population category', () => {
    // NRS 293C.140(1) and 293C.145(1): the first Tuesday after the first Monday in November of each
    // even-numbered year; no primary unless a category two city provides one by ordinance.
    expect(contestsOf(PLACEHOLDER, 2026)).toEqual([['2026-11-03', 'general', false]]);
    expect(contestsOf(PLACEHOLDER, 2030)).toEqual([['2030-11-05', 'general', false]]);
    expect(contestsOf(PLACEHOLDER, 2027)).toEqual([]);
    expect(contestsOf(PLACEHOLDER, 2020)).toEqual([]);
    expect(rules.contests({ office: PLACEHOLDER, year: 2026 })[0]?.dateCitation.citation).toBe(
      'NRS 293C.140(1)',
    );
    const small = office({ population: 1823 });
    expect(rules.contests({ office: small, year: 2026 })[0]?.dateCitation.citation).toBe(
      'NRS 293C.145(1)',
    );
    expect(tracks(small, GENERAL_2030)[0]?.closesOn.citation.citation).toBe('NRS 293C.145(3)(b)');
  });

  it('a general-law mayor with no cited cycle has no contest, and one with a derived cycle has its years', () => {
    const mayor = office({
      templateKey: 'mayor',
      officeTypeId: 'mayor',
      schedule: NV_MUNI_UNANCHORED,
    });
    for (const year of [2024, 2026, 2030]) {
      expect(contestsOf(mayor, year)).toEqual([]);
    }
    const derived = office({
      ...mayor,
      derivedCycle: { first: 2022, every: 4, citation: WINDOW },
    });
    expect(contestsOf(derived, 2024)).toEqual([]);
    expect(contestsOf(derived, 2026)).toEqual([['2026-11-03', 'general', false]]);
  });

  it('a chartered city elects each office in its charter cycle, with a primary where it holds one', () => {
    // Las Vegas: the Mayor and odd wards from 2024, even wards from 2022 (Charter 5.020); a majority
    // at the primary elects (5.010(4)).
    expect(contestsOf(charter('las-vegas-mayor', 'mayor'), 2024)).toEqual([
      ['2024-06-11', 'primary', true],
      ['2024-11-05', 'general', false],
    ]);
    expect(contestsOf(charter('las-vegas-mayor', 'mayor'), 2026)).toEqual([]);
    expect(contestsOf(charter('las-vegas-council-ward-2'), 2026)).toEqual([
      ['2026-06-09', 'primary', true],
      ['2026-11-03', 'general', false],
    ]);
    // Reno: the two highest at the primary go on (5.020(3)), so the primary never elects.
    expect(contestsOf(charter('reno-council-ward-6'), 2024)).toEqual([
      ['2024-06-11', 'primary', false],
      ['2024-11-05', 'general', false],
    ]);
    expect(contestsOf(charter('reno-council-ward-6'), 2026)).toEqual([]);
    expect(contestsOf(charter('reno-city-attorney', 'city-officer'), 2026)).toHaveLength(2);
    // Elko holds no primary in its charter: the general alone, the Mayor in 2026 (2014 + 4k).
    expect(contestsOf(charter('elko-mayor', 'mayor'), 2026)).toEqual([
      ['2026-11-03', 'general', false],
    ]);
    expect(contestsOf(charter('elko-mayor', 'mayor'), 2024)).toEqual([]);
    // A body elected in part is elected at every even-year election.
    expect(contestsOf(charter('elko-city-council'), 2024)).toEqual([
      ['2024-11-05', 'general', false],
    ]);
    expect(contestsOf(charter('boulder-city-council'), 2030)).toHaveLength(2);
    // Mesquite's seats 2 and 5 and its Mayor: no cited year, so none (D-923).
    expect(contestsOf(charter('mesquite-council-seat-2'), 2026)).toEqual([]);
    expect(contestsOf(charter('mesquite-council-seat-1'), 2026)).toHaveLength(2);
    expect(contestsOf(charter('las-vegas-mayor', 'mayor'), 2020)).toEqual([]);
    expect(() => contestsOf(charter('nowhere-mayor', 'mayor'), 2026)).toThrow(RangeError);
    expect(CITED_KEYS).toHaveLength(41);
    expect(IN_PART_KEYS).toHaveLength(7);
  });

  it('the declaration window worked by hand for 2030', () => {
    // March 2030: the first Monday is March 4; the second Friday after it March 15, by 5 p.m.
    // Withdrawal: within 2 days after it, Saturdays and Sundays excluded: Tuesday, March 19.
    const [declaration] = tracks(charter('las-vegas-council-ward-2'), PRIMARY_2030);
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
      declaration?.whereToFile?.value,
      declaration?.fee,
      declaration?.signatures?.value,
    ]).toEqual([
      'nonpartisan',
      '2030-03-04',
      '2030-03-15',
      '17:00',
      '2030-03-19',
      'the city clerk',
      null,
      { kind: 'none' },
    ]);
    expect(declaration?.closesOn.citation.citation).toBe('NRS 293C.175(2)(b)');
    expect(declaration?.whereToFile?.citation.citation).toBe('NRS 293C.175(2)');
    expect(declaration?.withdrawalDeadline?.citation.citation).toBe('NRS 293C.195');
  });

  it('a nonpartisan office has no party track', () => {
    for (const target of [PLACEHOLDER, charter('reno-mayor', 'mayor')]) {
      for (const contest of rules.contests({ office: target, year: 2026 })) {
        expect(contest.party).toBeNull();
        const kinds = tracks(target, contest).map((t) => t.track);
        expect(kinds).not.toContain('party_primary');
        expect(kinds).not.toContain('independent');
      }
    }
  });

  it('the declaration is filed once: for the primary where the city holds one, else for the general', () => {
    const lv = charter('las-vegas-council-ward-2');
    expect(tracks(lv, PRIMARY_2030).map((t) => t.track)).toEqual(['nonpartisan']);
    expect(tracks(lv, GENERAL_2030)).toEqual([]);
    expect(tracks(charter('elko-city-council'), GENERAL_2030).map((t) => t.track)).toEqual([
      'nonpartisan',
    ]);
    // Carson City is a consolidated municipality whose municipal elections are under the control of the Clerk.
    expect(
      tracks(charter('carson-city-mayor', 'mayor'), PRIMARY_2030)[0]?.whereToFile,
    ).toMatchObject({
      value: 'the Carson City Clerk',
      citation: { citation: 'Carson City Charter § 5.030(2)' },
    });
  });

  it('the write-in rule as cited', () => {
    // NRS 293.270(2): no person may write in the name of an additional candidate.
    expect(NO_WRITE_IN.quote).toContain(
      'no person may write in the name of an additional candidate',
    );
    for (const target of [
      PLACEHOLDER,
      charter('reno-mayor', 'mayor'),
      charter('elko-city-council'),
    ]) {
      for (const year of [2024, 2026, 2030]) {
        for (const contest of rules.contests({ office: target, year })) {
          expect(tracks(target, contest).map((t) => t.track)).not.toContain('write_in');
        }
      }
    }
  });

  it('a runoff follows its contest: the code dates none', () => {
    // The charters and NRS 293C.175(5) settle a primary by majority or send the two highest to the
    // general: no runoff is held.
    const targets = [
      PLACEHOLDER,
      ...CITED_KEYS.map((key) => charter(key)),
      ...IN_PART_KEYS.map((key) => charter(key)),
    ];
    for (const target of targets) {
      for (const year of [2024, 2025, 2026, 2027]) {
        for (const contest of rules.contests({ office: target, year })) {
          expect(['primary', 'general']).toContain(contest.kind);
        }
      }
    }
  });

  it('a runoff takes no filing', () => {
    for (const kind of ['primary_runoff', 'general_runoff', 'special'] as const) {
      expect(tracks(PLACEHOLDER, { date: '2030-12-03', kind, party: null })).toEqual([]);
    }
  });

  it('no closing hour without a source', () => {
    const [declaration] = tracks(PLACEHOLDER, GENERAL_2030);
    expect(declaration?.closesTime?.citation.quote).toContain('not later than 5 p.m.');
  });

  it('no track before the 2021 text, and the canvass on the 10th day', () => {
    expect(tracks(PLACEHOLDER, { date: '2020-11-03', kind: 'general', party: null })).toEqual([]);
    const certified = rules.certificationDate({ office: PLACEHOLDER, contest: GENERAL_2030 });
    expect([certified?.value, certified?.citation.citation]).toEqual([
      '2030-11-15',
      'NRS 293C.387(2)',
    ]);
    expect(
      rules.certificationDate({
        office: charter('carson-city-mayor', 'mayor'),
        contest: GENERAL_2030,
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(nvMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'city-officer']);
    const kinds: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', 'party_primary', null];
    for (const type of nvMunicipalPart.runPlanOfficeTypes) {
      for (const track of kinds) {
        const plan = nvMunicipalPart.runPlan(type, track, '2026-03-02');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'NV');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('NRS 293C.175(2)');
      }
    }
    expect(nvMunicipalPart.runPlan('mayor', 'nonpartisan', '2021-06-30')).toBeNull();
    expect(nvMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-03-02')).toBeNull();
  });
});
