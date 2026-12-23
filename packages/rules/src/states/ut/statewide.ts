// Utah's statewide family part (PIPE-rules-api; D-950, D-951): the executive officers, both chambers
// of the Legislature and the federal offices. The regular primary and general elections (Utah Code
// 20A-1-201.5, 20A-1-201), the qualified political party's declaration period (20A-9-201.5) with its
// signature path (20A-9-406, 20A-9-408), the unaffiliated candidate's certificate of nomination
// (20A-9-502, 20A-9-503, 20A-9-504), the write-in declaration (20A-9-601), the deadline rules of
// 20A-1-104, the state canvass (20A-4-306) and the run plan. The holidays are those of
// `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  FRIDAY,
  addDays,
  daysBefore,
  isBusinessDay,
  novemberElectionDay,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { withUtahFilingOfficer } from './filing-officer.ts';

const STATE = 'UT';
const XCODE = 'https://le.utah.gov/xcode/';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** Governor, Lieutenant Governor, Attorney General, State Auditor and State Treasurer. */
export const UT_STATE_EXECUTIVE = 'ut_state_executive';
/** The senators and representatives of the Legislature. */
export const UT_LEGISLATURE = 'ut_legislature';
/** The United States Senators and Representatives. */
export const UT_FEDERAL = 'ut_federal';
/**
 * A partisan office's tracks: the qualified political party's declaration with its signature path
 * (one `party_primary` track), the unaffiliated candidate's certificate of nomination
 * (`independent`) and the write-in declaration.
 */
export const UT_QPP = 'ut_qpp';

const OWN_SCHEDULES: readonly string[] = [UT_STATE_EXECUTIVE, UT_LEGISLATURE, UT_FEDERAL];

