// Missouri's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (RSMo 9.010 and the federal observed days), and the Missouri cases
// through the composed module. Every expected date is written by hand from the cited sections and
// the published calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MO_COUNTIES_STATE_TEST_CASES,
  MO_FIXTURES,
  MO_PARTY_STATE_TEST_CASES,
  MO_STATEWIDE_STATUTE_CASES,
  MO_SUITE_FIXTURES,
} from '../__fixtures__/mo/index.ts';
import {
  COUNTY_CLERK,
  MIDTERM_OFFICES,
  PRESIDENTIAL_OFFICES,
  PRESIDING_COMMISSIONER,
  SHERIFF,
} from '../__fixtures__/mo/counties/offices.ts';
import { SUPREME_COURT_JUDGE } from '../__fixtures__/mo/courts/offices.ts';
import { SCOTT_COMMITTEE } from '../__fixtures__/mo/party/offices.ts';
import { SCHOOL_BOARD } from '../__fixtures__/mo/schools/offices.ts';
import { SENATOR_EVEN, SENATOR_ODD } from '../__fixtures__/mo/statewide/offices.ts';
import type { FixtureOffice as StatewideOffice } from '../__fixtures__/mo/statewide/offices.ts';
import { TUESDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { NotYetRolled, RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { fixtureDerivedCycle } from '../testing/derived-cycle.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { moRules } from './mo.ts';
import { moCountiesPart } from './mo/counties.ts';
import { moCourtsPart } from './mo/courts.ts';
import { moHolidays } from './mo/holidays.ts';
import { moMunicipalPart } from './mo/municipal.ts';
import { moPartyPart } from './mo/party.ts';
import { moSchoolsPart } from './mo/schools.ts';
import { moSpecialDistrictsPart } from './mo/special-districts.ts';
import { moStatewidePart } from './mo/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  moStatewidePart,
  moCountiesPart,
  moMunicipalPart,
  moSchoolsPart,
  moSpecialDistrictsPart,
  moCourtsPart,
  moPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Missouri's own.

/** RSMo 115.349's window: the last Tuesday in February to the last Tuesday in March. */
const WINDOW_NEVER_ROLLS =
  'RSMo 115.349: the window opens on the last Tuesday in February (February 22 to 29) and closes on the last Tuesday in March (March 25 to 31); no RSMo 9.010 or federal holiday falls on a Tuesday in either range (Lincoln’s Birthday is February 12, Washington’s Birthday the third Monday in February), and no section moves these dates.';
/** RSMo 115.329.1's petition deadline: the fifteenth Monday before the general. */
const PETITION_NEVER_ROLLS =
  'RSMo 115.329.1: the petition closes on the fifteenth Monday before a general election held November 2 to 8, a Monday from July 26 to August 1; no RSMo 9.010 or federal holiday falls in those days (Independence Day is July 3 to 5, Labor Day in September), and no section moves the date.';

function primaryAndIndependent(trackSet: string): readonly RuleDeclaration[] {
  return [
    {
      id: `mo.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_NEVER_ROLLS },
    },
    {
      id: `mo.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PETITION_NEVER_ROLLS },
    },
  ];
}

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  ...primaryAndIndependent('mo_partisan'),
  {
    id: 'mo.mo_partisan.write_in',
    trackSet: 'mo_partisan',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited:
        'The Secretary of State’s Write-In Candidate Information sheet for the November 8, 2022 general election, no longer published on sos.mo.gov; it replaces the 2022 statute case when a copy is read from the Secretary of State’s own host.',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'RSMo 115.453(4): the second Friday before a general on November 2 to 8 is October 22 to 28; Columbus Day is the second Monday of October and Veterans Day November 11, so no holiday falls there',
      },
      reason:
        'The Secretary of State publishes the write-in sheet of the current election only, so its 2024 and 2026 sheets are the published years in reach; the 2022 statute case is worked by hand from RSMo 115.453(4).',
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  ...primaryAndIndependent('mo_county_partisan'),
  {
    id: 'mo.mo_county_nonpartisan.nonpartisan',
    trackSet: 'mo_county_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2023, 2024, 2025, 2026, 2027],
      rollCase: {
        year: 2030,
        field: 'closesOn',
        unrolled: '2030-01-01',
        expected: '2030-01-02',
      },
      reason:
        'RSMo 115.127.5 closes filing on the fourteenth Tuesday before the April election (2021 text) and the thirteenth (2026 text), moving it to the next day that is not a holiday; the published calendars of 2022 to 2027 all close on a Tuesday, and the first holiday on the thirteenth Tuesday is New Year’s Day 2030',
    },
  },
];

