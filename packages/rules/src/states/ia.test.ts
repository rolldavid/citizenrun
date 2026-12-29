// Iowa's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (Iowa Code 4.1(34)), and the Iowa cases through the composed module.
// Every expected date is written by hand from the cited sections and the published calendars the
// fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SHERIFF } from '../__fixtures__/ia/counties/offices.ts';
import {
  IA_COUNTIES_FIXTURES,
  IA_COUNTIES_STATE_TEST_CASES,
  IA_COURTS_DECLARED_RULES,
  IA_COURTS_FIXTURES,
  IA_COURTS_STATUTE_CASES,
  IA_FIXTURES,
  IA_MUNICIPAL_EARLIER_FIXTURES,
  IA_MUNICIPAL_FIXTURES,
  IA_PARTY_FIXTURES,
  IA_SCHOOLS_FIXTURES,
  IA_SCHOOLS_STATE_TEST_CASES,
  IA_SPECIAL_DISTRICTS_FIXTURES,
  IA_STATEWIDE_FIXTURES,
  IA_SUITE_FIXTURES,
} from '../__fixtures__/ia/index.ts';
import { SWCD_COMMISSIONERS } from '../__fixtures__/ia/special-districts/offices.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { NeverRolls, RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, RulesFixture, TrackKind } from '../types.ts';
import { iaRules } from './ia.ts';
import { iaCountiesPart } from './ia/counties.ts';
import { PETITION_REGIME } from './ia/counties.ts';
import { iaCourtsPart } from './ia/courts.ts';
import { iaHolidays } from './ia/holidays.ts';
import { iaMunicipalPart } from './ia/municipal.ts';
import { iaPartyPart } from './ia/party.ts';
import { iaSchoolsPart } from './ia/schools.ts';
import { iaSpecialDistrictsPart } from './ia/special-districts.ts';
import { iaStatewidePart } from './ia/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  iaStatewidePart,
  iaCountiesPart,
  iaMunicipalPart,
  iaSchoolsPart,
  iaSpecialDistrictsPart,
  iaCourtsPart,
  iaPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Iowa's own.

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_partisan.party_primary',
    trackSet: 'ia_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Iowa Code 43.11(2): the ninety-ninth day before the primary is a Monday from February 23 to March 1 and the eighty-first a Friday from March 13 to 19; no day of Iowa Code 4.1(34) falls in either range',
    },
  },
  {
    id: 'ia.ia_partisan.independent',
    trackSet: 'ia_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn'],
      reason:
        'Iowa Code 44.4(1): the ninety-ninth day before the general (to 2025) is a Monday from July 26 to August 1, and before the primary (from 2025) a Monday from February 23 to March 1; no day of Iowa Code 4.1(34) falls in either range',
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_county_partisan.party_primary',
    trackSet: 'ia_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Iowa Code 43.11(1) counts whole days back from the primary, the first Tuesday after the first Monday in June (June 2 to 8): the 92nd day before is a Monday (March 2 to 8) and the 74th a Friday (March 20 to 26). No federal legal public holiday, and no Iowa holiday of Iowa Code 1C.1 or 4.1(34), falls in March 2 to 26.',
    },
  },
  {
    id: 'ia.ia_county_partisan.independent',
    trackSet: 'ia_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Iowa Code 44.4(1)(a) since 2025 Acts, ch 123: from the 92nd day before the primary, a Monday (March 2 to 8), to 5:00 p.m. on the primary day itself, a Tuesday (June 2 to 8). No federal legal public holiday, and no Iowa holiday of Iowa Code 1C.1 or 4.1(34), falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2025-07-01',
      statute: PETITION_REGIME,
      fields: ['closesOn'],
      reason:
        "2025 Acts, ch 123, division VI (approved June 2, 2025; in force July 1, 2025 by Iowa Code 3.7(1)) moved the petition candidates' last filing day to the primary day; its first county contests are those of the 2026 general, fixtured from Cedar County's 2026 notice.",
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_muni_petition.nonpartisan',
    trackSet: 'ia_muni_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Iowa Code 376.4(1)(a) opens the window 71 days and closes it 47 days before a Tuesday from November 2 to 8: a Monday from August 23 to 29 and a Thursday from September 15 to 21, days no holiday can take',
    },
  },
];