/** The first contest year whose filing the part serves: the earliest fixtured contest year. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
/** The first election year whose registered parties an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2024;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/** A citation of one version of a Utah Code section, by the version's page. */
function code(
  section: string,
  page: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  const [title, chapter] = section.split('-');
  const base = section.replace(/\(.*$/, '');
  const [, , number] = base.split('-');
  return {
    citation: `Utah Code ${section}`,
    sourceUrl: `${XCODE}Title${title ?? ''}/Chapter${chapter ?? ''}/C${title ?? ''}-${chapter ?? ''}-S${number ?? ''}_${page}.html`,
    quote,
    validFrom,
    validTo,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** One rule per window of contest dates, each with the version of its section in force then. */
function versions<T>(
  ...windows: readonly (readonly [IsoDate, IsoDate | null, T])[]
): Versioned<T>[] {
  return windows.map(([validFrom, validTo, rule]) => ({ validFrom, validTo, rule }));
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const dayIn = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

// The contest windows the versions below are chosen by (D-330): a filing period opens months
// before its contest, so each window starts on 1 January of the period's election year.
const W2020: IsoDate = '2020-01-01';
const W2021_END: IsoDate = '2021-12-31';
const W2022: IsoDate = '2022-01-01';
const W2023_END: IsoDate = '2023-12-31';
const W2024: IsoDate = '2024-01-01';
const W2025_END: IsoDate = '2025-12-31';
const W2026: IsoDate = '2026-01-01';

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY: readonly Versioned<Citation>[] = versions(
  [
    W2020,
    '2024-04-30',
    code(
      '20A-1-201.5(1)',
      '2021010120210101',
      'The regular primary election shall be held throughout the state on the fourth Tuesday of June of each even numbered year',
      W2020,
      '2024-04-30',
    ),
  ],
  [
    '2024-05-01',
    null,
    code(
      '20A-1-201.5(1)',
      '2024050220240621',
      'The regular primary election shall be held throughout the state on the fourth Tuesday of June of each even numbered year',
      '2024-05-01',
    ),
  ],
);

const GENERAL_DAY: readonly Versioned<Citation>[] = versions(
  [
    W2020,
    '2023-02-26',
    code(
      '20A-1-201(1)',
      '2014040320140513',
      'A regular general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
      W2020,
      '2023-02-26',
    ),
  ],
  [
    '2023-02-27',
    null,
    code(
      '20A-1-201(1)',
      '2023022720230227',
      'A regular general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
      '2023-02-27',
    ),
  ],
);

/** The fourth Tuesday of June (20A-1-201.5(1)). */
export function utPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

/**
 * The registered political parties the Lieutenant Governor's general election certification of
 * the year lists ("REGISTERED POLITICAL PARTIES"), each of which nominates by the regular primary
 * (20A-9-403(1)(b)). A primary is held for a party only where its nomination is contested; the
 * schedule gives each party's primary as the election its candidates file for. The latest list
 * serves the years after it until a later one is read; no list before 2024 was read.
 */
const PRIMARY_PARTIES: readonly Versioned<readonly string[]>[] = versions(
  [
    W2024,
    W2025_END,
    [
      'constitution',
      'democratic',
      'green',
      'independent_american',
      'libertarian',
      'no_labels',
      'republican',
      'united_utah',
      'utah_forward',
    ],
  ],
  [
    W2026,
    null,
    [
      'constitution',
      'democratic',
      'forward',
      'green',
      'independent_american',
      'libertarian',
      'peoples_freedom',
      'republican',
    ],
  ],
);

function partyPrimaries(year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    throw new RangeError(`${STATE}: no list of the parties holding a primary in ${String(year)}`);
  }
  const date = utPrimaryDay(year);
  return selectVersion(PRIMARY_PARTIES, date).map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: selectVersion(PRIMARY_DAY, date),
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  const date = novemberElectionDay(year);
  return {
    date,
    kind: 'general',
    party: null,
    dateCitation: selectVersion(GENERAL_DAY, date),
    electsOutright: false,
  };
}

function partisanContests(year: number): readonly ContestOut[] {
  return [...partyPrimaries(year), general(year)];
}

/**
 * The executive officers hold office for four years (Utah Const. art. VII, sec. 1) and were last
 * elected at the 2024 regular general election (the Lieutenant Governor's 2024 general election
 * certification), so their years are 2024 and each four years after.
 */
const isExecutiveYear = (year: number): boolean => mod(year - 2024, 4) === 0;

/**
 * The Senate's groups as the template's district groups name them (Utah Code 36-1-102(1)): the
 * districts of group A at the 2022 general election, those of group B at the 2024 general
 * election, each for four years (Utah Const. art. VI, sec. 4).
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);
const SENATE_TERM = 4;

function legislatureContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  // The House every even year (Utah Const. art. VI, sec. 3); a senator's group gives the year, and
  // with no group the office's stagger decides (PIPE-expand step 8).
  const group = office.officeTypeId === 'state-senate' ? office.staggerGroup : null;
  if (group === null) {
    return partisanContests(year);
  }
  const first = SENATE_GROUP_FIRST_YEAR.get(group);
  return first !== undefined && mod(year - first, SENATE_TERM) === 0 ? partisanContests(year) : [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case UT_STATE_EXECUTIVE:
      return isExecutiveYear(year) ? partisanContests(year) : [];
    case UT_LEGISLATURE:
      return legislatureContests(office, year);
    case UT_FEDERAL:
      // 20A-1-201(2)(a): the Senators and the Representatives at the regular general election; a
      // Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Days and business days (20A-1-102, 20A-1-104).

/** The holidays of the date's year with the years around it, so a roll or a count finds them all. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * A deadline on a weekend or holiday moves to the next business day: 20A-1-104(3)(b)(iv) in the
 * 2019 text ("the deadline shall be considered to fall on the following business day") and
 * 20A-1-104(4) from 6 May 2026 ("the deadline is extended to the next business day").
 */
function nextBusinessDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

/** The business day `n` business days after `date` (20A-1-104(3)(a) in the 2019 text). */
function businessDaysAfter(date: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  const calendar = calendarAround(date, holidays);
  let day = date;
  let left = n;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, calendar)) {
      left -= 1;
    }
  }
  return day;
}

/** The `n`th business day of January (20A-1-102: a weekday that is not a holiday). */
function nthBusinessDayOfJanuary(year: number, n: number, holidays: StateHolidays): IsoDate {
  const first = nextBusinessDay(dayIn(year, '01-01'), holidays);
  return businessDaysAfter(first, n - 1, holidays);
}

// ---------------------------------------------------------------------------------------------
// The qualified political party's declaration of candidacy (20A-9-201.5, 20A-9-407, 20A-9-408).

type Period = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  /** The notice of intent to gather signatures: its first day, or null where none is given. */
  readonly intentOpens: Computed<IsoDate> | null;
};

type PeriodRule = (year: number, officeTypeId: string, holidays: StateHolidays) => Period;

