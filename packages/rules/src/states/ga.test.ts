// Georgia's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (O.C.G.A. § 1-4-1(a)(1)), and the Georgia cases through the composed
// module. Every expected date is written by hand from the cited sections and the published calendars
// the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  GA_COUNTIES_FIXTURES,
  GA_COUNTIES_STATE_TEST_CASES,
  GA_COURTS_FIXTURES,
  GA_FIXTURES,
  GA_MUNICIPAL_FIXTURES,
  GA_PARTY_FIXTURES,
  GA_SCHOOLS_DECLARED_RULES,
  GA_SCHOOLS_FIXTURES,
  GA_SPECIAL_DISTRICTS_FIXTURES,
  GA_SPECIAL_DISTRICTS_STATE_FIXTURES,
  GA_STATEWIDE_FIXTURES,
} from '../__fixtures__/ga/index.ts';
import { PARTISAN_FIXTURE_OFFICES } from '../__fixtures__/ga/counties/offices.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/ga/municipal/offices.ts';
import { MONDAY, SUNDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, TrackKind } from '../types.ts';
import { gaRules } from './ga.ts';
import { gaCountiesPart } from './ga/counties.ts';
import { gaCourtsPart } from './ga/courts.ts';
import { gaHolidays } from './ga/holidays.ts';
import { gaMunicipalPart } from './ga/municipal.ts';
import { gaPartyPart } from './ga/party.ts';
import { gaSchoolsPart } from './ga/schools.ts';
import { gaSpecialDistrictsPart } from './ga/special-districts.ts';
import { gaStatewidePart } from './ga/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  gaStatewidePart,
  gaCountiesPart,
  gaMunicipalPart,
  gaSchoolsPart,
  gaSpecialDistrictsPart,
  gaCourtsPart,
  gaPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Georgia's own.

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_partisan.party_primary',
    trackSet: 'ga_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Party candidates qualify from 9:00 A.M. on the Monday of the eleventh week before the primary to 12:00 Noon on the Friday after it, "notwithstanding the fact that any such days may be legal holidays" (§ 21-2-153(c)(1)(A)). The primary is the Tuesday of the twenty-fourth week before the November election (§ 21-2-150), which falls on 2 to 8 November, so the primary falls on 18 to 24 May, qualifying opens on a Monday from 1 to 7 March and closes on a Friday from 5 to 11 March. No Georgia holiday falls in March.',
    },
  },
  {
    id: 'ga.ga_partisan.independent',
    trackSet: 'ga_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'An independent candidate files a notice of candidacy from 9:00 A.M. on the Monday of the thirty-fifth week before the election to 12:00 Noon on the Friday after it, notwithstanding legal holidays (§ 21-2-132(d)(2)): with the election on 2 to 8 November, a Monday from 1 to 7 March and a Friday from 5 to 11 March. The nomination petition is due by 12:00 Noon on the second Tuesday in July (§ 21-2-132(e)), 8 to 14 July. No Georgia holiday falls in March, and Independence Day is observed on 3, 4 or 5 July.',
    },
  },
  {
    id: 'ga.ga_partisan.write_in',
    trackSet: 'ga_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A write-in candidate files and publishes notice no later than the Tuesday after the first Monday in September (§ 21-2-133(a)), a Tuesday from 2 to 8 September. Labor Day is that Monday and no other Georgia holiday falls in September.',
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_county_partisan.party_primary',
    trackSet: 'ga_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The qualifying week runs from the Monday of the eleventh week before the general primary (February 29 to March 7) to the Friday after it (March 4 to March 11), and 21-2-153(c)(1)(A) holds it notwithstanding legal holidays; no legal holiday falls in those days in any case.',
    },
  },
  {
    id: 'ga.ga_county_partisan.independent',
    trackSet: 'ga_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The notice of candidacy runs from the Monday of the thirty-fifth week before the November election (February 29 to March 6) to the Friday after it, notwithstanding legal holidays (21-2-132(d)(3)); the nomination petition is due on the second Tuesday in July (July 8 to 14), on which no legal holiday falls, so 21-2-14 never moves it.',
    },
  },
  {
    id: 'ga.ga_county_partisan.write_in',
    trackSet: 'ga_county_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in notice is due on the Tuesday after the first Monday in September (September 2 to 8), the day after Labor Day; no legal holiday falls on that Tuesday, so 21-2-14 never moves it.',
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_muni_nonpartisan.nonpartisan',
    trackSet: 'ga_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The municipal qualifying period opens no earlier than the third Monday in August (August 15 to 21) and ends no later than the following Friday (August 19 to 25) (21-2-132(c)(3)(A)); neither day is ever a Saturday or Sunday, and no legal holiday of the nation or of Georgia falls in August',
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_district_swcd_petition.nonpartisan',
    trackSet: 'ga_district_swcd_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due at noon on the Friday that closes the general primary qualifying week, 74 days before the primary, which is held on the Tuesday of the twenty-fourth week before the November election (November 2 to 8), so the Friday is a day from March 5 to 11, on which no federal or Georgia state holiday falls; the 2022, 2024 and 2026 publications print it on March 11, 8 and 6.',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_court_nonpartisan.nonpartisan',
    trackSet: 'ga_court_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Qualifying opens on the Monday of the eleventh week before the general primary and closes on the Friday of that week, "notwithstanding the fact that any such days may be legal holidays" (21-2-132(c)); the primary is the Tuesday of the twenty-fourth week before the November general (November 2 to 8), so the week runs from a Monday between March 1 and 7 to a Friday between March 5 and 11, where no state or federal holiday falls.',
    },
  },
];

