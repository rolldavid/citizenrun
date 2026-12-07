// West Virginia's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (W. Va. Code § 2-2-1), the cases the families left for the state
// test, and the West Virginia cases through the composed module. Every expected date is written by
// hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WV_COURTS_FIXTURES,
  WV_COURTS_STATE_TEST_CASES,
  WV_FIXTURES,
  WV_PARTY_FIXTURES,
} from '../__fixtures__/wv/index.ts';
import { KANAWHA_BOARD } from '../__fixtures__/wv/schools/offices.ts';
import { DELEGATE, SENATOR } from '../__fixtures__/wv/statewide/offices.ts';
import { composeStateRules } from '../compose.ts';
import type { StateHolidays } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import type { RulesFixture, TrackKind } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { wvRules } from './wv.ts';
import { WV_COUNTY_PARTISAN, wvCountiesPart } from './wv/counties.ts';
import { WV_COURT_NONPARTISAN, wvCourtsPart } from './wv/courts.ts';
import { WV_HOLIDAYS_FIRST_YEAR, wvHolidays } from './wv/holidays.ts';
import { wvMunicipalPart } from './wv/municipal.ts';
import { WV_PARTY_COMMITTEE, wvPartyPart } from './wv/party.ts';
import { WV_SCHOOL_NONPARTISAN, wvSchoolsPart } from './wv/schools.ts';
import { WV_DISTRICT_NONPARTISAN, wvSpecialDistrictsPart } from './wv/special-districts.ts';
import { WV_PARTISAN, wvStatewidePart } from './wv/statewide.ts';

const PARTS = [
  wvStatewidePart,
  wvCountiesPart,
  wvMunicipalPart,
  wvSchoolsPart,
  wvSpecialDistrictsPart,
  wvCourtsPart,
  wvPartyPart,
] as const;

// The families' declarations, each as its family test wrote it, but the courts family's (below).
const OPENING_NEVER = (reason: string): RuleDeclaration['rolled'] => ({
  never: true,
  fields: ['opensOn'],
  reason,
});
const CLOSING_NEVER = (reason: string): RuleDeclaration['rolled'] => ({
  never: true,
  fields: ['closesOn'],
  reason,
});

