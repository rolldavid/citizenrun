import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { HI_MUNICIPAL_FIXTURES } from '../../__fixtures__/hi/municipal/index.ts';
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
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  HI_MUNI_COUNCIL_EVEN,
  HI_MUNI_COUNCIL_ODD,
  HI_MUNI_MAYOR,
  HI_MUNI_NEIGHBORHOOD,
  HI_MUNI_NONPARTISAN,
  filingDeadline,
  hiMunicipalPart,
  papersAvailable,
  primaryDate,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved over a Hawaii holiday the federal list lacks, so no case is
// left to the state test.
const rules = partRulesForTest('HI', hiMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    // Nomination papers are available from the first working day of February (HRS § 12-2.5);
    // February 1, 2026 was a Sunday and the 2026 manual opens the papers on Monday, February 2.
    id: 'hi.hi_muni_nonpartisan.nonpartisan',
    trackSet: HI_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'hi-2026-muni-nomination-council-ii',
      field: 'opensOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'HI',
  rules,
  fixtures: HI_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['elections.hawaii.gov', 'capitol.hawaii.gov', 'honolulu.gov'],
  // Every city elective officer is elected at a nonpartisan special election (Charter § 13-116),
  // so no office type of the family has a party-primary or independent filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'HI',
    templateKey: 'honolulu-council-district-i',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '15003',
    partisan: false,
    schedule: HI_MUNI_COUNCIL_ODD,
    trackSet: HI_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL_I = office({});
const COUNCIL_II = office({
  templateKey: 'honolulu-council-district-ii',
  schedule: HI_MUNI_COUNCIL_EVEN,
});
const MAYOR = office({
  templateKey: 'honolulu-mayor',
  officeTypeId: 'mayor',
  schedule: HI_MUNI_MAYOR,
});
const NEIGHBORHOOD = office({
  templateKey: 'honolulu-neighborhood-board-1',
  officeTypeId: 'city-officer',
  schedule: HI_MUNI_NEIGHBORHOOD,
  termYears: 2,
  partisan: false,
});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const PRIMARY_2026: ContestRef = { date: '2026-08-08', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Hawaii municipal family', () => {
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
        HI_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
          c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
        ),
      );
      expect([...pairs]).toEqual(['hi_muni_nonpartisan nonpartisan']);
      expect(declaredRules.map((d) => `${d.trackSet} ${d.track}`)).toEqual([...pairs]);
    });
    it('the published 2022, 2024 and 2026 calendars are each a fixture', () => {
      const years = HI_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).map((c) =>
        Number(c.contest.date.slice(0, 4)),
      );
      expect([...new Set(years)].sort()).toEqual([2022, 2024, 2026]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/hi.municipal.test.ts (this package reads no file).
    expect(hiMunicipalPart.family).toBe('municipal');
    expect([...hiMunicipalPart.schedules, ...hiMunicipalPart.trackSets]).toEqual([
      'hi_muni_mayor',
      'hi_muni_council_odd',
      'hi_muni_council_even',
      'hi_muni_neighborhood',
      'hi_muni_nonpartisan',
    ]);
    for (const id of [...hiMunicipalPart.schedules, ...hiMunicipalPart.trackSets]) {
      expect(id.startsWith('hi_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = HI_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(COUNCIL_II, PRIMARY_2026).map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(hiMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'city-officer']);
    for (const type of hiMunicipalPart.runPlanOfficeTypes) {
      const t = hiMunicipalPart.runPlan(type, 'nonpartisan', '2026-03-01');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'HI');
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
        expect(hiMunicipalPart.runPlan(type, kind, '2026-03-01'), `${type} ${String(kind)}`).toBe(
          null,
        );
      }
      expect(hiMunicipalPart.runPlan(type, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    const nb2027 = hiMunicipalPart.runPlan('city-officer', 'nonpartisan', '2026-12-27');
    expect(nb2027?.validFrom).toBe('2026-12-18');
    expect(nb2027?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      '11:59 p.m.',
    );
    expect(nb2027?.steps.find((s) => s.id === 'confirm_on_ballot')?.note?.ruleCitation).toBe(
      'Neighborhood Plan § 2-17-305(c)',
    );
    expect(hiMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('a county primary can elect', () => {
    // Charter § 13-116(2)(c): a candidate with a majority at the first special election (held with
    // the primary) is elected; otherwise the two highest meet at the second (with the general).
    const [primary, general] = rules.contests({ office: COUNCIL_II, year: 2026 });
    expect([primary?.date, primary?.kind, primary?.party, primary?.electsOutright]).toEqual([
      '2026-08-08',
      'primary',
      null,
      true,
    ]);
    expect(primary?.dateCitation.citation).toBe('Revised Charter of Honolulu § 13-116(2)(c)');
    expect(primary?.dateCitation.quote).toContain('that candidate shall be deemed elected');
    expect([general?.date, general?.kind, general?.electsOutright]).toEqual([
      '2026-11-03',
      'general',
      false,
    ]);
    expect(general?.dateCitation.citation).toBe('Revised Charter of Honolulu § 13-116(1)');
  });

  it('the council is staggered and the mayor is elected every fourth year', () => {
    // Hand-worked: the odd districts in 2024 and 2028, the even districts in 2022, 2026 and 2030,
    // the mayor every fourth year following 1992 (2024, 2028); the primary on the second Saturday
    // of August and the general on the Tuesday after the first Monday in November.
    expect(contestsOf(COUNCIL_I, 2024)).toEqual([
      ['2024-08-10', 'primary', null],
      ['2024-11-05', 'general', null],
    ]);
    expect(contestsOf(COUNCIL_I, 2028)).toEqual([
      ['2028-08-12', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(contestsOf(COUNCIL_II, 2030)).toEqual([
      ['2030-08-10', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(contestsOf(MAYOR, 2028)).toEqual([
      ['2028-08-12', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    for (const year of [2026, 2030]) {
      expect(contestsOf(COUNCIL_I, year)).toEqual([]);
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    for (const year of [2024, 2028]) {
      expect(contestsOf(COUNCIL_II, year)).toEqual([]);
    }
    for (const year of [2025, 2027]) {
      expect(contestsOf(COUNCIL_I, year)).toEqual([]);
      expect(contestsOf(COUNCIL_II, year)).toEqual([]);
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    // No text before 2022 was read for these offices.
    expect(contestsOf(MAYOR, 2020)).toEqual([]);
    expect(primaryDate(2026)).toBe('2026-08-08');
  });

  it('the neighborhood boards are elected by the third Friday in May of odd years and have open filing', () => {
    // Neighborhood Plan §§ 2-14-102(b), 2-17-304(a): the third Friday in May 2027 is May 21.
    expect(contestsOf(NEIGHBORHOOD, 2025)).toEqual([['2025-05-16', 'general', null]]);
    expect(contestsOf(NEIGHBORHOOD, 2027)).toEqual([['2027-05-21', 'general', null]]);
    expect(contestsOf(NEIGHBORHOOD, 2026)).toEqual([]);
    const [contest] = rules.contests({ office: NEIGHBORHOOD, year: 2027 });
    expect(contest?.dateCitation.citation).toBe('Neighborhood Plan § 2-17-304(a)');
    // 2027 candidate registration opens Dec 18, 2026 (third Friday of December), closes Feb 19,
    // 2027 (third Friday of February; online 11:59 p.m., in person 4:30 p.m.), with withdrawal
    // 10 calendar days later (Sun Feb 28 rolled to Mon Mar 1, 2027), no fee and no signatures.
    const [reg2027] = tracksOf(NEIGHBORHOOD, { date: '2027-05-21', kind: 'general', party: null });
    expect([
      reg2027?.track,
      reg2027?.opensOn?.value,
      reg2027?.closesOn.value,
      reg2027?.closesTime?.value,
      reg2027?.withdrawalDeadline?.value,
    ]).toEqual(['nonpartisan', '2026-12-18', '2027-02-19', '23:59', '2027-03-01']);
    expect(reg2027?.fee?.value).toEqual({ kind: 'none' });
    expect(reg2027?.signatures?.value).toEqual({ kind: 'none' });
    expect(reg2027?.whereToFile?.citation.citation).toBe('Neighborhood Plan § 2-17-204(b)');
    expect(reg2027?.opensOn?.citation.citation).toBe('Neighborhood Plan § 2-17-204(c)');
    expect(reg2027?.closesOn.citation.citation).toBe('Neighborhood Plan § 2-17-204(d)');
    expect(reg2027?.withdrawalDeadline?.citation.citation).toBe('Neighborhood Plan § 2-17-208(a)');
    // 2025: opens Dec 20, 2024, closes Feb 21, 2025, withdrawal Mon Mar 3, 2025.
    const [reg2025] = tracksOf(NEIGHBORHOOD, { date: '2025-05-16', kind: 'general', party: null });
    expect([
      reg2025?.opensOn?.value,
      reg2025?.closesOn.value,
      reg2025?.closesTime?.value,
      reg2025?.withdrawalDeadline?.value,
    ]).toEqual(['2024-12-20', '2025-02-21', '16:30', '2025-03-03']);
    // Non-matching dates and primaries return no track.
    expect(tracksOf(NEIGHBORHOOD, { date: '2027-05-22', kind: 'general', party: null })).toEqual(
      [],
    );
    expect(tracksOf(NEIGHBORHOOD, { date: '2027-05-21', kind: 'primary', party: null })).toEqual(
      [],
    );
  });

  it('the nomination paper: dates, hour, fee, signatures and where to file', () => {
    const [paper] = tracksOf(COUNCIL_II, PRIMARY_2026);
    expect([
      paper?.opensOn?.value,
      paper?.closesOn.value,
      paper?.closesTime?.value,
      paper?.petitionOpens?.value,
      paper?.petitionDue?.value,
      paper?.withdrawalDeadline?.value,
    ]).toEqual(['2026-02-02', '2026-06-02', '16:30', '2026-02-02', '2026-06-02', '2026-06-03']);
    expect(paper?.closesOn.citation.citation).toBe('HRS § 12-6(a)');
    expect(paper?.closesTime?.citation.quote).toContain('not later than 4:30 p.m.');
    expect(paper?.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
    expect(paper?.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(paper?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 0.5 }],
    ]);
    expect(paper?.whereToFile?.value).toBe('Honolulu Elections Division');
    const [mayorPaper] = tracksOf(MAYOR, { date: '2028-08-12', kind: 'primary', party: null });
    expect(mayorPaper?.fee?.value).toEqual({ kind: 'fixed', cents: 50_000 });
    // 2028: the text of 12-6 in force from January 1, 2028; February 1, 2028 is a Tuesday.
    expect(mayorPaper?.closesOn.value).toBe('2028-06-06');
    expect(mayorPaper?.closesOn.citation.validFrom).toBe('2028-01-01');
    expect(mayorPaper?.opensOn?.value).toBe('2028-02-01');
  });

  it('the opening day was the first working day of March in 2022 only', () => {
    const holidays = federalHolidayCalendar('HI');
    expect(papersAvailable('2022-08-13', holidays)).toMatchObject({
      value: '2022-03-01',
      citation: { validTo: '2022-11-09' },
    });
    expect(papersAvailable('2024-08-10', holidays)).toMatchObject({
      value: '2024-02-01',
      citation: { citation: 'HRS § 12-2.5', validFrom: '2022-11-10' },
    });
    // February 1, 2032 is a Sunday: the first working day is Monday, February 2.
    expect(papersAvailable('2032-08-14', holidays).value).toBe('2032-02-02');
    expect(filingDeadline('2026-08-08').value).toBe('2026-06-02');
  });

  it('the second special election and other contests take no paper', () => {
    expect(tracksOf(COUNCIL_II, GENERAL_2026)).toEqual([]);
    expect(tracksOf(COUNCIL_II, { ...PRIMARY_2026, date: '2026-08-09' })).toEqual([]);
    expect(tracksOf(COUNCIL_II, { date: '2020-08-08', kind: 'primary', party: null })).toEqual([]);
  });

  it('certification has no computable date', () => {
    expect(rules.certificationDate({ office: COUNCIL_II, contest: GENERAL_2026 })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(HI_MUNICIPAL_FIXTURES);
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});