/** The union of the families' declarations, in the family order. The party part gives no track. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...GA_SCHOOLS_DECLARED_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'GA',
  rules: gaRules,
  fixtures: GA_FIXTURES,
  declaredRules,
  // The county boards of elections whose prints of the Secretary of State's calendars the fixtures
  // cite, the Soil and Water Conservation Commission, and the statute hosts.
  officialHosts: [
    'fayettecountyga.gov',
    'decaturcountyga.gov',
    'dekalbcountyga.gov',
    'fultoncountyga.gov',
    'claytoncountyga.gov',
    'rockdalecountyga.gov',
    'cobbcounty.gov',
    'gaswcc.georgia.gov',
    'legis.ga.gov',
    'dlg.usg.edu',
  ],
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'insurance-commissioner',
      'labor-commissioner',
      'utility-commission',
      'state-senate',
      'state-house',
      'us-house',
      'us-senate',
      ...PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId),
      'state-education-board',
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
      const office = fixtureOffice('GA', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: gaRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('GA', contest.office, contest.id);
      for (const found of gaRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: gaRules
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

describe('Georgia composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(gaRules.state).toBe('GA');
    expect(gaRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(gaRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    // Statewide 3, counties 2, municipal 2, schools 2, special districts 1, courts 2, party 1;
    // the schools part names `ga_school_nonpartisan` and the municipal part `ga_muni_consolidated`
    // as a schedule and as a track set.
    expect(gaRules.schedules).toEqual([
      'ga_gubernatorial',
      'ga_biennial',
      'ga_psc',
      'ga_county_partisan',
      'ga_county_clec',
      'ga_muni_general',
      'ga_muni_consolidated',
      'ga_school_nonpartisan',
      'ga_school_superintendent',
      'ga_district_swcd',
      'ga_court_nonpartisan',
      'ga_court_probate_nonpartisan',
      'ga_court_unscheduled',
      'ga_party_county_executive',
    ]);
    expect(gaRules.trackSets).toEqual([
      'ga_partisan',
      'ga_county_partisan',
      'ga_county_clec',
      'ga_muni_nonpartisan',
      'ga_muni_consolidated',
      'ga_school_nonpartisan',
      'ga_school_partisan',
      'ga_district_swcd_petition',
      'ga_court_nonpartisan',
      'ga_court_unscheduled',
      'ga_party_no_filing',
    ]);
    expect(gaRules.holidays(2026)).toEqual(gaHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 6, municipal 3, schools 4, special districts 3, courts 3, party 0.
      expect(
        [
          GA_STATEWIDE_FIXTURES,
          GA_COUNTIES_FIXTURES,
          GA_MUNICIPAL_FIXTURES,
          GA_SCHOOLS_FIXTURES,
          GA_SPECIAL_DISTRICTS_FIXTURES,
          GA_COURTS_FIXTURES,
          GA_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([6, 6, 3, 4, 3, 3, 0]);
      expect(GA_FIXTURES).toHaveLength(25);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a published case to this test: no published date moved over a Georgia
      // holiday the federal list lacks.
      expect(GA_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(GA_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // Every declaration holds on Georgia's own list.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The list serves 2020, the year before the earliest fixture year (the 2021 municipal
      // calendar): § 1-4-1(a)(1) as of 1 January 1984, the federal days of that date with the
      // federal weekend rule. Independence Day, a Saturday, is observed on Friday, 3 July 2020.
      const y2020 = gaHolidays(2020).holidays;
      expect(y2020.map((h) => h.date)).toEqual([
        '2020-01-01',
        '2020-01-20',
        '2020-02-17',
        '2020-05-25',
        '2020-07-03',
        '2020-09-07',
        '2020-10-12',
        '2020-11-11',
        '2020-11-26',
        '2020-12-25',
      ]);
      for (const holiday of y2020) {
        expect(holiday.citation.validTo, holiday.date).toBe('2022-04-03');
        expect(holiday.citation.validFrom <= holiday.date, holiday.date).toBe(true);
      }
      expect(() => gaHolidays(2019)).toThrow(RangeError);
      // The municipal results are certified on the Monday after the election (§ 21-2-493(k)), moved
      // to the next business day by § 21-2-14. The 2029 general municipal election is Tuesday,
      // 6 November; the Monday after is 12 November, the day Veterans Day (Sunday, 11 November) is
      // observed, so the certification falls on Tuesday, 13 November 2029.
      expect(weekdayOf('2029-11-11')).toBe(SUNDAY);
      expect(weekdayOf('2029-11-12')).toBe(MONDAY);
      const governingBody = fixtureOffice('GA', MUNICIPAL_OFFICES.governingBody, 'hand');
      const november2029: ContestRef = { date: '2029-11-06', kind: 'general', party: null };
      expect(
        gaRules.certificationDate({ office: governingBody, contest: november2029 })?.value,
      ).toBe('2029-11-13');
      // The 2025 general (4 November) is certified on Monday, 10 November 2025, no holiday.
      const november2025: ContestRef = { date: '2025-11-04', kind: 'general', party: null };
      expect(
        gaRules.certificationDate({ office: governingBody, contest: november2025 })?.value,
      ).toBe('2025-11-10');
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
      // One date inside each version the parts hold: the municipal part from 2021, the others from
      // 2022, and the counties part's nonpartisan filer from 2028.
      const days = ['2021-08-01', '2022-03-01', '2025-08-01', '2026-03-01', '2028-03-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('GA', part, gaHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = gaRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'GA');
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
    // D-380: Georgia's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-03-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
