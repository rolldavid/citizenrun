import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DC_MUNICIPAL_FIXTURES } from '../../__fixtures__/dc/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkNeverRolls,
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { DC_MUNI_ANC, DC_MUNI_ANC_PETITION, ancPetitionDue, dcMunicipalPart } from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test.
const rules = partRulesForTest('DC', dcMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'dc.dc_muni_anc_petition.nonpartisan',
    trackSet: DC_MUNI_ANC_PETITION,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due on the 90th calendar day before the general election (1-309.05(b)(1)(A)), which is the Tuesday after the first Monday in November (November 2 to 8, 1-309.06(a)); 90 days before it is always a Wednesday from August 3 to August 9, and no legal holiday of the nation or of the District falls on a day from August 3 to August 9',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'DC',
  rules,
  fixtures: DC_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['dcboe.org', 'code.dccouncil.gov'],
  // The commissioners are elected without party (1-309.04(b)), so no office type of the family has
  // a party-primary or independent filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'DC',
    templateKey: 'anc-1a',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '11001',
    partisan: false,
    schedule: DC_MUNI_ANC,
    trackSet: DC_MUNI_ANC_PETITION,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const ANC_1A = office({});
const ANC_1A10 = office({ templateKey: 'anc-1a10' });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('District of Columbia municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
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
    it('three years per rule, one with a roll', async () => {
      // The 2022, 2024 and 2026 general election calendars (2022 from a Wayback Machine copy of
      // the Board's own file, D-955); no date moved, so the rule is declared never to roll.
      await eachZone(() => {
        expect(checkThreeYearsAndRoll(suite)).toEqual([]);
        // The never-roll proof itself holds on the module through NEVER_ROLLS_LAST_YEAR.
        const [decl] = declaredRules;
        if (decl === undefined || !('never' in decl.rolled)) throw new Error('no never-roll rule');
        expect(checkNeverRolls(suite, { ...decl, rolled: decl.rolled })).toEqual([]);
      });
    });
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
    it('declares one rule per exercised track set and track', () => {
      const pairs = new Set(
        DC_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
          c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
        ),
      );
      expect([...pairs]).toEqual(['dc_muni_anc_petition nonpartisan']);
      expect(declaredRules.map((d) => `${d.trackSet} ${d.track}`)).toEqual([...pairs]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/dc.municipal.test.ts (this package reads no file).
    expect(dcMunicipalPart.family).toBe('municipal');
    expect([...dcMunicipalPart.schedules, ...dcMunicipalPart.trackSets]).toEqual([
      'dc_muni_anc',
      'dc_muni_anc_petition',
    ]);
    for (const id of [...dcMunicipalPart.schedules, ...dcMunicipalPart.trackSets]) {
      expect(id.startsWith('dc_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = DC_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(ANC_1A, GENERAL_2026).map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(dcMunicipalPart.runPlanOfficeTypes).toEqual(['city-council']);
    const t = dcMunicipalPart.runPlan('city-council', 'nonpartisan', '2026-07-01');
    expect(t).not.toBeNull();
    if (t === null) return;
    assertRunPlanTemplate(t, 'DC');
    expect(t.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(t.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
    for (const kind of ['party_primary', 'independent', 'write_in', null] as const) {
      expect(dcMunicipalPart.runPlan('city-council', kind, '2026-07-01'), String(kind)).toBe(null);
    }
    expect(dcMunicipalPart.runPlan('city-council', 'nonpartisan', '2023-12-31')).toBeNull();
    expect(dcMunicipalPart.runPlan('mayor', 'nonpartisan', '2026-07-01')).toBeNull();
  });

  it('ANC seats are nonpartisan', () => {
    // The brief's case: one general contest with no party and a nonpartisan track.
    const [contest] = rules.contests({ office: ANC_1A, year: 2026 });
    expect(contest).toMatchObject({ date: '2026-11-03', kind: 'general', party: null });
    expect(contest?.electsOutright).toBe(false);
    expect(contest?.dateCitation.citation).toBe('D.C. Code § 1-309.06(a)');
    expect(tracksOf(ANC_1A10, GENERAL_2026).map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-08-05'],
    ]);
  });

  it('commissioners are elected in even years only', () => {
    expect(contestsOf(ANC_1A, 2024)).toEqual([['2024-11-05', 'general', null]]);
    expect(contestsOf(ANC_1A, 2030)).toEqual([['2030-11-05', 'general', null]]);
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(ANC_1A, year)).toEqual([]);
    }
  });

  it('the petition is due at 5:00 p.m. on the 90th day before the election', () => {
    // Tuesday 3 November 2026 less 90 days is Wednesday 5 August 2026.
    expect(ancPetitionDue('2026-11-03').value).toBe('2026-08-05');
    const [petition] = tracksOf(ANC_1A, GENERAL_2026);
    expect([
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.closesTime?.value,
      petition?.closesOn.citation.citation,
      petition?.closesTime?.citation.citation,
    ]).toEqual([
      '2026-08-05',
      '2026-08-05',
      '17:00',
      'D.C. Code § 1-309.05(b)(1)(A)',
      '3 DCMR § 1605.2',
    ]);
    expect([petition?.signatures?.value, petition?.signatures?.citation.citation]).toEqual([
      { kind: 'fixed', count: 25 },
      'D.C. Code § 1-309.05(b)(1)(B)',
    ]);
    expect(petition?.whereToFile?.value).toBe('District of Columbia Board of Elections');
    // The petitions are made available "no later than" the 120th day: a bound, not a date.
    expect([
      petition?.petitionOpens,
      petition?.opensOn,
      petition?.fee?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual([null, null, { kind: 'none' }, '2026-09-10']);
    expect(petition?.withdrawalDeadline?.citation.citation).toBe('3 DCMR § 603.4');
  });

  it('a contest other than the regular general election gives no papers', () => {
    expect(tracksOf(ANC_1A, { ...GENERAL_2026, date: '2026-11-04' })).toEqual([]);
    expect(tracksOf(ANC_1A, { ...GENERAL_2026, kind: 'special' })).toEqual([]);
    // Before D.C. Law 19-137 set the 90th-day deadline (5 June 2012), no rule is cited.
    expect(tracksOf(ANC_1A, { date: '2010-11-02', kind: 'general', party: null })).toEqual([]);
  });

  it('before 2024 the petition has no cited hour and is presented to the Board', () => {
    // Tuesday 8 November 2022 less 90 days is Wednesday 10 August 2022. The regulation that sets
    // 5:00 p.m. was amended in December 2023 and April 2024, and its 2022 text was not read.
    const [petition] = tracksOf(ANC_1A, { date: '2022-11-08', kind: 'general', party: null });
    expect([
      petition?.track,
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.closesTime,
      petition?.whereToFile?.value,
      petition?.whereToFile?.citation.citation,
      petition?.signatures?.value,
    ]).toEqual([
      'nonpartisan',
      '2022-08-10',
      '2022-08-10',
      null,
      'District of Columbia Board of Elections',
      'D.C. Code § 1-309.05(b)(1)(A)',
      { kind: 'fixed', count: 25 },
    ]);
  });

  it('certification has no date read in an official text', () => {
    expect(rules.certificationDate({ office: ANC_1A, contest: GENERAL_2026 })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(DC_MUNICIPAL_FIXTURES);
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
    expect(text).not.toContain('2028-02-12');
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});
