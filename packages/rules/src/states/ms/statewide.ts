// Mississippi's statewide family part (PIPE-rules-api; D-950, D-951): the statewide officers, the
// Public Service and Transportation Commissioners, the Legislature, the federal offices and the
// member-elected trustees of the Public Employees' Retirement System. The quadrennial state cycle
// (Miss. Const. sections 140 and 252; Miss. Code Ann. 23-15-191 and 23-15-193), the congressional
// primaries (23-15-1031, 23-15-1083) and the federal general (2 U.S.C. 7), the first and second
// primaries and the general runoff (D-322), the qualifying deadlines and their next-business-day rule
// (23-15-299), the independents' petitions (23-15-359) and the qualifying fees (23-15-297), and the
// run plan. The holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackOut,
} from '../../types.ts';
import { legislativeGuide } from './candidate-guide.ts';
import { publishedQualifying, withPublishedDay } from './qualifying.ts';

const STATE = 'MS';

// ---------------------------------------------------------------------------------------------
// Sources. The codified Mississippi Code is published by a vendor whose terms page refuses automated
// reading, so each section is read in the Legislature's own printing of the act that last amended
// it, or of a later bill that prints the section unchanged, on billstatus.ls.state.ms.us.

const CONSTITUTION =
  'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf';
/** Laws 2024, Senate Bill 2144 (runoffs four weeks after the first election), from 1 January 2025. */
const SB2144 = 'https://billstatus.ls.state.ms.us/documents/2024/pdf/SB/2100-2199/SB2144SG.pdf';
/** 2024 Senate Bill 2144 as introduced: prints 23-15-191, 23-15-1031 and 23-15-1083 as in force in 2024. */
const SB2144_INTRODUCED =
  'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2100-2199/SB2144IN.htm';
/** Laws 2025, House Bill 291 (a majority for every 23-15-193 office), from 1 July 2025. */
const HB291 = 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0200-0299/HB0291SG.pdf';
/** Laws 2025, House Bill 293 (congressional primaries in March), from 1 July 2025. */
const HB293 = 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0200-0299/HB0293SG.pdf';
/** Laws 2025, House Bill 811 (23-15-299 as amended last in the 2025 session), from 1 July 2025. */
const HB811 = 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0800-0899/HB0811SG.pdf';
/** 2025 House Bill 811 as introduced: prints 23-15-299 and 23-15-359 as in force before 1 July 2025. */
const HB811_INTRODUCED =
  'https://billstatus.ls.state.ms.us/documents/2025/html/HB/0800-0899/HB0811IN.htm';
/** Laws 2022, Senate Bill 2358 (23-15-297, the qualifying fees), from 1 July 2022. */
const SB2358 = 'https://billstatus.ls.state.ms.us/documents/2022/pdf/SB/2300-2399/SB2358SG.pdf';
/** The Secretary of State's 2023 Candidate Qualifying Guide (the three-week second primary). */
const GUIDE_2023 =
  'https://www.sos.ms.gov/content/documents/elections/2023/2023%20Candidate%20Qualifying%20Guide.pdf';
const US_CODE_2_7 =
  'https://www.govinfo.gov/content/pkg/USCODE-2023-title2/html/USCODE-2023-title2-chap1-sec7.htm';

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2023-01-01';
/** Laws 2024, SB 2144: "The remainder of this act shall take effect and be in force from and after January 1, 2025." */
const SB2144_FROM: IsoDate = '2025-01-01';
const BEFORE_SB2144: IsoDate = '2024-12-31';
/** Laws 2025, HB 291, HB 293 and HB 811: "in force from and after July 1, 2025." */
const ACTS_2025_FROM: IsoDate = '2025-07-01';
const BEFORE_ACTS_2025: IsoDate = '2025-06-30';
/** Laws 2022, SB 2358 (23-15-297): "in force from and after July 1, 2022." */
const SB2358_FROM: IsoDate = '2022-07-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The statewide officers (Miss. Const. section 140; 23-15-193(1)). */
export const MS_STATE = 'ms_state';
/** The Public Service and Transportation Commissioners, each elected from a Supreme Court district. */
export const MS_STATE_DISTRICT = 'ms_state_district';
/** The Senators and Representatives in the Legislature. */
export const MS_LEGISLATURE = 'ms_legislature';
/** The United States Senators and Representatives. */
export const MS_FEDERAL = 'ms_federal';
/** The member-elected trustees of the Public Employees' Retirement System: elected by the system. */
export const MS_PENSION_BOARD = 'ms_pension_board';

