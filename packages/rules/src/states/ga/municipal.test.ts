import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { GA_MUNICIPAL_FIXTURES } from '../../__fixtures__/ga/municipal/index.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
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
  GA_CONSOLIDATED_CYCLES,
  GA_MUNI_CONSOLIDATED,
  GA_MUNI_GENERAL,
  GA_MUNI_NONPARTISAN,
  electedIn,
  gaMunicipalPart,
  qualifyingPeriod,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test. `federalHolidays`
// lists the holidays of 5 U.S.C. 6103 from 2021; the 2021 cycle's roll proof reads the calendar of
// 2020, so that year is given no holiday here: no August date can meet one. The state test runs
// the same cases on the state's own holidays.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'GA',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('GA', gaMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_muni_nonpartisan.nonpartisan',
    trackSet: GA_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The municipal qualifying period opens no earlier than the third Monday in August (August 15 to 21) and ends no later than the following Friday (August 19 to 25) (21-2-132(c)(3)(A)); neither day is ever a Saturday or Sunday, and no legal holiday of the nation or of Georgia falls in August',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'GA',
  rules,
  fixtures: GA_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['dekalbcountyga.gov', 'decaturcountyga.gov', 'fayettecountyga.gov'],
  // The fragment's offices are nonpartisan or of unknown partisanship, so no office type of the
  // family has a party-primary or independent filer here.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'GA',
    templateKey: 'atlanta-council-district',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '13121',
    partisan: null,
    schedule: GA_MUNI_GENERAL,
    trackSet: GA_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const ATLANTA = office({});
const OTHER = office({ templateKey: 'municipal-governing-body', countyGeoid: '13089' });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const NOVEMBER_2025: ContestRef = { date: '2025-11-04', kind: 'general', party: null };
const RUNOFF_2025: ContestRef = { date: '2025-12-02', kind: 'general_runoff', party: null };

