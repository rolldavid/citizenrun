// Nevada's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (NRS 236.015), and the Nevada cases through the composed module. Every
// expected date is written by hand from the cited sections and the published calendars the
// fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { COMMISSION } from '../__fixtures__/nv/counties/offices.ts';
import { CLARK_DEPARTMENT_1 } from '../__fixtures__/nv/courts/offices.ts';
import {
  NV_COUNTIES_FIXTURES,
  NV_COUNTIES_STATE_TEST_CASES,
  NV_COUNTIES_STATUTE_CASES,
  NV_COURTS_FIXTURES,
  NV_FIXTURES,
  NV_MUNICIPAL_FIXTURES,
  NV_PARTY_FIXTURES,
  NV_SCHOOLS_FIXTURES,
  NV_SPECIAL_DISTRICTS_FIXTURES,
  NV_STATEWIDE_FIXTURES,
  NV_SUITE_FIXTURES,
} from '../__fixtures__/nv/index.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, TrackKind } from '../types.ts';
import { nvRules } from './nv.ts';
import { nvCountiesPart } from './nv/counties.ts';
import { nvCourtsPart } from './nv/courts.ts';
import { nvHolidays } from './nv/holidays.ts';
import { nvMunicipalPart } from './nv/municipal.ts';
import { nvPartyPart } from './nv/party.ts';
import { nvSchoolsPart } from './nv/schools.ts';
import { nvSpecialDistrictsPart } from './nv/special-districts.ts';
import { nvStatewidePart } from './nv/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  nvStatewidePart,
  nvCountiesPart,
  nvMunicipalPart,
  nvSchoolsPart,
  nvSpecialDistrictsPart,
  nvCourtsPart,
  nvPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Nevada's own.

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_partisan.party_primary',
    trackSet: 'nv_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'NRS 293.177(1)(b): the second Friday after the first Monday in March, always March 12 to 18; NRS 236.015 names no holiday in March.',
    },
  },
  {
    id: 'nv.nv_partisan.independent',
    trackSet: 'nv_partisan',
    track: 'independent',
    // NRS 293.200(4): the third Friday in June 2026 was June 19, Juneteenth Day, and NRS
    // 293.1275(2) moved the last day to Monday, June 22.
    rolled: {
      caseId: 'nv-2026-general-assembly-independent-petition',
      field: 'petitionDue',
      unrolled: '2026-06-19',
      direction: 'next_business_day',
    },
  },
];

const DECLARATION_NEVER =
  'NRS 293.177(1)(b) opens the declaration on the first Monday in March (March 1 to 7) and closes it at 5 p.m. on the second Friday after it (March 12 to 18). No legal holiday of NRS 236.015 or of the federal list falls in March, so neither date can move.';

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_county_partisan.party_primary',
    trackSet: 'nv_county_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: DECLARATION_NEVER },
  },
  {
    id: 'nv.nv_county_partisan.independent',
    trackSet: 'nv_county_partisan',
    track: 'independent',
    rolled: {
      caseId: 'nv-2026-general-county-commission',
      field: 'petitionDue',
      unrolled: '2026-06-19',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nv.nv_county_nonpartisan.nonpartisan',
    trackSet: 'nv_county_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        "Clark County Election Department's Key Important Dates for the 2030 Elections, listing the non-judicial filing period.",
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: DECLARATION_NEVER },
      reason:
        'The sheriff, the one nonpartisan county office, is elected only in 2022, 2026 and every fourth year (NRS 248.010(2)), so two published calendars are in reach; 2030 is a statute case (D-967, D-969).',
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_muni_nonpartisan.nonpartisan',
    trackSet: 'nv_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NRS 293C.175(2)(b) and 293C.145(3)(b) open the window on the first Monday in March (March 1 to 7) and close it on the second Friday after it (March 12 to 18), and no holiday of the state list falls in March',
    },
  },
];

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_school_nonpartisan.nonpartisan',
    trackSet: 'nv_school_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NRS 293.177(1)(b) opens the period on the first Monday in March (1 to 7 March) and closes it at 5 p.m. on the second Friday after (12 to 18 March). No holiday of NRS 236.015 or of the federal list falls in March, so neither day is ever a holiday, and NRS 293.1275(2) never moves the closing day.',
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_district_nonpartisan.nonpartisan',
    trackSet: 'nv_district_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Filing opens on the first Monday in March (March 1 to 7) and closes on the second Friday after it (March 12 to 18). No holiday of NRS 236.015 or of the federal list falls in March, so neither date can reach one',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_court_judicial.nonpartisan',
    trackSet: 'nv_court_judicial',
    track: 'nonpartisan',
    // NRS 293.177(1)(a) opens the period on the first Monday in January, New Year's Day in 2024,
    // when NRS 236.015 closes every office: the Reno City Clerk's 2024 page opens it on 2 January.
    rolled: {
      caseId: 'nv-2024-supreme-court-seat-c-filing',
      field: 'opensOn',
      unrolled: '2024-01-01',
      direction: 'next_business_day',
    },
  },
];

