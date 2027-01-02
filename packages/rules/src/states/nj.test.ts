// New Jersey's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (R.S.36:1-1, a last day moved off a Sunday or a legal holiday by
// N.J.S.A. 19:11-1), and the New Jersey cases through the composed module. Every expected date is
// written by hand from the cited sections and the published timelines the fixtures quote, never read
// from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NJ_COUNTIES_FIXTURES,
  NJ_COUNTIES_STATE_TEST_CASES,
  NJ_COURTS_FIXTURES,
  NJ_FIXTURES,
  NJ_MUNICIPAL_FIXTURES,
  NJ_PARTY_FIXTURES,
  NJ_SCHOOLS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
  NJ_STATEWIDE_FIXTURES,
} from '../__fixtures__/nj/index.ts';
import { NJ_COUNTY_OFFICES } from '../__fixtures__/nj/counties/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { TrackKind } from '../types.ts';
import { njRules } from './nj.ts';
import { njCountiesPart } from './nj/counties.ts';
import { njCourtsPart } from './nj/courts.ts';
import { njHolidays } from './nj/holidays.ts';
import { njMunicipalPart } from './nj/municipal.ts';
import { njPartyPart } from './nj/party.ts';
import { njSchoolsPart } from './nj/schools.ts';
import { njSpecialDistrictsPart } from './nj/special-districts.ts';
import { njStatewidePart } from './nj/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  njStatewidePart,
  njCountiesPart,
  njMunicipalPart,
  njSchoolsPart,
  njSpecialDistrictsPart,
  njCourtsPart,
  njPartyPart,
] as const;

// The families' declarations, each as the family test writes it. The family tests other than the
// statewide one run them on the federal list; this test runs them on New Jersey's own.

/** The primary: the Tuesday next after the first Monday in June (N.J.S.A. 19:2-1). */
const PRIMARY_RANGE =
  'The primary is the Tuesday next after the first Monday in June, June 2 to 8 (June 10 in 2025 alone, P.L.2024, c.107).';
/** No day of R.S.36:1-1 falls on the Mondays of late March or the Tuesdays of early June. */
const NO_HOLIDAY =
  "No day R.S.36:1-1 names falls on those days: Good Friday is a Friday, Memorial Day the last Monday in May, Juneteenth Day the third Friday in June, and Washington's, Lincoln's and Martin Luther King's Birthdays are in January and February.";

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_partisan.party_primary',
    trackSet: 'nj_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 19:23-14: petitions are due before 4 p.m. of the 71st day before it, a Monday from March 23 to 29 (March 24 in 2025, 71 days before the original June 3). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'nj.nj_partisan.independent',
    trackSet: 'nj_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 19:13-9: independent petitions are due before 4 p.m. of the primary's day, a Tuesday from June 2 to 8 (June 10 in 2025). ${NO_HOLIDAY}`,
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_county_partisan.party_primary',
    trackSet: 'nj_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `Due on the Monday 71 days before the primary (March 23 to 29). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'nj.nj_county_partisan.independent',
    trackSet: 'nj_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `Due on the primary day (June 2 to 8, June 10 in 2025). ${NO_HOLIDAY}`,
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_muni_partisan.party_primary',
    trackSet: 'nj_muni_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `The 71st day before a Tuesday primary is a Monday from March 23 to 29. ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'nj.nj_muni_partisan.independent',
    trackSet: 'nj_muni_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `Direct-nomination petitions are due on the primary day, a Tuesday from June 2 to 8 (June 10 in 2025). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'nj.nj_muni_nonpartisan.nonpartisan',
    trackSet: 'nj_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        "The 75th day before the second Tuesday in May (May 8 to 14) is a Thursday from February 22 to 28, the 64th day before it (in force until July 19, 2023) a Monday from March 5 to 11, and the 75th day before the November general election (November 2 to 8) a Thursday from August 19 to 25: Washington's Birthday is the third Monday in February (February 15 to 21) and Lincoln's Birthday February 12 (kept on Monday the 13th after a Sunday), and no day R.S.36:1-1 names falls in late August, so no legal holiday falls on any of them.",
    },
  },
];

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_school_petition.nonpartisan',
    trackSet: 'nj_school_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        "Fifty days before the third Tuesday in April: a Monday from February 24 to March 2, after Washington's Birthday (the third Monday in February, February 15 to 21) and before Good Friday (March 20 at the earliest).",
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_district_fire.nonpartisan',
    trackSet: 'nj_district_fire',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        "The annual election is the third Saturday in February (February 15 to 21, N.J.S.A. 40A:14-72(a)); the petition is filed at least 29 days before (40A:14-71(a)), a Friday from January 17 to 23. New Year's Day is January 1 (January 2 after a Sunday) and Martin Luther King's Birthday the third Monday in January: no day R.S.36:1-1 names falls on a Friday in that range.",
    },
  },
];

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_party_county_committee.party_primary',
    trackSet: 'nj_party_county_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `The petition is due on the 71st day before the primary: always a Monday from March 23 to 29 (Monday March 24, 2025 under P.L.2024, c.107). ${NO_HOLIDAY}`,
    },
  },
];