/** A partisan office's tracks: party qualifying for the first primary, and the independent petition. */
export const MS_PARTISAN = 'ms_partisan';
/** No filing with an election official: the retirement system runs its own trustee elections. */
export const MS_PENSION_BOARD_FILING = 'ms_pension_board';

const OWN_SCHEDULES: readonly string[] = [
  MS_STATE,
  MS_STATE_DISTRICT,
  MS_LEGISLATURE,
  MS_FEDERAL,
  MS_PENSION_BOARD,
];
const STATE_CYCLE: readonly string[] = [MS_STATE, MS_STATE_DISTRICT, MS_LEGISLATURE];

// ---------------------------------------------------------------------------------------------
// The quadrennial state cycle (2023 and every four years thereafter).

const isStateYear = (year: number): boolean => mod(year - 2023, 4) === 0;

const STATEWIDE_GENERAL = cite(
  'Miss. Const. art. 5, sec. 140',
  CONSTITUTION,
  'The Governor of the state and all statewide elected officials shall be elected by the people in a general election to be held: on the first Tuesday after the first Monday of November 2023, and on the first Tuesday after the first Monday of November in every fourth year thereafter.',
);
const GENERAL_ELECTION = cite(
  'Miss. Const. art. 12, sec. 252',
  CONSTITUTION,
  'A general election for all elective officers shall be held on the Tuesday next after the first Monday of November, A.D. 1895, and every four years thereafter;',
);

type PrimaryDays = {
  readonly first: Citation;
  readonly second: Citation;
  readonly weeks: number;
};

/** The first primary and the second (23-15-191), three weeks after before SB 2144 and four after it. */
const STATE_PRIMARIES: readonly Versioned<PrimaryDays>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_SB2144,
    rule: {
      first: cite(
        'Miss. Code Ann. 23-15-191 (as printed in 2024 Senate Bill 2144, as introduced)',
        SB2144_INTRODUCED,
        'The first primary shall be held on the first Tuesday after the first Monday of August preceding any regular or general election;',
        SERVED_FROM,
        BEFORE_SB2144,
      ),
      second: cite(
        'Miss. Code Ann. 23-15-191 (Secretary of State, 2023 Candidate Qualifying Guide)',
        GUIDE_2023,
        'A political party candidate participates in the Primary Election (and possibly the Primary Runoff Election three weeks thereafter)',
        SERVED_FROM,
        BEFORE_SB2144,
      ),
      weeks: 3,
    },
  },
  {
    validFrom: SB2144_FROM,
    validTo: null,
    rule: {
      first: cite(
        'Miss. Code Ann. 23-15-191 (as amended by Laws 2024, SB 2144, sec. 1)',
        SB2144,
        'The first primary shall be held on the first Tuesday after the first Monday of August preceding any regular or general election;',
        SB2144_FROM,
      ),
      second: cite(
        'Miss. Code Ann. 23-15-191 (as amended by Laws 2024, SB 2144, sec. 1)',
        SB2144,
        'and the second primary shall be held * * * four (4) weeks thereafter.',
        SB2144_FROM,
      ),
      weeks: 4,
    },
  },
];

type GeneralRunoff = {
  /** The schedules whose offices need a majority at the general election. */
  readonly schedules: readonly string[];
  readonly weeks: number;
  readonly citation: Citation;
};

/**
 * The general election runoff of 23-15-193(2): before HB 291 for "the state officers" only, the
 * statewide officers of Miss. Const. section 140; from HB 291 for every office of 23-15-193(1).
 */
const GENERAL_RUNOFFS: readonly Versioned<GeneralRunoff>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      schedules: [MS_STATE],
      weeks: 3,
      citation: cite(
        'Miss. Code Ann. 23-15-193(2) (through December 31, 2024, as printed in Laws 2025, HB 291, sec. 1)',
        HB291,
        'The state officers that receive a majority of votes cast for the office at the general election shall be elected. If no candidate receives a majority number of votes cast at the election, then the two (2) candidates who receive the highest number of votes cast shall have their names placed on the ballot for the runoff election to be held three (3) weeks later.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      schedules: STATE_CYCLE,
      weeks: 4,
      citation: cite(
        'Miss. Code Ann. 23-15-193(2) (as amended by Laws 2025, HB 291, sec. 1)',
        HB291,
        'If no candidate receives a majority number of votes cast at the election, then the two (2) candidates who receive the highest number of votes cast shall have their names placed on the ballot for the runoff election to be held four (4) weeks later.',
        ACTS_2025_FROM,
      ),
    },
  },
];