const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'wv.wv_partisan.party_primary',
    trackSet: WV_PARTISAN,
    track: 'party_primary',
    rolled: OPENING_NEVER(
      'The filing period opened on Monday 10 January 2022 and Monday 8 January 2024 and opens on the second Monday in January (8 to 14 January) from 2025 (W. Va. Code § 3-5-7(c)). Of the holidays of § 2-2-1 only New Year’s Day (1 January, or Monday 2 January) and Martin Luther King’s Birthday (the third Monday, 15 to 21 January) fall in January, so no holiday or weekend can meet the opening day. The period closes on a Saturday by the statute itself, with the Secretary of State’s office open that day until 11:59 p.m., so its close is not a rolled date.',
    ),
  },
  {
    id: 'wv.wv_partisan.independent',
    trackSet: WV_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'wv-2026-house-independent',
      field: 'closesOn',
      unrolled: '2026-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'wv.wv_partisan.write_in',
    trackSet: WV_PARTISAN,
    track: 'write_in',
    rolled: CLOSING_NEVER(
      'The write-in certificate is due on the 49th day before the general election (W. Va. Code § 3-6-4a(c)(1)), seven weeks before a Tuesday from 2 to 8 November, so always a Tuesday from 14 to 20 September. The only holiday of § 2-2-1 in September is Labor Day, the first Monday, so none can fall on that Tuesday.',
    ),
  },
  // Counties.
  {
    id: 'wv.wv_county_partisan.party_primary',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: OPENING_NEVER(
      'The certificate of announcement opens on the second Monday in January (January 8 to 14); no legal holiday of W. Va. Code § 2-2-1 falls on a Monday in that range, so § 2-2-1(e) never moves it. Its closing day is the last Saturday in January, which § 3-5-7(c) names itself and on which it keeps the county clerk open, so the closing day is not rolled.',
    ),
  },
  {
    id: 'wv.wv_county_partisan.independent',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited:
        "The Secretary of State's 2028 and 2030 Elections Calendars, each listing the deadline for candidates with no party organization.",
      roll: {
        caseId: 'wv-2026-general-county-commission',
        field: 'closesOn',
        unrolled: '2026-08-01',
        direction: 'next_business_day',
      },
      reason:
        'The 2020 and 2022 guides print July 31, 2020 and August 3, 2022, which the 2026 calendar does not follow (D-962), and the 2018 guide lies before the holiday list, which is not extended back (D-967).',
    },
  },
  {
    id: 'wv.wv_county_partisan.write_in',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: CLOSING_NEVER(
      'The write-in certificate is due on the forty-ninth day before the general, a Tuesday from September 14 to 20; no legal holiday of W. Va. Code § 2-2-1 falls on a Tuesday in that range, so it never moves.',
    ),
  },
  // Schools.
  {
    id: 'wv.wv_school_nonpartisan.nonpartisan',
    trackSet: WV_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: OPENING_NEVER(
      'W. Va. Code 3-5-7(c) opens the filing period on the second Monday in January, which falls from 8 to 14 January; no holiday of W. Va. Code 2-2-1(a) or the federal list falls on a Monday in that range (New Year’s Day is 1 January and Martin Luther King’s Birthday the third Monday). The closing day is the last Saturday in January, which the same subsection names and on which it opens the county clerk’s office, so the calendars of 2022, 2024 and 2026 keep it on the Saturday.',
    ),
  },
  {
    id: 'wv.wv_school_nonpartisan.write_in',
    trackSet: WV_SCHOOL_NONPARTISAN,
    track: 'write_in',
    rolled: CLOSING_NEVER(
      'W. Va. Code 3-6-4a(c)(1) closes the write-in certificate on the forty-ninth day before the primary, the second Tuesday in May (8 to 14 May), so always a Tuesday from 20 to 26 March; no holiday of W. Va. Code 2-2-1(a) or the federal list falls in that range.',
    ),
  },
  // Special districts.
  {
    id: 'wv.wv_district_nonpartisan.nonpartisan',
    trackSet: WV_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: OPENING_NEVER(
      '3-5-7(c) opens the filing period on the second Monday in January, a day from January 8 to 14, on which no legal holiday of 2-2-1 or of the federal list can fall (New Year falls on January 1 or is observed January 2; Martin Luther King Day is the third Monday). The period closes on the last Saturday in January, a Saturday the section names, with the hours of that final day; the 2022, 2024 and 2026 calendars print it unmoved on January 29, 27 and 31.',
    ),
  },
  {
    id: 'wv.wv_district_nonpartisan.write_in',
    trackSet: WV_DISTRICT_NONPARTISAN,
    track: 'write_in',
    rolled: CLOSING_NEVER(
      '3-6-4a(c)(1) fixes the write-in certificate on the forty-ninth day before the primary, which 3-5-1 holds on the second Tuesday in May (May 8 to 14), so the day is a Tuesday from March 20 to 26, when no legal holiday of 2-2-1 or of the federal list falls.',
    ),
  },
  // Courts: with the state's holidays, which reach 2019, the 2020 calendar's cases run here, so the
  // two rules have three published years (2020, 2024, 2026) and are declared by their roll proofs
  // alone, as the courts family's record says; the 2032 statute cases stay as hand-worked cases.
  {
    id: 'wv.wv_court_nonpartisan.nonpartisan',
    trackSet: WV_COURT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: OPENING_NEVER(
      'The filing period opens on the second Monday in January (8 to 14 January), which neither New Year’s Day nor the third Monday of January can reach. It closes on the last Saturday in January, a day W. Va. Code 3-5-7(c) names and keeps the filing offices open on, so it does not move: the 2020, 2024 and 2026 calendars publish 25, 27 and 31 January, each a Saturday.',
    ),
  },
  {
    id: 'wv.wv_court_nonpartisan.write_in',
    trackSet: WV_COURT_NONPARTISAN,
    track: 'write_in',
    rolled: CLOSING_NEVER(
      'The write-in certificate is due on the 49th day (seven weeks) before the election on the second Tuesday in May (8 to 14 May), so always a Tuesday from 20 to 26 March, which no holiday of W. Va. Code 2-2-1 or of the federal list reaches.',
    ),
  },
];

