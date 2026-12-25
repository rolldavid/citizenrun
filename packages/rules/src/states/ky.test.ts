// Kentucky's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (KRS 2.110, 2.190 and 18A.190, with KRS 446.030 moving a last day), and
// the Kentucky cases through the composed module. Every expected date is written by hand from the
// cited sections and the published calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KY_COUNTIES_STATE_TEST_CASES,
  KY_FIXTURES,
  KY_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/ky/index.ts';
import {
  PARTISAN_FIXTURE_OFFICES,
  WARREN_COUNTY_CLERK,
} from '../__fixtures__/ky/counties/offices.ts';
import { DISTRICT_FIRST } from '../__fixtures__/ky/courts/offices.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/ky/municipal/offices.ts';
import { COUNTY_EXECUTIVE_COMMITTEE_MEMBER } from '../__fixtures__/ky/party/offices.ts';
import { INDEPENDENT_MEMBER } from '../__fixtures__/ky/schools/offices.ts';
import {
  ATTORNEY_GENERAL,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  US_REPRESENTATIVE,
} from '../__fixtures__/ky/statewide/offices.ts';
import { TUESDAY, WEDNESDAY } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { kyRules } from './ky.ts';
import { KY_COUNTY_PARTISAN, kyCountiesPart } from './ky/counties.ts';
import { KY_COURT_JUDICIAL, kyCourtsPart } from './ky/courts.ts';
import { kyHolidays } from './ky/holidays.ts';
import {
  KY_MUNI_NONPARTISAN,
  KY_MUNI_NONPARTISAN_NO_PRIMARY,
  KY_MUNI_PARTISAN,
  kyMunicipalPart,
} from './ky/municipal.ts';
import { KY_PARTY_COUNTY_EXECUTIVE, KY_PARTY_NO_FILING, kyPartyPart } from './ky/party.ts';
import { KY_SCHOOL_BOARD, kySchoolsPart } from './ky/schools.ts';
import { KY_DISTRICT_SWCD, kySpecialDistrictsPart } from './ky/special-districts.ts';
import {
  KY_PARTISAN,
  KY_PENSION_BOARD,
  KY_PENSION_TRUSTEE,
  kyStatewidePart,
} from './ky/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  kyStatewidePart,
  kyCountiesPart,
  kyMunicipalPart,
  kySchoolsPart,
  kySpecialDistrictsPart,
  kyCourtsPart,
  kyPartyPart,
] as const;