/**
 * The parties that hold party primaries: the Democratic and Republican primaries of the 2022 and 2023
 * results the Secretary of State publishes in the Mississippi Official and Statistical Register
 * 2024-2028 ("DEMOCRATIC PRIMARY", "REPUBLICAN PRIMARY"). Each holds its own first and second primary
 * for every partisan office (23-15-191).
 */
const PRIMARY_PARTIES = ['republican', 'democratic'] as const;

/** The first Tuesday after the first Monday of August (23-15-191). */
function statePrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 1), TUESDAY);
}

/** The first Tuesday after the first Monday of November. */
function novemberDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

function partyContests(
  date: IsoDate,
  kind: 'primary' | 'primary_runoff',
  citation: Citation,
): readonly ContestOut[] {
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind,
    party,
    dateCitation: citation,
    electsOutright: false,
  }));
}

function stateCycleContests(schedule: string, year: number): readonly ContestOut[] {
  if (!isStateYear(year)) {
    return [];
  }
  const primary = statePrimaryDay(year);
  const primaries = selectVersion(STATE_PRIMARIES, primary);
  const generalDay = novemberDay(year);
  const general: ContestOut = {
    date: generalDay,
    kind: 'general',
    party: null,
    dateCitation: schedule === MS_STATE ? STATEWIDE_GENERAL : GENERAL_ELECTION,
    electsOutright: false,
  };
  const runoff = selectVersion(GENERAL_RUNOFFS, generalDay);
  const generalRunoff: readonly ContestOut[] = runoff.schedules.includes(schedule)
    ? [
        {
          date: addDays(generalDay, 7 * runoff.weeks),
          kind: 'general_runoff',
          party: null,
          dateCitation: runoff.citation,
          electsOutright: false,
        },
      ]
    : [];
  return [
    ...partyContests(primary, 'primary', primaries.first),
    ...partyContests(addDays(primary, 7 * primaries.weeks), 'primary_runoff', primaries.second),
    general,
    ...generalRunoff,
  ];
}

// ---------------------------------------------------------------------------------------------
// The federal offices (even years).

const isPresidentialYear = (year: number): boolean => mod(year, 4) === 0;

const FEDERAL_GENERAL = cite(
  '2 U.S.C. 7',
  US_CODE_2_7,
  'The Tuesday next after the 1st Monday in November, in every even numbered year, is established as the day for the election, in each of the States and Territories of the United States, of Representatives and Delegates to the Congress commencing on the 3d day of January next thereafter.',
);

type CongressionalPrimary = {
  /** The month of the first primary: March (second Tuesday) or June (first Tuesday). */
  readonly inMarch: (year: number) => boolean;
  readonly first: Citation;
  readonly firstInMarch: Citation;
  readonly second: Citation;
  readonly weeks: number;
};

const SECOND_TUESDAY_IN_MARCH_2024 = cite(
  'Miss. Code Ann. 23-15-1083 (as printed in 2024 Senate Bill 2144, as introduced)',
  SB2144_INTRODUCED,
  'the first primary election for congressmen, and senators, if senators are to be elected, shall be held on the second Tuesday in March',
  SERVED_FROM,
  BEFORE_SB2144,
);

/** The congressional primaries (23-15-1031, 23-15-1083), before and after HB 293 (D-330). */
const CONGRESSIONAL_PRIMARIES: readonly Versioned<CongressionalPrimary>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      inMarch: isPresidentialYear,
      first: cite(
        'Miss. Code Ann. 23-15-1031 (as printed in 2024 Senate Bill 2144, as introduced)',
        SB2144_INTRODUCED,
        'the first primary election for Congressmen shall be held on the first Tuesday in June of the years in which congressmen are elected',
        SERVED_FROM,
        BEFORE_SB2144,
      ),
      firstInMarch: SECOND_TUESDAY_IN_MARCH_2024,
      second: cite(
        'Miss. Code Ann. 23-15-1031 (Secretary of State, 2023 Candidate Qualifying Guide)',
        GUIDE_2023,
        'A political party candidate participates in the Primary Election (and possibly the Primary Runoff Election three weeks thereafter)',
        SERVED_FROM,
        BEFORE_SB2144,
      ),
      weeks: 3,
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      inMarch: () => true,
      first: cite(
        'Miss. Code Ann. 23-15-1031 (as amended by Laws 2025, HB 293, sec. 1)',
        HB293,
        'Except as provided by Section 23-15-1081, the first primary election for * * * Representatives in the Congress of the United States shall be held on the * * * second Tuesday in * * * March of the years in which * * * Representatives in the Congress of the United States are elected,',
        ACTS_2025_FROM,
      ),
      firstInMarch: cite(
        'Miss. Code Ann. 23-15-1083 (as amended by Laws 2024, SB 2144, sec. 7)',
        SB2144,
        'the first primary election for congressmen, and senators, if senators are to be elected, shall be held on the second Tuesday in March, and the second primary, when one is necessary, shall be held * * * four (4) weeks thereafter,',
        ACTS_2025_FROM,
      ),
      second: cite(
        'Miss. Code Ann. 23-15-1031 (as amended by Laws 2025, HB 293, sec. 1)',
        HB293,
        'and a second primary, if necessary, shall be held four (4) weeks thereafter.',
        ACTS_2025_FROM,
      ),
      weeks: 4,
    },
  },
];

