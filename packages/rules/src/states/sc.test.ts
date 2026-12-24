// South Carolina's composed module (D-950, D-951): every family's fixtures through the shared
// checker with the state's own holidays (S.C. Code § 53-5-10, moved off a weekend by § 53-5-30),
// and the South Carolina cases through the composed module. Every expected date is written by hand
// from the cited sections and the published calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  SC_COUNTIES_FIXTURES,
  SC_COUNTIES_STATE_TEST_CASES,
  SC_COURTS_FIXTURES,
  SC_COURTS_STATE_TEST_CASES,
  SC_FIXTURES,
  SC_MUNICIPAL_FIXTURES,
  SC_PARTY_FIXTURES,
  SC_SCHOOLS_FIXTURES,
  SC_SPECIAL_DISTRICTS_FIXTURES,
  SC_STATEWIDE_FIXTURES,
} from '../__fixtures__/sc/index.ts';
import { FRAGMENT_OFFICES } from '../__fixtures__/sc/counties/offices.ts';
import { SUNDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { TrackKind } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { scRules } from './sc.ts';
import { scCountiesPart } from './sc/counties.ts';
import { scCourtsPart } from './sc/courts.ts';
import { scHolidays } from './sc/holidays.ts';
import { scMunicipalPart } from './sc/municipal.ts';
import { scPartyPart } from './sc/party.ts';
import { scSchoolsPart } from './sc/schools.ts';
import { scSpecialDistrictsPart } from './sc/special-districts.ts';
import { scStatewidePart } from './sc/statewide.ts';

const PARTS = [
  scStatewidePart,
  scCountiesPart,
  scMunicipalPart,
  scSchoolsPart,
  scSpecialDistrictsPart,
  scCourtsPart,
  scPartyPart,
] as const;

// The families' declarations, each as the family test writes it. The family tests other than the
// statewide one run them on the federal list; this test runs them on South Carolina's own.

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    // 30 March 2024 was a Saturday: the filing period closed at noon on Monday 1 April.
    id: 'sc.sc_partisan.party_primary',
    trackSet: 'sc_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-state-house-primary',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 15 July 2018 was a Sunday: petitions were due at noon on Monday 16 July.
    id: 'sc.sc_partisan.independent',
    trackSet: 'sc_partisan',
    track: 'independent',
    rolled: {
      caseId: 'sc-2018-state-house-independent',
      field: 'petitionDue',
      unrolled: '2018-07-15',
      direction: 'next_business_day',
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    // 7-11-15(A): noon on March 30, extended to the next regular business day when March 30 is a
    // Saturday or Sunday; the 2024 calendar closed the period on Monday, April 1.
    id: 'sc.sc_county_partisan.party_primary',
    trackSet: 'sc_county_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-county-sheriff-party-primary',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 7-13-351: noon on July 15, or noon on the following Monday when July 15 is a Saturday or
    // Sunday; Saturday, July 15, 2034 moves to Monday, July 17, 2034.
    id: 'sc.sc_county_partisan.independent',
    trackSet: 'sc_county_partisan',
    track: 'independent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: {
        year: 2034,
        field: 'closesOn',
        unrolled: '2034-07-15',
        expected: '2034-07-17',
      },
      reason:
        'July 15 fell on a Friday (2022), a Monday (2024) and a Wednesday (2026); the next general election year after 2028 in which it falls on a weekend is 2034, a Saturday, which 7-13-351 moves to Monday, July 17.',
    },
  },
];

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'sc.sc_school_statement.nonpartisan',
    trackSet: 'sc_school_statement',
    track: 'nonpartisan',
    // 15 August 2026 was a Saturday; the calendar gives Monday 17 August (§ 7-13-352).
    rolled: {
      caseId: 'sc-2026-general-trustee',
      field: 'closesOn',
      unrolled: '2026-08-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'sc.sc_school_partisan.party_primary',
    trackSet: 'sc_school_partisan',
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: null },
        { field: 'closesOn', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2018, 2022, 2026],
      // From 1 January 2027 a 16 March on a Saturday or Sunday opens the filing on the next
      // business day; 16 March 2030 is a Saturday.
      rollCase: { year: 2030, field: 'opensOn', unrolled: '2030-03-16', expected: '2030-03-18' },
      reason:
        'The superintendent is elected in 2018, 2022 and 2026, whose calendars give 16 to 30 March unmoved (30 March a Friday, a Wednesday and a Monday). From 2027 the window is 16 to 25 March, each moved off a weekend; 16 March 2030 is a Saturday, so filing opens Monday 18 March 2030.',
    },
  },
  {
    id: 'sc.sc_school_partisan.independent',
    trackSet: 'sc_school_partisan',
    track: 'independent',
    // 15 July 2018 was a Sunday; the calendar gives Monday 16 July (§ 7-13-351).
    rolled: {
      caseId: 'sc-2018-general-superintendent',
      field: 'closesOn',
      unrolled: '2018-07-15',
      direction: 'next_business_day',
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'sc.sc_district_nonpartisan.nonpartisan',
    trackSet: 'sc_district_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2020, 2022, 2024, 2026],
      rollCase: { year: 2040, field: 'closesOn', unrolled: '2040-07-15', expected: '2040-07-16' },
      reason:
        '48-9-1220 fixes the nominating petition on July fifteenth and moves it to the following Monday only when July fifteenth is a Sunday; a Saturday stays (2028 and 2034). The calendars of 2020 to 2026, the years the July date has existed (2019 Act No. 74), print it unmoved on a Wednesday, a Friday, a Monday and a Wednesday. The first even year after 2028 whose July fifteenth is a Sunday is 2040, moved to Monday July 16.',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    // 30 March 2024 was a Saturday: the calendar closes filing at noon on Monday 1 April.
    id: 'sc.sc_court_probate.party_primary',
    trackSet: 'sc_court_probate',
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-primary-probate',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 15 July 2018 was a Sunday, and the 2018 calendar takes petitions until noon on Monday 16 July
    // (S.C. Code § 7-13-351). The family test, on the federal list, declares the rule not yet
    // rolled; with the state's 2018 holidays the published move is the declaration.
    id: 'sc.sc_court_probate.independent',
    trackSet: 'sc_court_probate',
    track: 'independent',
    rolled: {
      caseId: 'sc-2018-general-probate',
      field: 'closesOn',
      unrolled: '2018-07-15',
      direction: 'next_business_day',
    },
  },
];

