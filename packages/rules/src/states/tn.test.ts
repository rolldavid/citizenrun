// Tennessee's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (Tenn. Code Ann. 15-1-101), and the Tennessee cases through the composed
// module. Every expected date is written by hand from the cited sections and the published
// calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  TN_COUNTIES_STATE_TEST_CASES,
  TN_COURTS_FIXTURES,
  TN_FIXTURES,
  TN_PARTY_FIXTURES,
  TN_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../__fixtures__/tn/index.ts';
import { GREENE_MAYOR } from '../__fixtures__/tn/counties/offices.ts';
import {
  COURT_OF_APPEALS_JUDGE,
  COURT_OF_CRIMINAL_APPEALS_JUDGE,
  SHELBY_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../__fixtures__/tn/courts/offices.ts';
import { SHELBY_BOARD } from '../__fixtures__/tn/schools/offices.ts';
import { REPRESENTATIVE, SENATOR_EVEN, SENATOR_ODD } from '../__fixtures__/tn/statewide/offices.ts';
import { composeStateRules } from '../compose.ts';
import type { StateHolidays } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { tnRules } from './tn.ts';
import { TN_COUNTY_PARTISAN, tnCountiesPart } from './tn/counties.ts';
import { TN_COURT_RETENTION, TN_COURT_SHELBY, tnCourtsPart } from './tn/courts.ts';
import { TN_HOLIDAYS_FIRST_YEAR, tnHolidays } from './tn/holidays.ts';
import { TN_MUNI_NONPARTISAN, tnMunicipalPart } from './tn/municipal.ts';
import { TN_PARTY_PRIMARY, tnPartyPart } from './tn/party.ts';
import { TN_SCHOOL_NONPARTISAN, tnSchoolsPart } from './tn/schools.ts';
import { tnSpecialDistrictsPart } from './tn/special-districts.ts';
import { TN_PARTISAN, tnStatewidePart } from './tn/statewide.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  tnStatewidePart,
  tnCountiesPart,
  tnMunicipalPart,
  tnSchoolsPart,
  tnSpecialDistrictsPart,
  tnCourtsPart,
  tnPartyPart,
] as const;

// The families' declarations, each as its family test wrote it.
const STATEWIDE_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The qualifying deadline fell on Thursday 7 April 2022 and Thursday 4 April 2024 and is the second Tuesday in March (8 to 14 March) from 2026; of the holidays of Tenn. Code Ann. § 15-1-101 only Good Friday can fall in March or early April, and it is a Friday, so no holiday or weekend can meet the deadline.',
};
const COUNTY_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The qualifying deadline is the third Thursday in February (February 15 to 21) before a May county primary, or the second Thursday in December (December 8 to 14) before a March one; no legal holiday falls on a Thursday in either range, so 2-5-101(g)(2) never moves it.',
};
const PARTY_DECLARATION: RuleDeclaration = {
  id: 'tn.tn_party_primary.party_primary',
  trackSet: TN_PARTY_PRIMARY,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The qualifying deadline is the first Thursday in April (1 to 7 April) for contests before 6 November 2024 and the second Tuesday in March (8 to 14 March) after 2024 Pub. Ch. 822; no Tennessee or federal holiday falls on a Thursday from 1 to 7 April or on a Tuesday from 8 to 14 March',
  },
};

/** The union of the families' declarations but the party family's, which its own suite below runs. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'tn.tn_partisan.party_primary',
    trackSet: TN_PARTISAN,
    track: 'party_primary',
    rolled: STATEWIDE_NEVER,
  },
  {
    id: 'tn.tn_partisan.independent',
    trackSet: TN_PARTISAN,
    track: 'independent',
    rolled: STATEWIDE_NEVER,
  },
  // Counties.
  {
    id: 'tn.tn_county_partisan.party_primary',
    trackSet: TN_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: COUNTY_NEVER,
  },
  {
    id: 'tn.tn_county_partisan.independent',
    trackSet: TN_COUNTY_PARTISAN,
    track: 'independent',
    rolled: COUNTY_NEVER,
  },
  // Municipal.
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
  // Schools: 60 days before Thursday 4 April 2024 is Sunday 4 February 2024; the Shelby County
  // Election Commission issued petitions from Monday 5 February.
  {
    id: 'tn.tn_school_nonpartisan.nonpartisan',
    trackSet: TN_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'tn-2024-august-shelbyBoardOfEducation',
      field: 'opensOn',
      unrolled: '2024-02-04',
      direction: 'next_business_day',
    },
  },
  // Courts.
  {
    id: 'tn.tn_court_shelby.independent',
    trackSet: TN_COURT_SHELBY,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The part gives the qualifying deadline only as each published calendar states it (2022-04-07 and 2024-04-04, Thursdays; 2026-03-10, a Tuesday), and no date for a year with no published calendar; each published date is a business day, so no date the part gives can fall on a weekend or a holiday',
    },
  },
];

/** The hosts of every family's fixtures and citations: county election commissions and the code host. */
const OFFICIAL_HOSTS = [
  'marionvotes.com',
  'greenecountytngov.com',
  'electionsshelbytn.gov',
  'jeffersoncountytn.gov',
  'elect.hamiltontn.gov',
  'hawkinscountytn.gov',
  'montgomerytn.gov',
  'capitol.tn.gov',
  'criminalcourt.knoxcounty.org',
  'sos.tn.gov',
];