/**
 * The union of the families' declarations, in the family order, each as its family test has it,
 * except the conservation supervisors' June petition: on the federal list its family declares it
 * never rolls, but the state's own list holds 3 June (KRS 2.110(1)), so here it is not yet rolled.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_partisan.party_primary',
    trackSet: KY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'KRS 118.165(2) fixes the first Wednesday after the first Monday in November and the first Friday following the first Monday in January; no holiday the list names falls on 3 to 9 November or on 5 to 11 January.',
    },
  },
  {
    id: 'ky.ky_partisan.independent.statement',
    trackSet: KY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'ky-2023-governor-independent',
      field: 'closesOn',
      unrolled: '2023-04-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ky.ky_partisan.independent.petition',
    trackSet: KY_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [{ field: 'petitionDue', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2023, 2024, 2026, 2027],
      rollCase: {
        year: 2031,
        field: 'petitionDue',
        unrolled: '2031-06-03',
        expected: '2031-06-04',
      },
      reason:
        'KRS 118.365(5) fixes the first Tuesday after the first Monday in June, which falls on 3 June (KRS 2.110(1)) when 2 June is a Monday; no published calendar from 2023 to 2027 had that, and 2031 is the first contest year of these offices that does.',
    },
  },
  {
    id: 'ky.ky_county_partisan.party_primary',
    trackSet: KY_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'KRS 118.165 closes the window on the first Friday after the first Monday in January (January 5 to 11), and 2022 Ky. Acts ch. 1 on Tuesday January 25, 2022: always weekdays, no holiday of the state list falls on those days, and no section moves them.',
    },
  },
  {
    id: 'ky.ky_county_partisan.independent',
    trackSet: KY_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: WEDNESDAY },
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // KRS 118.367(1): April 1, 2034 is a Saturday, the office is closed, and the statement may
      // be filed on the next business day, Monday April 3, 2034.
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-04-01', expected: '2034-04-03' },
      reason:
        'The statement of candidacy is due April 1, moved to the next business day when the office is closed (KRS 118.367(1)); April 1 fell on a Friday, a Monday and a Wednesday in the three published years, so no published calendar shows the move.',
    },
  },
  {
    id: 'ky.ky_muni_partisan.party_primary',
    trackSet: KY_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Papers close on the first Friday following the first Monday in January (KRS 83A.045(1)(a)), always January 5 to 11, when no holiday of the state list falls; the one-year date of the 2022 calendar, January 25, 2022, was a Tuesday',
    },
  },
  {
    id: 'ky.ky_muni_partisan.independent',
    trackSet: KY_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        "An independent's papers close on the first Tuesday after the first Monday in June (KRS 83A.045(1)(b)), June 2 to 8; it falls on 3 June, Confederate Memorial Day (KRS 2.110(1)), when 2 June is a Monday, and KRS 446.030(1)(a) carries it to the next day. The 2022, 2024 and 2026 calendars show no move (June 7, 4 and 2), and 2036 is the first even year that has it.",
    },
  },
  {
    id: 'ky.ky_muni_nonpartisan.nonpartisan',
    trackSet: KY_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Nonpartisan papers close on the first Friday following the first Monday in January (KRS 83A.045(2)(a)), always January 5 to 11, when no holiday of the state list falls; the one-year date of the 2022 calendar, January 25, 2022, was a Tuesday',
    },
  },
  {
    id: 'ky.ky_muni_nonpartisan_no_primary.nonpartisan',
    trackSet: KY_MUNI_NONPARTISAN_NO_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        'Nonpartisan cities that waive the primary close on the first Tuesday after the first Monday in June (KRS 83A.045(2)(b)), June 2 to 8; it falls on 3 June, Confederate Memorial Day (KRS 2.110(1)), when 2 June is a Monday, and KRS 446.030(1)(a) carries it to the next day. The 2022, 2024 and 2026 calendars show no move (June 7, 4 and 2), and 2036 is the first even year that has it.',
    },
  },
  {
    id: 'ky.ky_school_board.nonpartisan',
    trackSet: KY_SCHOOL_BOARD,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // The first Monday in June 2036 is June 2, so the deadline is Tuesday June 3, a KRS 2.110(1)
      // holiday; KRS 446.030(1)(a) runs it to the end of the next day that is not one: June 4.
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        'The petition deadline is the first Tuesday after the first Monday in June (June 2 to 8); the third of June is the one KRS 2.110 holiday it can meet, first in 2036, and the 2022, 2024 and 2026 calendars show it unmoved.',
    },
  },
  {
    id: 'ky.ky_school_board.write_in',
    trackSet: KY_SCHOOL_BOARD,
    track: 'write_in',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // September 1, 2048 is a Tuesday: the Friday after is September 4 and the Monday after that
      // is September 7, Labor Day; the next business day is Tuesday September 8.
      rollCase: { year: 2048, field: 'closesOn', unrolled: '2048-09-07', expected: '2048-09-08' },
      reason:
        'The fourth Friday in October and the fourth Monday in August meet no holiday; the presidential-year Monday after the Friday after the first Tuesday in September is Labor Day when September 1 is a Tuesday, first in 2048, and the 2022, 2024 and 2026 calendars show no roll.',
    },
  },
  {
    id: `ky.${KY_DISTRICT_SWCD}.nonpartisan`,
    trackSet: KY_DISTRICT_SWCD,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // The first Monday in June 2036 is June 2, so the petition is due Tuesday June 3, a KRS
      // 2.110(1) holiday; KRS 446.030(1)(a) carries it to Wednesday June 4.
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        'The petition of the supervisors is due the first Tuesday after the first Monday in June (KRS 118.365(2)), June 2 to 8; it meets 3 June (KRS 2.110(1)) when 2 June is a Monday, first in an even year in 2036, and the 2022, 2024 and 2026 calendars show June 7, 4 and 2, unmoved.',
    },
  },
  {
    id: 'ky.ky_court_judicial.nonpartisan',
    trackSet: KY_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'KRS 118A.060(2) fixes a Friday from January 5 to 11; no holiday of KRS 2.110 falls in that range, and 2022 Ky. Acts ch. 1 set Tuesday January 25, 2022.',
    },
  },
];

const SUITE: StateSuiteInput = {
  state: 'KY',
  rules: kyRules,
  fixtures: KY_FIXTURES,
  declaredRules,
  // The State Board of Elections and the Legislative Research Commission.
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    ...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId)),
    'mayor',
    'city-council',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const attorneyGeneral = fixtureOffice('KY', ATTORNEY_GENERAL, 'attorney general');
const lieutenantGovernor = fixtureOffice('KY', LIEUTENANT_GOVERNOR, 'lieutenant governor');
const representative = fixtureOffice('KY', REPRESENTATIVE, 'state representative');
const usRepresentative = fixtureOffice('KY', US_REPRESENTATIVE, 'U.S. representative');
const countyClerk = fixtureOffice('KY', WARREN_COUNTY_CLERK, 'county clerk');
const nonpartisanCouncil = fixtureOffice(
  'KY',
  MUNICIPAL_OFFICES.nonpartisanCouncil,
  'nonpartisan council',
);
const districtJudge = fixtureOffice('KY', DISTRICT_FIRST, 'district judge');
const schoolBoard = fixtureOffice('KY', INDEPENDENT_MEMBER, 'school board');
const committee = fixtureOffice('KY', COUNTY_EXECUTIVE_COMMITTEE_MEMBER, 'committee member');

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function contestRows(office: OfficeRef, year: number) {
  return kyRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = kyRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('KY', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        tracks: kyRules.filingTracks({ office, contest: fixtureCase.contest }),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('KY', contest.office, contest.id);
      for (const found of kyRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          tracks: kyRules.filingTracks({
            office,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

function steps(officeTypeId: string, track: TrackKind | null, on: string) {
  const plan = kyRules.runPlan(officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`no run plan for ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, 'KY');
  return plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds]);
}

const GENERIC_STEPS = [
  ['check_eligibility', 'always', null, []],
  ['choose_ballot_line', 'partisan', null, []],
  ['collect_signatures', 'signatures', 'petition_due', ['petition']],
  ['prepare_declaration', 'always', 'closes_on', ['declaration']],
  ['pay_filing_fee', 'fee', 'closes_on', []],
  ['file_paperwork', 'always', 'closes_on', []],
  ['confirm_on_ballot', 'always', null, []],
];

/** The generic steps with the petition filed with the declaration, so anchored to the close. */
const PETITION_AT_CLOSE = GENERIC_STEPS.map((step) =>
  step[0] === 'collect_signatures'
    ? ['collect_signatures', 'signatures', 'closes_on', ['petition']]
    : step,
);

