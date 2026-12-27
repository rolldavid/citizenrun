// Utah's counties family part (D-950, D-951): the even-year contests, filing tracks, certification
// and run plans of the county offices Utah Code 17-66-102 makes elective, all on the partisan
// ballot of the regular primary and general elections. The schedule gives every even year; which of
// them an office is elected in follows from its template's stagger group (PIPE-expand step 8). An
// office whose years no cited source gives (a county commission seat, a county executive, the
// legislative body of a county under an optional plan) gets no contest and reads not known yet
// (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  isBusinessDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { withUtahFilingOfficer } from './filing-officer.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

export const UT_COUNTY_PARTISAN = 'ut_county_partisan';

const STATE = 'UT';
const CODE = 'https://le.utah.gov/xcode';
const SECTION = {
  '20A-1-104': `${CODE}/Title20A/Chapter1/C20A-1-S104_2026050620260506.html`,
  '20A-1-201': `${CODE}/Title20A/Chapter1/C20A-1-S201_2023022720230227.html`,
  '20A-1-201.5': `${CODE}/Title20A/Chapter1/C20A-1-S201.5_2024050220240621.html`,
  '20A-4-301': `${CODE}/Title20A/Chapter4/C20A-4-S301_2025050720250507.html`,
  '20A-9-201': `${CODE}/Title20A/Chapter9/C20A-9-S201_2026050620260506.html`,
  '20A-9-201.5': `${CODE}/Title20A/Chapter9/C20A-9-S201.5_2026050620260506.html`,
  '20A-9-406': `${CODE}/Title20A/Chapter9/C20A-9-S406_2026050620260506.html`,
  '20A-9-408': `${CODE}/Title20A/Chapter9/C20A-9-S408_2026050620260525.html`,
  '20A-9-502': `${CODE}/Title20A/Chapter9/C20A-9-S502_2026050620260525.html`,
  '20A-9-503': `${CODE}/Title20A/Chapter9/C20A-9-S503_2024022820240501.html`,
  '20A-9-601': `${CODE}/Title20A/Chapter9/C20A-9-S601_2025050720250507.html`,
  '17-66-201': `${CODE}/Title17/Chapter66/C17-66-S201_2026050620260506.html`,
} as const;
type Section = keyof typeof SECTION;

// The session laws that set the earlier filing periods, as the Legislature published them.
const SB170_2022 = 'https://le.utah.gov/~2022/bills/sbillenr/SB0170.pdf';
const HB69_2023 = 'https://le.utah.gov/~2023/bills/hbillenr/HB0069.pdf';

// The superseded versions of the sections the earlier contests follow, by their version pages.
const PAGE_104_2019 = `${CODE}/Title20A/Chapter1/C20A-1-S104_2019051420190514.html`;
const PAGE_502_2024 = `${CODE}/Title20A/Chapter9/C20A-9-S502_2024022820240501.html`;
const PAGE_503_2020 = `${CODE}/Title20A/Chapter9/C20A-9-S503_2020051220200512.html`;
const PAGE_601_2019 = `${CODE}/Title20A/Chapter9/C20A-9-S601_2019051420190514.html`;
const PAGE_601_2024 = `${CODE}/Title20A/Chapter9/C20A-9-S601_2024050120240501.html`;

/**
 * The first contest year whose contests the part gives: the first year whose registered parties
 * its table lists and whose declaration period it reads.
 */
const FIRST_CONTEST_YEAR = 2022;
/** The first general election whose unaffiliated and write-in tracks the part gives. */
const FIRST_TRACK_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;

function cite(
  section: Section,
  subsection: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `Utah Code ${section}${subsection}`,
    sourceUrl: SECTION[section],
    quote,
    validFrom,
    validTo,
  };
}