/**
 * RSMo 115.127.5's closing Tuesday before the April election moves only past a holiday, and only
 * under the 2026 text. The calendars of 2022 to 2027 close on a Tuesday each year. In 2030 the
 * election is Tuesday 2 April (Monday 1 April is the first Monday), so the thirteenth Tuesday before
 * it is 1 January 2030, New Year's Day, and the closing day is Wednesday 2 January 2030.
 */
const APRIL_ROLL_CASE = {
  year: 2030,
  field: 'closesOn',
  unrolled: '2030-01-01',
  expected: '2030-01-02',
} as const;
const APRIL_SEARCHED = [2022, 2023, 2024, 2025, 2026, 2027] as const;

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_muni_nonpartisan.nonpartisan',
    trackSet: 'mo_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: TUESDAY },
        { field: 'closesOn', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: APRIL_SEARCHED,
      rollCase: APRIL_ROLL_CASE,
      reason:
        'The election is the first Tuesday after the first Monday in April (April 2 to 8). From 28 August 2026 filing opens on the sixteenth Tuesday before (December 11 to 17, no holiday) and closes on the thirteenth (January 1 to 7), which moves to the next day that is not a state or federal holiday; before, the seventeenth and fourteenth Tuesdays (December 4 to 10 and December 25 to 31) moved for nothing, and no searched year met Christmas. The calendars of 2022 to 2027 show no move. The election of April 2, 2030 puts the thirteenth Tuesday on January 1, 2030, New Year’s Day, so filing closes on Wednesday, January 2, 2030.',
    },
  },
];

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_school_declaration.nonpartisan',
    trackSet: 'mo_school_declaration',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: APRIL_SEARCHED,
      rollCase: APRIL_ROLL_CASE,
      reason:
        'The window closes on a Tuesday: the fourteenth before the April election under the 2021 text (December 25 to 31; Christmas on a Tuesday falls in no year that text governs) and the thirteenth under the 2026 text (January 1 to 7), which moves a closing day on a holiday to the next day that is not one. No calendar of 2022 to 2027 shows a move; the first is New Year’s Day, Tuesday 1 January 2030, before the election of Tuesday 2 April 2030',
    },
  },
];

const DISTRICT_ROLL: NotYetRolled = {
  published: false,
  fields: [{ field: 'closesOn', weekday: TUESDAY }],
  direction: 'next_business_day',
  searchedYears: APRIL_SEARCHED,
  rollCase: APRIL_ROLL_CASE,
  reason:
    '115.127.5 closes filing on the fourteenth Tuesday before the April election (2021 text) and the thirteenth (2026 text), moving it to the next day that is not a holiday; the published calendars of 2022 to 2027 all close on a Tuesday, and the first holiday on the thirteenth Tuesday is New Year’s Day 2030',
};

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  'mo_district_nonpartisan',
  'mo_district_hospital',
  'mo_district_ambulance',
].map((trackSet): RuleDeclaration => ({
  id: `mo.${trackSet}.nonpartisan`,
  trackSet,
  track: 'nonpartisan',
  rolled: DISTRICT_ROLL,
}));

const COURTS_RULES: readonly RuleDeclaration[] = primaryAndIndependent('mo_court_partisan');

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_party_committee.party_primary',
    trackSet: 'mo_party_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_NEVER_ROLLS },
  },
];

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
  ...PARTY_RULES,
];

/** The statewide offices, all nominated at a party's primary (RSMo 115.349) or won as independents. */
const STATEWIDE_PARTISAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

