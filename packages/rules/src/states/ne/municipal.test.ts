import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NE_MUNICIPAL_FIXTURES } from '../../__fixtures__/ne/municipal/index.ts';
import { evaluateFee } from '../../evaluate.ts';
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
  NE_MUNI_CITY,
  NE_MUNI_CITY_FILING,
  NE_MUNI_GENERAL_FILING,
  NE_MUNI_HOME_RULE,
  NE_MUNI_LINCOLN,
  NE_MUNI_OMAHA,
  NE_MUNI_TOWNSHIP,
  NE_MUNI_VILLAGE,
  neMunicipalPart,
  secondFridayBefore,
  statewidePrimaryDate,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). Every
// published date of these fixtures moved over a weekend or a federal holiday that Nebraska also
// keeps (25-2221), so no case is left to the state test. With Arbor Day (25-2221) the primary's
// write-in affidavit can move, which the state test declares on the state's holidays.
const rules = partRulesForTest('NE', neMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ne.ne_muni_city_filing.incumbent',
    trackSet: NE_MUNI_CITY_FILING,
    track: 'incumbent',
    rolled: {
      caseId: 'ne-2026-city-incumbent-mayor',
      field: 'closesOn',
      unrolled: '2026-02-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_muni_city_filing.nonpartisan',
    trackSet: NE_MUNI_CITY_FILING,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ne-2026-city-nonpartisan-mayor',
      field: 'closesOn',
      unrolled: '2026-03-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_muni_city_filing.write_in',
    trackSet: NE_MUNI_CITY_FILING,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in affidavit is due the second Friday before the election (32-615(1)): before the general a Friday from 22 to 28 October, which no holiday of 25-2221 reaches; before the primary a Friday from 28 April to 4 May, which no federal holiday reaches (the state test declares Arbor Day)',
    },
  },
  {
    id: 'ne.ne_muni_general_filing.incumbent',
    trackSet: NE_MUNI_GENERAL_FILING,
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'Incumbents file by July 15 (32-606(2)), a day whose weekday varies and that is no holiday; it was a Friday, a Monday and a Wednesday in 2022, 2024 and 2026, and first falls on a weekend in an election year after 2028 on Saturday 15 July 2034, moved by 32-206(3) to Monday 17 July',
    },
  },
  {
    id: 'ne.ne_muni_general_filing.nonpartisan',
    trackSet: NE_MUNI_GENERAL_FILING,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ne-2026-general-nonpartisan-village',
      field: 'closesOn',
      unrolled: '2026-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_muni_general_filing.write_in',
    trackSet: NE_MUNI_GENERAL_FILING,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in affidavit is due the second Friday before the general election (32-615(1)), a Friday from 22 to 28 October, which no holiday of 25-2221 reaches',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures: NE_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  // City, village and township officers are nominated and elected on a nonpartisan ballot (32-557,
  // 32-530).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NE',
    templateKey: 'first-class-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '31067',
    partisan: false,
    schedule: NE_MUNI_CITY,
    trackSet: NE_MUNI_CITY_FILING,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const VILLAGE = office({
  templateKey: 'village-board-of-trustees',
  officeTypeId: 'city-council',
  schedule: NE_MUNI_VILLAGE,
  trackSet: NE_MUNI_GENERAL_FILING,
  termYears: null,
});
const TOWNSHIP = office({
  templateKey: 'township-board',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: NE_MUNI_TOWNSHIP,
  trackSet: NE_MUNI_GENERAL_FILING,
});
const OMAHA = office({
  templateKey: 'omaha-mayor',
  schedule: NE_MUNI_OMAHA,
  trackSet: NE_MUNI_HOME_RULE,
});
const LINCOLN = office({
  templateKey: 'lincoln-mayor',
  schedule: NE_MUNI_LINCOLN,
  trackSet: NE_MUNI_HOME_RULE,
});

const PRIMARY_2026: ContestRef = { date: '2026-05-12', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return tracksOf(target, contest).find((t) => t.track === kind);
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('Nebraska municipal family', () => {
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
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ne.municipal.test.ts (this package reads no file).
    expect(neMunicipalPart.family).toBe('municipal');
    for (const id of [...neMunicipalPart.schedules, ...neMunicipalPart.trackSets]) {
      expect(id.startsWith('ne_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const contests = NE_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).map((c) => ({
      target: office({ ...c.office }),
      contest: c.contest,
    }));
    expect(contests.length).toBeGreaterThan(0);
    for (const { target, contest } of contests) {
      const kinds = tracksOf(target, contest).map((t) => t.track);
      expect(new Set(kinds).size, `${target.templateKey} ${contest.date}`).toBe(kinds.length);
    }
    expect(tracksOf(MAYOR, PRIMARY_2026).map((t) => t.track)).toEqual([
      'incumbent',
      'nonpartisan',
      'write_in',
    ]);
    expect(tracksOf(MAYOR, GENERAL_2026).map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    expect(tracksOf(VILLAGE, GENERAL_2026).map((t) => t.track)).toEqual([
      'incumbent',
      'nonpartisan',
      'write_in',
    ]);
    // A village or township office has no primary (32-811(2)).
    expect(tracksOf(VILLAGE, PRIMARY_2026)).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    expect(neMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'township-board']);
    for (const type of neMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['incumbent', 'nonpartisan', 'write_in'] as const) {
        const t = neMunicipalPart.runPlan(type, kind, '2026-01-05');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'NE');
        expect(t.steps.map((s) => s.id)).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
        const fee = t.steps.find((s) => s.id === 'pay_filing_fee');
        expect(fee?.anchor).toBe('closes_on');
        expect(fee?.note?.ruleCitation ?? null).toBe(
          type === 'township-board' ? null : 'Neb. Rev. Stat. 32-608(1)',
        );
      }
      expect(neMunicipalPart.runPlan(type, 'party_primary', '2026-01-05')).toBeNull();
      expect(neMunicipalPart.runPlan(type, null, '2026-01-05')).toBeNull();
    }
    expect(neMunicipalPart.runPlan('county-clerk', 'incumbent', '2026-01-05')).toBeNull();
  });

  it('incumbents and others have separate deadlines', () => {
    const incumbent = trackOf(MAYOR, PRIMARY_2026, 'incumbent');
    const others = trackOf(MAYOR, PRIMARY_2026, 'nonpartisan');
    expect([incumbent?.opensOn?.value, incumbent?.closesOn.value]).toEqual([
      '2026-01-05',
      '2026-02-17',
    ]);
    expect([others?.opensOn?.value, others?.closesOn.value]).toEqual(['2026-01-05', '2026-03-02']);
    expect(incumbent?.closesOn.citation.quote).toContain('between January 5 and February 15');
    expect(others?.closesOn.citation.quote).toContain('between January 5 and March 1');
  });

  it('the 2026 deadlines rolled', () => {
    // 15 February 2026 was a Sunday and 16 February Presidents Day; 1 March 2026 a Sunday; 1 August
    // 2026 a Saturday: 32-206(3) moves each to the next business day.
    expect(trackOf(MAYOR, PRIMARY_2026, 'incumbent')?.closesOn.value).toBe('2026-02-17');
    expect(trackOf(MAYOR, PRIMARY_2026, 'nonpartisan')?.closesOn.value).toBe('2026-03-02');
    expect(trackOf(MAYOR, PRIMARY_2026, 'incumbent')?.withdrawalDeadline?.value).toBe('2026-03-02');
    expect(trackOf(MAYOR, PRIMARY_2026, 'nonpartisan')?.withdrawalDeadline?.citation.citation).toBe(
      'Neb. Rev. Stat. 32-622(1)',
    );
    expect(trackOf(VILLAGE, GENERAL_2026, 'nonpartisan')?.closesOn.value).toBe('2026-08-03');
    expect(trackOf(VILLAGE, GENERAL_2026, 'incumbent')?.closesOn.value).toBe('2026-07-15');
    expect(trackOf(VILLAGE, GENERAL_2026, 'incumbent')?.withdrawalDeadline?.value).toBe(
      '2026-08-03',
    );
    expect(
      trackOf(VILLAGE, GENERAL_2026, 'nonpartisan')?.withdrawalDeadline?.citation.citation,
    ).toBe('Neb. Rev. Stat. 32-622(2)');
  });

  it('no roll in 2024', () => {
    const primary: ContestRef = { date: '2024-05-14', kind: 'primary', party: null };
    expect(trackOf(MAYOR, primary, 'incumbent')?.closesOn.value).toBe('2024-02-15');
    expect(trackOf(MAYOR, primary, 'nonpartisan')?.closesOn.value).toBe('2024-03-01');
  });

  it('a deadline is due by 5 p.m.', () => {
    for (const t of tracksOf(MAYOR, PRIMARY_2026)) {
      expect(t.closesTime?.value).toBe('17:00');
      expect(t.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
    }
  });

  it('the petition for the general is due September 1 and names its version', () => {
    const at = (date: string) =>
      trackOf(MAYOR, { date, kind: 'general', party: null }, 'nonpartisan');
    expect([
      at('2024-11-05')?.petitionDue?.value,
      at('2024-11-05')?.closesOn.citation.sourceUrl,
    ]).toEqual(['2024-09-03', 'https://nebraskalegislature.gov/FloorDocs/108/PDF/Slip/LB287.pdf']);
    expect(at('2026-11-03')?.petitionDue?.value).toBe('2026-09-01');
    expect(at('2026-11-03')?.closesOn.citation.quote).toContain('September 1');
    // Before LB287 no version of 32-617 is cited here: no petition track.
    expect(at('2022-11-08')).toBeUndefined();
  });

  it('the filing fee is a share of salary', () => {
    const paid = office({ payAnnualCents: 1_200_000 });
    const fee = trackOf(paid, PRIMARY_2026, 'incumbent')?.fee;
    expect(fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(fee?.citation.citation).toBe('Neb. Rev. Stat. 32-608(2)(a)');
    // One percent of $12,000 is $120.
    expect(fee === null || fee === undefined ? null : evaluateFee(fee.value, paid)).toBe(12_000);
    // A township officer is paid a per diem (23-260): no fee (32-608(4)).
    const township = trackOf(TOWNSHIP, GENERAL_2026, 'incumbent')?.fee;
    expect(township?.value).toEqual({ kind: 'none' });
    expect(township?.citation.citation).toBe('Neb. Rev. Stat. 32-608(4)');
  });

  it('papers are filed with the election commissioner or county clerk', () => {
    expect(trackOf(MAYOR, PRIMARY_2026, 'incumbent')?.whereToFile?.citation.citation).toBe(
      'Neb. Rev. Stat. 32-607(2)(d)',
    );
    expect(trackOf(TOWNSHIP, GENERAL_2026, 'incumbent')?.whereToFile?.citation.citation).toBe(
      'Neb. Rev. Stat. 32-607(2)(b)',
    );
  });

  it('city offices are nominated at the statewide primary in even years', () => {
    expect(contestsOf(MAYOR, 2028)).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(contestsOf(MAYOR, 2027)).toEqual([]);
    expect(statewidePrimaryDate(2030)).toBe('2030-05-14');
  });

  it('villages elect at each general and townships every fourth year from 1994', () => {
    expect(contestsOf(VILLAGE, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(TOWNSHIP, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(TOWNSHIP, 2028)).toEqual([]);
    expect(contestsOf(TOWNSHIP, 2030)).toEqual([['2030-11-05', 'general', null]]);
  });

  it('Omaha elects in the year after a presidential election', () => {
    // 14-201(1): the first Tuesday of April, and the first Tuesday after the second Monday in May
    // 1993 and every four years thereafter.
    expect(contestsOf(OMAHA, 2029)).toEqual([
      ['2029-04-03', 'primary', null],
      ['2029-05-15', 'general', null],
    ]);
    expect(contestsOf(OMAHA, 2028)).toEqual([]);
    expect(tracksOf(OMAHA, { date: '2029-04-03', kind: 'primary', party: null })).toEqual([]);
  });

  it("Lincoln's elections are its charter's", () => {
    for (const year of [2025, 2026, 2027]) {
      expect(contestsOf(LINCOLN, year)).toEqual([]);
    }
  });

  it('the write-in affidavit is due the second Friday before the election', () => {
    expect(secondFridayBefore('2026-05-12')).toBe('2026-05-01');
    expect(secondFridayBefore('2026-11-03')).toBe('2026-10-23');
    expect(secondFridayBefore('2024-11-05')).toBe('2024-10-25');
  });

  it('no computed 2028 date in a fixture', () => {
    // Every date the fixtures hold, as the module reads them: none in 2027 or 2028 (D-380).
    const text = JSON.stringify(NE_MUNICIPAL_FIXTURES);
    expect(text.match(/202[78]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });

  it('certification has no fixed day', () => {
    expect(rules.certificationDate({ office: MAYOR, contest: GENERAL_2026 })).toBeNull();
  });
});