/** Nominated by a statewide party's primary or filing as an independent (2-13-202, 2-13-203). */
const PARTISAN_OFFICE_TYPES = [
  'governor',
  'state-senate',
  'state-house',
  'us-house',
  'us-senate',
  'county-executive',
  'county-commission',
  'sheriff',
  'county-treasurer',
  'county-clerk',
  'county-assessor',
  'county-row-other',
];

const SUITE: StateSuiteInput = {
  state: 'TN',
  rules: tnRules,
  fixtures: TN_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * Tennessee's list from its first year (2021); before it, the party family's calendar: the federal
 * list of the year 28 later moved back 28 years, without Juneteenth. Only the party committee's 2018
 * fixture reaches before 2021: its never-roll proof walks from 2017, and the holiday list is not
 * carried back for one fixture.
 */
const partyCalendar: StateHolidays = (year) => {
  if (year >= TN_HOLIDAYS_FIRST_YEAR) {
    return tnHolidays(year);
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'TN', year, holidays };
};

/** The seven parts composed as `tnRules` is, on the party family's calendar before 2021. */
const tnRulesFrom2017 = composeStateRules({ state: 'TN', holidays: partyCalendar, parts: PARTS });

describe('the party fixtures', () => {
  runStateRulesSuite({
    state: 'TN',
    rules: tnRulesFrom2017,
    fixtures: TN_PARTY_FIXTURES,
    declaredRules: [PARTY_DECLARATION],
    officialHosts: OFFICIAL_HOSTS,
    // The committee is chosen in each party's primary only: no independent filer exists.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const house = fixtureOffice('TN', REPRESENTATIVE, 'house');
const senatorOdd = fixtureOffice('TN', SENATOR_ODD, 'senate odd');
const senatorEven = fixtureOffice('TN', SENATOR_EVEN, 'senate even');
const greeneMayor = fixtureOffice('TN', GREENE_MAYOR, 'greene mayor');
const shelbyBoard = fixtureOffice('TN', SHELBY_BOARD, 'shelby board');

function countyMayor(countyGeoid: string): OfficeRef {
  return { ...greeneMayor, countyGeoid };
}

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = tnRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (tnRules.contests({ office, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

const refs = (office: OfficeRef, year: number) =>
  tnRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party]);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(
  rules: typeof tnRules,
  fixtures: readonly RulesFixture[],
): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('TN', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: rules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('TN', contest.office, contest.id);
      for (const found of rules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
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

describe('Tennessee composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(tnRules.state).toBe('TN');
    expect(tnRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(tnRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(tnRules.holidays(2026)).toEqual(tnHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
      // The party fixtures of 2022, 2024 and 2026 on Tennessee's own list, through tnRules; the
      // 2018 one runs in the party suite above.
      const reached = TN_PARTY_FIXTURES.filter((f) =>
        [...f.cases.map((c) => c.contest.date), ...f.contests.map((c) => String(c.year))].every(
          (d) => Number(d.slice(0, 4)) >= TN_HOLIDAYS_FIRST_YEAR,
        ),
      );
      expect(reached).toHaveLength(TN_PARTY_FIXTURES.length - 1);
      expect(checkMatchesCalendar({ ...SUITE, fixtures: reached })).toEqual([]);
      // Every family's fixtures, counted by hand: statewide 4, counties 6, municipal 6, schools 4,
      // special districts 0, courts 3; party 4.
      expect([TN_FIXTURES.length, TN_PARTY_FIXTURES.length]).toEqual([23, 4]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case: no published qualifying deadline of 2022, 2024 or 2026 fell on a
      // weekend or holiday, and the one roll (the Shelby school board's petitions over Sunday
      // 4 February 2024) is the same on either list.
      expect(TN_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(TN_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // Good Friday is Tennessee's holiday and not the nation's (15-1-101): 3 April 2026.
      expect(tnRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-04-03');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-04-03');
      // No fixture date falls on a Tennessee holiday, so each reproduces on either list.
      for (const fixture of TN_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('TN', fixtureCase.office, fixtureCase.id);
          for (const t of tnRules.filingTracks({ office, contest: fixtureCase.contest })) {
            const day = t.closesOn.value;
            const list = tnRules.holidays(Number(day.slice(0, 4))).holidays.map((h) => h.date);
            expect(list, `${fixtureCase.id} ${t.track}`).not.toContain(day);
          }
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = [
        ...everyTrack(tnRules, TN_FIXTURES),
        ...everyTrack(tnRulesFrom2017, TN_PARTY_FIXTURES),
      ];
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the August qualifying deadline', async () => {
    await eachZone(() => {
      // The Division of Elections' 2026 key dates: "Qualifying Deadline Tuesday, March 10, 2026,
      // 12:00 Noon"; 25 signatures (2-5-101(b)(1)); withdrawal seven days later (2-5-204(b)(1)).
      const t = only(
        house,
        { date: '2026-08-06', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([t.closesOn.value, t.closesTime?.value, t.withdrawalDeadline?.value]).toEqual([
        '2026-03-10',
        '12:00',
        '2026-03-17',
      ]);
      expect(t.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(t.fee?.value).toEqual({ kind: 'none' });
    });
  });

  it('county primaries move with the presidential year', async () => {
    await eachZone(() => {
      // 2-13-205: the first Tuesday in March of a presidential year (5 March 2024); 2-13-203(e)(3):
      // the first Tuesday in May otherwise (5 May 2026); the August election on the first Thursday.
      expect(refs(greeneMayor, 2024)).toEqual([
        ['2024-03-05', 'primary', 'democratic'],
        ['2024-03-05', 'primary', 'republican'],
        ['2024-08-01', 'general', null],
      ]);
      expect(refs(greeneMayor, 2026)).toEqual([
        ['2026-05-05', 'primary', 'democratic'],
        ['2026-05-05', 'primary', 'republican'],
        ['2026-08-06', 'general', null],
      ]);
      // Greene County's key dates: "Qualifying Deadline Thursday, December 14, 2023, 12:00 Noon"
      // and "Thursday, February 19, 2026, 12:00 Noon".
      const march = only(
        greeneMayor,
        { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        'party_primary',
      );
      const may = only(
        greeneMayor,
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([march.closesOn.value, may.closesOn.value]).toEqual(['2023-12-14', '2026-02-19']);
    });
  });

  it('school boards are nonpartisan by default', async () => {
    await eachZone(() => {
      // The county general of 6 August 2026 only, party null, a nonpartisan track; no primary.
      const contests = tnRules.contests({ office: shelbyBoard, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-08-06', 'general', null],
      ]);
      expect(
        tnRules
          .filingTracks({
            office: shelbyBoard,
            contest: { date: '2026-08-06', kind: 'general', party: null },
          })
          .map((t) => t.track),
      ).toEqual(['nonpartisan']);
      expect(
        tnRules.filingTracks({
          office: shelbyBoard,
          contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
        }),
      ).toEqual([]);
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // Art. II, sec. 3: odd-numbered districts in 2022, 2026 and 2030; even-numbered in 2024 and
      // 2028; the House every second year.
      expect(years(senatorOdd, 2024, 2030)).toEqual([2026, 2030]);
      expect(years(senatorEven, 2024, 2030)).toEqual([2024, 2028]);
      expect(years(house, 2024, 2030)).toEqual([2024, 2026, 2028, 2030]);
    });
  });

  it('county pay is each county’s own: no countyPay', async () => {
    await eachZone(() => {
      // 8-24-102 sets a minimum the county legislative body may exceed (county_pay: local), so no
      // amount is given for Shelby County (47157) or Pickett County (47137).
      expect(tnRules.countyPay({ office: countyMayor('47157'), year: 2026 })).toBeNull();
      expect(tnRules.countyPay({ office: countyMayor('47137'), year: 2026 })).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = tnRules.holidays(2026).holidays;
      // 15-1-101: 4 July 2026 a Saturday, kept on Friday 3 July; Good Friday 3 April; the day after
      // Thanksgiving 27 November.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-03',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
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
        const alone = partRulesForTest('TN', part, tnHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = tnRules.runPlan(officeTypeId, kind, '2026-01-15');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-01-15'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'TN');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(15);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = tnRules.runPlan('county-executive', 'party_primary', '2026-01-15');
    if (plan === null) {
      throw new Error('no party-primary run plan for a county mayor');
    }
    assertRunPlanTemplate(plan, 'TN');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    // The petition is the qualifying paper, filed by the qualifying deadline (2-5-101(a)(1)).
    const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('Tenn. Code Ann. 2-5-101(a)(1)');
    expect(signatures?.note?.quote).toContain(
      'Candidates shall qualify by filing all nominating petitions',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = tnRules.runPlan('county-executive', 'independent', '2026-01-15');
    if (plan === null) {
      throw new Error('no independent run plan for a county mayor');
    }
    assertRunPlanTemplate(plan, 'TN');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Tenn. Code Ann. 2-5-101(a)(1)',
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2027 or later calendar is fixtured.
    for (const fixture of [...TN_FIXTURES, ...TN_PARTY_FIXTURES]) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(
        /20(2[7-9]|[3-9]\d)-\d\d-\d\d/,
      );
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('TN', {
        templateKey: 'fixture-county-board-of-education',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        countyGeoid: '47157',
        schedule: 'tn_school_board',
        trackSet: 'tn_school_nonpartisan',
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(tnRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(tnRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of tnRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('TN', {
        templateKey: 'shelby-county-board-of-education',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        countyGeoid: '47157',
        schedule: 'tn_school_board',
        trackSet: 'tn_school_nonpartisan',
      });
      const years = [2026, 2028];
      expect(generalYears(tnRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(tnRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(tnRules, cited, years),
        );
      }
    });
  });
});

// The courts part as the statute pass left it (D-942, D-950), through the registered composition:
// the three appellate courts stand in a retention election by the voters of the state (Tenn. Const.
// art. VI, sec. 3) at the regular August election preceding the end of the eight-year term (Tenn.
// Code Ann. 17-4-105), the 2022 questions from the Shelby County Election Commission's published
// list and every eighth year after on the first Thursday in August (art. VII, sec. 5); the judge
// files no paper the part writes. The Shelby County courts are contested at the August county
// general of a year whose published list names them.
describe('Tennessee courts through the composed module, statute pass', () => {
  const appellate = [
    fixtureOffice('TN', SUPREME_COURT_JUSTICE, 'supreme'),
    fixtureOffice('TN', COURT_OF_APPEALS_JUDGE, 'appeals'),
    fixtureOffice('TN', COURT_OF_CRIMINAL_APPEALS_JUDGE, 'criminal appeals'),
  ];
  const circuit = fixtureOffice('TN', SHELBY_CIRCUIT_JUDGE, 'circuit');

  it("the composition exports the courts part's retention ids", () => {
    expect(tnRules.schedules).toContain(TN_COURT_RETENTION);
    expect(tnRules.trackSets).toContain(TN_COURT_RETENTION);
  });

  it('retention contests are retention', () => {
    // 4 August 2022 (the published list) and 1 August 2030, the first Thursday in August.
    for (const office of appellate) {
      for (const [year, date] of [
        [2022, '2022-08-04'],
        [2030, '2030-08-01'],
      ] as const) {
        expect(
          tnRules
            .contests({ office, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          `${office.templateKey} ${String(year)}`,
        ).toEqual([[date, 'retention', null, false]]);
        expect(
          tnRules.filingTracks({ office, contest: { date, kind: 'retention', party: null } }),
          `${office.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
      // The 2022 question is the fixture's, through the composed module.
      const fixtureCase = TN_COURTS_FIXTURES.flatMap((f) => f.contests).find(
        (c) => c.office.templateKey === office.templateKey && c.year === 2022,
      );
      expect(fixtureCase?.expect, office.templateKey).toEqual([
        { date: '2022-08-04', kind: 'retention', party: null },
      ]);
    }
  });

  it('no retention without an anchored year', () => {
    // A judge confirmed to a vacancy stands at another August, which no source read anchors
    // (D-923); before the cycle's first year, nothing either.
    for (const office of appellate) {
      for (const year of [2018, 2020, 2023, 2024, 2026, 2028, 2029, 2031]) {
        expect(tnRules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
  });

  it('judicial contests follow their cycle', () => {
    // The Shelby County circuit court: the 2022 county general the published list names; the
    // unpublished 2030 August and the years between give no contest (D-380).
    expect(
      tnRules.contests({ office: circuit, year: 2022 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2022-08-04', 'general', null]]);
    for (const year of [2023, 2024, 2026, 2028, 2030]) {
      expect(tnRules.contests({ office: circuit, year }), String(year)).toEqual([]);
    }
  });
});