const SUITE: StateSuiteInput = {
  state: 'MO',
  rules: moRules,
  fixtures: MO_SUITE_FIXTURES,
  declaredRules,
  // The Secretary of State's host, the Revisor of Statutes, and the county clerks whose dated
  // notices the party family's fixtures cite.
  officialHosts: [
    'sos.mo.gov',
    'revisor.mo.gov',
    'carrollcountymo.gov',
    'scottcountymo.com',
    'www.stlouis-mo.gov',
  ],
  partisanOfficeTypes: [
    ...new Set([
      ...STATEWIDE_PARTISAN_TYPES,
      ...[...MIDTERM_OFFICES, ...PRESIDENTIAL_OFFICES].map((o) => o.officeTypeId),
      'trial-judge',
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

function stateOffice(fields: StatewideOffice): OfficeRef {
  return {
    state: 'MO',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...fields,
  };
}

const commissioner = fixtureOffice('MO', PRESIDING_COMMISSIONER, 'presiding commissioner');
const clerk = fixtureOffice('MO', COUNTY_CLERK, 'county clerk');
const sheriff = fixtureOffice('MO', SHERIFF, 'sheriff');
const schoolBoard = fixtureOffice('MO', SCHOOL_BOARD, 'school board');
const committee = fixtureOffice('MO', SCOTT_COMMITTEE, 'scott committee');

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'republican' };
const APRIL_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = moRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contestRows(office: OfficeRef, year: number): string[] {
  return moRules.contests({ office, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('MO', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: moRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('MO', contest.office, contest.id);
      for (const found of moRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: moRules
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

describe('Missouri composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(moRules.state).toBe('MO');
    expect(moRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(moRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(moRules.holidays(2026)).toEqual(moHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 8, counties 10 (6 general/primary + 4 April 2024–2027), municipal 6 (2022 to
      // 2027 April), schools 6, special districts 6, courts 3, party 3; and the statewide family's
      // 2022 write-in statute case.
      expect(MO_FIXTURES).toHaveLength(42);
      expect(MO_STATEWIDE_STATUTE_CASES).toHaveLength(1);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date moved over a Missouri holiday.
      expect(MO_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(MO_PARTY_STATE_TEST_CASES).toEqual([]);
      // Every declaration holds on Missouri's own list: the never-roll walks, and the April
      // window's roll case, New Year's Day 2030, which RSMo 9.010 names too.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The 2022 April calendar's walk reads 2021, the first year the list serves: RSMo 9.010's
      // 1986 text (Truman Day, Saturday 8 May, not moved; Independence Day, a Sunday, on Monday
      // 5 July; Christmas, a Saturday, not moved) with the federal observed days beside it
      // (Juneteenth on Friday 18 June, Christmas on Friday 24 December, New Year's Day 2022 on
      // Friday 31 December).
      expect(moHolidays(2021).holidays.map((h) => h.date)).toEqual([
        '2021-01-01',
        '2021-01-18',
        '2021-02-12',
        '2021-02-15',
        '2021-05-08',
        '2021-05-31',
        '2021-06-18',
        '2021-07-05',
        '2021-09-06',
        '2021-10-11',
        '2021-11-11',
        '2021-11-25',
        '2021-12-24',
        '2021-12-25',
        '2021-12-31',
      ]);
      expect(() => moHolidays(2020)).toThrow(RangeError);
      // The roll case worked by hand on the composed module: the 2030 April election closes filing
      // on Wednesday 2 January 2030.
      const [declaration] = moRules
        .filingTracks({
          office: schoolBoard,
          contest: { date: '2030-04-02', kind: 'general', party: null },
        })
        .filter((t) => t.track === 'nonpartisan');
      expect(declaration?.closesOn.value).toBe('2030-01-02');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(60);
    });
  });

  it('the 2026 primary filing window', async () => {
    await eachZone(() => {
      // RSMo 115.349: 8:00 a.m. on the last Tuesday in February (24 February 2026) to 5:00 p.m. on
      // the last Tuesday in March (31 March 2026), as the 2026 calendar prints.
      const track = only(commissioner, PRIMARY_2026, 'party_primary');
      expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
        '2026-02-24',
        '2026-03-31',
        '17:00',
      ]);
    });
  });

  it('the April window counts Tuesdays', async () => {
    await eachZone(() => {
      // The 2026 April election is Tuesday 7 April: the 2021 text of RSMo 115.127.5 opens filing on
      // the seventeenth Tuesday before it, 9 December 2025, and closes it at 5:00 p.m. on the
      // fourteenth, 30 December 2025, as the 2026 calendar prints.
      const track = only(schoolBoard, APRIL_2026, 'nonpartisan');
      expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
        '2025-12-09',
        '2025-12-30',
        '17:00',
      ]);
      // The 2027 election, Tuesday 6 April, falls under the 2026 text: the sixteenth Tuesday before
      // it, 15 December 2026, to the thirteenth, 5 January 2027.
      const later = only(
        schoolBoard,
        { date: '2027-04-06', kind: 'general', party: null },
        'nonpartisan',
      );
      expect([later.opensOn?.value, later.closesOn.value]).toEqual(['2026-12-15', '2027-01-05']);
      for (const d of ['2025-12-09', '2025-12-30', '2026-12-15', '2027-01-05']) {
        expect(weekdayOf(d), d).toBe(TUESDAY);
      }
    });
  });

  it('the last Tuesday in February of a leap year', async () => {
    await eachZone(() => {
      // A rule test of the statute's words, not a fixture: the 2028 primary is 8 August 2028 (the
      // first Monday in August is 7 August; RSMo 115.121.2), and the last Tuesday in February 2028
      // is 29 February, the last Tuesday in March 28 March.
      const contests = moRules.contests({ office: sheriff, year: 2028 });
      expect(contests.map((c) => c.date)).toContain('2028-08-08');
      const track = only(
        sheriff,
        { date: '2028-08-08', kind: 'primary', party: 'democratic' },
        'party_primary',
      );
      expect([track.opensOn?.value, track.closesOn.value]).toEqual(['2028-02-29', '2028-03-28']);
    });
  });

  it('the fee has a petition alternative', async () => {
    await eachZone(() => {
      // RSMo 115.357.1(2): one hundred dollars for a county office, or a petition in lieu of the
      // fee signed by one percent of the votes cast for the office at its last election (115.357.3).
      const track = only(clerk, PRIMARY_2026, 'party_primary');
      expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(track.alternatives.map((a) => a.kind)).toEqual(['petition_in_lieu_of_fee']);
      expect(track.alternatives[0]?.signatures.citation.citation).toBe('RSMo 115.357.3');
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // Mo. Const. art. III, sec. 11: the even-numbered districts in 2022 and 2026, the odd in 2024
      // and 2028; each contest year has the established parties' primaries and the general.
      const partisan = (primary: string, general: string) => [
        `${primary} primary republican`,
        `${primary} primary democratic`,
        `${primary} primary libertarian`,
        `${general} general null`,
      ];
      expect(contestRows(stateOffice(SENATOR_EVEN), 2026)).toEqual(
        partisan('2026-08-04', '2026-11-03'),
      );
      expect(contestRows(stateOffice(SENATOR_EVEN), 2024)).toEqual([]);
      expect(contestRows(stateOffice(SENATOR_ODD), 2024)).toEqual(
        partisan('2024-08-06', '2024-11-05'),
      );
      expect(contestRows(stateOffice(SENATOR_ODD), 2026)).toEqual([]);
    });
  });

  it('retention judges have no filing track', async () => {
    await eachZone(() => {
      // A Supreme Court judge stands for retention at a general election (art. V, sec. 25(c)(1)),
      // here on a result-derived cycle that reaches 2026; no paper is filed for it.
      const judge = fixtureOffice(
        'MO',
        { ...SUPREME_COURT_JUDGE, derivedCycle: fixtureDerivedCycle(2026, 12) },
        'supreme court',
      );
      expect(contestRows(judge, 2026)).toEqual(['2026-11-03 retention null']);
      expect(
        moRules.filingTracks({
          office: judge,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('committee seats at the August primary', async () => {
    await eachZone(() => {
      // Scott County's committeemen and committeewomen on the primary of 4 August 2026 (RSMo
      // 115.609), one contest whose party PIPE-expand step 8 sets from the office.
      expect(contestRows(committee, 2026)).toEqual(['2026-08-04 primary null']);
      const track = only(
        committee,
        { date: '2026-08-04', kind: 'primary', party: 'democratic' },
        'party_primary',
      );
      expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
        '2026-02-24',
        '2026-03-31',
        '17:00',
      ]);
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
      // One date inside each version the parts hold: before and after RSMo 115.127.5's 2026 text.
      const days = ['2022-03-01', '2024-01-15', '2025-12-09', '2026-01-15', '2026-09-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('MO', part, moHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = moRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'MO');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(60);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = moRules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (plan === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    assertRunPlanTemplate(plan, 'MO');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'RSMo 115.357.1(2)',
    );
    // A state senator's plan carries the statement of organization (RSMo 130.021.5).
    const senator = moRules.runPlan('state-senate', 'party_primary', '2026-01-15');
    if (senator === null) {
      throw new Error('no party-primary run plan for a state senator');
    }
    assertRunPlanTemplate(senator, 'MO');
    expect(senator.steps.map((s) => s.id)).toContain('register_committee');
  });

  it('run plan for an April filer', () => {
    const plan = moRules.runPlan('school-board', 'nonpartisan', '2025-12-09');
    if (plan === null) {
      throw new Error('no nonpartisan run plan for a school board');
    }
    assertRunPlanTemplate(plan, 'MO');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps[0]?.note?.ruleCitation).toBe('RSMo 162.291');
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: Missouri's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-14');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