describe('Kentucky composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(kyRules.state).toBe('KY');
    expect(kyRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(kyRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(kyRules.holidays(2026)).toEqual(kyHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 4, counties 3, municipal 3, schools 3, special districts 3, courts 3, party 0.
      expect(KY_FIXTURES).toHaveLength(19);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date of the fixtures moved over a
      // Kentucky holiday the federal list lacks. The one moved date, the 2023 independent
      // statement, moved over a Saturday.
      expect([...KY_COUNTIES_STATE_TEST_CASES, ...KY_SPECIAL_DISTRICTS_STATE_TEST_CASES]).toEqual(
        [],
      );
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // 3 June is Confederate Memorial Day (KRS 2.110(1)), a day the federal list lacks; the
      // list is served from 2021, the year before the earliest fixture contest year, 2022.
      expect(kyHolidays(2036).holidays.map((h) => h.date)).toContain('2036-06-03');
      expect(() => kyHolidays(2020)).toThrow(RangeError);
    });
  });

  it('the June petition of the conservation supervisors moves past 3 June', async () => {
    await eachZone(() => {
      // 2036: the first Monday in June is June 2, so the petition is due Tuesday June 3, a KRS
      // 2.110(1) holiday; KRS 446.030(1)(a) carries it to Wednesday June 4.
      const supervisors: OfficeRef = {
        state: 'KY',
        templateKey: 'conservation-district-supervisors',
        officeTypeId: 'soil-water-conservation-board',
        jurisdictionKind: 'special_district',
        countyGeoid: null,
        partisan: null,
        schedule: KY_DISTRICT_SWCD,
        trackSet: KY_DISTRICT_SWCD,
        staggerGroup: null,
        termYears: 4,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const track = only(
        supervisors,
        { date: '2036-11-04', kind: 'general', party: null },
        'nonpartisan',
      );
      expect(track.closesOn.value).toBe('2036-06-04');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(40);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      let hours = 0;
      for (const { id, tracks } of everyTrack()) {
        for (const track of tracks) {
          if (track.closesTime === null) {
            continue;
          }
          // "4 p.m." in the statute or "4:00 PM" in the calendar.
          expect(track.closesTime.citation.quote, id).toMatch(/4 p\.m\.|4:00 PM/i);
          expect(track.closesTime.value, id).toBe('16:00');
          hours += 1;
        }
      }
      expect(hours).toBeGreaterThan(0);
    });
  });

  it('holidays carry citations', () => {
    for (const year of [2021, 2026, 2036]) {
      for (const holiday of kyHolidays(year).holidays) {
        expect(holiday.citation.citation, holiday.name).not.toBe('');
        expect(holiday.citation.quote, holiday.name).not.toBe('');
      }
    }
  });

  it('the primary filing window', async () => {
    await eachZone(() => {
      // The 2026 calendar: filing from Wednesday 5 November 2025 to 4:00 PM Friday 9 January 2026,
      // for a county office and for a state representative alike.
      for (const office of [countyClerk, representative]) {
        const party = only(office, PRIMARY_2026, 'party_primary');
        expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
          '2025-11-05',
          '2026-01-09',
          '16:00',
        ]);
      }
    });
  });

  it('a congressional independent closes with the petition', async () => {
    await eachZone(() => {
      // The 2026 calendar: the June petition deadline, Tuesday 2 June 2026 at 4:00 PM.
      const independent = only(usRepresentative, GENERAL_2026, 'independent');
      expect([independent.closesOn.value, independent.closesTime?.value]).toEqual([
        '2026-06-02',
        '16:00',
      ]);
    });
  });

  it('statewide offices in odd years', async () => {
    await eachZone(() => {
      // The 2027 calendar: each party's primary on 18 May and the general on 2 November.
      expect(contestRows(attorneyGeneral, 2027)).toEqual([
        ['2027-05-18', 'primary', 'democratic', false],
        ['2027-05-18', 'primary', 'republican', false],
        ['2027-11-02', 'general', null, false],
      ]);
      expect(contestRows(attorneyGeneral, 2026)).toEqual([]);
      // The Lieutenant Governor runs on the Governor's slate: the general only, with no track.
      expect(contestRows(lieutenantGovernor, 2027)).toEqual([
        ['2027-11-02', 'general', null, false],
      ]);
      expect(
        kyRules.filingTracks({
          office: lieutenantGovernor,
          contest: { date: '2027-11-02', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('county offices on their cycle', async () => {
    await eachZone(() => {
      expect(contestRows(countyClerk, 2026)).toEqual([
        ['2026-05-19', 'primary', 'democratic', false],
        ['2026-05-19', 'primary', 'republican', false],
        ['2026-11-03', 'general', null, false],
      ]);
      expect(contestRows(countyClerk, 2027)).toEqual([]);
    });
  });

  it('a nonpartisan city primary is not a contest', async () => {
    await eachZone(() => {
      // KRS 83A.170(6) holds the nonpartisan primary only when enough candidates file.
      expect(contestRows(nonpartisanCouncil, 2026)).toEqual([
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('judges run without party', async () => {
    await eachZone(() => {
      // The 2026 calendar: the primary on 19 May and the general on 3 November, both nonpartisan.
      expect(contestRows(districtJudge, 2026)).toEqual([
        ['2026-05-19', 'primary', null, false],
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('school board candidates file by their own deadline', async () => {
    await eachZone(() => {
      // The 2026 calendar: petitions by 4:00 PM on Tuesday 2 June 2026.
      const nonpartisan = only(schoolBoard, GENERAL_2026, 'nonpartisan');
      expect([nonpartisan.closesOn.value, nonpartisan.closesTime?.value]).toEqual([
        '2026-06-02',
        '16:00',
      ]);
    });
  });

  it('pension trustees have no contest', () => {
    const trustees: OfficeRef = {
      state: 'KY',
      templateKey: 'krs-elected-trustees',
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      countyGeoid: null,
      partisan: false,
      schedule: KY_PENSION_BOARD,
      trackSet: KY_PENSION_TRUSTEE,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(kyRules.contests({ office: trustees, year: 2026 })).toEqual([]);
    expect(kyRules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
  });

  it('county executive committees have no contest and no filing', () => {
    expect(committee.schedule).toBe(KY_PARTY_COUNTY_EXECUTIVE);
    expect(committee.trackSet).toBe(KY_PARTY_NO_FILING);
    for (const year of [2021, 2026, 2027, 2028, 2100]) {
      expect(kyRules.contests({ office: committee, year })).toEqual([]);
    }
    expect(kyRules.filingTracks({ office: committee, contest: PRIMARY_2026 })).toEqual([]);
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
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('KY', part, kyHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2023-11-10', '2025-12-01', '2026-06-01', '2027-11-10']) {
            for (const kind of tracks) {
              const template = kyRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'KY');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
    });
  });

  it('run plan for a party-primary filer', () => {
    expect(steps('county-clerk', 'party_primary', '2026-01-15')).toEqual(GENERIC_STEPS);
  });

  it('run plan for an independent filer', () => {
    expect(steps('county-clerk', 'independent', '2026-01-15')).toEqual(GENERIC_STEPS);
  });

  it('run plan for a school board filer', () => {
    // The nomination petition is the filing (KRS 118.365(2)): the petition step is anchored to
    // the close.
    expect(steps('school-board', 'nonpartisan', '2027-11-03')).toEqual(PETITION_AT_CLOSE);
  });

  it('run plan for a judicial filer', () => {
    // The petition is sworn by the candidate and two voters and filed with it (KRS 118A.060(2)).
    expect(steps('trial-judge', 'nonpartisan', '2025-12-01')).toEqual(PETITION_AT_CLOSE);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 calendar of Kentucky's is published, so no 2028 date is a fixture.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture.cases), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
      expect(JSON.stringify(fixture.contests), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