/** The second Tuesday in March, or (before HB 293, in a year with no presidential election) the first Tuesday in June. */
function congressionalPrimary(year: number): { date: IsoDate; citation: Citation } {
  const marchDay = nthWeekdayOfMonth(year, 3, TUESDAY, 2);
  const juneDay = nthWeekdayOfMonth(year, 6, TUESDAY, 1);
  // The version is chosen by the year's March day: both versions agree on it in presidential years.
  const rule = selectVersion(
    CONGRESSIONAL_PRIMARIES,
    isPresidentialYear(year) ? marchDay : juneDay,
  );
  if (isPresidentialYear(year)) {
    return { date: marchDay, citation: rule.firstInMarch };
  }
  return rule.inMarch(year)
    ? { date: marchDay, citation: rule.first }
    : { date: juneDay, citation: rule.first };
}

function federalContests(year: number): readonly ContestOut[] {
  if (mod(year, 2) !== 0) {
    return [];
  }
  const primary = congressionalPrimary(year);
  const rule = selectVersion(CONGRESSIONAL_PRIMARIES, primary.date);
  // A Senate class's years come from its stagger (PIPE-expand step 8); the general elects by plurality.
  return [
    ...partyContests(primary.date, 'primary', primary.citation),
    ...partyContests(addDays(primary.date, 7 * rule.weeks), 'primary_runoff', rule.second),
    {
      date: novemberDay(year),
      kind: 'general',
      party: null,
      dateCitation: FEDERAL_GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MS_STATE:
    case MS_STATE_DISTRICT:
    case MS_LEGISLATURE:
      return stateCycleContests(office.schedule, year).map((c) => withPublishedDay(office, c));
    case MS_FEDERAL:
      return federalContests(year);
    // The retirement system's board sets its own election dates: no contest is generated (P5 item 3).
    case MS_PENSION_BOARD:
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Qualifying (23-15-297, 23-15-299, 23-15-359).

const FIVE_PM_STATE_BEFORE = cite(
  'Miss. Code Ann. 23-15-299(1)(a) (as printed in 2025 House Bill 811, as introduced)',
  HB811_INTRODUCED,
  'shall be paid by each candidate who seeks a nomination in the political party election to the secretary of the state executive committee with which the candidate is affiliated by 5:00 p.m. on February 1 of the year in which the primary election for the office is held',
  SERVED_FROM,
  BEFORE_ACTS_2025,
);
const FIVE_PM_STATE_AFTER = cite(
  'Miss. Code Ann. 23-15-299(1)(a) (as amended by Laws 2025, HB 811, sec. 1)',
  HB811,
  'shall be paid by each candidate who seeks a nomination in the political party election to the secretary of the state executive committee with which the candidate is affiliated by 5:00 p.m. on February 1 of the year in which the primary election for the office is held',
  ACTS_2025_FROM,
);

type Qualifying = {
  /** The day the paper and fee may first be filed, or null. */
  readonly opens: (year: number) => IsoDate | null;
  /** The deadline before the weekend-and-holiday rule. */
  readonly due: (year: number) => IsoDate;
  readonly opensCitation: Citation | null;
  readonly dueCitation: Citation;
  readonly timeCitation: Citation;
  readonly whereToFile: Computed<string>;
};

const JANUARY_1 = (year: number): IsoDate => `${String(year)}-01-01`;
const FEBRUARY_1 = (year: number): IsoDate => `${String(year)}-02-01`;

/** Party candidates for the state cycle's offices (23-15-299(1)(a)). */
const STATE_PARTY: readonly Versioned<Qualifying>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      opens: JANUARY_1,
      due: FEBRUARY_1,
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(a) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(a) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      timeCitation: FIVE_PM_STATE_BEFORE,
      whereToFile: computed(
        "the secretary of the state executive committee of the candidate's party",
        FIVE_PM_STATE_BEFORE,
      ),
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      opens: JANUARY_1,
      due: FEBRUARY_1,
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(a) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        ACTS_2025_FROM,
      ),
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(a) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        ACTS_2025_FROM,
      ),
      timeCitation: FIVE_PM_STATE_AFTER,
      whereToFile: computed(
        "the secretary of the state executive committee of the candidate's party",
        FIVE_PM_STATE_AFTER,
      ),
    },
  },
];