const DECLARATION_2022 = code(
  '20A-9-201.5(1)',
  '2022022820220228',
  'In 2022, for a qualified political party, the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election begins at 8 a.m. on February 28, 2022, and ends at 5 p.m. on March 4, 2022.',
  W2022,
  W2023_END,
);
const OPENS_2024 = code(
  '20A-9-201.5(2)(a)',
  '2023050320230503',
  'begins at 8:00 a.m. on the later of: (i) January 2 of the year in which the next regular general election is held; or (ii) if January 2 is not a business day, the first business day after January 2; and',
  W2024,
  W2025_END,
);
const CLOSES_2024 = code(
  '20A-9-201.5(2)(b)',
  '2023050320230503',
  'ends at 5 p.m. on the fourth business day after the day on which the filing period begins.',
  W2024,
  W2025_END,
);
const INTENT_2024 = code(
  '20A-9-408(3)(a)',
  '2023050320230503',
  'and before gathering signatures under this section, file with the filing officer on a form approved by the lieutenant governor a notice of intent to gather signatures for candidacy that includes:',
  W2024,
  W2025_END,
);
const OPENS_2026 = code(
  '20A-9-201.5(1)(a)',
  '2026050620260506',
  'begins at 8 a.m. on the first business day in January of an even-numbered year; and',
  W2026,
);
const CLOSES_2026 = code(
  '20A-9-201.5(1)(b)',
  '2026050620260506',
  'ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
  W2026,
);
const INTENT_2026 = code(
  '20A-9-408(3)(a)',
  '2026050620260525',
  'and before gathering signatures under this section, file with the filing officer on a form approved by the lieutenant governor a notice of intent to gather signatures for candidacy that includes:',
  W2026,
);
const US_REP_OPENS_2026 = code(
  '20A-9-201.5(2)(a)',
  '2026050620260506',
  'for the 2026 election year only, the filing period to file a declaration of candidacy for the office of United States representative: (a) begins at 8 a.m. on March 9, 2026; and',
  W2026,
  '2026-12-31',
);
const US_REP_CLOSES_2026 = code(
  '20A-9-201.5(2)(b)',
  '2026050620260506',
  'ends at 5 p.m. on March 13, 2026.',
  W2026,
  '2026-12-31',
);
const US_REP_INTENT_2026 = code(
  '20A-9-408(13)(a)',
  '2026050620260525',
  'file a notice of intent to gather signatures during the period beginning at 8 a.m. on the first business day of January and ending at 5 p.m. on March 13, 2026; and',
  W2026,
  '2026-12-31',
);

/**
 * 2022: fixed by the section. The notice of intent's first day is not given: the text in force on
 * the contest date makes it the declaration period, while the period's own text opened it on 1
 * January.
 */
const PERIOD_2022: PeriodRule = () => ({
  opensOn: computed('2022-02-28', DECLARATION_2022),
  closesOn: computed('2022-03-04', DECLARATION_2022),
  intentOpens: null,
});

/** 2024 and 2025: 2 January or the first business day after it, to the fourth business day after. */
const PERIOD_2024: PeriodRule = (year, _officeTypeId, holidays) => {
  const opens = nextBusinessDay(dayIn(year, '01-02'), holidays);
  return {
    opensOn: computed(opens, OPENS_2024),
    closesOn: computed(businessDaysAfter(opens, 4, holidays), CLOSES_2024),
    intentOpens: computed(opens, INTENT_2024),
  };
};

/** From 2026: the first to the fifth business day of January; 2026's own period for U.S. representative. */
const PERIOD_2026: PeriodRule = (year, officeTypeId, holidays) => {
  if (year === 2026 && officeTypeId === 'us-house') {
    return {
      opensOn: computed('2026-03-09', US_REP_OPENS_2026),
      closesOn: computed('2026-03-13', US_REP_CLOSES_2026),
      intentOpens: computed(nthBusinessDayOfJanuary(year, 1, holidays), US_REP_INTENT_2026),
    };
  }
  const opens = nthBusinessDayOfJanuary(year, 1, holidays);
  return {
    opensOn: computed(opens, OPENS_2026),
    closesOn: computed(nthBusinessDayOfJanuary(year, 5, holidays), CLOSES_2026),
    intentOpens: computed(opens, INTENT_2026),
  };
};

