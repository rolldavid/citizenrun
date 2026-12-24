import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TN_MUNICIPAL_FIXTURES } from '../../__fixtures__/tn/municipal/index.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  TN_MUNI_AUGUST,
  TN_MUNI_CHARTER,
  TN_MUNI_NONPARTISAN,
  TN_MUNI_NOVEMBER,
  augustElectionDate,
  augustPetitionDeadline,
  tnMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test.
const rules = partRulesForTest('TN', tnMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tn.tn_muni_nonpartisan.nonpartisan',
    trackSet: TN_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petitions of a municipal election held with the August election are due on the first Thursday in April (April 1 to 7) until 5 November 2024 and on the second Tuesday in March (March 8 to 14) from 6 November 2024 (2-5-101(a)(4)); no legal holiday of the nation falls on a Thursday in the first range or a Tuesday in the second, and the section moves neither day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'TN',
  rules,
  fixtures: TN_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['electionsshelbytn.gov', 'capitol.tn.gov'],
  // Municipal elections are nonpartisan (2-13-208), so no office type of the family has a
  // party-primary or independent filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'TN',
    templateKey: 'arlington-aldermen',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '47157',
    partisan: false,
    schedule: TN_MUNI_AUGUST,
    trackSet: TN_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const ARLINGTON = office({});
const BARTLETT = office({
  templateKey: 'bartlett-mayor',
  officeTypeId: 'mayor',
  schedule: TN_MUNI_NOVEMBER,
});
const CHARTER = office({ templateKey: 'municipal-governing-body', schedule: TN_MUNI_CHARTER });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const AUGUST_2026: ContestRef = { date: '2026-08-06', kind: 'general', party: null };
const NOVEMBER_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Tennessee municipal family', () => {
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
    it('declares one rule per exercised track set and track', () => {
      const pairs = new Set(
        TN_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
          c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
        ),
      );
      expect([...pairs]).toEqual(['tn_muni_nonpartisan nonpartisan']);
      expect(declaredRules.map((d) => `${d.trackSet} ${d.track}`)).toEqual([...pairs]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/tn.municipal.test.ts (this package reads no file).
    expect(tnMunicipalPart.family).toBe('municipal');
    expect([...tnMunicipalPart.schedules, ...tnMunicipalPart.trackSets]).toEqual([
      'tn_muni_charter',
      'tn_muni_august',
      'tn_muni_november',
      'tn_muni_nonpartisan',
    ]);
    for (const id of [...tnMunicipalPart.schedules, ...tnMunicipalPart.trackSets]) {
      expect(id.startsWith('tn_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = TN_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(ARLINGTON, AUGUST_2026).map((t) => t.track)).toEqual([
      'nonpartisan',
      'write_in',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(tnMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of tnMunicipalPart.runPlanOfficeTypes) {
      const t = tnMunicipalPart.runPlan(type, 'nonpartisan', '2026-03-01');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'TN');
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
        expect(tnMunicipalPart.runPlan(type, kind, '2026-03-01'), `${type} ${String(kind)}`).toBe(
          null,
        );
      }
      expect(tnMunicipalPart.runPlan(type, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    expect(tnMunicipalPart.runPlan('county-clerk', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('the August and November schedules elect in even years only', () => {
    expect(contestsOf(ARLINGTON, 2026)).toEqual([['2026-08-06', 'general', null]]);
    expect(contestsOf(ARLINGTON, 2028)).toEqual([['2028-08-03', 'general', null]]);
    expect(contestsOf(BARTLETT, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(BARTLETT, 2030)).toEqual([['2030-11-05', 'general', null]]);
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(ARLINGTON, year)).toEqual([]);
      expect(contestsOf(BARTLETT, year)).toEqual([]);
    }
    expect(augustElectionDate(2024)).toBe('2024-08-01');
    const [aug] = rules.contests({ office: ARLINGTON, year: 2026 });
    expect(aug?.dateCitation.citation).toBe('Tenn. Const. art. VII, sec. 5');
    expect(aug?.electsOutright).toBe(false);
    const [nov] = rules.contests({ office: BARTLETT, year: 2026 });
    expect(nov?.dateCitation.citation).toBe('2 U.S.C. 7');
  });

  it("a charter's election day gives no contest", () => {
    for (const year of [2024, 2025, 2026, 2027]) {
      expect(contestsOf(CHARTER, year)).toEqual([]);
    }
  });

  it('the August petition deadline moved to the second Tuesday in March', () => {
    expect(augustPetitionDeadline('2024-08-01')).toMatchObject({
      value: '2024-04-04',
      citation: { validTo: '2024-11-05' },
    });
    expect(augustPetitionDeadline('2026-08-06')).toMatchObject({
      value: '2026-03-10',
      citation: { validFrom: '2024-11-06', validTo: null },
    });
    expect(augustPetitionDeadline('2026-08-06').citation.quote).toContain(
      'on the second Tuesday in March',
    );
    expect(augustPetitionDeadline('2024-08-01').citation.quote).toContain(
      'on the first Thursday in April',
    );
  });

  it('the petition and the write-in certificate close at noon', () => {
    const [petition, writeIn] = tracksOf(ARLINGTON, AUGUST_2026);
    expect([
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.closesTime?.value,
      petition?.closesOn.citation.citation,
    ]).toEqual(['2026-03-10', '2026-03-10', '12:00', 'Tenn. Code Ann. 2-5-101(a)(4)']);
    // Fifty days before Thursday 6 August 2026 is Wednesday 17 June 2026.
    expect([writeIn?.closesOn.value, writeIn?.closesTime?.value]).toEqual(['2026-06-17', '12:00']);
    expect(writeIn?.closesOn.citation.citation).toBe('Tenn. Code Ann. 2-7-133');
    // No fee, 25 signatures, and withdrawal by noon on the seventh day after the deadline.
    expect([
      petition?.fee?.value,
      petition?.signatures?.value,
      petition?.withdrawalDeadline?.value,
      petition?.withdrawalDeadline?.citation.citation,
    ]).toEqual([
      { kind: 'none' },
      { kind: 'fixed', count: 25 },
      '2026-03-17',
      'Tenn. Code Ann. 2-5-204(b)(1)',
    ]);
    expect([
      petition?.whereToFile?.value,
      petition?.whereToFile?.citation.citation,
      petition?.opensOn,
      petition?.petitionOpens?.value,
      petition?.petitionOpens?.citation.citation,
    ]).toEqual([
      'the county election commission',
      'Tenn. Code Ann. 2-5-104(c)',
      null,
      '2026-01-09',
      'Tenn. Code Ann. 2-5-102(b)(5)',
    ]);
    expect([
      writeIn?.fee?.value,
      writeIn?.signatures?.value,
      writeIn?.whereToFile?.value,
      writeIn?.withdrawalDeadline?.value,
      writeIn?.withdrawalDeadline?.citation.citation,
      writeIn?.opensOn,
    ]).toEqual([
      { kind: 'none' },
      { kind: 'none' },
      'the county election commission',
      '2026-08-01',
      'Tenn. Code Ann. 2-7-133(i)(1)',
      null,
    ]);
  });

  it('a contest other than the August election gives no papers', () => {
    expect(tracksOf(BARTLETT, NOVEMBER_2026)).toEqual([]);
    expect(tracksOf(ARLINGTON, { ...AUGUST_2026, date: '2026-08-07' })).toEqual([]);
    expect(tracksOf(ARLINGTON, { ...AUGUST_2026, kind: 'general_runoff' })).toEqual([]);
    expect(tracksOf(ARLINGTON, { date: '2020-08-06', kind: 'general', party: null })).toEqual([]);
  });

  it('certification has no date read in an official text', () => {
    expect(rules.certificationDate({ office: ARLINGTON, contest: AUGUST_2026 })).not.toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(TN_MUNICIPAL_FIXTURES);
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});