const INDEPENDENT_STATE_BEFORE = cite(
  'Miss. Code Ann. 23-15-299(1)(b) (as printed in 2025 House Bill 811, as introduced)',
  HB811_INTRODUCED,
  'shall be paid by each independent candidate or special election candidate to the Secretary of State by 5:00 p.m. on February 1 of the year in which the primary election for the office is held',
  SERVED_FROM,
  BEFORE_ACTS_2025,
);
const INDEPENDENT_STATE_AFTER = cite(
  'Miss. Code Ann. 23-15-299(1)(b) (as amended by Laws 2025, HB 811, sec. 1)',
  HB811,
  'shall be paid by each independent candidate or special election candidate to the Secretary of State by 5:00 p.m. on February 1 of the year in which the primary election for the office is held',
  ACTS_2025_FROM,
);

/** Independent candidates for the state cycle's offices (23-15-299(1)(b), 23-15-359(3)). */
const STATE_INDEPENDENT: readonly Versioned<Qualifying>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      opens: JANUARY_1,
      due: FEBRUARY_1,
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(b) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(b) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (b) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      timeCitation: INDEPENDENT_STATE_BEFORE,
      whereToFile: computed('the Secretary of State', INDEPENDENT_STATE_BEFORE),
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      opens: JANUARY_1,
      due: FEBRUARY_1,
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(b) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        ACTS_2025_FROM,
      ),
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(1)(b) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (b) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        ACTS_2025_FROM,
      ),
      timeCitation: INDEPENDENT_STATE_AFTER,
      whereToFile: computed('the Secretary of State', INDEPENDENT_STATE_AFTER),
    },
  },
];

/** The second Tuesday in March of a congressional primary year. */
const marchPrimary = (year: number): IsoDate => nthWeekdayOfMonth(year, 3, TUESDAY, 2);

const FEDERAL_PARTY_BEFORE = cite(
  'Miss. Code Ann. 23-15-299(3)(a) (as printed in 2025 House Bill 811, as introduced)',
  HB811_INTRODUCED,
  'must be paid by each candidate who seeks a nomination in the political party election to the secretary of the state executive committee with which the candidate is affiliated by 5:00 p.m. sixty (60) days before the presidential preference primary in years in which a presidential preference primary is held;',
  SERVED_FROM,
  BEFORE_ACTS_2025,
);
const FEDERAL_PARTY_AFTER = cite(
  'Miss. Code Ann. 23-15-299(3)(a) (as amended by Laws 2025, HB 811, sec. 1)',
  HB811,
  'must be paid by each candidate who seeks a nomination in the political party election to the secretary of the state executive committee with which the candidate is affiliated by 5:00 p.m. * * * seventy-five (75) days before the * * * congressional preference primary * * *;',
  ACTS_2025_FROM,
);
const FEDERAL_INDEPENDENT_BEFORE = cite(
  'Miss. Code Ann. 23-15-299(3)(b) (as printed in 2025 House Bill 811, as introduced)',
  HB811_INTRODUCED,
  'must be paid by each independent candidate or special election candidate to the Secretary of State by 5:00 p.m. sixty (60) days before the presidential preference primary in years in which a presidential preference primary is held;',
  SERVED_FROM,
  BEFORE_ACTS_2025,
);
const FEDERAL_INDEPENDENT_AFTER = cite(
  'Miss. Code Ann. 23-15-299(3)(b) (as amended by Laws 2025, HB 811, sec. 1)',
  HB811,
  'must be paid by each independent candidate or special election candidate to the Secretary of State by 5:00 p.m. * * * seventy-five (75) days before the * * * congressional preference primary in years in which a * * * congressional preference primary is held;',
  ACTS_2025_FROM,
);