const DECLARATION_PERIOD: readonly Versioned<PeriodRule>[] = versions(
  [W2022, W2023_END, PERIOD_2022],
  [W2024, W2025_END, PERIOD_2024],
  [W2026, null, PERIOD_2026],
);

/** The page of 20A-9-408 in force for each window of contest dates. */
const SIGNATURE_PAGES: readonly Versioned<readonly [string, IsoDate, IsoDate | null]>[] = versions(
  [W2022, W2023_END, ['2022022820220228', W2022, W2023_END]],
  [W2024, W2025_END, ['2023050320230503', W2024, W2025_END]],
  [W2026, null, ['2026050620260525', W2026, null]],
);

const QPP_SIGNATURES: Readonly<Record<string, readonly [string, number, string]>> = {
  statewide: [
    '20A-9-408(8)(b)(i)',
    28_000,
    "for a statewide race, 28,000 signatures of registered voters in the state who are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election;",
  ],
  'us-house': [
    '20A-9-408(8)(b)(ii)',
    7_000,
    "for a congressional district race, 7,000 signatures of registered voters who are residents of the congressional district and are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election;",
  ],
  'state-senate': [
    '20A-9-408(8)(b)(iii)',
    2_000,
    "for a state Senate district race, 2,000 signatures of registered voters who are residents of the state Senate district and are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election;",
  ],
  'state-house': [
    '20A-9-408(8)(b)(iv)',
    1_000,
    "for a state House district race, 1,000 signatures of registered voters who are residents of the state House district and are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election;",
  ],
};

const US_REP_SIGNATURES_2026 = code(
  '20A-9-408(13)(b)',
  '2026050620260525',
  "collect 7,000 signatures of registered voters who are residents of the state and are permitted by the qualified political party to vote for the qualified political party's candidates in a primary election.",
  W2026,
  '2026-12-31',
);

/** The office types elected by the voters of the entire state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'us-senate',
]);

/** The Lieutenant Governor runs as the governor candidate's joint-ticket running mate. */
const RUNNING_MATE_KEY = 'lieutenant-governor';

function signatureKey(officeTypeId: string): string | null {
  if (STATEWIDE_TYPES.has(officeTypeId)) {
    return 'statewide';
  }
  return Object.hasOwn(QPP_SIGNATURES, officeTypeId) ? officeTypeId : null;
}

/**
 * The signature path's count (20A-9-408(8)). A running mate files a letter from the governor
 * candidate and gathers none (20A-9-407(5), 20A-9-408(5)).
 */
function qppSignatures(office: OfficeRef, contest: ContestRef): Computed<SignatureRule> | null {
  if (office.templateKey === RUNNING_MATE_KEY) {
    return null;
  }
  if (yearOf(contest.date) === 2026 && office.officeTypeId === 'us-house') {
    return computed({ kind: 'fixed', count: 7_000 }, US_REP_SIGNATURES_2026);
  }
  const key = signatureKey(office.officeTypeId);
  const entry = key === null ? undefined : QPP_SIGNATURES[key];
  if (entry === undefined) {
    return null;
  }
  const [page, validFrom, validTo] = selectVersion(SIGNATURE_PAGES, contest.date);
  const [section, count, quote] = entry;
  return computed({ kind: 'fixed', count }, code(section, page, quote, validFrom, validTo));
}

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

type PartialWhereTrack = Omit<TrackOut, 'whereToFile'>;

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/**
 * The qualified political party's one `party_primary` track: the declaration period, with the
 * signature path's notice of intent and count on the same track (the convention path files no
 * further paper; the run plan says so). The signatures are due 14 days before the party's own
 * convention (20A-9-408(12)), a day no statute fixes, so `petitionDue` is null. The fee is $50
 * plus a share of the term's total salary (20A-9-201(8)(a)), which `FeeRule` cannot state.
 */
function partyPrimary(ctx: FilingContext): PartialWhereTrack {
  const year = yearOf(ctx.contest.date);
  const period = selectVersion(DECLARATION_PERIOD, ctx.contest.date)(
    year,
    ctx.office.officeTypeId,
    ctx.holidays,
  );
  const runningMate = ctx.office.templateKey === RUNNING_MATE_KEY;
  return {
    ...track('party_primary', period.closesOn),
    opensOn: period.opensOn,
    closesTime: computed('17:00', period.closesOn.citation),
    petitionOpens: runningMate ? null : period.intentOpens,
    signatures: qppSignatures(ctx.office, ctx.contest),
  };
}