function law(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days.
const GENERAL_DAY = cite(
  '20A-1-201',
  '(1)',
  'A regular general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
  '2022-01-01',
);
const PRIMARY_DAY = cite(
  '20A-1-201.5',
  '(1)',
  'The regular primary election shall be held throughout the state on the fourth Tuesday of June of each even numbered year as provided in Section 20A-9-403, 20A-9-407, or 20A-9-408, as applicable, to nominate persons for national, state, school board, and county offices.',
  '2022-01-01',
);

/**
 * The registered political parties the Lieutenant Governor's candidate manual of each cycle lists
 * ("Utah Political Parties"), as party keys. A primary is a contest of each; a later year takes the
 * last manual's list until its own manual is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [
    2022,
    [
      'constitution',
      'democratic',
      'independent_american',
      'libertarian',
      'republican',
      'united_utah',
    ],
  ],
  [
    2024,
    [
      'constitution',
      'democratic',
      'forward',
      'green',
      'independent_american',
      'libertarian',
      'no_labels',
      'republican',
      'united_utah',
    ],
  ],
  [
    2026,
    [
      'constitution',
      'democratic',
      'forward',
      'green',
      'independent_american',
      'libertarian',
      'republican',
    ],
  ],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

/** Template keys whose election years no cited source gives: no contest (D-923). */
const NO_CYCLE: ReadonlySet<string> = new Set(['county-executive', 'county-legislative-body']);

/**
 * Election cycle (first election year and term spacing) for each individual seat of Utah's seven
 * optional-plan county councils and commissions (Cache, Grand, Morgan, Salt Lake, Summit, Tooele,
 * Wasatch). Seats elected in 2024 vote next in 2028; seats elected in 2026 vote next in 2030;
 * Salt Lake County's three at-large council seats serve six-year terms (B in 2028, C in 2030, A in
 * 2032); Cache County Logan Seat 2 held a two-year unexpired-term race in 2026 and returns to its
 * regular four-year cycle in 2028.
 */
type SeatCycle = { readonly first: number; readonly every: number };
const BOARD_SEAT_CYCLES: ReadonlyMap<string, SeatCycle> = new Map([
  // Cache County Council (7 seats, 4-year terms)
  ['cache-council-logan-1', { first: 2024, every: 4 }],
  ['cache-council-logan-2', { first: 2024, every: 4 }],
  ['cache-council-logan-3', { first: 2026, every: 4 }],
  ['cache-council-north', { first: 2024, every: 4 }],
  ['cache-council-northeast', { first: 2026, every: 4 }],
  ['cache-council-south', { first: 2024, every: 4 }],
  ['cache-council-southeast', { first: 2026, every: 4 }],
  // Grand County Commission districts 1-5 (4-year terms; 2 at-large seats elect 1 every even year)
  ['grand-commission-district-1', { first: 2024, every: 4 }],
  ['grand-commission-district-2', { first: 2024, every: 4 }],
  ['grand-commission-district-3', { first: 2024, every: 4 }],
  ['grand-commission-district-4', { first: 2026, every: 4 }],
  ['grand-commission-district-5', { first: 2026, every: 4 }],
  // Morgan County Commission (5 seats, 4-year terms)
  ['morgan-commission-at-large-a', { first: 2026, every: 4 }],
  ['morgan-commission-at-large-b', { first: 2026, every: 4 }],
  ['morgan-commission-district-1', { first: 2024, every: 4 }],
  ['morgan-commission-district-2', { first: 2024, every: 4 }],
  ['morgan-commission-district-3', { first: 2024, every: 4 }],
  // Salt Lake County Council (3 at-large seats with 6-year terms, 6 district seats with 4-year terms)
  ['salt-lake-council-at-large-a', { first: 2026, every: 6 }],
  ['salt-lake-council-at-large-b', { first: 2022, every: 6 }],
  ['salt-lake-council-at-large-c', { first: 2024, every: 6 }],
  ['salt-lake-council-district-1', { first: 2026, every: 4 }],
  ['salt-lake-council-district-2', { first: 2024, every: 4 }],
  ['salt-lake-council-district-3', { first: 2026, every: 4 }],
  ['salt-lake-council-district-4', { first: 2024, every: 4 }],
  ['salt-lake-council-district-5', { first: 2026, every: 4 }],
  ['salt-lake-council-district-6', { first: 2024, every: 4 }],
  // Summit County Council (5 districts, 4-year terms)
  ['summit-council-district-1', { first: 2024, every: 4 }],
  ['summit-council-district-2', { first: 2024, every: 4 }],
  ['summit-council-district-3', { first: 2024, every: 4 }],
  ['summit-council-district-4', { first: 2026, every: 4 }],
  ['summit-council-district-5', { first: 2026, every: 4 }],
  // Tooele County Council (5 districts, 4-year terms)
  ['tooele-council-district-1', { first: 2024, every: 4 }],
  ['tooele-council-district-2', { first: 2026, every: 4 }],
  ['tooele-council-district-3', { first: 2024, every: 4 }],
  ['tooele-council-district-4', { first: 2024, every: 4 }],
  ['tooele-council-district-5', { first: 2026, every: 4 }],
  // Wasatch County Council (Seats A-G, 4-year terms)
  ['wasatch-council-seat-a', { first: 2026, every: 4 }],
  ['wasatch-council-seat-b', { first: 2024, every: 4 }],
  ['wasatch-council-seat-c', { first: 2026, every: 4 }],
  ['wasatch-council-seat-d', { first: 2024, every: 4 }],
  ['wasatch-council-seat-e', { first: 2024, every: 4 }],
  ['wasatch-council-seat-f', { first: 2026, every: 4 }],
  ['wasatch-council-seat-g', { first: 2024, every: 4 }],
]);

function inSeatCycle(cycle: SeatCycle, year: number): boolean {
  return (((year - cycle.first) % cycle.every) + cycle.every) % cycle.every === 0;
}

/** A key with no cited years is elected only in its derived cycle's years (D-942). */
function inDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function assertServed(year: number, first: number = FIRST_CONTEST_YEAR): void {
  if (!Number.isInteger(year) || year < first || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ut counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== UT_COUNTY_PARTISAN) {
    throw new RangeError(`ut counties: unknown ${kind} ${id}`);
  }
}

/** The fourth Tuesday of June (20A-1-201.5(1)). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

/** The first Tuesday after the first Monday in November (20A-1-201(1)). */
function generalDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, 'schedule');
  if (year % 2 !== 0 || (NO_CYCLE.has(office.templateKey) && !inDerivedCycle(office, year))) {
    return [];
  }
  const seatCycle = BOARD_SEAT_CYCLES.get(office.templateKey);
  if (seatCycle !== undefined && !inSeatCycle(seatCycle, year)) {
    return [];
  }
  const primary = primaryDate(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: generalDate(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function iso(year: number, month: number, day: number): IsoDate {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function calendarOf(holidays: StateHolidays, date: IsoDate): HolidayCalendar {
  return holidays(Number(date.slice(0, 4)));
}

/** The `n`th business day after `from` (20A-1-104(2)(b): only business days are counted). */
function businessDaysAfter(from: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let day = from;
  let counted = 0;
  while (counted < n) {
    day = addDays(day, 1);
    if (isBusinessDay(day, calendarOf(holidays, day))) {
      counted += 1;
    }
  }
  return day;
}

/** The first business day on or after `date`. */
function firstBusinessDayFrom(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarOf(holidays, date));
}

// The declaration of candidacy filing period of a qualified political party's candidate, in three
// versions: the dates S.B. 170 (2022) fixed for 2022; H.B. 69 (2023), from January 1, 2024; and
// 20A-9-201.5(1) as it now reads, in force from May 6, 2026.
type Period = { readonly opens: Computed<IsoDate>; readonly closes: Computed<IsoDate> };
type PeriodRule = (year: number, holidays: StateHolidays) => Period;

const PERIOD_2022_QUOTE = '8 a.m. on February 28, 2022, and ends at 5 p.m. on March 4, 2022.';
const PERIOD_2022 = law(
  'Utah Code 20A-9-201.5(1), as enacted by Laws 2022, S.B. 170',
  SB170_2022,
  PERIOD_2022_QUOTE,
  '2022-02-28',
  '2023-12-31',
);
const PERIOD_2024_OPENS = law(
  'Utah Code 20A-9-201.5(2)(a), as amended by Laws 2023, H.B. 69',
  HB69_2023,
  '(ii) if January 2 is [on a weekend] not a business day, the first business day after',
  '2024-01-01',
  '2026-05-05',
);
const PERIOD_2024_CLOSES = law(
  'Utah Code 20A-9-201.5(2)(b), as amended by Laws 2023, H.B. 69',
  HB69_2023,
  '(b) ends at 5 p.m. on the fourth business day after the day on which the filing period',
  '2024-01-01',
  '2026-05-05',
);
const PERIOD_OPENS = cite(
  '20A-9-201.5',
  '(1)(a)',
  'begins at 8 a.m. on the first business day in January of an even-numbered year; and',
  '2026-05-06',
);
const PERIOD_CLOSES = cite(
  '20A-9-201.5',
  '(1)(b)',
  'ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
  '2026-05-06',
);

const DECLARATION_PERIOD: readonly Versioned<PeriodRule>[] = [
  {
    validFrom: '2022-02-28',
    validTo: '2023-12-31',
    rule: () => ({
      opens: computed('2022-02-28', PERIOD_2022),
      closes: computed('2022-03-04', PERIOD_2022),
    }),
  },
  {
    validFrom: '2024-01-01',
    validTo: '2026-05-05',
    rule: (year, holidays) => {
      const opens = firstBusinessDayFrom(iso(year, 1, 2), holidays);
      return {
        opens: computed(opens, PERIOD_2024_OPENS),
        closes: computed(businessDaysAfter(opens, 4, holidays), PERIOD_2024_CLOSES),
      };
    },
  },
  {
    validFrom: '2026-05-06',
    validTo: null,
    rule: (year, holidays) => {
      const opens = firstBusinessDayFrom(iso(year, 1, 1), holidays);
      return {
        opens: computed(opens, PERIOD_OPENS),
        closes: computed(businessDaysAfter(opens, 4, holidays), PERIOD_CLOSES),
      };
    },
  },
];

/** The filing period in force for a contest on `date`; the 2022 version serves only 2022. */
function declarationPeriod(date: IsoDate, holidays: StateHolidays): Period {
  return selectVersion(DECLARATION_PERIOD, date)(Number(date.slice(0, 4)), holidays);
}

// The signature path of 20A-9-408: a notice of intent filed in the declaration period opens the
// gathering, and a county office race needs signatures of 3% of the party's eligible voters. The
// deadline is set by each party's county convention date (20A-9-408(12)), so it is not computed.
const SIGNATURE_PATH = cite(
  '20A-9-408',
  '(3)(a)',
  'during the applicable declaration of candidacy filing period described in Section 20A-9-201.5, and before gathering signatures under this section, file with the filing officer on a form approved by the lieutenant governor a notice of intent to gather signatures for candidacy',
  '2026-05-06',
);
const COUNTY_SIGNATURES = cite(
  '20A-9-408',
  '(8)(b)(vi)',
  "for a county office race, signatures of 3% of the registered voters who are residents of the area permitted to vote for the county office and are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election.",
  '2026-05-06',
);

// The unaffiliated candidate's certificate of nomination, by version: in 2020 the second Friday to
// the third Thursday of March (20A-9-503 as of May 12, 2020); in 2022 the declaration period
// (S.B. 170); from S.B. 107 (2024) the start of the declaration period to 5 p.m. on June 15, a
// deadline moved off a weekend or holiday by 20A-1-104 (its 2019 text, and 20A-1-104(4) from May 6,
// 2026).
const UNAFFILIATED_2020 = law(
  'Utah Code 20A-9-503(1)(a)(i)',
  PAGE_503_2020,
  'between the second Friday in March and the close of normal office hours on the third Thursday in March of the year in which the regular general election will be held:',
  '2020-05-12',
  '2022-03-02',
);
const UNAFFILIATED_2022 = law(
  'Utah Code 20A-9-503(1)(a)(i), as amended by Laws 2022, S.B. 170',
  SB170_2022,
  'candidate seeks is a county office, during the declaration of candidacy filing period described',
  '2022-02-28',
  '2024-02-27',
);
const UNAFFILIATED_2024 = law(
  'Utah Code 20A-9-502(5)(a)',
  PAGE_502_2024,
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the declaration of candidacy period described in Section 20A-9-201.5 and no later than 5 p.m. on June 15 of the year in which the election will be held:',
  '2024-02-28',
  '2025-05-06',
);
const UNAFFILIATED = cite(
  '20A-9-502',
  '(5)(a)',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the applicable declaration of candidacy period described in Section 20A-9-201.5 and no later than 5 p.m. on June 15 of the year in which the election will be held:',
  '2026-05-06',
);
const DEADLINE_ROLL_2019 = law(
  'Utah Code 20A-1-104(3)(b)(iv)',
  PAGE_104_2019,
  'if a deadline that falls before or after a specified date or event falls on a Saturday, Sunday, or legal holiday, the deadline shall be considered to fall on the following business day.',
  '2019-05-14',
  '2025-05-06',
);
const WEEKEND_RULE = cite(
  '20A-1-104',
  '(4)',
  'Except in relation to the following chapters, if a deadline described in this title ends on a weekend or holiday, the deadline is extended to the next business day:',
  '2026-05-06',
);

type Window = {
  readonly opens: Computed<IsoDate>;
  readonly closes: Computed<IsoDate>;
  readonly closesTime: Computed<string> | null;
};
type WindowRule = (year: number, holidays: StateHolidays) => Window;

function fivePm(citation: Citation): Computed<string> {
  return computed('17:00', citation);
}

/** From the declaration period's first day to 5 p.m. on June 15, moved to the next business day. */
function june15(year: number, holidays: StateHolidays, section: Citation, moved: Citation): Window {
  const period = declarationPeriod(iso(year, 6, 1), holidays);
  const june = iso(year, 6, 15);
  const due = roll(june, 'next_business_day', holidays(year));
  return {
    opens: computed(period.opens.value, section),
    closes: computed(due, due === june ? section : moved),
    closesTime: fivePm(section),
  };
}

const UNAFFILIATED_WINDOW: readonly Versioned<WindowRule>[] = [
  {
    // The period closes "at the close of normal office hours", which states no hour.
    validFrom: '2020-01-01',
    validTo: '2022-02-27',
    rule: (year) => ({
      opens: computed(nthWeekdayOfMonth(year, 3, FRIDAY, 2), UNAFFILIATED_2020),
      closes: computed(nthWeekdayOfMonth(year, 3, THURSDAY, 3), UNAFFILIATED_2020),
      closesTime: null,
    }),
  },
  {
    validFrom: '2022-02-28',
    validTo: '2024-02-27',
    rule: (year, holidays) => {
      const period = declarationPeriod(iso(year, 6, 1), holidays);
      return {
        opens: computed(period.opens.value, UNAFFILIATED_2022),
        closes: computed(period.closes.value, UNAFFILIATED_2022),
        closesTime: fivePm(UNAFFILIATED_2022),
      };
    },
  },
  {
    validFrom: '2024-02-28',
    validTo: '2025-05-06',
    rule: (year, holidays) => june15(year, holidays, UNAFFILIATED_2024, DEADLINE_ROLL_2019),
  },
  {
    validFrom: '2026-05-06',
    validTo: null,
    rule: (year, holidays) => june15(year, holidays, UNAFFILIATED, WEEKEND_RULE),
  },
];

// The write-in declaration, by version: 65 days before the regular general election, moved to the
// following business day by 20A-1-104(3)(b)(iv) (the 2019 and 2024 texts of 20A-9-601(1)(a)); from
// May 7, 2025, the last business day at least 65 calendar days before it.
const WRITE_IN_2019 = law(
  'Utah Code 20A-9-601(1)(a)',
  PAGE_601_2019,
  'with the appropriate filing officer before 5 p.m. no later than 65 days before the regular general election or a municipal general election in which the individual intends to be a write-in candidate.',
  '2019-05-14',
  '2024-04-30',
);
const WRITE_IN_2024 = law(
  'Utah Code 20A-9-601(1)(a)',
  PAGE_601_2024,
  'with the appropriate filing officer before 5 p.m. no later than 65 days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  '2024-05-01',
  '2025-05-06',
);
const WRITE_IN = cite(
  '20A-9-601',
  '(1)(a)',
  'Except as provided in Subsection (1)(b), an individual who wishes to become a valid write-in candidate shall file a declaration of candidacy in person, or through a designated agent for a candidate for president or vice president of the United States, with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  '2025-05-07',
);

type WriteInRule = { readonly citation: Citation; readonly direction: 'next' | 'previous' };

const WRITE_IN_VERSIONS: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: '2020-01-01',
    validTo: '2024-04-30',
    rule: { citation: WRITE_IN_2019, direction: 'next' },
  },
  {
    validFrom: '2024-05-01',
    validTo: '2025-05-06',
    rule: { citation: WRITE_IN_2024, direction: 'next' },
  },
  { validFrom: '2025-05-07', validTo: null, rule: { citation: WRITE_IN, direction: 'previous' } },
];