/**
 * The federal offices' qualifying (23-15-299(3)): before HB 811, sixty days before the presidential
 * preference primary (the second Tuesday in March) in a presidential year and March 1 in another;
 * from HB 811, seventy-five days before the congressional primary, opening December 1 of the year
 * before for party candidates. Independents' opening day differs between HB 293 ("December 1 of the
 * year * * * before") and HB 811 ("December 1 of the year in which"), so it is not given.
 */
const FEDERAL_PARTY: readonly Versioned<Qualifying>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      opens: JANUARY_1,
      // Within the served years the only federal primary before HB 811 is 2024's, a presidential year.
      due: (year) => daysBefore(marchPrimary(year), 60),
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(3)(a) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      dueCitation: FEDERAL_PARTY_BEFORE,
      timeCitation: FEDERAL_PARTY_BEFORE,
      whereToFile: computed(
        "the secretary of the state executive committee of the candidate's party",
        FEDERAL_PARTY_BEFORE,
      ),
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      opens: (year) => `${String(year - 1)}-12-01`,
      due: (year) => daysBefore(marchPrimary(year), 75),
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(3)(a) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'however, no such assessments may be paid before * * * December 1 of the year * * * before the primary election for the office is held.',
        ACTS_2025_FROM,
      ),
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(3)(a) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'If * * * seventy-five (75) days before the * * * congressional preference primary in years in which a * * * congressional preference primary * * * occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        ACTS_2025_FROM,
      ),
      timeCitation: FEDERAL_PARTY_AFTER,
      whereToFile: computed(
        "the secretary of the state executive committee of the candidate's party",
        FEDERAL_PARTY_AFTER,
      ),
    },
  },
];

const FEDERAL_INDEPENDENT: readonly Versioned<Qualifying>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACTS_2025,
    rule: {
      opens: JANUARY_1,
      // Within the served years the only federal primary before HB 811 is 2024's, a presidential year.
      due: (year) => daysBefore(marchPrimary(year), 60),
      opensCitation: cite(
        'Miss. Code Ann. 23-15-299(3)(b) (as printed in 2025 House Bill 811, as introduced)',
        HB811_INTRODUCED,
        'however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.',
        SERVED_FROM,
        BEFORE_ACTS_2025,
      ),
      dueCitation: FEDERAL_INDEPENDENT_BEFORE,
      timeCitation: FEDERAL_INDEPENDENT_BEFORE,
      whereToFile: computed('the Secretary of State', FEDERAL_INDEPENDENT_BEFORE),
    },
  },
  {
    validFrom: ACTS_2025_FROM,
    validTo: null,
    rule: {
      opens: () => null,
      due: (year) => daysBefore(marchPrimary(year), 75),
      opensCitation: null,
      dueCitation: cite(
        'Miss. Code Ann. 23-15-299(3)(b) (as amended by Laws 2025, HB 811, sec. 1)',
        HB811,
        'If * * * seventy-five (75) days before the * * * congressional preference primary * * * occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (b) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
        ACTS_2025_FROM,
      ),
      timeCitation: FEDERAL_INDEPENDENT_AFTER,
      whereToFile: computed('the Secretary of State', FEDERAL_INDEPENDENT_AFTER),
    },
  },
];

// Fees (23-15-297 as amended by Laws 2022, SB 2358). A party's fee for most offices is the amount its
// state executive committee sets within a range, so only the fixed amounts are given.

function sb2358(paragraph: string, quote: string): Citation {
  return cite(`Miss. Code Ann. 23-15-297${paragraph}`, SB2358, quote, SB2358_FROM);
}

const FEE_LEGISLATURE_PARTY = sb2358(
  '(1)(c)',
  'Candidates for State Senator and State Representative, Two Hundred Fifty Dollars ($250.00).',
);
const FEE_GOVERNOR_INDEPENDENT = sb2358(
  '(3)(a)',
  'Candidates for Governor, One Thousand Dollars ($1,000.00).',
);
const FEE_STATE_INDEPENDENT = sb2358(
  '(3)(b)',
  'Candidates for Lieutenant Governor, Attorney General, Secretary of State, State Treasurer, Auditor of Public Accounts, Commissioner of Insurance, Commissioner of Agriculture and Commerce, State Highway Commissioner and State Public Service Commissioner, Five Hundred Dollars ($500.00).',
);
const FEE_LEGISLATURE_INDEPENDENT = sb2358(
  '(3)(c)',
  'Candidates for district attorney, State Senator and State Representative, Two Hundred Fifty Dollars ($250.00).',
);
const FEE_SENATOR_INDEPENDENT = sb2358(
  '(3)(f)',
  'Candidates for United States Senator, One Thousand Dollars ($1,000.00).',
);
const FEE_REPRESENTATIVE_INDEPENDENT = sb2358(
  '(3)(g)',
  'Candidates for United States Representative, Five Hundred Dollars ($500.00).',
);