// ---------------------------------------------------------------------------------------------
// The unaffiliated candidate (20A-9-501 to 20A-9-504).

type Unaffiliated = {
  readonly opensOn: Computed<IsoDate> | null;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<string> | null;
  readonly signaturesPage: readonly [string, IsoDate, IsoDate | null];
  readonly signaturesSection: string;
};

type UnaffiliatedRule = (ctx: FilingContext) => Unaffiliated;

const UNAFFILIATED_2020 = code(
  '20A-9-503(1)(a)(i)',
  '2020051220200512',
  'between the second Friday in March and the close of normal office hours on the third Thursday in March of the year in which the regular general election will be held:',
  W2020,
  W2021_END,
);
const UNAFFILIATED_2022 = code(
  '20A-9-503(1)(a)(i)',
  '2022030320220303',
  'during the declaration of candidacy filing period described in Section 20A-9-201.5',
  W2022,
  W2023_END,
);
const UNAFFILIATED_OPENS_2024 = code(
  '20A-9-502(5)(a)',
  '2024022820240501',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the declaration of candidacy period described in Section 20A-9-201.5',
  W2024,
  W2025_END,
);
const UNAFFILIATED_CLOSES_2024 = code(
  '20A-9-502(5)(a)',
  '2024022820240501',
  'no later than 5 p.m. on June 15 of the year in which the election will be held:',
  W2024,
  W2025_END,
);
const UNAFFILIATED_OPENS_2026 = code(
  '20A-9-502(5)(a)',
  '2026050620260525',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the applicable declaration of candidacy period described in Section 20A-9-201.5',
  W2026,
);
const UNAFFILIATED_CLOSES_2026 = code(
  '20A-9-502(5)(a)',
  '2026050620260525',
  'no later than 5 p.m. on June 15 of the year in which the election will be held:',
  W2026,
);
const RUNNING_MATE_UNAFFILIATED = code(
  '20A-9-504(1)(b)',
  '2024022820240501',
  'The unaffiliated lieutenant governor candidate shall, before 5 p.m. no later than June 15 of the regular general election year, file as an unaffiliated candidate by following the procedures and requirements of this part.',
  W2024,
);

/** 2020: the second Friday to the third Thursday of March, closing at the end of office hours. */
const UNAFFILIATED_RULE_2020: UnaffiliatedRule = ({ contest }) => {
  const year = yearOf(contest.date);
  return {
    opensOn: computed(nthWeekdayOfMonth(year, 3, FRIDAY, 2), UNAFFILIATED_2020),
    closesOn: computed(nthWeekdayOfMonth(year, 3, THURSDAY, 3), UNAFFILIATED_2020),
    closesTime: null,
    signaturesPage: ['2018022120180221', W2020, W2021_END],
    signaturesSection: '20A-9-502(5)(a)(i)',
  };
};

/** 2022: the qualified political party's declaration period of 20A-9-201.5. */
const UNAFFILIATED_RULE_2022: UnaffiliatedRule = () => ({
  opensOn: computed('2022-02-28', UNAFFILIATED_2022),
  closesOn: computed('2022-03-04', UNAFFILIATED_2022),
  closesTime: computed('17:00', DECLARATION_2022),
  signaturesPage: ['2022022820220228', W2022, W2023_END],
  signaturesSection: '20A-9-502(5)(a)(i)',
});

/** June 15, moved off a weekend or holiday; from the declaration period's first day. */
function june15(
  ctx: FilingContext,
  opens: Citation,
  closes: Citation,
  signaturesPage: readonly [string, IsoDate, IsoDate | null],
): Unaffiliated {
  const year = yearOf(ctx.contest.date);
  const period = selectVersion(DECLARATION_PERIOD, ctx.contest.date)(
    year,
    'state-house',
    ctx.holidays,
  );
  const runningMate = ctx.office.templateKey === RUNNING_MATE_KEY;
  const closing = runningMate ? RUNNING_MATE_UNAFFILIATED : closes;
  return {
    opensOn: runningMate ? null : computed(period.opensOn.value, opens),
    closesOn: computed(nextBusinessDay(dayIn(year, '06-15'), ctx.holidays), closing),
    closesTime: computed('17:00', closing),
    signaturesPage,
    signaturesSection: '20A-9-502(5)(a)(ii)(A)',
  };
}

