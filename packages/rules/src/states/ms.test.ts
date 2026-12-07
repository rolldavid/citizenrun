// Mississippi's composed module (D-950, D-951): every family's fixtures and statute cases through the
// shared checker with the state's own holidays (Miss. Code Ann. 3-3-7(1)), and the Mississippi cases
// through the composed module. Every expected date is written by hand from the cited sections and the
// published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MS_COUNTIES_DECLARED_RULES,
  MS_COUNTIES_FIXTURES,
  MS_COUNTIES_STATE_TEST_CASES,
  MS_COUNTIES_STATUTE_CASES,
  MS_COURTS_FIXTURES,
  MS_FIXTURES,
  MS_MUNICIPAL_FIXTURES,
  MS_PARTY_FIXTURES,
  MS_PUBLISHED_FIXTURES,
  MS_SCHOOLS_FIXTURES,
  MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  MS_SPECIAL_DISTRICTS_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
  MS_STATEWIDE_FIXTURES,
  MS_STATUTE_FIXTURES,
} from '../__fixtures__/ms/index.ts';
import { SHERIFF, SUPERVISORS } from '../__fixtures__/ms/counties/offices.ts';
import { US_REPRESENTATIVE } from '../__fixtures__/ms/statewide/offices.ts';
import { composeStateRules } from '../compose.ts';
import type { StateHolidays } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  isStatuteCase,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { msRules } from './ms.ts';
import { msCountiesPart } from './ms/counties.ts';
import { MS_COURT_NONPARTISAN, msCourtsPart } from './ms/courts.ts';
import { msHolidays } from './ms/holidays.ts';
import { MS_MUNI_PARTISAN, msMunicipalPart } from './ms/municipal.ts';
import { msPartyPart } from './ms/party.ts';
import { MS_SCHOOL_COUNTY_BOARD, MS_SCHOOL_TRUSTEE, msSchoolsPart } from './ms/schools.ts';
import { msSpecialDistrictsPart } from './ms/special-districts.ts';
import { MS_PARTISAN, msStatewidePart } from './ms/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  msStatewidePart,
  msCountiesPart,
  msMunicipalPart,
  msSchoolsPart,
  msSpecialDistrictsPart,
  msCourtsPart,
  msPartyPart,
] as const;

// The families' declarations, each as its family test or fixture folder wrote it.
const SCHOOLS_NEVER_REASON =
  'Through 30 June 2025 the window runs from the 90th day (a Wednesday, 4 to 10 August) to the 60th day (a Friday, 3 to 9 September) before a general held on the first Tuesday after the first Monday in November; from 1 July 2025 from the 105th day (a Tuesday, 20 to 26 July) to the 75th (a Thursday, 19 to 25 August). No holiday of the state or the federal list falls on those days.';

const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: seventy-five days before the 10 March 2026 congressional primary is 25 December
  // 2025, Christmas Day (3-3-7(1)); the 2026 guide publishes 26 December (23-15-299(3)).
  {
    id: 'ms.ms_partisan.party_primary',
    trackSet: MS_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'ms-2026-primary-us-house-party',
      field: 'closesOn',
      unrolled: '2025-12-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ms.ms_partisan.independent',
    trackSet: MS_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'ms-2026-general-us-house-independent',
      field: 'closesOn',
      unrolled: '2025-12-25',
      direction: 'next_business_day',
    },
  },
  // Counties: sparse on the 2023 guide and the 2027 and 2031 statute cases; the commissioners'
  // February 1 falls where it falls (D-969).
  ...MS_COUNTIES_DECLARED_RULES,
  // Municipal.
  {
    id: 'ms.ms_muni_partisan.party_primary',
    trackSet: MS_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The fee is due sixty days before the first municipal primary (23-15-309(1)), always a Tuesday, so the deadline is always a Friday: from 31 January to 6 February before an April primary, and from 2 to 8 March before the May primary of 2017; no legal holiday of the state or the nation falls on a Friday in either range',
    },
  },
  {
    id: 'ms.ms_muni_partisan.independent',
    trackSet: MS_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due on the day the party fee is due (23-15-361(1)), sixty days before a Tuesday primary: always a Friday from 31 January to 6 February (2 to 8 March in 2017), on which no legal holiday of the state or the nation falls',
    },
  },
  // Schools: the never-roll walk runs here on the state's own list (the schools record).
  {
    id: 'ms.ms_school_county_board.nonpartisan',
    trackSet: MS_SCHOOL_COUNTY_BOARD,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: SCHOOLS_NEVER_REASON },
  },
  {
    id: 'ms.ms_school_trustee.nonpartisan',
    trackSet: MS_SCHOOL_TRUSTEE,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: SCHOOLS_NEVER_REASON },
  },
  // Special districts: sparse on the 2024 and 2026 calendars and the statute cases (D-969).
  ...MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  // Courts: February 1, 2026 was a Sunday; § 23-15-977 moves the deadline to Monday, February 2.
  {
    id: 'ms.ms_court_nonpartisan.nonpartisan',
    trackSet: MS_COURT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ms-2026-general-circuit',
      field: 'closesOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
];