/** The union of the families' declarations, in the family order. Municipal and party give no track. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'SC',
  rules: scRules,
  fixtures: SC_FIXTURES,
  declaredRules,
  // The State Election Commission's hosts, the General Assembly's code host, and the two county
  // election offices the schools family's fixtures cite.
  officialHosts: [
    'scvotes.gov',
    'electionhistory.scvotes.gov',
    'scstatehouse.gov',
    'www.scstatehouse.gov',
    'greenvillecountysc.gov',
    'abbevillecountysc.com',
  ],
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'state-senate',
      'state-house',
      'us-house',
      'us-senate',
      ...FRAGMENT_OFFICES.map((office) => office.officeTypeId),
      'state-education-board',
      'trial-judge',
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('SC', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: scRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('SC', contest.office, contest.id);
      for (const found of scRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: scRules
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

describe('South Carolina composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(scRules.state).toBe('SC');
    expect(scRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(scRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(scRules.schedules).toEqual([
      'sc_state_federal',
      'sc_state_officers',
      'sc_lieutenant_governor',
      'sc_senate',
      'sc_county_partisan',
      'sc_county_local',
      'sc_muni_local_date',
      'sc_muni_odd_november',
      'sc_muni_odd_november_4yr',
      'sc_muni_odd_april',
      'sc_muni_even_november',
      'sc_muni_even_april',
      'sc_school_general',
      'sc_school_partisan',
      'sc_district_swcd',
      'sc_court_probate',
      'sc_party_county_convention',
    ]);
    expect(scRules.trackSets).toEqual([
      'sc_partisan',
      'sc_running_mate',
      'sc_county_partisan',
      'sc_muni_local_filing',
      'sc_school_statement',
      'sc_school_partisan',
      'sc_district_nonpartisan',
      'sc_court_probate',
      'sc_party_no_filing',
    ]);
    expect(scRules.holidays(2026)).toEqual(scHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 5, counties 3, municipal 0, schools 4, special districts 4, courts 4, party 0.
      expect(
        [
          SC_STATEWIDE_FIXTURES,
          SC_COUNTIES_FIXTURES,
          SC_MUNICIPAL_FIXTURES,
          SC_SCHOOLS_FIXTURES,
          SC_SPECIAL_DISTRICTS_FIXTURES,
          SC_COURTS_FIXTURES,
          SC_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([5, 3, 0, 4, 4, 4, 0]);
      expect(SC_FIXTURES).toHaveLength(20);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The courts family left its 2018 petition case to this test: the federal list starts in
      // 2021, the state's in 2017. The counties family left none.
      expect(SC_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(SC_COURTS_STATE_TEST_CASES).toEqual(['sc-2018-general-probate']);
      const probate = SC_COURTS_FIXTURES.flatMap((f) => f.cases).find(
        (c) => c.id === 'sc-2018-general-probate',
      );
      expect(probate).toBeDefined();
      if (probate === undefined) {
        return;
      }
      // 15 July 2018 was a Sunday; § 7-13-351 takes petitions until noon on Monday 16 July, which
      // is no South Carolina holiday.
      expect(weekdayOf('2018-07-15')).toBe(SUNDAY);
      const [track] = scRules.filingTracks({
        office: fixtureOffice('SC', probate.office, probate.id),
        contest: probate.contest,
      });
      expect([track?.track, track?.closesOn.value, track?.petitionDue?.value]).toEqual([
        'independent',
        '2018-07-16',
        '2018-07-16',
      ]);
      // The 2018 list by hand from § 53-5-10 and § 53-5-30: Veterans Day, a Sunday, is kept on
      // Monday 12 November; New Year's Day 2019 is a Tuesday, so no day of 2019 falls in 2018.
      expect(scHolidays(2018).holidays.map((h) => h.date)).toEqual([
        '2018-01-01',
        '2018-01-15',
        '2018-02-19',
        '2018-05-10',
        '2018-05-28',
        '2018-07-04',
        '2018-09-03',
        '2018-11-12',
        '2018-11-22',
        '2018-11-23',
        '2018-12-24',
        '2018-12-25',
        '2018-12-26',
      ]);
      // The list serves 2017, the year before the earliest fixture year (2018).
      expect(scHolidays(2017).holidays.length).toBeGreaterThan(0);
      expect(() => scHolidays(2016)).toThrow(RangeError);
      // Every declaration holds on South Carolina's own list.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(40);
    });
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      // One date inside each version the parts hold, before and after the 2027 changes.
      const days = ['2022-03-01', '2024-03-01', '2026-01-02', '2026-06-01', '2027-06-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('SC', part, scHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = scRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'SC');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 date in any fixture.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