/** The write-in deadline: the 65th day before the general, moved as the version in force says. */
function writeInDue(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const { citation, direction } = selectVersion(WRITE_IN_VERSIONS, general);
  const day = addDays(general, -65);
  const calendar = calendarOf(holidays, general);
  if (direction === 'previous') {
    return computed(roll(day, 'previous_business_day', calendar), citation);
  }
  const due = roll(day, 'next_business_day', calendar);
  return computed(due, due === day ? citation : DEADLINE_ROLL_2019);
}

type TrackFields = Omit<TrackOut, 'alternatives' | 'whereToFile' | 'withdrawalDeadline'>;

function track(fields: TrackFields): TrackOut {
  return { ...fields, alternatives: [], whereToFile: null, withdrawalDeadline: null };
}

function partyTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const period = declarationPeriod(contest.date, holidays);
  return track({
    track: 'party_primary',
    opensOn: period.opens,
    closesOn: period.closes,
    closesTime: fivePm(period.closes.citation),
    // The notice of intent is filed in the declaration period (20A-9-408(3)(a)), opening gathering.
    petitionOpens:
      contest.date >= SIGNATURE_PATH.validFrom
        ? computed(period.opens.value, SIGNATURE_PATH)
        : null,
    petitionDue: null,
    // 20A-9-201(8)(a)(ii): $50 plus 1/8 of 1% of the full term's salary, which no fee rule states.
    fee: null,
    signatures:
      contest.date >= COUNTY_SIGNATURES.validFrom
        ? computed({ kind: 'percent_of_registered', percent: 3 } as const, COUNTY_SIGNATURES)
        : null,
  });
}

function unaffiliatedTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const window = selectVersion(UNAFFILIATED_WINDOW, contest.date)(year, holidays);
  return track({
    track: 'independent',
    opensOn: window.opens,
    closesOn: window.closes,
    closesTime: window.closesTime,
    petitionOpens: null,
    petitionDue: window.closes,
    fee: null,
    // Utah Code 20A-9-502(5)(a)(ii)(B): the lesser of 300 and 5% of voters (stated cap).
    signatures: computed({ kind: 'fixed', count: 300 } as const, window.closes.citation),
  });
}

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { citation } = selectVersion(WRITE_IN_VERSIONS, contest.date);
  return track({
    track: 'write_in',
    opensOn: null,
    closesOn: writeInDue(contest.date, holidays),
    closesTime: fivePm(citation),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: computed({ kind: 'none' } as const, citation),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  if (contest.kind === 'primary') {
    assertServed(year);
    return [partyTrack(contest, holidays)];
  }
  if (contest.kind === 'general') {
    assertServed(year, FIRST_TRACK_YEAR);
    return [unaffiliatedTrack(contest, holidays), writeInTrack(contest, holidays)];
  }
  return [];
}

// The county canvass: no later than 14 calendar days after the election (20A-4-301(1)(b)).
const CANVASS = cite(
  '20A-4-301',
  '(1)(b)',
  'The board of county canvassers shall meet to canvass the returns at the usual place of meeting of the county legislative body, at a date and time determined by the county clerk that is no sooner than seven calendar days after the day of the election and no later than 14 calendar days after the day of the election.',
  '2025-05-07',
);

/** The canvass's last day, moved off a weekend or holiday (20A-1-104(4)), for contests both serve. */
function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (contest.date < WEEKEND_RULE.validFrom) {
    return null;
  }
  const last = addDays(contest.date, 14);
  const due = roll(last, 'next_business_day', calendarOf(holidays, last));
  return computed(due, due === last ? CANVASS : WEEKEND_RULE);
}

