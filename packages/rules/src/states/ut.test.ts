// Utah's composed module (D-950, D-951): every family's fixtures through the shared checker with the
// state's own holidays (Utah Code 63G-1-301), the cases the families left to the state test among
// them, and the Utah cases through the composed module. Every expected date is written
// by hand from the cited sections and the Lieutenant Governor's and the Salt Lake County Clerk's
// published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { UT_COUNTIES_DECLARED_RULES } from '../__fixtures__/ut/counties/declarations.ts';
import { UT_COUNTIES_STATE_TEST_CASES } from '../__fixtures__/ut/counties/index.ts';
import { UT_COURTS_FIXTURES } from '../__fixtures__/ut/courts/index.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUSTICE } from '../__fixtures__/ut/courts/offices.ts';
import {
  UT_FIXTURES,
  UT_MUNICIPAL_STATE_TEST_FIXTURES,
  UT_SCHOOLS_STATE_TEST_FIXTURES,
} from '../__fixtures__/ut/index.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/ut/municipal/offices.ts';
import { UT_SCHOOLS_STATE_TEST_DECLARATIONS } from '../__fixtures__/ut/schools/index.ts';
import { LOCAL_BOARD, STATE_BOARD_DISTRICT_1 } from '../__fixtures__/ut/schools/offices.ts';
import {
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
} from '../__fixtures__/ut/statewide/offices.ts';
import {
  checkMatchesCalendar,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { utRules } from './ut.ts';
import { utCountiesPart } from './ut/counties.ts';
import { UT_COURT_RETENTION, utCourtsPart } from './ut/courts.ts';
import { utHolidays } from './ut/holidays.ts';
import { WRITE_IN_2025, WRITE_IN_2025_FROM, utMunicipalPart } from './ut/municipal.ts';
import { utPartyPart } from './ut/party.ts';
import { utSchoolsPart } from './ut/schools.ts';
import { utSpecialDistrictsPart } from './ut/special-districts.ts';
import { utStatewidePart } from './ut/statewide.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  utStatewidePart,
  utCountiesPart,
  utMunicipalPart,
  utSchoolsPart,
  utSpecialDistrictsPart,
  utCourtsPart,
  utPartyPart,
] as const;

const BUSINESS_DAY_WRITE_IN = {
  citation: 'Utah Code 20A-9-601(1)(a)',
  sourceUrl: 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S601_2025050720250507.html',
  quote:
    'with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  validFrom: '2025-05-07',
  validTo: null,
};

const PERIOD_NOW_STATUTE = {
  citation: 'Utah Code 20A-9-201.5(1)',
  sourceUrl: 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S201.5_2026050620260506.html',
  quote:
    'the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election: (a) begins at 8 a.m. on the first business day in January of an even-numbered year; and (b) ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
  validFrom: '2026-05-06',
  validTo: null,
};