/** The union of the families' declarations, in the family order. Courts give no track. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...PARTY_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'NJ',
  rules: njRules,
  fixtures: NJ_FIXTURES,
  declaredRules,
  // The Division of Elections' and the Division of Local Government Services' hosts, and the
  // Legislature's hosts the families' fixtures cite.
  officialHosts: [
    'www.nj.gov',
    'nj.gov',
    'pub.njleg.gov',
    'njleg.gov',
    'njleg.state.nj.us',
    'www.njleg.state.nj.us',
    'lis.njleg.state.nj.us',
    'dspace.njstatelib.org',
  ],
  // The Lieutenant Governor is left out (chosen by the Governor's candidate, no petition of its own),
  // and so are the nonpartisan school boards and fire commissioners and the county committee seats,
  // which have no independent filer.
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
      ...NJ_COUNTY_OFFICES.map((office) => office.officeTypeId),
      'mayor',
      'city-council',
      'township-board',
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
      const office = fixtureOffice('NJ', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: njRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('NJ', contest.office, contest.id);
      for (const found of njRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: njRules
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

describe('New Jersey composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(njRules.state).toBe('NJ');
    expect(njRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(njRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(njRules.schedules).toEqual([
      'nj_federal',
      'nj_governor',
      'nj_lieutenant_governor',
      'nj_senate',
      'nj_assembly',
      'nj_pension_board',
      'nj_county_annual',
      'nj_county_term',
      'nj_muni_general',
      'nj_muni_nonpartisan',
      'nj_muni_nonpartisan_november',
      'nj_muni_local',
      'nj_school_annual',
      'nj_school_november',
      'nj_district_fire',
      'nj_district_fire_november',
      'nj_party_county_committee',
      'nj_party_county_chair',
    ]);
    expect(njRules.trackSets).toEqual([
      'nj_partisan',
      'nj_lieutenant_governor',
      'nj_pension_board',
      'nj_county_partisan',
      'nj_muni_partisan',
      'nj_muni_nonpartisan',
      'nj_muni_local',
      'nj_school_petition',
      'nj_school_november_petition',
      'nj_district_fire',
      'nj_district_fire_november',
      'nj_party_county_committee',
      'nj_party_no_filing',
    ]);
    expect(njRules.holidays(2026)).toEqual(njHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 10, counties 10, municipal 15, schools 4, special districts 5 (and none left for
      // the state list), courts 0, party 5.
      expect(
        [
          NJ_STATEWIDE_FIXTURES,
          NJ_COUNTIES_FIXTURES,
          NJ_MUNICIPAL_FIXTURES,
          NJ_SCHOOLS_FIXTURES,
          NJ_SPECIAL_DISTRICTS_FIXTURES,
          NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
          NJ_COURTS_FIXTURES,
          NJ_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([10, 10, 15, 4, 5, 0, 0, 5]);
      expect(NJ_FIXTURES).toHaveLength(49);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case for the state list: no published date of the timelines moved.
      expect(NJ_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(NJ_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // The 2023 list by hand from R.S.36:1-1 a. and b.: New Year's Day, a Sunday, is kept on
      // Monday January 2; Lincoln's Birthday, a Sunday, on Monday February 13; Good Friday is
      // April 7 (Easter April 9); the general election is Tuesday November 7; Armistice Day,
      // a Saturday, stays on November 11.
      expect(njHolidays(2023).holidays.map((h) => h.date)).toEqual([
        '2023-01-02',
        '2023-01-16',
        '2023-02-13',
        '2023-02-20',
        '2023-04-07',
        '2023-05-29',
        '2023-06-16',
        '2023-07-04',
        '2023-09-04',
        '2023-10-09',
        '2023-11-07',
        '2023-11-11',
        '2023-11-23',
        '2023-12-25',
      ]);
      // The list serves 2022, the year before the earliest fixture year (2023), and 2021.
      expect(njHolidays(2022).holidays.length).toBeGreaterThan(0);
      expect(njHolidays(2021).holidays.length).toBeGreaterThan(0);
      expect(() => njHolidays(2020)).toThrow(RangeError);
      // The never-roll days the families named, on the state's list, worked by hand: the primary
      // petitions of 2023 to 2027 (Mondays), the direct-nomination petitions on the primary days
      // (Tuesdays), the school petitions (Mondays) and the fire district petitions (Fridays).
      const days: readonly [string, number][] = [
        ['2023-03-27', MONDAY],
        ['2024-03-25', MONDAY],
        ['2025-03-24', MONDAY],
        ['2026-03-23', MONDAY],
        ['2027-03-29', MONDAY],
        ['2026-06-02', TUESDAY],
        ['2025-06-10', TUESDAY],
        ['2026-03-02', MONDAY],
        ['2026-01-23', FRIDAY],
      ];
      for (const [day, weekday] of days) {
        expect(weekdayOf(day), day).toBe(weekday);
        const year = Number(day.slice(0, 4));
        expect(
          njHolidays(year).holidays.some((h) => h.date === day),
          day,
        ).toBe(false);
      }
      // Every declaration holds on New Jersey's own list.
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
      // One date inside each version the parts hold, before and after the 2025 primary move.
      const days = ['2023-03-01', '2024-03-01', '2025-03-01', '2026-01-02', '2026-06-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('NJ', part, njHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = njRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'NJ');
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
    // D-380: no date of a year the Division has not published.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