/** The courts family's 2020 calendar with the three cases it left for the state test. */
const FIXTURES: readonly RulesFixture[] = WV_FIXTURES.map((fixture) =>
  fixture === WV_COURTS_FIXTURES[0]
    ? { ...fixture, cases: [...fixture.cases, ...WV_COURTS_STATE_TEST_CASES] }
    : fixture,
);

/** The hosts of every family's fixtures and citations: the Secretary of State, county clerks, the code. */
const OFFICIAL_HOSTS = [
  'sos.wv.gov',
  'www.sos.wv.gov',
  'code.wvlegislature.gov',
  'wvlegislature.gov',
  'www.wvlegislature.gov',
  'monongaliacountyclerk.com',
  'putnamcountywv.gov',
  'monroecountywv.gov',
];

/** Nominated by a party's primary or by a certificate of no party (W. Va. Code §§ 3-5-4, 3-5-23). */
const PARTISAN_OFFICE_TYPES = [
  'governor',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'statewide-executive-other',
  'state-senate',
  'state-house',
  'us-house',
  'us-senate',
  'county-commission',
  'county-clerk',
  'county-row-other',
  'sheriff',
  'district-attorney',
  'county-assessor',
];

const SUITE: StateSuiteInput = {
  state: 'WV',
  rules: wvRules,
  fixtures: FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

describe("every family's fixtures reproduce the published calendars", () => {
  runStateRulesSuite(SUITE);
});

/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * West Virginia's list from its first year (2019); before it, the party family's calendar: the
 * federal list of the year 28 later moved back 28 years, without Juneteenth. Only the party
 * committees' 2014 fixtures reach before 2019: their never-roll proof walks from 2013, and the
 * holiday list is not carried back for one rule (D-967).
 */
const partyCalendar: StateHolidays = (year) => {
  if (year >= WV_HOLIDAYS_FIRST_YEAR) {
    return wvHolidays(year);
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'WV', year, holidays };
};

/** The seven parts composed as `wvRules` is, on the party family's calendar before 2019. */
const wvRulesFrom2013 = composeStateRules({ state: 'WV', holidays: partyCalendar, parts: PARTS });

describe('the party fixtures', () => {
  runStateRulesSuite({
    state: 'WV',
    rules: wvRulesFrom2013,
    fixtures: WV_PARTY_FIXTURES,
    declaredRules: [
      {
        id: 'wv.wv_party_committee.party_primary',
        trackSet: WV_PARTY_COMMITTEE,
        track: 'party_primary',
        rolled: OPENING_NEVER(
          'The certificate of announcement opens on the second Monday in January (8 to 14 January), on which no federal or West Virginia holiday falls (New Year’s Day is 1 January, Martin Luther King’s Birthday the third Monday); it closes on the last Saturday in January, a Saturday the Code itself names and on which it keeps the filing offices open, so that date is never moved',
        ),
      },
    ],
    officialHosts: OFFICIAL_HOSTS,
    // The committees are chosen in each party's primary only: no independent filer exists.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

/** Every track kind each fixture contest and case gets from the composed module. */
function everyTrack(
  rules: typeof wvRules,
  fixtures: readonly RulesFixture[],
): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('WV', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: rules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('WV', contest.office, contest.id);
      for (const found of rules.contests({ office, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${found.kind}`,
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

describe('West Virginia composed module', () => {
  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The courts family's 2020 cases: the certificate of announcement from 13 to 25 January
      // 2020, the magistrate's filed with the county clerk, and the write-in certificate by
      // 24 March 2020, as the 2020 calendar publishes them, through the composed module with the
      // state's holidays (whose list reaches 2019, the year their roll proof reads).
      expect(WV_COURTS_STATE_TEST_CASES.map((c) => c.id)).toEqual([
        'wv-2020-supreme-certificate',
        'wv-2020-magistrate-certificate',
        'wv-2020-supreme-write-in',
      ]);
      const [first] = WV_COURTS_FIXTURES;
      if (first === undefined) {
        throw new Error('no 2020 courts fixture');
      }
      expect(
        checkMatchesCalendar({
          ...SUITE,
          fixtures: [{ ...first, contests: [], cases: WV_COURTS_STATE_TEST_CASES }],
        }),
      ).toEqual([]);
      expect(wvHolidays(2019).holidays.length).toBeGreaterThan(0);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      // The counties family's 2018 contests reach before the state's list, so every contest runs on
      // the composition with the party family's calendar before 2019 (the state's list from 2019).
      const all = [
        ...everyTrack(wvRulesFrom2013, FIXTURES),
        ...everyTrack(wvRulesFrom2013, WV_PARTY_FIXTURES),
      ];
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(30);
    });
  });

  it('the composed module holds every part once, in the family order', () => {
    expect(wvRules.state).toBe('WV');
    expect(wvRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(wvRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
  });

  it('senate districts elect every even year', async () => {
    await eachZone(() => {
      // One of a district's two senators at each even-year general (W. Va. Code § 1-2-1(d)), with
      // the parties' primaries on the second Tuesday in May (§ 3-5-1).
      const senator = fixtureOffice('WV', SENATOR, 'senate');
      const byYear = [2024, 2025, 2026, 2027].map((year) =>
        wvRules.contests({ office: senator, year }).map((c) => [c.date, c.kind, c.party]),
      );
      expect(byYear).toEqual([
        [
          ['2024-05-14', 'primary', 'democratic'],
          ['2024-05-14', 'primary', 'republican'],
          ['2024-11-05', 'general', null],
        ],
        [],
        [
          ['2026-05-12', 'primary', 'democratic'],
          ['2026-05-12', 'primary', 'republican'],
          ['2026-11-03', 'general', null],
        ],
        [],
      ]);
    });
  });

  it('a board of education is elected on primary day', async () => {
    await eachZone(() => {
      // W. Va. Code 3-5-6(a): on the primary date, on a nonpartisan ballot: one general contest.
      const board = fixtureOffice('WV', KANAWHA_BOARD, 'board');
      expect(
        [2024, 2026].map((year) =>
          wvRules.contests({ office: board, year }).map((c) => [c.date, c.kind, c.party]),
        ),
      ).toEqual([[['2024-05-14', 'general', null]], [['2026-05-12', 'general', null]]]);
    });
  });

  it('the 2026 certificate of announcement window', async () => {
    await eachZone(() => {
      // The 2026 calendar: "January 12 - January 31, 2026 Candidate Filing Period", the Secretary
      // of State's office open until 11:59 p.m. on the last day (§ 3-5-7(c)).
      const delegate = fixtureOffice('WV', DELEGATE, 'delegate');
      const tracks = wvRules.filingTracks({
        office: delegate,
        contest: { date: '2026-05-12', kind: 'primary', party: 'republican' },
      });
      expect(
        tracks.map((t) => [
          t.track,
          t.opensOn?.value ?? null,
          t.closesOn.value,
          t.closesTime?.value ?? null,
        ]),
      ).toEqual([['party_primary', '2026-01-12', '2026-01-31', '23:59']]);
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let checked = 0;
      for (const officeType of PARTS.flatMap((part) => part.runPlanOfficeTypes)) {
        for (const track of tracks) {
          const plan = wvRules.runPlan(officeType, track, '2026-01-20');
          if (plan !== null) {
            assertRunPlanTemplate(plan, 'WV');
            checked += 1;
          }
        }
      }
      // A party-primary filer and a no-party filer for a county office (the brief's two run plans).
      const partyPlan = wvRules.runPlan('county-commission', 'party_primary', '2026-01-20');
      const independentPlan = wvRules.runPlan('county-commission', 'independent', '2026-01-20');
      expect(partyPlan).not.toBeNull();
      expect(independentPlan).not.toBeNull();
      expect(checked).toBeGreaterThan(10);
    });
  });
});