const fixed = (dollars: number): FeeRule => ({ kind: 'fixed', cents: dollars * 100 });

const LEGISLATURE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

function partyFee(office: OfficeRef): Computed<FeeRule> | null {
  return LEGISLATURE_TYPES.has(office.officeTypeId)
    ? computed(fixed(250), FEE_LEGISLATURE_PARTY)
    : null;
}

function independentFee(office: OfficeRef): Computed<FeeRule> | null {
  switch (office.officeTypeId) {
    case 'governor':
      return computed(fixed(1000), FEE_GOVERNOR_INDEPENDENT);
    case 'state-senate':
    case 'state-house':
      return computed(fixed(250), FEE_LEGISLATURE_INDEPENDENT);
    case 'us-senate':
      return computed(fixed(1000), FEE_SENATOR_INDEPENDENT);
    case 'us-house':
      return computed(fixed(500), FEE_REPRESENTATIVE_INDEPENDENT);
    case 'statewide-executive-other':
    case 'attorney-general':
    case 'secretary-of-state':
    case 'state-treasurer':
    case 'insurance-commissioner':
    case 'utility-commission':
      return computed(fixed(500), FEE_STATE_INDEPENDENT);
    default:
      return null;
  }
}

// Petitions (23-15-359(1)), before and after HB 811.

type Petition = { readonly count: number; readonly citation: Citation };

function petitionText(before: boolean, paragraph: string, quote: string): Citation {
  return before
    ? cite(
        `Miss. Code Ann. 23-15-359(1)${paragraph} (as printed in 2025 House Bill 811, as introduced)`,
        HB811_INTRODUCED,
        quote,
        SERVED_FROM,
        BEFORE_ACTS_2025,
      )
    : cite(
        `Miss. Code Ann. 23-15-359(1)${paragraph} (as amended by Laws 2025, HB 811, sec. 4)`,
        HB811,
        quote,
        ACTS_2025_FROM,
      );
}

const AT_LARGE =
  'For an office elected by the state at large, not less than one thousand (1,000) qualified electors.';
const SUPREME_COURT_DISTRICT =
  'For an office elected by the qualified electors of a Supreme Court district, not less than three hundred (300) qualified electors.';
const CONGRESSIONAL_DISTRICT =
  'For an office elected by the qualified electors of a congressional district, not less than two hundred (200) qualified electors.';
const LEGISLATIVE_DISTRICT =
  'For an office elected by the qualified electors of a senatorial or representative district, not less than fifty (50) qualified electors.';