const UNAFFILIATED_RULE_2024: UnaffiliatedRule = (ctx) =>
  june15(ctx, UNAFFILIATED_OPENS_2024, UNAFFILIATED_CLOSES_2024, [
    '2024022820240501',
    W2024,
    W2025_END,
  ]);

const UNAFFILIATED_RULE_2026: UnaffiliatedRule = (ctx) =>
  june15(ctx, UNAFFILIATED_OPENS_2026, UNAFFILIATED_CLOSES_2026, ['2026050620260525', W2026, null]);

const UNAFFILIATED: readonly Versioned<UnaffiliatedRule>[] = versions(
  [W2020, W2021_END, UNAFFILIATED_RULE_2020],
  [W2022, W2023_END, UNAFFILIATED_RULE_2022],
  [W2024, W2025_END, UNAFFILIATED_RULE_2024],
  [W2026, null, UNAFFILIATED_RULE_2026],
);

const UNAFFILIATED_STATEWIDE_SIGNATURES =
  'at least 1,000 registered voters residing within the state when the nomination is for an office to be filled by the voters of the entire state; or';

/**
 * The certificate of nomination and its signatures, due together. A district office's count is
 * 300 or 5% of the district's registered voters, whichever is less, which `SignatureRule` cannot
 * state, so only the statewide count is given.
 */
function unaffiliated(ctx: FilingContext): PartialWhereTrack {
  if (ctx.office.templateKey === RUNNING_MATE_KEY && ctx.contest.date < W2024) {
    throw new RangeError(
      `${STATE}: no unaffiliated running mate rule read for ${ctx.contest.date}`,
    );
  }
  const rule = selectVersion(UNAFFILIATED, ctx.contest.date)(ctx);
  const [page, validFrom, validTo] = rule.signaturesPage;
  const signatures = STATEWIDE_TYPES.has(ctx.office.officeTypeId)
    ? computed<SignatureRule>(
        { kind: 'fixed', count: 1_000 },
        code(rule.signaturesSection, page, UNAFFILIATED_STATEWIDE_SIGNATURES, validFrom, validTo),
      )
    : null;
  return {
    ...track('independent', rule.closesOn),
    opensOn: rule.opensOn,
    closesTime: rule.closesTime,
    petitionDue: rule.closesOn,
    signatures,
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in candidate (20A-9-601).

type WriteInRule = { readonly citation: Citation; readonly direction: 'next' | 'previous' };

const WRITE_IN: readonly Versioned<WriteInRule>[] = versions(
  [
    W2020,
    '2024-04-30',
    {
      direction: 'next',
      citation: code(
        '20A-9-601(1)(a)',
        '2019051420190514',
        'before 5 p.m. no later than 65 days before the regular general election or a municipal general election in which the individual intends to be a write-in candidate.',
        W2020,
        '2024-04-30',
      ),
    },
  ],
  [
    '2024-05-01',
    '2025-05-06',
    {
      direction: 'next',
      citation: code(
        '20A-9-601(1)(a)',
        '2024050120240501',
        'before 5 p.m. no later than 65 days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
        '2024-05-01',
        '2025-05-06',
      ),
    },
  ],
  [
    '2025-05-07',
    null,
    {
      direction: 'previous',
      citation: code(
        '20A-9-601(1)(a)',
        '2025050720250507',
        'no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
        '2025-05-07',
      ),
    },
  ],
);

/**
 * 65 days before the general election: to 6 May 2025 moved to the following business day by
 * 20A-1-104; from 7 May 2025 the last business day at least 65 calendar days before.
 */
function writeIn(ctx: FilingContext): PartialWhereTrack {
  const rule = selectVersion(WRITE_IN, ctx.contest.date);
  const day = daysBefore(ctx.contest.date, 65);
  const closes =
    rule.direction === 'next'
      ? nextBusinessDay(day, ctx.holidays)
      : roll(day, 'previous_business_day', calendarAround(day, ctx.holidays));
  return {
    ...track('write_in', computed(closes, rule.citation)),
    closesTime: computed('17:00', rule.citation),
    signatures: computed({ kind: 'none' }, rule.citation),
  };
}

function filingTracks(ctx: FilingContext): readonly PartialWhereTrack[] {
  if (ctx.office.trackSet !== UT_QPP) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx)];
    case 'general':
      return [unaffiliated(ctx), writeIn(ctx)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322).

const CANVASS: readonly Versioned<Citation>[] = versions(
  ...(
    [
      ['2019051420190514', W2020, '2022-03-02'],
      ['2022030320220303', '2022-03-03', '2024-04-30'],
      ['2024050120240501', '2024-05-01', '2025-05-06'],
      ['2025050720250507', '2025-05-07', null],
    ] as const
  ).map(
    ([page, from, to]) =>
      [
        from,
        to,
        code('20A-4-306(1)(a)(i)', page, 'on the fourth Monday of November, at noon; or', from, to),
      ] as const,
  ),
);

/**
 * The state board of canvassers convenes on the fourth Monday of November (20A-4-306(1)(a)(i)) and
 * computes the vote for every office voted on statewide or in two or more counties. The primary's
 * canvass is not given: no section read fixes its day.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (!OWN_SCHEDULES.includes(office.schedule) || contest.kind !== 'general') {
    return null;
  }
  const year = yearOf(contest.date);
  return computed(nthWeekdayOfMonth(year, 11, MONDAY, 4), selectVersion(CANVASS, contest.date));
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// Election Code's words where a step needs them, and the state office candidate's personal campaign
// committee after the declaration. The committee is selected with no deadline the code states, so
// that step has no anchor.

/** The office types of this family whose run plan the part answers. */
export const UT_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
];