describe('Georgia municipal family', () => {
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
        GA_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
          c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
        ),
      );
      expect([...pairs]).toEqual(['ga_muni_nonpartisan nonpartisan']);
      expect(declaredRules.map((d) => `${d.trackSet} ${d.track}`)).toEqual([...pairs]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ga.municipal.test.ts (this package reads no file).
    expect(gaMunicipalPart.family).toBe('municipal');
    expect([...gaMunicipalPart.schedules, ...gaMunicipalPart.trackSets]).toEqual([
      'ga_muni_general',
      'ga_muni_consolidated',
      'ga_muni_nonpartisan',
      'ga_muni_consolidated',
    ]);
    for (const id of [...gaMunicipalPart.schedules, ...gaMunicipalPart.trackSets]) {
      expect(id.startsWith('ga_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = GA_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(OTHER, NOVEMBER_2025).map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
  });

  it('run plans pass the shared check', () => {
    expect(gaMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of gaMunicipalPart.runPlanOfficeTypes) {
      const t = gaMunicipalPart.runPlan(type, 'nonpartisan', '2025-08-01');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'GA');
      expect(t.steps.map((s) => s.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      for (const kind of ['party_primary', 'independent', 'write_in', null] as const) {
        expect(gaMunicipalPart.runPlan(type, kind, '2025-08-01'), `${type} ${String(kind)}`).toBe(
          null,
        );
      }
      expect(gaMunicipalPart.runPlan(type, 'nonpartisan', '2020-12-31')).toBeNull();
    }
    expect(gaMunicipalPart.runPlan('county-clerk', 'nonpartisan', '2025-08-01')).toBeNull();
  });

  it('municipal qualifying in an odd year', () => {
    // The 2025 fixture: August 18 to 22. The close is 4:30 P.M., as the cited section states.
    const [qualifying] = tracksOf(ATLANTA, NOVEMBER_2025);
    expect([
      qualifying?.track,
      qualifying?.opensOn?.value,
      qualifying?.closesOn.value,
      qualifying?.closesTime?.value,
      qualifying?.closesOn.citation.citation,
    ]).toEqual([
      'nonpartisan',
      '2025-08-18',
      '2025-08-22',
      '16:30',
      'O.C.G.A. § 21-2-132(c)(3)(A)',
    ]);
    expect(qualifying?.whereToFile?.value).toBe(
      "the office of the municipal superintendent of the candidate's municipality",
    );
    expect(qualifying?.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({
          value: { kind: 'percent_of_registered', percent: 1 },
        }),
      },
    ]);
    expect(qualifying?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(qualifying?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(1)(A)');
    expect(qualifying?.signatures?.value).toEqual({ kind: 'none' });
    expect(qualifying?.withdrawalDeadline).toBeNull();
    // Hand-worked: the third Monday in August and the Friday after it.
    expect(qualifyingPeriod(2027)).toEqual({ opens: '2027-08-16', closes: '2027-08-20' });
    expect(qualifyingPeriod(2029)).toEqual({ opens: '2029-08-20', closes: '2029-08-24' });
  });

  it('the write-in notice is due seven days after qualifying closes', () => {
    const [, writeIn] = tracksOf(ATLANTA, NOVEMBER_2025);
    // Friday 22 August 2025 and seven days: Friday 29 August 2025.
    expect([
      writeIn?.track,
      writeIn?.opensOn?.value,
      writeIn?.closesOn.value,
      writeIn?.closesTime,
      writeIn?.closesOn.citation.citation,
    ]).toEqual(['write_in', '2025-01-01', '2025-08-29', null, 'O.C.G.A. § 21-2-133(a)']);
  });

  it('no municipal contest in an even year', () => {
    for (const year of [2024, 2026, 2028]) {
      expect(contestsOf(ATLANTA, year)).toEqual([]);
      expect(contestsOf(OTHER, year)).toEqual([]);
    }
  });

  it('a runoff follows its contest', () => {
    expect(contestsOf(OTHER, 2025)).toEqual([
      ['2025-11-04', 'general', null],
      ['2025-12-02', 'general_runoff', null],
    ]);
    expect(contestsOf(OTHER, 2027)).toEqual([
      ['2027-11-02', 'general', null],
      ['2027-11-30', 'general_runoff', null],
    ]);
    const [general, runoff] = rules.contests({ office: OTHER, year: 2025 });
    expect(general?.dateCitation.citation).toBe('O.C.G.A. § 21-2-9(c)');
    expect(runoff?.dateCitation.citation).toBe('O.C.G.A. § 21-2-501(c)');
    expect([general?.electsOutright, runoff?.electsOutright]).toEqual([false, false]);
  });

  it('a runoff takes no filing', () => {
    expect(tracksOf(ATLANTA, RUNOFF_2025)).toEqual([]);
    expect(tracksOf(OTHER, { ...RUNOFF_2025, date: '2027-11-30' })).toEqual([]);
  });

  it("Atlanta's offices are elected every fourth year from 2021", () => {
    expect(contestsOf(ATLANTA, 2023)).toEqual([]);
    expect(contestsOf(ATLANTA, 2027)).toEqual([]);
    expect(contestsOf(ATLANTA, 2029)).toEqual([
      ['2029-11-06', 'general', null],
      ['2029-12-04', 'general_runoff', null],
    ]);
    expect([2019, 2021, 2023, 2025, 2027, 2029].map((y) => electedIn(ATLANTA, y))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    expect(contestsOf(OTHER, 2023)).toEqual([
      ['2023-11-07', 'general', null],
      ['2023-12-05', 'general_runoff', null],
    ]);
  });

  it('a partisan office or another contest gives no papers', () => {
    expect(tracksOf(office({ partisan: true }), NOVEMBER_2025)).toEqual([]);
    expect(tracksOf(ATLANTA, { ...NOVEMBER_2025, date: '2025-11-05' })).toEqual([]);
    expect(tracksOf(ATLANTA, { date: '2019-11-05', kind: 'general', party: null })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const c of GA_MUNICIPAL_FIXTURES.flatMap((f) => f.cases)) {
      for (const t of tracksOf(office({ ...c.office }), c.contest)) {
        if (t.closesTime !== null) {
          expect(t.closesTime.citation.quote, c.id).toContain('4:30 P.M.');
        }
      }
    }
  });

  it('certification is the Monday after the election', () => {
    // The Secretary of State's 2025 calendar: November 10 and December 8, 2025.
    expect(rules.certificationDate({ office: ATLANTA, contest: NOVEMBER_2025 })?.value).toBe(
      '2025-11-10',
    );
    expect(rules.certificationDate({ office: ATLANTA, contest: RUNOFF_2025 })?.value).toBe(
      '2025-12-08',
    );
    expect(
      rules.certificationDate({ office: ATLANTA, contest: NOVEMBER_2025 })?.citation.citation,
    ).toBe('O.C.G.A. § 21-2-493(k)');
    expect(
      rules.certificationDate({
        office: ATLANTA,
        contest: { ...NOVEMBER_2025, date: '2026-11-03' },
      }),
    ).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(GA_MUNICIPAL_FIXTURES);
    expect(text.match(/202[789]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});

describe('Georgia consolidated governments', () => {
  const consolidated = (templateKey: string, overrides: Partial<OfficeRef> = {}): OfficeRef =>
    office({
      templateKey,
      schedule: GA_MUNI_CONSOLIDATED,
      trackSet: GA_MUNI_CONSOLIDATED,
      partisan: false,
      termYears: 4,
      ...overrides,
    });
  const electedYears = (target: OfficeRef) =>
    [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
      (year) => contestsOf(target, year).length > 0,
    );

  it('elects on the general primary of the charter years, with a runoff 28 days later', () => {
    // 2026: the general primary is Tuesday 19 May (168 days before 3 November), its runoff 16 June.
    expect(contestsOf(consolidated('augusta-richmond-mayor'), 2026)).toEqual([
      ['2026-05-19', 'general', null],
      ['2026-06-16', 'general_runoff', null],
    ]);
  });

  it("each office's years follow its charter", () => {
    // Augusta: even districts from 2010, odd districts from 2012, the mayor from 1998 (§ 1-29).
    expect(electedYears(consolidated('augusta-richmond-mayor'))).toEqual([2022, 2026, 2030]);
    expect(electedYears(consolidated('augusta-richmond-commission-district-10'))).toEqual([
      2022, 2026, 2030,
    ]);
    expect(electedYears(consolidated('augusta-richmond-commission-district-9'))).toEqual([
      2024, 2028,
    ]);
    // Columbus: the mayor, the odd districts and Post 9 from 1994; the even districts and Post 10
    // from 1996 (§ 6-101(2)).
    expect(electedYears(consolidated('columbus-mayor'))).toEqual([2022, 2026, 2030]);
    expect(electedYears(consolidated('columbus-council-district-3'))).toEqual([2022, 2026, 2030]);
    expect(electedYears(consolidated('columbus-council-district-8'))).toEqual([2024, 2028]);
    expect(electedYears(consolidated('columbus-council-post-10'))).toEqual([2024, 2028]);
    // Macon-Bibb: the mayor and all nine commissioners from 2016 (§§ 9(c), 10(b)).
    expect(electedYears(consolidated('macon-bibb-mayor'))).toEqual([2024, 2028]);
    expect(electedYears(consolidated('macon-bibb-commission-district'))).toEqual([2024, 2028]);
  });

  it("a charter with no stated year takes the office's derived cycle, else none", () => {
    expect(GA_CONSOLIDATED_CYCLES['athens-clarke-mayor']).toBeNull();
    expect(electedYears(consolidated('athens-clarke-mayor'))).toEqual([]);
    const derivedCycle = {
      first: 2022,
      every: 4,
      citation: {
        citation: 'a result',
        sourceUrl: 'https://example.org/result',
        quote: 'a result',
        validFrom: '2022-01-01',
        validTo: null,
      },
    };
    expect(electedYears(consolidated('athens-clarke-mayor', { derivedCycle }))).toEqual([
      2022, 2026, 2030,
    ]);
  });

  it('an office the table does not name is refused', () => {
    expect(() => contestsOf(consolidated('macon-bibb-sheriff'), 2028)).toThrow(RangeError);
  });

  it('qualifying is the nonpartisan week eleven weeks before, with the county superintendent', () => {
    const target = consolidated('columbus-mayor');
    const tracks = tracksOf(target, { date: '2026-05-19', kind: 'general', party: null });
    expect(
      tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.closesTime?.value]),
    ).toEqual([['nonpartisan', '2026-03-02', '2026-03-06', '12:00']]);
    const [track] = tracks;
    expect(track?.opensOn?.citation.citation).toBe('O.C.G.A. § 21-2-132(c)(2)');
    expect(track?.opensOn?.citation.quote).toContain('an office of a consolidated government');
    expect(track?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(track?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(1)(A)');
    expect(track?.whereToFile?.value).toBe('the county election superintendent');
    // The runoff takes no filing.
    expect(tracksOf(target, { date: '2026-06-16', kind: 'general_runoff', party: null })).toEqual(
      [],
    );
  });

  it('certification is the Monday after the election or its runoff', () => {
    // 2028: the Monday after 23 May is Memorial Day (29 May), so the next business day, 30 May.
    const target = consolidated('macon-bibb-mayor');
    expect(
      rules.certificationDate({
        office: target,
        contest: { date: '2028-05-23', kind: 'general', party: null },
      })?.value,
    ).toBe('2028-05-30');
    expect(
      rules.certificationDate({
        office: target,
        contest: { date: '2028-06-20', kind: 'general_runoff', party: null },
      })?.value,
    ).toBe('2028-06-26');
  });
});