function petition(office: OfficeRef, contestDate: IsoDate): Petition | null {
  const before = contestDate <= BEFORE_ACTS_2025;
  switch (office.officeTypeId) {
    case 'governor':
    case 'statewide-executive-other':
    case 'attorney-general':
    case 'secretary-of-state':
    case 'state-treasurer':
    case 'insurance-commissioner':
    case 'us-senate':
      return office.schedule === MS_STATE_DISTRICT
        ? { count: 300, citation: petitionText(before, '(b)', SUPREME_COURT_DISTRICT) }
        : { count: 1000, citation: petitionText(before, '(a)', AT_LARGE) };
    case 'utility-commission':
      return { count: 300, citation: petitionText(before, '(b)', SUPREME_COURT_DISTRICT) };
    case 'us-house':
      return { count: 200, citation: petitionText(before, '(c)', CONGRESSIONAL_DISTRICT) };
    case 'state-senate':
    case 'state-house':
      return { count: 50, citation: petitionText(before, '(e)', LEGISLATIVE_DISTRICT) };
    default:
      return null;
  }
}

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the next year's, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** The year whose primary the qualifying serves: the contest's year (a general's primary is in it too). */
function qualifyingTrack(
  ctx: FilingContext,
  kind: 'party_primary' | 'independent',
  versions: readonly Versioned<Qualifying>[],
): TrackOut {
  const { contest, holidays, office } = ctx;
  const year = yearOf(contest.date);
  const rule = selectVersion(versions, contest.date);
  const closesOn = roll(
    rule.due(year),
    'next_business_day',
    calendarAround(rule.due(year), holidays),
  );
  const opens = rule.opens(year);
  const published = publishedQualifying(office, contest, closesOn);
  const closes = computed(closesOn, rule.dueCitation);
  const fee = kind === 'party_primary' ? partyFee(office) : independentFee(office);
  const papers = kind === 'independent' ? petition(office, contest.date) : null;
  const signatures: Computed<SignatureRule> | null =
    kind === 'party_primary'
      ? computed({ kind: 'none' }, rule.dueCitation)
      : papers === null
        ? null
        : computed({ kind: 'fixed', count: papers.count }, papers.citation);
  const track: TrackOut = {
    track: kind,
    opensOn:
      published?.opensOn ??
      (opens === null || rule.opensCitation === null ? null : computed(opens, rule.opensCitation)),
    closesOn: published ? computed(closesOn, published.close) : closes,
    closesTime: computed('17:00', published?.close ?? rule.timeCitation),
    petitionOpens: null,
    // 23-15-359(3): the petition is filed by the date the fee is paid.
    petitionDue: kind === 'independent' ? closes : null,
    // A fee in force before SB 2358 is not given.
    fee: fee !== null && closesOn >= SB2358_FROM ? fee : null,
    signatures,
    alternatives: [],
    whereToFile: rule.whereToFile,
    withdrawalDeadline: null,
  };
  return published ? legislativeGuide(office, track) : track;
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  const { office, contest } = ctx;
  if (office.trackSet !== MS_PARTISAN) {
    return [];
  }
  assertServed(yearOf(contest.date));
  const federal = office.schedule === MS_FEDERAL;
  switch (contest.kind) {
    case 'primary':
      return [qualifyingTrack(ctx, 'party_primary', federal ? FEDERAL_PARTY : STATE_PARTY)];
    case 'general':
      return [
        qualifyingTrack(ctx, 'independent', federal ? FEDERAL_INDEPENDENT : STATE_INDEPENDENT),
      ];
    // A runoff is a contest, never a filing (D-322); special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The Secretary of State declares the district and federal offices "not
// longer than thirty (30) days after the election" (23-15-605, as 2025 H.B. 291 brings it forward):
// the last day of that span is the certification day, as the county part reads its sections' ten
// days. The state offices are excluded from 23-15-605, and 23-15-603 gives the counties ten days to
// send their returns with no day for any declaration of a state office, so those have none.

const HB291_2025 =
  'https://billstatus.ls.state.ms.us/documents/2025/html/HB/0200-0299/HB0291SG.htm';
const DECLARATION_DAYS = 30;
const DECLARATION = cite(
  'Miss. Code Ann. § 23-15-605',
  HB291_2025,
  'The Secretary of State, immediately after receiving the returns of an election, not longer than thirty (30) days after the election, shall sum up the whole number of votes given for each candidate other than candidates for state offices, legislative offices composed of one (1) county or less, county offices and county district offices',
  '2025-07-01',
);
const DECLARED_SCHEDULES: readonly string[] = [MS_STATE_DISTRICT, MS_FEDERAL];

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general' || !DECLARED_SCHEDULES.includes(office.schedule)) {
    return null;
  }
  if (contest.date < DECLARATION.validFrom) {
    return null;
  }
  return computed(addDays(contest.date, DECLARATION_DAYS), DECLARATION);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// Election Code's words where a step needs them. No campaign-finance section read requires a
// candidate to register a committee by a day, so no register_committee step is written.

/** The office types of this family whose run plan the part answers. */
export const MS_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'insurance-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
];

const RUN_PLAN_FROM: IsoDate = SERVED_FROM;

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBLE: Note = {
  quote:
    'All qualified electors and no others shall be eligible to office, except as otherwise provided in this Constitution;',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'Miss. Const. art. 12, sec. 250',
};
const PETITION_WITH_FEE: Note = {
  quote:
    'Petitions for offices described in paragraphs (a), (b), (c), (d) and (e) of subsection (1) of this section shall be filed with the Secretary of State, on a form prescribed by the Secretary of State, by no later than 5:00 p.m. on the same date or business day, as applicable, by which candidates are required to pay the fee provided for in Section 23-15-297;',
  sourceUrl: HB811,
  ruleCitation: 'Miss. Code Ann. 23-15-359(3) (as amended by Laws 2025, HB 811, sec. 4)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function msRunPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], PETITION_WITH_FEE),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization cost or a required notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(officeTypeId: string, on: IsoDate): RunPlanTemplate | null {
  if (!MS_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  return msRunPlan();
}

// ---------------------------------------------------------------------------------------------
// The part.

export const msStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [MS_PARTISAN, MS_PENSION_BOARD_FILING],
  runPlanOfficeTypes: MS_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, _track, on) => runPlan(officeTypeId, on),
};
