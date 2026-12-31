import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  UT_MUNICIPAL_FIXTURES,
  UT_MUNICIPAL_STATE_TEST_FIXTURES,
} from '../../__fixtures__/ut/municipal/index.ts';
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
  UT_MUNI_AFTER_PRESIDENTIAL,
  UT_MUNI_MUNICIPAL,
  UT_MUNI_NONPARTISAN,
  UT_MUNI_UNANCHORED,
  WRITE_IN_2025,
  WRITE_IN_2025_FROM,
  utMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('UT', utMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_muni_nonpartisan.nonpartisan',
    trackSet: UT_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // June 1, 2025 was a Sunday: the Salt Lake County Clerk's 2025 notice opens the period on
    // Monday, June 2 (20A-9-203(3)(d)(i)(B) as amended in 2025). The 2019 roll (June 1, a Saturday,
    // to Monday June 3, 20A-1-104(3)(b)(ii)) is a case for the state test.
    rolled: {
      caseId: 'ut-2025-muni-declaration-town-council',
      field: 'opensOn',
      unrolled: '2025-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_muni_nonpartisan.write_in',
    trackSet: UT_MUNI_NONPARTISAN,
    track: 'write_in',
    // 65 days before the Tuesday general is always a Sunday; from 7 May 2025 the deadline is the
    // last business day before it (2025: Sunday, August 31 to Friday, August 29).
    rolled: {
      caseId: 'ut-2025-muni-write-in-town-council',
      field: 'closesOn',
      unrolled: '2025-08-31',
      direction: 'previous_business_day',
    },
    years: {
      newRegime: true,
      since: WRITE_IN_2025_FROM,
      statute: WRITE_IN_2025,
      fields: ['closesOn'],
      reason:
        'Utah Code 20A-9-601(1)(a) as amended in 2025 first applies to the 2025 municipal general election; its only published year is 2025, and the next municipal general is in 2027',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures: UT_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['le.utah.gov', 'vote.utah.gov', 'saltlakecounty.gov'],
  // No section makes a municipal ballot partisan; a city or town may choose a convention
  // (Utah Code 20A-9-404(3), (4)), a local exception.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'UT',
    templateKey: 'town-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: null,
    schedule: UT_MUNI_MUNICIPAL,
    trackSet: UT_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const TOWN_COUNCIL = office({});
const TOWN_MAYOR = office({
  templateKey: 'town-mayor',
  officeTypeId: 'mayor',
  schedule: UT_MUNI_AFTER_PRESIDENTIAL,
});
const CITY_MAYOR = office({
  templateKey: 'city-mayor',
  officeTypeId: 'mayor',
  schedule: UT_MUNI_UNANCHORED,
});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: null };
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function declaration(year: number) {
  const contests = rules.contests({ office: TOWN_COUNCIL, year });
  const first = contests[0];
  if (first === undefined) {
    throw new Error(`no contest in ${String(year)}`);
  }
  const [track] = rules.filingTracks({ office: TOWN_COUNCIL, contest: first });
  return [track?.track, track?.opensOn?.value, track?.closesOn.value, track?.closesTime?.value];
}

describe('Utah municipal family', () => {
  // Municipal offices are elected only in odd years (Utah Code 20A-1-202(1)): the 2024 and 2026
  // cycles are the even-year elections of other families, so the cycles check is the state test's.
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

  it("the 2019 case moves off the weekend (Utah's holidays are the state test's)", () => {
    // No Utah holiday falls from June 1 to June 7, 2019 (Utah Code 63G-1-301): with weekends alone
    // the case already reproduces the notice, Saturday June 1 moving to Monday June 3.
    const weekendsOnly = partRulesForTest('UT', utMunicipalPart, (year) => ({
      state: 'UT',
      year,
      holidays: [],
    }));
    expect(
      checkMatchesCalendar({
        ...suite,
        rules: weekendsOnly,
        fixtures: UT_MUNICIPAL_STATE_TEST_FIXTURES,
      }),
    ).toEqual([]);
    const [track] = weekendsOnly.filingTracks({
      office: TOWN_COUNCIL,
      contest: primary('2019-08-13'),
    });
    expect(track?.opensOn?.citation.citation).toBe('Utah Code 20A-1-104(3)(b)(ii)');
  });

  it('ids carry the family prefix', () => {
    const ids = [...utMunicipalPart.schedules, ...utMunicipalPart.trackSets];
    expect(ids).toEqual([
      'ut_muni_municipal',
      'ut_muni_after_presidential',
      'ut_muni_unanchored',
      'ut_muni_nonpartisan',
    ]);
    for (const id of ids) {
      expect(id.startsWith('ut_muni_'), id).toBe(true);
    }
    expect(utMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of UT_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    // The declaration belongs to the primary and the write-in declaration to the general.
    const kinds = (contest: ContestRef) =>
      rules.filingTracks({ office: TOWN_COUNCIL, contest }).map((t) => t.track);
    expect(kinds(primary('2027-08-10'))).toEqual(['nonpartisan']);
    expect(kinds(general('2027-11-02'))).toEqual(['write_in']);
  });

  it('municipal elections are held in odd years', () => {
    // 20A-1-201.5(2): the second Tuesday following the first Monday in August; 20A-1-202(1): the
    // first Tuesday after the first Monday in November of each odd-numbered year.
    expect(contestsOf(TOWN_COUNCIL, 2025)).toEqual([
      ['2025-08-12', 'primary', null],
      ['2025-11-04', 'general', null],
    ]);
    expect(contestsOf(TOWN_COUNCIL, 2027)).toEqual([
      ['2027-08-10', 'primary', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(contestsOf(TOWN_COUNCIL, 2026)).toEqual([]);
    // H.B. 2001 (2023 Second Special Session) moved both 2023 dates.
    expect(contestsOf(TOWN_COUNCIL, 2023)).toEqual([
      ['2023-09-05', 'primary', null],
      ['2023-11-21', 'general', null],
    ]);
    expect(
      rules.contests({ office: TOWN_COUNCIL, year: 2027 }).map((c) => c.electsOutright),
    ).toEqual([false, false]);
  });

  it("a town's mayor is elected the year after a presidential election", () => {
    // 10-3-205(1)(b): 2025 and 2029, not 2027.
    expect(contestsOf(TOWN_MAYOR, 2025)).toEqual([
      ['2025-08-12', 'primary', null],
      ['2025-11-04', 'general', null],
    ]);
    expect(contestsOf(TOWN_MAYOR, 2027)).toEqual([]);
    expect(contestsOf(TOWN_MAYOR, 2029)).toEqual([
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
  });

  it('an office with no cited cycle has no contest', () => {
    for (const year of [2025, 2026, 2027, 2029]) {
      expect(contestsOf(CITY_MAYOR, year)).toEqual([]);
    }
  });

  it('the municipal declaration period', () => {
    // 2025 (the 2025 fixture): Monday June 2 to 5 p.m. Friday June 6.
    expect(declaration(2025)).toEqual(['nonpartisan', '2025-06-02', '2025-06-06', '17:00']);
    // Before 7 May 2025: June 1 to June 7, with no hour stated (2021 and 2023 fixtures).
    expect(declaration(2021)).toEqual(['nonpartisan', '2021-06-01', '2021-06-07', undefined]);
    // From 25 May 2026: the first business day in June, Tuesday June 1, 2027, and four business
    // days after it, Monday June 7, 2027.
    expect(declaration(2027)).toEqual(['nonpartisan', '2027-06-01', '2027-06-07', '17:00']);
    // 2029: Friday June 1 to Thursday June 7. 2031: June 1 is a Sunday, so Monday June 2 to the
    // fourth business day after it, Friday June 6, which moves to Monday June 9.
    expect(declaration(2029)).toEqual(['nonpartisan', '2029-06-01', '2029-06-07', '17:00']);
    expect(declaration(2031)).toEqual(['nonpartisan', '2031-06-02', '2031-06-09', '17:00']);
    const [track] = rules.filingTracks({ office: TOWN_COUNCIL, contest: primary('2031-08-12') });
    expect(track?.whereToFile?.value).toBe('the city recorder or town clerk');
    expect(track?.closesOn.citation.citation).toBe('Utah Code 20A-9-203(3)(d)(ii)');
    expect(track?.fee).toBeNull();
  });

  it('the write-in declaration is due 65 days before the general', () => {
    const writeIn = (date: string) => {
      const [track] = rules.filingTracks({ office: TOWN_COUNCIL, contest: general(date) });
      return [track?.track, track?.closesOn.value, track?.closesTime?.value];
    };
    // To 6 May 2025: 65 days before, moved to the next business day (2021: Sunday August 29 to
    // Monday August 30, as the Lieutenant Governor's 2021 page states; 2023: November 21, so
    // Sunday September 17 to Monday September 18).
    expect(writeIn('2021-11-02')).toEqual(['write_in', '2021-08-30', '17:00']);
    expect(writeIn('2023-11-21')).toEqual(['write_in', '2023-09-18', '17:00']);
    // From 7 May 2025: the last business day at least 65 calendar days before (2027: Sunday
    // August 29 to Friday August 27).
    expect(writeIn('2025-11-04')).toEqual(['write_in', '2025-08-29', '17:00']);
    expect(writeIn('2027-11-02')).toEqual(['write_in', '2027-08-27', '17:00']);
    const [w2027] = rules.filingTracks({ office: TOWN_COUNCIL, contest: general('2027-11-02') });
    expect(w2027?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('the canvass ends 14 days after the election before and after May 2025, and December 6 for the 2023 moved general', () => {
    const at = (contest: ContestRef) =>
      rules.certificationDate({ office: TOWN_COUNCIL, contest })?.value ?? null;
    expect(at(primary('2027-08-10'))).toBe('2027-08-24');
    expect(at(general('2027-11-02'))).toBe('2027-11-16');
    expect(at(general('2025-11-04'))).toBe('2025-11-18');
    // Elections before 7 May 2025 also use the 14-day canvass rule (Utah Code 20A-4-301(2)(b)).
    const priorPrimary2023 = rules.certificationDate({
      office: TOWN_COUNCIL,
      contest: primary('2023-09-05'),
    });
    expect(priorPrimary2023?.value).toBe('2023-09-19');
    expect(priorPrimary2023?.citation.citation).toBe('Utah Code 20A-4-301(2)(b)');
    expect(at(general('2021-11-02'))).toBe('2021-11-16');
    const cert2023 = rules.certificationDate({
      office: TOWN_COUNCIL,
      contest: general('2023-11-21'),
    });
    expect(cert2023?.value).toBe('2023-12-06');
    expect(cert2023?.citation.citation).toContain('H.B. 2001');
    // Unanchored municipal offices (such as 2023/2027-cycle mayors) still use the municipal canvass day.
    expect(
      rules.certificationDate({ office: CITY_MAYOR, contest: general('2023-11-21') })?.value,
    ).toBe('2023-12-06');
    expect(
      rules.certificationDate({ office: CITY_MAYOR, contest: general('2027-11-02') })?.value,
    ).toBe('2027-11-16');
  });

  it('run plans pass the shared check', () => {
    expect(utMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    const tracks: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    for (const type of utMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = utMunicipalPart.runPlan(type, track, '2027-06-01');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'UT');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('Utah Code 20A-9-203(3)(a)(i)');
      }
    }
    expect(utMunicipalPart.runPlan('school-board', 'nonpartisan', '2027-06-01')).toBeNull();
  });
});