const BUSINESS_DAY_REASON =
  'The write-in deadline is the last business day at least 65 calendar days before the regular general election, so it is a business day by definition';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: 1 January 2026 was New Year's Day; 15 June 2024 a Saturday before the Monday
  // Juneteenth holiday; 1 September 2024 a Sunday before Labor Day (20A-9-201.5(1)(a),
  // 20A-9-502(5)(a), 20A-9-601(1)(a), 20A-1-104).
  {
    id: 'ut.ut_qpp.party_primary',
    trackSet: 'ut_qpp',
    track: 'party_primary',
    rolled: {
      caseId: 'ut-2026-primary-house-declaration',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_qpp.independent',
    trackSet: 'ut_qpp',
    track: 'independent',
    rolled: {
      caseId: 'ut-2024-general-house-unaffiliated',
      field: 'closesOn',
      unrolled: '2024-06-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_qpp.write_in',
    trackSet: 'ut_qpp',
    track: 'write_in',
    rolled: {
      caseId: 'ut-2024-general-house-write-in',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  // Counties.
  ...UT_COUNTIES_DECLARED_RULES,
  // Municipal: June 1, 2025 a Sunday (20A-9-203(3)(d)(i)(B)); 65 days before the Tuesday general
  // is always a Sunday, and from 7 May 2025 the deadline is the last business day before it.
  {
    id: 'ut.ut_muni_nonpartisan.nonpartisan',
    trackSet: 'ut_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'ut-2025-muni-declaration-town-council',
      field: 'opensOn',
      unrolled: '2025-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_muni_nonpartisan.write_in',
    trackSet: 'ut_muni_nonpartisan',
    track: 'write_in',
    rolled: {
      caseId: 'ut-2025-muni-write-in-town-council',
      field: 'closesOn',
      unrolled: '2025-08-31',
      direction: 'previous_business_day',
    },
    years: {
      newRegime: true,
      since: WRITE_IN_2025_FROM,
      statute: WRITE_IN_2025,
      fields: ['closesOn'],
      reason:
        'Utah Code 20A-9-601(1)(a) as amended in 2025 first applies to the 2025 municipal general election; its only published year is 2025, and the next municipal general is in 2027',
    },
  },
  // Schools: the State Board's January period (New Year's Day 2026), its write-in day, and the
  // local boards' period and write-in day under the texts in force from 2026 and 2025.
  {
    id: 'ut.ut_school_state_board.party_primary',
    trackSet: 'ut_school_state_board',
    track: 'party_primary',
    rolled: {
      caseId: 'ut-2026-regular-stateBoardDistrict1-democratic',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_school_state_board.write_in',
    trackSet: 'ut_school_state_board',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: BUSINESS_DAY_REASON },
    years: {
      newRegime: true,
      since: '2025-05-07',
      statute: BUSINESS_DAY_WRITE_IN,
      fields: ['closesOn'],
      reason:
        'The 65-day write-in rule counted back to a business day took effect in 2025; 2026 is its only published year',
    },
  },
  ...UT_SCHOOLS_STATE_TEST_DECLARATIONS,
  {
    id: 'ut.ut_school_nonpartisan.nonpartisan',
    trackSet: 'ut_school_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'ut-2026-calendar-localBoard-declaration',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
    years: {
      newRegime: true,
      since: '2026-05-06',
      statute: PERIOD_NOW_STATUTE,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The declaration period of the first to the fifth business day in January took effect on 6 May 2026; 2026 is its only published year',
    },
  },
  {
    id: 'ut.ut_school_nonpartisan.write_in',
    trackSet: 'ut_school_nonpartisan',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: BUSINESS_DAY_REASON },
    years: {
      newRegime: true,
      since: '2025-05-07',
      statute: BUSINESS_DAY_WRITE_IN,
      fields: ['closesOn'],
      reason:
        'The 65-day write-in rule counted back to a business day took effect in 2025; 2026 is its only published year',
    },
  },
  // Courts: no published notice from 2022 on shows the declaration period moved; in 2034 July 15
  // is a Saturday, which 20A-1-104(4) extends to Monday, July 17.
  {
    id: 'ut.ut_court_retention.incumbent',
    trackSet: 'ut_court_retention',
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: null },
        { field: 'closesOn', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'July 1 and July 15 fall on any weekday; 20A-1-104(4) extends a deadline that ends on a weekend or holiday to the next business day, and the 2022, 2024 and 2026 notices fall on business days.',
    },
  },
];

const SUITE: StateSuiteInput = {
  state: 'UT',
  rules: utRules,
  fixtures: UT_FIXTURES,
  declaredRules,
  // The Legislature's code host, the Lieutenant Governor's election host and the Salt Lake County
  // Clerk's host (the 2025 municipal notice).
  officialHosts: ['vote.utah.gov', 'le.utah.gov', 'saltlakecounty.gov'],
  // Nominated at the regular primary by a qualified political party (20A-9-403(1)(b)); the
  // municipal, local school board and court offices are nonpartisan, and the party offices are
  // chosen at the parties' own meetings.
  partisanOfficeTypes: [
    'governor',
    'attorney-general',
    'statewide-executive-other',
    'state-treasurer',
    'state-senate',
    'state-house',
    'county-assessor',
    'county-clerk',
    'county-commission',
    'county-row-other',
    'county-treasurer',
    'district-attorney',
    'sheriff',
    'state-education-board',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const house = fixtureOffice('UT', REPRESENTATIVE, 'house');
const senatorA = fixtureOffice('UT', SENATOR_GROUP_A, 'senate A');
const senatorB = fixtureOffice('UT', SENATOR_GROUP_B, 'senate B');
const townCouncil = fixtureOffice('UT', MUNICIPAL_OFFICES['town-council'], 'town council');
const stateBoard = fixtureOffice('UT', STATE_BOARD_DISTRICT_1, 'state board 1');
const localBoard = fixtureOffice('UT', LOCAL_BOARD, 'local board');
const sheriff: OfficeRef = {
  state: 'UT',
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  countyGeoid: '49031',
  partisan: true,
  schedule: 'ut_county_partisan',
  trackSet: 'ut_county_partisan',
  staggerGroup: 'A',
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = utRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (utRules.contests({ office, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of UT_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('UT', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: utRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('UT', contest.office, contest.id);
      for (const found of utRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: utRules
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

/** The fixtures cut to the cases each family left to the state test. */
const LEFT_TO_STATE: readonly RulesFixture[] = [
  ...UT_FIXTURES.map((fixture) => ({
    ...fixture,
    cases: fixture.cases.filter((c) => UT_COUNTIES_STATE_TEST_CASES.includes(c.id)),
  })).filter((fixture) => fixture.cases.length > 0),
  ...UT_SCHOOLS_STATE_TEST_FIXTURES,
];

describe('Utah composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(utRules.state).toBe('UT');
    expect(utRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(utRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(utRules.holidays(2026)).toEqual(utHolidays(2026));
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      const ids = LEFT_TO_STATE.flatMap((fixture) => fixture.cases.map((c) => c.id));
      expect(ids).toHaveLength(UT_COUNTIES_STATE_TEST_CASES.length + 3);
      // Each reproduces its published calendar with Utah's holidays.
      expect(checkMatchesCalendar({ ...SUITE, fixtures: LEFT_TO_STATE })).toEqual([]);
      // The 2024 and 2026 unaffiliated deadlines moved over Utah's Monday Juneteenth (17 June 2024,
      // 15 June 2026; 63G-1-301), which the federal list lacks: the 2024 manual's "June 18" and
      // the 2026 calendar's "June 16".
      const federal = partRulesForTest('UT', utCountiesPart, federalHolidayCalendar('UT'));
      const unaffiliated = (rules: typeof utRules, date: string) =>
        rules
          .filingTracks({ office: sheriff, contest: general(date) })
          .find((t) => t.track === 'independent')?.closesOn.value;
      expect(unaffiliated(utRules, '2024-11-05')).toBe('2024-06-18');
      expect(unaffiliated(federal, '2024-11-05')).toBe('2024-06-17');
      expect(unaffiliated(utRules, '2026-11-03')).toBe('2026-06-16');
      expect(unaffiliated(federal, '2026-11-03')).toBe('2026-06-15');
      expect(only(stateBoard, general('2026-11-03'), 'independent').closesOn.value).toBe(
        '2026-06-16',
      );
      // The 2019 municipal notice is the municipal family's alone: Utah's list starts in 2020.
      expect(UT_FIXTURES).not.toContain(UT_MUNICIPAL_STATE_TEST_FIXTURES[0]);
      expect(() =>
        utRules.filingTracks({
          office: townCouncil,
          contest: { date: '2019-08-13', kind: 'primary', party: null },
        }),
      ).toThrow(RangeError);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the 2026 declaration period', async () => {
    await eachZone(() => {
      // 20A-9-201.5(1): the first to the fifth business day of January; 1 January is a holiday.
      const t = only(house, primary('2026-06-23', 'republican'), 'party_primary');
      expect([t.opensOn?.value, t.closesOn.value, t.closesTime?.value]).toEqual([
        '2026-01-02',
        '2026-01-08',
        '17:00',
      ]);
    });
  });

  it('the signature path rides on the party track', async () => {
    await eachZone(() => {
      // 20A-9-408(8)(b)(iv): 1,000 signatures for a House race; one party_primary track only.
      const contest = primary('2026-06-23', 'democratic');
      expect(utRules.filingTracks({ office: house, contest }).map((t) => t.track)).toEqual([
        'party_primary',
      ]);
      const t = only(house, contest, 'party_primary');
      expect(t.petitionOpens?.value).toBe('2026-01-02');
      expect(t.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
      expect(t.signatures?.citation.citation).toBe('Utah Code 20A-9-408(8)(b)(iv)');
    });
  });

  it('unaffiliated candidates file their own way', async () => {
    await eachZone(() => {
      // 20A-9-502(5)(a): from the declaration period to June 15, moved past Juneteenth in 2026.
      const t = only(house, general('2026-11-03'), 'independent');
      expect([t.opensOn?.value, t.closesOn.value]).toEqual(['2026-01-02', '2026-06-16']);
    });
  });

  it("business days are counted with Utah's holidays", async () => {
    await eachZone(() => {
      // 2028: 1 January a Saturday, so the first business day is Monday 3 January and the fifth
      // Friday 7 January; the citation quotes the business-day text.
      const t = only(house, primary('2028-06-27', 'republican'), 'party_primary');
      expect([t.opensOn?.value, t.closesOn.value]).toEqual(['2028-01-03', '2028-01-07']);
      expect(t.closesOn.citation.quote).toContain('fifth business day');
    });
  });

  it('the municipal declaration period', async () => {
    await eachZone(() => {
      // The Salt Lake County Clerk's 2025 notice: Monday June 2 to 5 p.m. Friday June 6.
      const t = only(
        townCouncil,
        { date: '2025-08-12', kind: 'primary', party: null },
        'nonpartisan',
      );
      expect([t.opensOn?.value, t.closesOn.value, t.closesTime?.value]).toEqual([
        '2025-06-02',
        '2025-06-06',
        '17:00',
      ]);
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // 36-1-102(1): group A from 2022, group B from 2024, each every fourth year.
      expect(years(senatorA, 2024, 2030)).toEqual([2026, 2030]);
      expect(years(senatorB, 2024, 2030)).toEqual([2024, 2028]);
      expect(years(house, 2024, 2030)).toEqual([2024, 2026, 2028, 2030]);
    });
  });

  it('local boards file in the January period', async () => {
    await eachZone(() => {
      // 20A-9-201.5(1) from 6 May 2026, read for 2028: Monday 3 January to Friday 7 January.
      const t = only(localBoard, primary('2028-06-27', 'nonpartisan'), 'nonpartisan');
      expect([t.opensOn?.value, t.closesOn.value]).toEqual(['2028-01-03', '2028-01-07']);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = utRules.holidays(2026).holidays;
      // 63G-1-301: Juneteenth on the Monday before a Friday (15 June) and Pioneer Day (24 July).
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-15',
        '2026-07-03',
        '2026-07-24',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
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
        const alone = partRulesForTest('UT', part, utHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = utRules.runPlan(officeTypeId, kind, '2026-06-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-06-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'UT');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a qualified-party filer', () => {
    const plan = utRules.runPlan('state-house', 'party_primary', '2026-06-01');
    if (plan === null) {
      throw new Error('no party run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'UT');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    // 20A-9-406(3): the nomination by convention, by signatures, or both (D-614).
    const note = plan.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(note?.ruleCitation).toBe('Utah Code 20A-9-406(3)');
    expect(note?.quote).toContain('Section 20A-9-407, Section 20A-9-408, or both');
  });

  it('run plan for an unaffiliated filer', () => {
    const plan = utRules.runPlan('state-house', 'independent', '2026-06-01');
    if (plan === null) {
      throw new Error('no unaffiliated run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'UT');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Utah Code 20A-9-502(5)(a)',
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2027 or later calendar is fixtured.
    for (const fixture of UT_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(
        /20(2[7-9]|[3-9]\d)-\d\d-\d\d/,
      );
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('UT', {
        templateKey: 'county-executive',
        officeTypeId: 'county-executive',
        jurisdictionKind: 'county',
        countyGeoid: '49031',
        partisan: true,
        schedule: 'ut_county_partisan',
        trackSet: 'ut_county_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(utRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(utRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of utRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('UT', {
        templateKey: 'sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKind: 'county',
        countyGeoid: '49031',
        partisan: true,
        schedule: 'ut_county_partisan',
        trackSet: 'ut_county_partisan',
        termYears: 4,
      });
      const years = [2024, 2026, 2028];
      expect(generalYears(utRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(utRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(utRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('an unanchored municipal office is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('UT', {
        templateKey: 'fixture-city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'ut_muni_unanchored',
        trackSet: 'ut_muni_nonpartisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2025, 4));
      expect(generalYears(utRules, office, [2027, 2029])).toEqual([]);
      expect(generalYears(utRules, derived, [2027, 2029])).toEqual([2029]);
    });
  });

  it('a state board district with no cited years is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('UT', {
        templateKey: 'fixture-state-board-district',
        officeTypeId: 'state-education-board',
        jurisdictionKind: 'state',
        schedule: 'ut_school_state_board',
        trackSet: 'ut_school_nonpartisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2024, 4));
      expect(generalYears(utRules, office, [2026, 2028])).toEqual([]);
      expect(generalYears(utRules, derived, [2026, 2028])).toEqual([2028]);
    });
  });
});

// The courts part as the statute pass left it (D-942, D-950), through the registered composition:
// every justice and judge stands unopposed for retention on the regular general election ballot
// (20A-12-201(1)), held in each even year (20A-1-201(1)); more yes than no votes retains the judge
// (20A-12-201(5)(a)); the sitting judge declares from July 1 to 5 p.m. on July 15
// (20A-12-201(2)(a)(i)). No court is filled by a contested election.
describe('Utah courts through the composed module, statute pass', () => {
  const supreme = fixtureOffice('UT', SUPREME_COURT_JUSTICE, 'supreme court');
  const district = fixtureOffice('UT', DISTRICT_COURT_JUDGE, 'district court');

  it("the composition exports the courts part's ids", () => {
    expect(utRules.schedules).toContain(UT_COURT_RETENTION);
    expect(utRules.trackSets).toContain(UT_COURT_RETENTION);
  });

  it('retention contests are retention', async () => {
    await eachZone(() => {
      // The regular general elections of 8 November 2022, 5 November 2024 and 3 November 2026,
      // each with the declaration track of the Lieutenant Governor's notice of that year.
      const anchored: [number, string][] = [
        [2022, '2022-11-08'],
        [2024, '2024-11-05'],
        [2026, '2026-11-03'],
      ];
      for (const office of [supreme, district]) {
        for (const [year, date] of anchored) {
          expect(
            utRules
              .contests({ office, year })
              .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
            `${office.templateKey} ${String(year)}`,
          ).toEqual([[date, 'retention', null, false]]);
          const fixtureCase = UT_COURTS_FIXTURES.flatMap((f) => f.cases).find(
            (c) => c.office.templateKey === office.templateKey && c.contest.date === date,
          );
          expect(fixtureCase, `${office.templateKey} ${String(year)}`).toBeDefined();
          expect(
            utRules
              .filingTracks({ office, contest: { date, kind: 'retention', party: null } })
              .map((t) => ({
                track: t.track,
                opensOn: t.opensOn?.value,
                closesOn: t.closesOn.value,
              })),
            `${office.templateKey} ${String(year)}`,
          ).toEqual(fixtureCase?.expect);
        }
      }
      // July 1 to July 15, 2026: the 2026 notice's period, on two business days.
      const [track] = utRules.filingTracks({
        office: district,
        contest: { date: '2026-11-03', kind: 'retention', party: null },
      });
      expect([track?.track, track?.opensOn?.value, track?.closesOn.value]).toEqual([
        'incumbent',
        '2026-07-01',
        '2026-07-15',
      ]);
      // A candidates' general on the same day is not the retention question: no track.
      expect(
        utRules.filingTracks({
          office: district,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('no retention without an anchored year', () => {
    // No regular general election is held in an odd year (20A-1-201(1)).
    for (const office of [supreme, district]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(utRules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
  });
});