const SCHOOLS_NEVER: NeverRolls = {
  never: true,
  fields: ['opensOn', 'closesOn'],
  reason:
    'The papers are filed from the 71st to the 47th day before the regular school election, a Tuesday from 2 to 8 November: the window opens on a Monday from 23 to 29 August and closes on a Thursday from 16 to 22 September, days no holiday of Iowa Code 4.1(34) or 1C.1 reaches (Labor Day falls from 1 to 7 September) and never a weekend',
};

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_school_nonpartisan.nonpartisan',
    trackSet: 'ia_school_nonpartisan',
    track: 'nonpartisan',
    rolled: SCHOOLS_NEVER,
  },
  {
    id: 'ia.ia_school_college.nonpartisan',
    trackSet: 'ia_school_college',
    track: 'nonpartisan',
    rolled: SCHOOLS_NEVER,
  },
];

const DISTRICTS_NEVER: NeverRolls = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The petition deadline is the sixty-ninth day before the general election, a Tuesday from 2 to 8 November, so it is always a Wednesday from 25 to 31 August; no state or federal holiday falls in that week',
};

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  'ia_district_swcd',
  'ia_district_extension',
  'ia_district_hospital',
].map((trackSet): RuleDeclaration => ({
  id: `ia.${trackSet}.nonpartisan`,
  trackSet,
  track: 'nonpartisan',
  rolled: DISTRICTS_NEVER,
}));

/** The union of the families' declarations, in the family order. The party part gives no track. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...IA_COURTS_DECLARED_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'IA',
  rules: iaRules,
  fixtures: IA_SUITE_FIXTURES,
  declaredRules,
  // The Secretary of State, the county auditors whose publications the fixtures cite, and the
  // General Assembly's host.
  officialHosts: [
    'sos.iowa.gov',
    'dmcountyelections.iowa.gov',
    'cedarcounty.iowa.gov',
    'johnsoncountyiowa.gov',
    'poweshiekcounty.iowa.gov',
    'storycountyiowa.gov',
    'jaspercountyelections.iowa.gov',
    'waynecountyelections.iowa.gov',
    'legis.iowa.gov',
  ],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
    'state-senate',
    'state-house',
    'county-commission',
    'sheriff',
    'county-clerk',
    'county-treasurer',
    'district-attorney',
    'county-row-other',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('IA', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: iaRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('IA', contest.office, contest.id);
      for (const found of iaRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: iaRules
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

/** The suite with only the given fixtures. */
function only(fixtures: readonly RulesFixture[]): StateSuiteInput {
  return { ...SUITE, fixtures };
}