/** The union of the families' declarations, in the family order. The party part gives no track. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'NV',
  rules: nvRules,
  fixtures: NV_SUITE_FIXTURES,
  declaredRules,
  // The Legislature's host, the Secretary of State's state portal, the county election offices
  // and city clerks whose publications the fixtures cite, and the State Library's publications
  // host.
  officialHosts: [
    'leg.state.nv.us',
    'nv.gov',
    'clarkcountynv.gov',
    'reno.gov',
    'bcnv.org',
    'cltr.douglascountynv.gov',
    'epubs.nsla.nv.gov',
  ],
  // The state offices and the county offices nominated at a major party's primary (NRS
  // 293.175(2)); the sheriff, the judges, city, school and district offices are nonpartisan (NRS
  // 293.195(1)).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
    'state-senate',
    'state-house',
    'county-commission',
    'county-clerk',
    'county-treasurer',
    'county-assessor',
    'county-row-other',
    'district-attorney',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('NV', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: nvRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('NV', contest.office, contest.id);
      for (const found of nvRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: nvRules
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

describe('Nevada composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(nvRules.state).toBe('NV');
    expect(nvRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(nvRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    // Statewide 3 and 1, counties 3 and 2, municipal 3 and 1, schools 3 and 1, special districts
    // 2 and 1, courts 5 and 2, party 1 and 1.
    expect(nvRules.schedules).toEqual([
      'nv_executive',
      'nv_legislature',
      'nv_federal',
      'nv_county_commission',
      'nv_county_commission_district',
      'nv_county_officer',
      'nv_muni_general_law',
      'nv_muni_unanchored',
      'nv_muni_charter',
      'nv_school_trustee',
      'nv_school_state_board',
      'nv_school_regents',
      'nv_district_biennial',
      'nv_district_conservation',
      'nv_court_supreme',
      'nv_court_appeals',
      'nv_court_district',
      'nv_court_jp',
      'nv_court_municipal',
      'nv_party_meeting',
    ]);
    expect(nvRules.trackSets).toEqual([
      'nv_partisan',
      'nv_county_partisan',
      'nv_county_nonpartisan',
      'nv_muni_nonpartisan',
      'nv_school_nonpartisan',
      'nv_district_nonpartisan',
      'nv_court_judicial',
      'nv_court_municipal_filing',
      'nv_party_no_filing',
    ]);
    expect(nvRules.holidays(2026)).toEqual(nvHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 6, municipal 4, schools 3, special districts 3, courts 3, party 0;
      // and the counties family's statute cases.
      expect(
        [
          NV_STATEWIDE_FIXTURES,
          NV_COUNTIES_FIXTURES,
          NV_MUNICIPAL_FIXTURES,
          NV_SCHOOLS_FIXTURES,
          NV_SPECIAL_DISTRICTS_FIXTURES,
          NV_COURTS_FIXTURES,
          NV_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([6, 6, 4, 3, 3, 3, 0]);
      expect(NV_FIXTURES).toHaveLength(25);
      expect(NV_SUITE_FIXTURES).toHaveLength(25 + NV_COUNTIES_STATUTE_CASES.length);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: the one moved date of the counties and statewide
      // families, the 2026 petition deadline, moved over Juneteenth Day, which both lists hold, and
      // the courts family's 2024 opening moved over New Year's Day, also on both.
      expect(NV_COUNTIES_STATE_TEST_CASES).toEqual([]);
      // Every declaration holds on Nevada's own list.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The list serves 2021, the year before the earliest fixture year (2022), with the days of
      // NRS 236.015: Independence Day, a Sunday, observed on Monday 5 July; Christmas, a Saturday,
      // on Friday 24 December; and 1 January 2022, a Saturday, on Friday 31 December 2021.
      // Juneteenth Day is not on the list before 2023.
      const y2021 = nvHolidays(2021).holidays;
      expect(y2021.map((h) => [h.date, h.name])).toEqual([
        ['2021-01-01', 'New Year’s Day'],
        ['2021-01-18', 'Martin Luther King, Jr.’s birthday'],
        ['2021-02-15', 'Washington’s birthday'],
        ['2021-05-31', 'Memorial Day'],
        ['2021-07-05', 'Independence Day'],
        ['2021-09-06', 'Labor Day'],
        ['2021-10-29', 'Nevada Day'],
        ['2021-11-11', 'Veterans Day'],
        ['2021-11-25', 'Thanksgiving Day'],
        ['2021-11-26', 'Family Day'],
        ['2021-12-24', 'Christmas Day'],
        ['2021-12-31', 'New Year’s Day'],
      ]);
      for (const holiday of y2021) {
        expect(holiday.citation.citation, holiday.date).toBe('NRS 236.015(1)');
        expect(holiday.citation.quote.length, holiday.date).toBeGreaterThan(0);
      }
      // Nevada Day and Family Day are the state's own: the federal list holds neither.
      const federal2026 = federalHolidays(2026).map((h) => h.date);
      const state2026 = nvHolidays(2026).holidays.map((h) => h.date);
      expect(state2026.filter((date) => !federal2026.includes(date))).toEqual([
        '2026-10-30',
        '2026-11-27',
      ]);
      // Juneteenth Day is on the list from its enactment (8 June 2023).
      expect(nvHolidays(2023).holidays.map((h) => h.date)).toContain('2023-06-19');
      expect(nvHolidays(2022).holidays.map((h) => h.date)).not.toContain('2022-06-20');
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

  it('judicial offices file earlier', async () => {
    await eachZone(() => {
      // The 2026 primary is Tuesday, 9 June. A district judge declares in the January period of
      // NRS 293.177(1)(a), 5 to 16 January 2026; a county commissioner in the March period of
      // 293.177(1)(b), 2 to 13 March 2026.
      const nonpartisan: ContestRef = { date: '2026-06-09', kind: 'primary', party: null };
      const judge = fixtureOffice('NV', CLARK_DEPARTMENT_1, 'hand');
      const [judicial] = nvRules.filingTracks({ office: judge, contest: nonpartisan });
      expect(judicial?.track).toBe('nonpartisan');
      expect([judicial?.opensOn?.value, judicial?.closesOn.value]).toEqual([
        '2026-01-05',
        '2026-01-16',
      ]);
      const commission = fixtureOffice('NV', COMMISSION, 'hand');
      const primary: ContestRef = { date: '2026-06-09', kind: 'primary', party: 'democratic' };
      const party = nvRules
        .filingTracks({ office: commission, contest: primary })
        .find((t) => t.track === 'party_primary');
      expect([party?.opensOn?.value, party?.closesOn.value]).toEqual(['2026-03-02', '2026-03-13']);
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
      // One date inside each year the parts serve from 2022.
      const days = ['2022-02-01', '2024-01-02', '2026-01-05', '2026-03-01', '2027-08-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('NV', part, nvHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = nvRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'NV');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('run plan for a party-primary filer and for a judicial filer', async () => {
    await eachZone(() => {
      const county = nvRules.runPlan('county-commission', 'party_primary', '2026-02-01');
      expect(county).not.toBeNull();
      if (county !== null) {
        assertRunPlanTemplate(county, 'NV');
        expect(county.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(county.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
          'NRS 293.177(1)(b); NRS 293.256; NRS 293.2565(1)',
        );
      }
      const judge = nvRules.runPlan('trial-judge', 'nonpartisan', '2026-01-05');
      expect(judge).not.toBeNull();
      if (judge !== null) {
        assertRunPlanTemplate(judge, 'NV');
        expect(judge.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
          ['check_eligibility', 'always', null, []],
          ['choose_ballot_line', 'partisan', null, []],
          ['collect_signatures', 'signatures', 'petition_due', ['petition']],
          ['prepare_declaration', 'always', 'closes_on', ['declaration']],
          ['pay_filing_fee', 'fee', 'closes_on', []],
          ['file_paperwork', 'always', 'closes_on', []],
          ['confirm_on_ballot', 'always', null, []],
        ]);
        expect(judge.steps[3]?.note?.ruleCitation).toBe(
          'NRS 293.177(1); NRS 293.256; NRS 293.2565(1)',
        );
      }
      // A party office is chosen at the party's own meetings: the party part answers no run plan.
      expect(nvRules.runPlan('party-committee', 'party_primary', '2026-03-01')).toBeNull();
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: Nevada's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-01-03');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
