// Arizona's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (A.R.S. 1-301), and the Arizona cases through the composed module. Every
// expected date is written by hand from the cited sections and the published calendars the
// fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AZ_COUNTIES_DECLARED_RULES,
  AZ_COUNTIES_FIXTURES,
  AZ_COUNTIES_STATE_TEST_CASES,
  AZ_COURTS_FIXTURES,
  AZ_FIXTURES,
  AZ_MUNICIPAL_FIXTURES,
  AZ_PARTY_FIXTURES,
  AZ_SCHOOLS_DECLARED_RULES,
  AZ_SCHOOLS_FIXTURES,
  AZ_SPECIAL_DISTRICTS_FIXTURES,
  AZ_STATEWIDE_FIXTURES,
} from '../__fixtures__/az/index.ts';
import { PRECINCT_COMMITTEEMAN } from '../__fixtures__/az/party/offices.ts';
import { CORPORATION_COMMISSIONER, GOVERNOR } from '../__fixtures__/az/statewide/offices.ts';
import { SUPREME_COURT_JUSTICE } from '../__fixtures__/az/courts/offices.ts';
import { MONDAY, federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { fixtureDerivedCycle } from '../testing/derived-cycle.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../types.ts';
import { azRules } from './az.ts';
import { azCountiesPart } from './az/counties.ts';
import { azCourtsPart } from './az/courts.ts';
import { azHolidays } from './az/holidays.ts';
import { azMunicipalPart } from './az/municipal.ts';
import { azPartyPart } from './az/party.ts';
import { azSchoolsPart } from './az/schools.ts';
import { azSpecialDistrictsPart } from './az/special-districts.ts';
import { azStatewidePart } from './az/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  azStatewidePart,
  azCountiesPart,
  azMunicipalPart,
  azSchoolsPart,
  azSpecialDistrictsPart,
  azCourtsPart,
  azPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Arizona's own.

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_partisan.party_primary',
    trackSet: 'az_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'az-2026-primary-governor-window',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_partisan.independent',
    trackSet: 'az_partisan',
    track: 'independent',
    rolled: {
      caseId: 'az-2026-general-governor-independent',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_partisan.write_in',
    trackSet: 'az_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The 60th day before a Tuesday election is a Friday from 19 to 25 May or 3 to 9 September (the 40th, to March 2025, a Thursday in late June or late September), and no Arizona holiday (1-301) falls on those days.',
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_muni_nonpartisan.nonpartisan',
    trackSet: 'az_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A.R.S. 16-311(B): the last day is the 120th day before the Tuesday first election, always a Monday; the first election is the first Tuesday in August (2020 to 2025), July 30 (2024) or the second to last Tuesday in July (from 2026), so the Monday falls from March 20 to April 9, where no Arizona holiday (1-301) and no federal holiday falls',
    },
  },
  {
    id: 'az.az_muni_nonpartisan.write_in',
    trackSet: 'az_muni_nonpartisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A.R.S. 16-312(B): the 40th day before a Tuesday election is a Thursday (to 25 September 2025) and the 60th a Friday (from 26 September 2025); for a July or August first election they fall from May 19 to June 28, for a November general from September 3 to 29, and no Arizona holiday (1-301) or federal holiday falls on a Thursday or Friday there',
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_district_nonpartisan.nonpartisan',
    trackSet: 'az_district_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: MONDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // 2032: the general election is Tuesday, November 2; 120 days before it is Monday, July 5,
      // the day Independence Day (Sunday, July 4) is observed (1-301(B)), so the last day moves to
      // Tuesday, July 6 (1-303).
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2032-07-05', expected: '2032-07-06' },
      reason:
        'The window closes on the 120th day before a Tuesday election, a Monday from July 5 to 11. Independence Day falls on a Sunday in 2032 and is observed on Monday, July 5, the first even year after 2026 in which the last day is a holiday; the 2022, 2024 and 2026 calendars print it unmoved',
    },
  },
  {
    id: 'az.az_district_nonpartisan.write_in',
    trackSet: 'az_district_nonpartisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in paper closes on the 106th day before a Tuesday election from November 2 to 8: a Monday from July 20 to 26. No holiday of 1-301 or of the federal list falls on a Monday in that range',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_court_partisan.party_primary',
    trackSet: 'az_court_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'az-2026-primary-superior',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_court_partisan.independent',
    trackSet: 'az_court_partisan',
    track: 'independent',
    rolled: {
      caseId: 'az-2026-general-superior-independent',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_court_partisan.write_in',
    trackSet: 'az_court_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'az-2026-primary-write-in',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
];

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_party_precinct_committee.party_primary',
    trackSet: 'az_party_precinct_committee',
    track: 'party_primary',
    rolled: {
      caseId: 'az-2026-primary-precinct-committeeman-republican',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_party_precinct_committee.write_in',
    trackSet: 'az_party_precinct_committee',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A.R.S. 16-312(B)(2) closes the precinct committeeman write-in paper on the 106th day before the primary, a Tuesday (16-201): 15 weeks and one day, so always a Monday: 17 to 23 April under the first-Tuesday-in-August primary, 15 April 2024, and 3 to 9 April under the second-to-last-Tuesday-in-July primary (18 to 24 July). No holiday of A.R.S. 1-301 falls on a Monday in April (its Monday holidays are in January, February, May, September and October; none of its dated holidays falls in April, so no Sunday-to-Monday observance does), and the federal list has none in April, so the date never moves',
    },
  },
];

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...AZ_COUNTIES_DECLARED_RULES,
  ...MUNICIPAL_RULES,
  ...AZ_SCHOOLS_DECLARED_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
  ...PARTY_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'AZ',
  rules: azRules,
  fixtures: AZ_FIXTURES,
  declaredRules,
  // The Legislature's host, and the county elections departments, city clerks and the Maricopa
  // County School Superintendent whose publications the fixtures cite.
  officialHosts: [
    'azleg.gov',
    'greenlee.az.gov',
    'www.yavapaivotes.gov',
    'mohave.gov',
    'maranaaz.gov',
    'scottsdaleaz.gov',
    'schoolsup.org',
  ],
  // The state and county offices nominated at a party primary, the two superintendents, the
  // superior court judges outside the retention counties and the justices of the peace. City,
  // town, school board and district boards are nonpartisan (9-821.01(B), 15-421, 48-802(D)(6));
  // a precinct committeeman has no independent filer (16-821(A)).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'utility-commission',
    'state-senate',
    'state-house',
    'county-commission',
    'sheriff',
    'district-attorney',
    'county-row-other',
    'county-treasurer',
    'county-assessor',
    'state-education-board',
    'school-superintendent',
    'trial-judge',
    'justice-of-the-peace',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('AZ', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: azRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('AZ', contest.office, contest.id);
      for (const found of azRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: azRules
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

function office(fields: Parameters<typeof fixtureOffice>[1], label: string): OfficeRef {
  return fixtureOffice('AZ', fields, label);
}

describe('Arizona composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(azRules.state).toBe('AZ');
    expect(azRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(azRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    // Statewide 4 and 1, counties 2 and 1, municipal 5 and 2, schools 3 and 2, special districts
    // 3 and 1, courts 3 and 2, party 1 and 1.
    expect(azRules.schedules).toEqual([
      'az_state_executive',
      'az_corp_comm',
      'az_legislature',
      'az_federal',
      'az_county_quadrennial',
      'az_county_clerk',
      'az_muni_even',
      'az_muni_even_majority',
      'az_muni_presidential_majority',
      'az_muni_unanchored',
      'az_muni_local',
      'az_school_board',
      'az_school_college',
      'az_school_partisan',
      'az_district_fire',
      'az_district_hospital',
      'az_district_general',
      'az_court_retention',
      'az_court_superior',
      'az_court_justice',
      'az_party_primary',
    ]);
    expect(azRules.trackSets).toEqual([
      'az_partisan',
      'az_county_partisan',
      'az_muni_nonpartisan',
      'az_muni_charter',
      'az_school_board',
      'az_school_partisan',
      'az_district_nonpartisan',
      'az_court_partisan',
      'az_court_retention',
      'az_party_precinct_committee',
    ]);
    expect(azRules.holidays(2026)).toEqual(azHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 7, counties 3, municipal 5, schools 6, special districts 6, courts 4, party 4.
      expect(
        [
          AZ_STATEWIDE_FIXTURES,
          AZ_COUNTIES_FIXTURES,
          AZ_MUNICIPAL_FIXTURES,
          AZ_SCHOOLS_FIXTURES,
          AZ_SPECIAL_DISTRICTS_FIXTURES,
          AZ_COURTS_FIXTURES,
          AZ_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([7, 3, 5, 6, 6, 4, 4]);
      expect(AZ_FIXTURES).toHaveLength(35);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: every moved date of the fixtures is a window opening
      // moved off a Saturday to the Monday after, and no such Monday is a holiday of 1-301.
      expect(AZ_COUNTIES_STATE_TEST_CASES).toEqual([]);
      // Every declaration holds on Arizona's own list.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The list serves 2021, the year before the earliest fixture year (2022), with the days of
      // 1-301: Native American Day (Wednesday 2 June) on the Sunday after, 6 June (D); Independence
      // Day, a Sunday, also on Monday 5 July (B); Code Talkers Day (Saturday 14 August) on Sunday
      // 15 August (E); Constitution Commemoration Day (Friday 17 September) on the Sunday before,
      // 12 September (F); Christmas, a Saturday, also on Friday 24 December, and 1 January 2022, a
      // Saturday, on Friday 31 December 2021 (C).
      const y2021 = azHolidays(2021).holidays;
      expect(y2021.map((h) => [h.date, h.citation.citation])).toEqual([
        ['2021-01-01', 'A.R.S. 1-301(A)'],
        ['2021-01-18', 'A.R.S. 1-301(A)'],
        ['2021-02-15', 'A.R.S. 1-301(A)'],
        ['2021-05-09', 'A.R.S. 1-301(A)'],
        ['2021-05-31', 'A.R.S. 1-301(A)'],
        ['2021-06-06', 'A.R.S. 1-301(D)'],
        ['2021-06-20', 'A.R.S. 1-301(A)'],
        ['2021-07-04', 'A.R.S. 1-301(A)'],
        ['2021-07-05', 'A.R.S. 1-301(B)'],
        ['2021-08-01', 'A.R.S. 1-301(A)'],
        ['2021-08-15', 'A.R.S. 1-301(E)'],
        ['2021-09-06', 'A.R.S. 1-301(A)'],
        ['2021-09-12', 'A.R.S. 1-301(F)'],
        ['2021-10-11', 'A.R.S. 1-301(A)'],
        ['2021-11-11', 'A.R.S. 1-301(A)'],
        ['2021-11-25', 'A.R.S. 1-301(A)'],
        ['2021-12-24', 'A.R.S. 1-301(C)'],
        ['2021-12-25', 'A.R.S. 1-301(A)'],
        ['2021-12-31', 'A.R.S. 1-301(C)'],
      ]);
      for (const holiday of y2021) {
        expect(holiday.citation.quote.length, holiday.date).toBeGreaterThan(0);
      }
      expect(() => azHolidays(2020)).toThrow(RangeError);
      // 2026: the state's own days are Mothers' Day (10 May), Native American Day (Tuesday 2 June,
      // kept on Sunday 7 June), Fathers' Day (21 June), Independence Day itself (a Saturday; both
      // lists keep Friday 3 July), American Family Day (2 August), Code Talkers Day (Friday 14
      // August, kept on Sunday 16 August) and Constitution Commemoration Day (Thursday 17 September,
      // kept on Sunday 13 September). 1-301 names no Juneteenth, which the federal list holds.
      const federal2026 = federalHolidays(2026).map((h) => h.date);
      const state2026 = azHolidays(2026).holidays.map((h) => h.date);
      expect(state2026.filter((date) => !federal2026.includes(date))).toEqual([
        '2026-05-10',
        '2026-06-07',
        '2026-06-21',
        '2026-07-04',
        '2026-08-02',
        '2026-08-16',
        '2026-09-13',
      ]);
      expect(federal2026.filter((date) => !state2026.includes(date))).toEqual(['2026-06-19']);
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

  it('the 2026 window opens on the next business day', async () => {
    await eachZone(() => {
      // 150 days before Tuesday 21 July 2026 is Saturday 21 February; the 2026 calendar opens the
      // window on Monday 23 February and closes it on Monday 23 March, the 120th day (16-311(A)).
      const governor = office(GOVERNOR, 'governor');
      const contest: ContestRef = { date: '2026-07-21', kind: 'primary', party: 'republican' };
      const t = azRules
        .filingTracks({ office: governor, contest })
        .find((x) => x.track === 'party_primary');
      expect([t?.opensOn?.value, t?.closesOn.value]).toEqual(['2026-02-23', '2026-03-23']);
    });
  });

  it('the Corporation Commission has staggered seats', async () => {
    await eachZone(() => {
      // A contest every even year (art. 15, sec. 1(B)); 2024's primary on 30 July (Laws 2024, ch.
      // 1) and its general on Tuesday 5 November.
      const commission = office(CORPORATION_COMMISSIONER, 'commission');
      const years: number[] = [];
      for (let year = 2022; year <= 2029; year += 1) {
        if (azRules.contests({ office: commission, year }).length > 0) {
          years.push(year);
        }
      }
      expect(years).toEqual([2022, 2024, 2026, 2028]);
      expect(
        azRules
          .contests({ office: commission, year: 2024 })
          .filter((c) => c.kind === 'general')
          .map((c) => c.date),
      ).toEqual(['2024-11-05']);
    });
  });

  it('precinct committee seats are on the primary ballot', async () => {
    await eachZone(() => {
      // 16-821(A): each party's precinct committeemen at the primary, 21 July 2026.
      const committeeman = office(PRECINCT_COMMITTEEMAN, 'precinct committeeman');
      const contests = azRules.contests({ office: committeeman, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-07-21', 'primary', 'democratic'],
        ['2026-07-21', 'primary', 'green'],
        ['2026-07-21', 'primary', 'libertarian'],
        ['2026-07-21', 'primary', 'no_labels'],
        ['2026-07-21', 'primary', 'republican'],
      ]);
      for (const c of contests) {
        const tracks = azRules.filingTracks({
          office: committeeman,
          contest: { date: c.date, kind: c.kind, party: c.party },
        });
        expect(tracks[0]?.track).toBe('party_primary');
      }
    });
  });

  it('retention contests have no filing track', async () => {
    await eachZone(() => {
      const supreme = office(
        { ...SUPREME_COURT_JUSTICE, derivedCycle: fixtureDerivedCycle(2024, 6) },
        'supreme',
      );
      const [retention] = azRules.contests({ office: supreme, year: 2030 });
      expect([retention?.date, retention?.kind, retention?.party]).toEqual([
        '2030-11-05',
        'retention',
        null,
      ]);
      expect(
        azRules.filingTracks({
          office: supreme,
          contest: { date: '2030-11-05', kind: 'retention', party: null },
        }),
      ).toEqual([]);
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
      const days = ['2022-02-01', '2024-01-02', '2026-01-05', '2026-03-01', '2026-12-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('AZ', part, azHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = azRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'AZ');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('run plan for a party-primary filer and for a precinct committee filer', async () => {
    await eachZone(() => {
      const generic = [
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ];
      const house = azRules.runPlan('state-house', 'party_primary', '2026-12-01');
      expect(house).not.toBeNull();
      if (house !== null) {
        assertRunPlanTemplate(house, 'AZ');
        expect(house.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(generic);
        // The petition is filed with the nomination paper (16-314(A)).
        expect(house.steps[2]?.note?.ruleCitation).toBe('A.R.S. 16-314(A)');
      }
      const committee = azRules.runPlan('party-precinct-committee', 'party_primary', '2026-12-01');
      expect(committee).not.toBeNull();
      if (committee !== null) {
        assertRunPlanTemplate(committee, 'AZ');
        expect(committee.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(generic);
        expect(committee.steps[2]?.note?.ruleCitation).toBe('A.R.S. § 16-314(A)');
      }
      // No part answers an office type the state has no template for: the generic one applies.
      expect(azRules.runPlan('party-committee', 'party_primary', '2026-12-01')).toBeNull();
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 date, computed or otherwise, is a fixture.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