/** The state office candidates of 20A-11-202 (a legislative candidate keeps an account instead). */
const STATE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
]);

/** The day the last of the quoted texts came into force (20A-9-502, 25 May 2026). */
const RUN_PLAN_FROM: IsoDate = '2026-05-25';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, page: string, quote: string): Note {
  const citation = code(section, page, quote, RUN_PLAN_FROM);
  return { quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const ELIGIBLE = note(
  '20A-9-201(1)',
  '2026050620260506',
  'Before filing a declaration of candidacy for election to any office, an individual shall: (a) be a United States citizen; (b) meet the legal requirements of that office; and',
);
const CONVENTION_OR_SIGNATURES = note(
  '20A-9-406(3)',
  '2026050620260506',
  'an individual may only seek the nomination of the qualified political party by using a method described in Section 20A-9-407, Section 20A-9-408, or both;',
);
const UNAFFILIATED_BALLOT = note(
  '20A-9-501(1)(a)',
  '1800010118000101',
  'Candidates for public office who do not wish to affiliate with a registered political party may obtain a position on the ballot by following the procedures and requirements of this part.',
);
const UNAFFILIATED_SIGNATURES = note(
  '20A-9-502(5)(a)',
  '2026050620260525',
  'no later than 5 p.m. on June 15 of the year in which the election will be held:',
);
const COMMITTEE = note(
  '20A-11-202(1)(a)(i)',
  '2022030320220303',
  "Each state office candidate shall select no more than one personal campaign committee, consisting of one or more persons, to receive contributions, make expenditures, and file reports connected with the candidate's campaign.",
);
const FEE = note(
  '20A-9-201(8)(a)',
  '2026050620260506',
  'the fee for filing a declaration of candidacy is: (i) $50 for candidates for the local school district board; and (ii) $50 plus 1/8 of 1% of the total salary for the full term of office legally paid to the person holding the office for all other federal, state, and county offices.',
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function utRunPlan(officeTypeId: string, track: TrackKind | null): RunPlanTemplate {
  const unaffiliatedFiler = track === 'independent';
  const committee = STATE_OFFICE_TYPES.has(officeTypeId)
    ? [step('register_committee', 'always', null, ['finance_registration'], COMMITTEE)]
    : [];
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        unaffiliatedFiler ? UNAFFILIATED_BALLOT : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        unaffiliatedFiler ? UNAFFILIATED_SIGNATURES : CONVENTION_OR_SIGNATURES,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      ...committee,
      step('pay_filing_fee', 'fee', 'closes_on', [], FEE),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // A declaration is sworn before a notary (20A-9-201(7)) at a cost no statute states; no paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!UT_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  return utRunPlan(officeTypeId, track);
}

// ---------------------------------------------------------------------------------------------
// The part.

export const utStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [UT_QPP],
  runPlanOfficeTypes: UT_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    withUtahFilingOfficer(office, contest.date, filingTracks({ office, contest, holidays })),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