/** The hosts of every family's fixtures and citations: the Secretary of State and the Legislature. */
const OFFICIAL_HOSTS = ['sos.ms.gov', 'www.sos.ms.gov', 'billstatus.ls.state.ms.us'];

/** Nominated at a party primary or filing as an independent (23-15-299, 23-15-309, 23-15-359). */
const PARTISAN_OFFICE_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
  'county-commission',
  'sheriff',
  'mayor',
  'city-council',
  'water-district-board',
];

/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * Mississippi's list from its first year (2021); before it, a test-only calendar: the same section's
 * list of the year 28 later, moved back 28 years. Only the municipal fixtures of 2017 and 2021 reach
 * before 2021 (their never-roll proofs read the calendars of 2016 and 2020, the municipal record's
 * case for the state test); the module's list is not carried back for them.
 */
const backCalendar: StateHolidays = (year) => {
  if (year >= 2021) {
    return msHolidays(year);
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = msHolidays(year + CALENDAR_CYCLE).holidays.map((h) => ({
    ...h,
    date: shift(h.date),
  }));
  return { state: 'MS', year, holidays };
};

/** The seven parts composed as `msRules` is, on the test-only calendar before 2021. */
const msRulesBack = composeStateRules({ state: 'MS', holidays: backCalendar, parts: PARTS });

/** True when every date of the fixture, and the year before each contest, has a holiday list. */
function inReach(fixture: RulesFixture): boolean {
  const years = [
    ...fixture.cases.map((c) => Number(c.contest.date.slice(0, 4))),
    ...fixture.contests.map((c) => c.year),
  ];
  return years.every((y) => y - 1 >= 2021);
}

const REACHED = MS_FIXTURES.filter(inReach);
const BEFORE_2021 = MS_FIXTURES.filter((f) => !inReach(f));

const SUITE: StateSuiteInput = {
  state: 'MS',
  rules: msRules,
  fixtures: MS_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

describe('the composed module on the state holidays', () => {
  runStateRulesSuite({ ...SUITE, rules: msRulesBack });
});

const sheriff = (id: string): OfficeRef => fixtureOffice('MS', SHERIFF, id);
const supervisors = (id: string): OfficeRef => fixtureOffice('MS', SUPERVISORS, id);
const congress: OfficeRef = {
  state: 'MS',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
  ...US_REPRESENTATIVE,
};

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = msRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the module gives for every fixture case and fixture contest. */
function everyTrack(
  rules: typeof msRules,
  fixtures: readonly RulesFixture[],
): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('MS', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: rules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('MS', contest.office, contest.id);
      for (const found of rules.contests({ office, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${found.kind}`,
          kinds: rules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('Mississippi composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(msRules.state).toBe('MS');
    expect(msRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(msRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(msRules.holidays(2026)).toEqual(msHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Through msRules itself: every fixture whose years the state's list reaches.
      expect(checkMatchesCalendar({ ...SUITE, fixtures: REACHED })).toEqual([]);
      // The fixtures before 2021 (the municipal 2017 and 2021 cycles, whose proofs read 2016 and
      // 2020, and the counties' 2019 guide) through the same parts on the test-only calendar.
      expect(BEFORE_2021.map((f) => f.source.url).length).toBe(3);
      expect(checkMatchesCalendar({ ...SUITE, rules: msRulesBack, fixtures: BEFORE_2021 })).toEqual(
        [],
      );
      // Every declaration holds on the state's own list, the sparse ones with their statute cases:
      // through msRules itself but for the municipal never-roll walks, which start in 2016; those
      // run on the test-only calendar, which is msRules's list from 2021.
      const municipal = (d: RuleDeclaration) => d.trackSet === MS_MUNI_PARTISAN;
      expect(
        checkThreeYearsAndRoll({
          ...SUITE,
          fixtures: MS_FIXTURES.filter((f) => !MS_MUNICIPAL_FIXTURES.includes(f)),
          declaredRules: declaredRules.filter((d) => !municipal(d)),
        }),
      ).toEqual([]);
      expect(
        checkThreeYearsAndRoll({
          ...SUITE,
          rules: msRulesBack,
          fixtures: MS_MUNICIPAL_FIXTURES,
          declaredRules: declaredRules.filter(municipal),
        }),
      ).toEqual([]);
      for (let year = 2021; year <= 2100; year += 1) {
        expect(msRulesBack.holidays(year)).toEqual(msRules.holidays(year));
      }
      // Counted by hand: statewide 4, counties 4 and 2 statute files, municipal 3, schools 4,
      // special districts 4 and 3 statute files, courts 3, party 0.
      expect([
        MS_STATEWIDE_FIXTURES.length,
        MS_COUNTIES_FIXTURES.length,
        MS_COUNTIES_STATUTE_CASES.length,
        MS_MUNICIPAL_FIXTURES.length,
        MS_SCHOOLS_FIXTURES.length,
        MS_SPECIAL_DISTRICTS_FIXTURES.length,
        MS_COURTS_FIXTURES.length,
        MS_PARTY_FIXTURES.length,
      ]).toEqual([4, 4, 2, 3, 4, 7, 3, 0]);
      expect(MS_FIXTURES.length).toBe(MS_PUBLISHED_FIXTURES.length + MS_STATUTE_FIXTURES.length);
      // Every statute case is marked, and no published case is (D-969).
      for (const fixture of MS_STATUTE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          expect(isStatuteCase(fixtureCase), fixtureCase.id).toBe(true);
        }
      }
      for (const fixture of MS_PUBLISHED_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          expect(isStatuteCase(fixtureCase), fixtureCase.id).toBe(false);
        }
      }
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to the state test (each record's "Cases for the state test").
      expect(MS_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(MS_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // Confederate Memorial Day, the last Monday of April, is Mississippi's and not the nation's:
      // 27 April 2026 (3-3-7(1)).
      expect(msRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-04-27');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-04-27');
      // The congressional primary's deadline, seventy-five days before 10 March 2026, is Christmas
      // Day 2025; the 2026 guide publishes Friday 26 December (23-15-299(3)).
      const primary = only(
        congress,
        { date: '2026-03-10', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([primary.opensOn?.value, primary.closesOn.value]).toEqual([
        '2025-12-01',
        '2025-12-26',
      ]);
      // The county officers' February 1 of 2031 is a Saturday: the next business day is Monday,
      // February 3 (23-15-299(2)); the commissioners' petition stays on Saturday, February 1
      // (23-15-213(3)).
      const county = only(
        sheriff('2031'),
        { date: '2031-08-05', kind: 'primary', party: 'democratic' },
        'party_primary',
      );
      expect(county.closesOn.value).toBe('2031-02-03');
      // No published case's date falls on a Mississippi holiday, so each reproduces on either list.
      for (const fixture of REACHED.filter((f) => MS_PUBLISHED_FIXTURES.includes(f))) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('MS', fixtureCase.office, fixtureCase.id);
          for (const t of msRules.filingTracks({ office, contest: fixtureCase.contest })) {
            const day = t.closesOn.value;
            const list = msRules.holidays(Number(day.slice(0, 4))).holidays.map((h) => h.date);
            expect(list, `${fixtureCase.id} ${t.track}`).not.toContain(day);
          }
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = [...everyTrack(msRules, REACHED), ...everyTrack(msRulesBack, BEFORE_2021)];
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('county pay by population class', async () => {
    await eachZone(() => {
      // 25-3-25(1): a county of more than 100,000 (Hinds, 211,975), $104,000; one of not more than
      // 12,500 (Issaquena, 1,295), $80,000.
      expect(
        msRules.countyPay({ office: { ...sheriff('pay'), population: 211_975 }, year: 2027 })
          ?.value,
      ).toEqual({ amountCents: 10_400_000, period: 'year' });
      expect(
        msRules.countyPay({ office: { ...sheriff('pay'), population: 1_295 }, year: 2027 })?.value,
      ).toEqual({ amountCents: 8_000_000, period: 'year' });
      // Supervisors' salaries follow assessed valuation, which the rules are not given (contract
      // gap 7).
      expect(msRules.countyPay({ office: supervisors('pay'), year: 2027 })).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = msRules.holidays(2026).holidays;
      // 3-3-7(1) in 2026: 4 July is a Saturday and stays there (no Saturday rule); no holiday falls
      // on a Sunday.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-27',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toBe('Miss. Code Ann. 3-3-7(1)');
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('MS', part, msHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = msRules.runPlan(officeTypeId, kind, '2027-01-04');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2027-01-04'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'MS');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(15);
    });
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = msRules.runPlan('state-senate', track, '2027-01-04');
      if (plan === null) {
        throw new Error(`no ${track} run plan for a state senator`);
      }
      assertRunPlanTemplate(plan, 'MS');
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
  });

  it('no computed date in a published fixture', () => {
    // D-380: the statute cases are worked by hand and marked; no published fixture holds a date of
    // a window not yet published (the 2027 qualifying window, or anything from 2028 on).
    for (const fixture of MS_PUBLISHED_FIXTURES) {
      const expected = fixture.cases.map((c) => c.expect);
      expect(JSON.stringify(expected), fixture.source.url).not.toMatch(
        /20(2[8-9]|[3-9]\d)-\d\d-\d\d/,
      );
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle changes no contest: every office has cited years or its schedule years', async () => {
    await eachZone(() => {
      const years = [2024, 2025, 2026, 2027, 2028];
      for (const office of [congress, sheriff('derived cycle'), supervisors('derived cycle')]) {
        expect(generalYears(msRules, office, years).length).toBeGreaterThan(0);
        for (const cycle of PROBE_CYCLES) {
          expect(contestsByYear(msRules, withDerivedCycle(office, cycle), years)).toEqual(
            contestsByYear(msRules, office, years),
          );
        }
      }
    });
  });
});