// The run plan (PIPE-runplan-format): the generic steps with the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: Section, subsection: string, quote: string): Note {
  return { quote, sourceUrl: SECTION[section], ruleCitation: `Utah Code ${section}${subsection}` };
}

const QUALIFIED = note(
  '17-66-201',
  '(1)(c)',
  'be a registered voter in the county, district, precinct, or prosecution district in which the individual seeks office;',
);
const CONVENTION_OR_SIGNATURES = note(
  '20A-9-406',
  '(3)',
  'an individual may only seek the nomination of the qualified political party by using a method described in Section 20A-9-407, Section 20A-9-408, or both;',
);
const UNAFFILIATED_NOTE = note(
  '20A-9-502',
  '(5)(a)',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the applicable declaration of candidacy period described in Section 20A-9-201.5 and no later than 5 p.m. on June 15 of the year in which the election will be held:',
);
const DECLARATION_NOTE = note(
  '20A-9-201.5',
  '(1)(b)',
  'ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
);
const CERTIFICATE_NOTE = note(
  '20A-9-503',
  '(1)(a)',
  'file the certificate of nomination and the applicable declaration of candidacy, in person unless otherwise provided in statute, with the filing officer; and',
);
const WRITE_IN_NOTE = note('20A-9-601', '(1)(a)', WRITE_IN.quote);
const FEE_NOTE = note(
  '20A-9-201',
  '(8)(a)(ii)',
  '$50 plus 1/8 of 1% of the total salary for the full term of office legally paid to the person holding the office for all other federal, state, and county offices.',
);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The run plans apply from the current filing period's section (20A-9-201.5 as now in force). */
const RUN_PLAN_VALID_FROM: IsoDate = '2026-05-06';

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const declaration =
    filer === 'write_in'
      ? WRITE_IN_NOTE
      : filer === 'independent'
        ? CERTIFICATE_NOTE
        : DECLARATION_NOTE;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFIED),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? CONVENTION_OR_SIGNATURES : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'independent'
          ? UNAFFILIATED_NOTE
          : filer === 'party_primary'
            ? CONVENTION_OR_SIGNATURES
            : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('pay_filing_fee', 'fee', 'closes_on', [], FEE_NOTE),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const UT_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'county-assessor',
  'district-attorney',
  'county-clerk',
  'sheriff',
  'county-treasurer',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent', 'write_in']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(UT_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const utCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [UT_COUNTY_PARTISAN],
  trackSets: [UT_COUNTY_PARTISAN],
  runPlanOfficeTypes: UT_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    withUtahFilingOfficer(office, contest.date, filingTracks(office, contest, holidays)),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