describe('Iowa composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(iaRules.state).toBe('IA');
    expect(iaRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(iaRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    // Statewide 4 and 2, counties 2 and 1, municipal 1 and 1, schools 1 and 2, special districts
    // 2 and 4, courts 1 and 1 (`ia_court_retention` names both), party 2 and 1.
    expect(iaRules.schedules).toEqual([
      'ia_primary',
      'ia_senate',
      'ia_lieutenant_governor',
      'ia_pension_board',
      'ia_county_partisan',
      'ia_county_supervisor_district',
      'ia_muni_regular',
      'ia_muni_township',
      'ia_school_regular',
      'ia_district_general',
      'ia_district_local',
      'ia_court_retention',
      'ia_party_precinct_caucus',
      'ia_party_county_chair',
    ]);
    expect(iaRules.trackSets).toEqual([
      'ia_partisan',
      'ia_pension_trustee',
      'ia_county_partisan',
      'ia_muni_petition',
      'ia_muni_township_petition',
      'ia_school_nonpartisan',
      'ia_school_college',
      'ia_district_swcd',
      'ia_district_extension',
      'ia_district_hospital',
      'ia_district_by_notice',
      'ia_court_retention',
      'ia_party_no_filing',
    ]);
    expect(iaRules.holidays(2026)).toEqual(iaHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 4, municipal 4 (the 2021 calendar with the three the family runs),
      // schools 3, special districts 3, courts 1, party 0; and the courts family's statute case.
      expect(
        [
          IA_STATEWIDE_FIXTURES,
          IA_COUNTIES_FIXTURES,
          [...IA_MUNICIPAL_EARLIER_FIXTURES, ...IA_MUNICIPAL_FIXTURES],
          IA_SCHOOLS_FIXTURES,
          IA_SPECIAL_DISTRICTS_FIXTURES,
          IA_COURTS_FIXTURES,
          IA_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([6, 4, 4, 3, 3, 1, 0]);
      expect(IA_FIXTURES).toHaveLength(21);
      expect(IA_COURTS_STATUTE_CASES).toHaveLength(1);
      expect(IA_SUITE_FIXTURES).toHaveLength(22);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The two cases the families left to this test are the 2021 ones, whose roll walks read the
      // 2020 list: the municipal family's 2021 calendar and the schools family's Jasper County
      // case. Neither published date moved; both reproduce here with Iowa's own list.
      expect(IA_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(IA_SCHOOLS_STATE_TEST_CASES).toEqual(['ia-2021-school-board-jasper']);
      const jasper = IA_SCHOOLS_FIXTURES.filter((f) =>
        f.cases.some((c) => c.id === 'ia-2021-school-board-jasper'),
      );
      expect(jasper).toHaveLength(1);
      expect(checkMatchesCalendar(only([...IA_MUNICIPAL_EARLIER_FIXTURES, ...jasper]))).toEqual([]);
      // Every declaration holds on Iowa's own list.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The list serves 2020, the year before the earliest fixture year (2021): the ten days of
      // 4.1(34), a Sunday's moved to the Monday and a Saturday's kept. Independence Day, a
      // Saturday in 2020, stays on 4 July.
      const y2020 = iaHolidays(2020).holidays;
      expect(y2020.map((h) => h.date)).toEqual([
        '2020-01-01',
        '2020-01-20',
        '2020-02-12',
        '2020-02-17',
        '2020-05-25',
        '2020-07-04',
        '2020-09-07',
        '2020-11-11',
        '2020-11-26',
        '2020-12-25',
      ]);
      for (const holiday of y2020) {
        expect(holiday.citation.citation, holiday.date).toBe('Iowa Code 4.1(34)');
        expect(holiday.citation.quote.length, holiday.date).toBeGreaterThan(0);
      }
      // The county canvass is held on the Tuesday after the general (50.24(1)), the next day
      // 4.1(34) keeps open where that Tuesday is a holiday. The 2036 general is Tuesday,
      // 4 November; the Tuesday after is 11 November, Veterans Day, so the canvass, and the
      // special districts' canvass on the same day, fall on Wednesday, 12 November 2036.
      expect(weekdayOf('2036-11-11')).toBe(TUESDAY);
      expect(weekdayOf('2036-11-12')).toBe(WEDNESDAY);
      const general2036: ContestRef = { date: '2036-11-04', kind: 'general', party: null };
      const sheriff = fixtureOffice('IA', SHERIFF, 'hand');
      const swcd = fixtureOffice('IA', SWCD_COMMISSIONERS, 'hand');
      expect(iaRules.certificationDate({ office: sheriff, contest: general2036 })?.value).toBe(
        '2036-11-12',
      );
      expect(iaRules.certificationDate({ office: swcd, contest: general2036 })?.value).toBe(
        '2036-11-12',
      );
      // The 2026 general, 3 November: the Tuesday after, 10 November, is no holiday.
      const general2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      expect(iaRules.certificationDate({ office: sheriff, contest: general2026 })?.value).toBe(
        '2026-11-10',
      );
      expect(iaRules.certificationDate({ office: swcd, contest: general2026 })?.value).toBe(
        '2026-11-10',
      );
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
      // One date inside each version the parts hold: the municipal and schools parts from 2021,
      // the others from 2022, and the counties part's petition regime from July 2025.
      const days = ['2021-08-01', '2022-03-01', '2025-08-01', '2026-03-01', '2026-08-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('IA', part, iaHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = iaRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'IA');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('run plan for a party-primary filer and for a city filer', async () => {
    await eachZone(() => {
      const generic = [
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ];
      const county = iaRules.runPlan('county-commission', 'party_primary', '2026-03-01');
      expect(county).not.toBeNull();
      if (county !== null) {
        assertRunPlanTemplate(county, 'IA');
        const ids = county.steps.map((s) => s.id);
        // The committee's statement of organization follows the declaration (Iowa Code 68A.201).
        expect(ids).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'register_committee',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
      }
      const city = iaRules.runPlan('city-council', 'nonpartisan', '2025-08-01');
      expect(city).not.toBeNull();
      if (city !== null) {
        assertRunPlanTemplate(city, 'IA');
        expect(city.steps.map((s) => s.id).filter((id) => id !== 'register_committee')).toEqual(
          generic,
        );
        // The petition is the filing, so the signatures are due when the papers close (376.4).
        expect(city.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('closes_on');
      }
      // A caucus office files nothing: the party part answers no run plan.
      expect(iaRules.runPlan('party-precinct-committee', 'party_primary', '2026-03-01')).toBeNull();
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: Iowa's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-02-28');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
