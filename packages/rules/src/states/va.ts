// Virginia's deadline rules (PIPE-rules-api, PIPE-rules-helpers; D-330). The June party primary,
// its filing window and the third-Tuesday-in-June deadline for every other filer, the odd-year
// statewide and General Assembly cycles, the legal holidays of Va. Code § 2.2-3300, and the
// canvass and State Board certification days.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../dates.ts';
import type { Holiday, HolidayCalendar, Versioned } from '../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  StateRules,
  TrackOut,
} from '../types.ts';
import { cycleOf, inCycle } from '../cycles.ts';
import { VA_RUN_PLANS } from './va.run-plan.ts';
import { selectRunPlan } from './run-plan-table.ts';

const STATE = 'VA';

const ELECT = 'https://www.elections.virginia.gov';
const LIS = 'https://legacylis.virginia.gov/cgi-bin/legp604.exe';
const CHANGES_2021 = `${ELECT}/media/electionadministration/electionlaw/2021-Changes-to-Virginia-Election-Laws_FINAL.updated.pdf`;
const CHANGES_2022 = `${ELECT}/media/electionadministration/electionlaw/2022-Changes-to-Virginia-Election-Laws_UPDATED-FINAL.pdf`;
const CHANGES_2024 = `${ELECT}/media/electionadministration/electionlaw/2024-Changes-to-Virginia-Election-Laws.pdf`;
const PRIMARY_MOVED_2026 = `${ELECT}/news-releases/primary-election-moved-to-august-4.html`;
const BULLETINS = `${ELECT}/media/candidatesandpacs`;
const LOCAL_2022 = `${BULLETINS}/2022-candidate-bulletins/2022-11-08-Local-and-Constitutional-Bulletin-rev-1.5.pdf`;
const LOCAL_2023 = `${BULLETINS}/2023-candidate-bulletins/2023-11-07_Gen_Bulletin_Local_Offices.pdf`;
const LOCAL_2024 = `${BULLETINS}/2024-candidate-bulletins/2024-11-05-Gen-Bulletin-Local-Offices-(3-8-24).pdf`;
const LOCAL_2025 = `${BULLETINS}/2025-candidate-bulletins/2025-11-04_Gen_Bulletin_Local_rev_12-5-2024.pdf`;
const LOCAL_2026 = `${BULLETINS}/2026-candidate-bulletins/2026-11-03_Local_Gen_Bulletin_(2-23-26).pdf`;
const LOCAL_2027 = `${BULLETINS}/2027-candidate-bulletins/2027-11-02-Local-Office-Gen-Bulletin.pdf`;
const GA_2027 = `${BULLETINS}/2027-candidate-bulletins/2027-11-02_GA_Bulletin.pdf`;
const US_HOUSE_2026 = `${BULLETINS}/2026-candidate-bulletins/2026-11-03_US_House_Gen_Bulletin_(2-23-26).pdf`;
const HANDBOOK_2026 = `${ELECT}/media/grebhandbook/2026-updates/1_General_Registrar_FINAL_Rev.09.26.pdf`;
const HOLIDAYS_2020 = `${LIS}?201+ful+CHAP0417`;
const HOLIDAYS_2021 = 'https://law.lis.virginia.gov/vacode/title2.2/chapter33/section2.2-3300/';
const CANVASS_2022 = `${LIS}?221+ful+CHAP0444`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Schedules and track sets (the rules interface).

const NOVEMBER_GENERAL = 'va_november_general';
const JUNE_PRIMARY = 'va_june_primary';
const MAY_GENERAL = 'va_may_general';
const NO_PUBLIC_ELECTION = 'va_no_public_election';
const PARTISAN = 'va_partisan';
const NONPARTISAN = 'va_nonpartisan';
const MAY = 'va_may';

/** The parties that hold state-run primaries: the two that meet the statute's 10 percent test. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first and last years the module serves: its earliest published cycle, and the helpers' end. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

// ---------------------------------------------------------------------------------------------
// Election dates.

/** Election Day, from the holiday statute that names it (Va. Code § 2.2-3300). */
const ELECTION_DAY = cite(
  'Va. Code § 2.2-3300',
  HOLIDAYS_2021,
  'The Tuesday following the first Monday in November — Election Day for the right of citizens of a free society to exercise the right to vote.',
  '2021-03-01',
);

const PRIMARY_THIRD_TUESDAY = cite(
  'Va. Code § 24.2-515',
  CHANGES_2021,
  'This bill changes the date for primary elections from the second Tuesday in June to the third Tuesday in June.',
  '2022-01-01',
);

const PRIMARY_2026 = cite(
  'HB 29 (2026)',
  PRIMARY_MOVED_2026,
  'Primary elections for all offices appearing on the 2026 November General Election ballot will be held on Aug. 4, 2026. There will be no primary elections held on June 16, 2026.',
  '2026-02-20',
  '2026-12-31',
);

/** The day a June primary is held under § 24.2-515, and the day its filing deadlines count from. */
function thirdTuesdayInJune(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 3);
}

type PrimaryDate = { readonly date: (year: number) => IsoDate; readonly citation: Citation };

/** HB 29 (2026) moved the 2026 primary only (D-330: a dated version, so past years still pass). */
const PRIMARY_DATES: readonly Versioned<PrimaryDate>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2025-12-31',
    rule: { date: thirdTuesdayInJune, citation: PRIMARY_THIRD_TUESDAY },
  },
  {
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    rule: { date: () => '2026-08-04', citation: PRIMARY_2026 },
  },
  {
    validFrom: '2027-01-01',
    validTo: null,
    rule: {
      date: thirdTuesdayInJune,
      citation: chapterFive(
        515,
        '',
        'Primaries for the nomination of candidates for offices to be voted on at the general election date in November shall be held on the third Tuesday in June next preceding such election, except that beginning with the year 2012 and in presidential election years thereafter, primaries to choose among presidential candidates may be held as provided in Article 7 (§ 24.2-544 et seq.).',
      ),
    },
  },
];

function primaryDate(year: number): { date: IsoDate; citation: Citation } {
  const rule = selectVersion(PRIMARY_DATES, `${String(year)}-01-01`);
  return { date: rule.date(year), citation: rule.citation };
}

// ---------------------------------------------------------------------------------------------
// Which years an office is elected (the Department of Elections' schedule of general elections).

/** Offices with a statewide cycle, by office type: elected in years `y` with `y % every === at`. */
const STATE_CYCLES: Readonly<Record<string, { readonly every: number; readonly at: number }>> = {
  governor: { every: 4, at: 1 },
  'statewide-executive-other': { every: 4, at: 1 },
  'attorney-general': { every: 4, at: 1 },
  'state-senate': { every: 4, at: 3 },
  'state-house': { every: 2, at: 1 },
  'us-house': { every: 2, at: 0 },
  'us-senate': { every: 2, at: 0 },
  'soil-water-conservation-board': { every: 4, at: 3 },
};

/** Constitutional officers on four-year terms: counties elect them in one cycle, cities in the other. */
const CONSTITUTIONAL_FOUR_YEAR: ReadonlySet<string> = new Set([
  'sheriff',
  'district-attorney',
  'county-treasurer',
  'county-assessor',
]);

/**
 * Independent cities that share a constitutional officer with a county follow the county election
 * cycle under Va. Code § 24.2-217 (four-year officers in 2023, 2027, 2031; eight-year clerks in
 * 2023, 2031).
 */
const SHARED_CITY_COUNTY_CYCLE_KEYS: ReadonlySet<string> = new Set([
  'city-sheriff-shared',
  'city-commonwealths-attorney-shared',
  'city-treasurer-shared',
]);
const SHARED_CITY_CLERK_KEY = 'city-clerk-of-circuit-court-shared';

// ---------------------------------------------------------------------------------------------
// By-district offices, by template key (D-894). A `by_district` office carries no stagger group, so
// its election years come from the Department of Elections' schedules of local elections, keyed by
// the template entry that makes the office. Each schedule is a table: one row per district, one
// column per year. The text layer runs each row's cells together; the column a cell sits in (by its
// position on the page) gives the year. Every seat in these rows has a four-year term, so each key
// is elected every fourth year, and the years before the schedule's first column follow the same
// cycle. An office of these types whose key is not in the table has no contest, so its next
// election reads "not known yet": each locality sets its years, and no year is guessed (D-923).

const CALENDARS = `${ELECT}/media/boardpapers/calendar`;
const CITY_COUNCIL_SCHEDULE = `${CALENDARS}/CityCncl26-31-November.pdf`;
const COUNTY_BOARD_SCHEDULE = `${CALENDARS}/2027_2031CountyBOS.pdf`;
const COUNTY_SCHOOL_SCHEDULE = `${CALENDARS}/2027_2031CountySchoolBoard.pdf`;
const CITY_SCHOOL_SCHEDULE = `${CALENDARS}/CITY-SCHOOL-BOARD-ELECTIONS.pdf`;

const CITY_COUNCIL_EVEN =
  'Department of Elections, City Council Elections, November Even-Numbered Years';
const CITY_SCHOOL_EVEN =
  'Department of Elections, City School Board Elections, November Even-Numbered Years';

/** Virginia Beach: Districts 1, 3, 5 and 7 in the 2028 column; 2, 4, 6, 8, 9 and 10 in 2026 and 2030. */
const VIRGINIA_BEACH_COUNCIL = cite(
  CITY_COUNCIL_EVEN,
  CITY_COUNCIL_SCHEDULE,
  'Virginia Beach Mayor 4 District 1 1 4 District 2 1 4 1 4 District 3 1 4 District 4 1 4 1 4 District 5 1 4 District 6 1 4 1 4 District 7 1 4 District 8 1 4 1 4 District 9 1 4 1 4 District 10 1 4 1 4',
  '2026-01-20',
);
/** Richmond: Districts 1 to 9 in the 2028 column. */
const RICHMOND_COUNCIL = cite(
  CITY_COUNCIL_EVEN,
  CITY_COUNCIL_SCHEDULE,
  'Richmond Mayor 4 District 1 1 4 District 2 1 4 District 3 1 4 District 4 1 4 District 5 1 4 District 6 1 4 District 7 1 4 District 8 1 4 District 9 1 4',
  '2026-01-20',
);
/** Norfolk: Wards 1 to 5 in the 2026 and 2030 columns; Superwards 6 and 7 in 2028. */
const NORFOLK_COUNCIL = cite(
  CITY_COUNCIL_EVEN,
  CITY_COUNCIL_SCHEDULE,
  'Norfolk Mayor 4 Ward 1 1 4 1 4 Ward 2 1 4 1 4 Ward 3 1 4 1 4 Ward 4 1 4 1 4 Ward 5 1 4 1 4 Superward 6 1 4 Superward 7 1 4',
  '2026-01-20',
);
/** Virginia Beach: the at-large seat and Districts 1, 3, 5 and 7 in 2028; the others in 2026 and 2030. */
const VIRGINIA_BEACH_SCHOOL = cite(
  CITY_SCHOOL_EVEN,
  CITY_SCHOOL_SCHEDULE,
  'Virginia Beach At Large 1 4 District 1 1 4 District 2 1 4 1 4 District 3 1 4 District 4 1 4 1 4 District 5 1 4 District 6 1 4 1 4 District 7 1 4 District 8 1 4 1 4 District 9 1 4 1 4 District 10 1 4 1 4',
  '2026-01-20',
);
/** Richmond: Districts 1 to 9 in the 2028 column. */
const RICHMOND_SCHOOL = cite(
  CITY_SCHOOL_EVEN,
  CITY_SCHOOL_SCHEDULE,
  'Richmond District 1 1 4 District 2 1 4 District 3 1 4 District 4 1 4 District 5 1 4 District 6 1 4 District 7 1 4 District 8 1 4 District 9 1 4',
  '2026-01-20',
);
/** Norfolk: Wards 1 to 5 in the 2026 and 2030 columns; Superwards 6 and 7 in 2028. */
const NORFOLK_SCHOOL = cite(
  CITY_SCHOOL_EVEN,
  CITY_SCHOOL_SCHEDULE,
  'Norfolk Ward 1 1 4 1 4 Ward 2 1 4 1 4 Ward 3 1 4 1 4 Ward 4 1 4 1 4 Ward 5 1 4 1 4 Superward 6 1 4 Superward 7 1 4',
  '2026-01-20',
);
/** Henrico: each of the five magisterial districts in the 2027 and 2031 columns. */
const HENRICO_SUPERVISORS = cite(
  'Department of Elections, County Board of Supervisors (2027, 2029, 2031)',
  COUNTY_BOARD_SCHEDULE,
  'Henrico Brookland 1 1 Fairfield 1 1 Three Chopt 1 1 Tuckahoe 1 1 Varina 1 1',
  '2026-04-20',
);
/** Henrico: each of the five magisterial districts in the 2027 and 2031 columns. */
const HENRICO_SCHOOL = cite(
  'Department of Elections, County School Board (2027, 2029, 2031)',
  COUNTY_SCHOOL_SCHEDULE,
  'Henrico Brookland 1 1 Fairfield 1 1 Three Chopt 1 1 Tuckahoe 1 1 Varina 1 1',
  '2026-01-21',
);

/** Elected in the years `first + k × every`, k any integer: `first` is the schedule's first column. */
type KeyCycle = { readonly first: number; readonly every: number; readonly citation: Citation };

function keyCycles(
  keys: readonly string[],
  first: number,
  citation: Citation,
): readonly (readonly [string, KeyCycle])[] {
  return keys.map((key) => [key, { first, every: 4, citation }] as const);
}

const HENRICO_DISTRICTS = ['brookland', 'fairfield', 'three-chopt', 'tuckahoe', 'varina'];
const VIRGINIA_BEACH_ODD = [1, 3, 5, 7].map(String);
const VIRGINIA_BEACH_EVEN = [2, 4, 6, 8, 9, 10].map(String);
const prefixed = (prefix: string, names: readonly string[]): string[] =>
  names.map((name) => `${prefix}-${name}`);

/** Template key to election years. */
const KEY_CYCLES: ReadonlyMap<string, KeyCycle> = new Map([
  ...keyCycles(
    prefixed('virginia-beach-city-council-district', VIRGINIA_BEACH_ODD),
    2028,
    VIRGINIA_BEACH_COUNCIL,
  ),
  ...keyCycles(
    prefixed('virginia-beach-city-council-district', VIRGINIA_BEACH_EVEN),
    2026,
    VIRGINIA_BEACH_COUNCIL,
  ),
  ...keyCycles(['richmond-city-council'], 2028, RICHMOND_COUNCIL),
  ...keyCycles(['norfolk-city-council-ward'], 2026, NORFOLK_COUNCIL),
  ...keyCycles(
    ['norfolk-city-council-superward-6', 'norfolk-city-council-superward-7'],
    2028,
    NORFOLK_COUNCIL,
  ),
  ...keyCycles(
    [
      'virginia-beach-school-board-at-large',
      ...prefixed('virginia-beach-school-board-district', VIRGINIA_BEACH_ODD),
    ],
    2028,
    VIRGINIA_BEACH_SCHOOL,
  ),
  ...keyCycles(
    prefixed('virginia-beach-school-board-district', VIRGINIA_BEACH_EVEN),
    2026,
    VIRGINIA_BEACH_SCHOOL,
  ),
  ...keyCycles(['richmond-school-board'], 2028, RICHMOND_SCHOOL),
  ...keyCycles(['norfolk-school-board-ward'], 2026, NORFOLK_SCHOOL),
  ...keyCycles(
    ['norfolk-school-board-superward-6', 'norfolk-school-board-superward-7'],
    2028,
    NORFOLK_SCHOOL,
  ),
  ...keyCycles(
    prefixed('henrico-board-of-supervisors', HENRICO_DISTRICTS),
    2027,
    HENRICO_SUPERVISORS,
  ),
  ...keyCycles(prefixed('henrico-school-board', HENRICO_DISTRICTS), 2027, HENRICO_SCHOOL),
]);

/** The office types the table keys; no other office reads the key. */
const KEYED_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'school-board',
  'county-commission',
]);

/** The cycle of the office's template key when `year` is one of its election years, else null. */
function keyCycleIn(office: OfficeRef, year: number): KeyCycle | null {
  const cycle = KEYED_TYPES.has(office.officeTypeId)
    ? KEY_CYCLES.get(office.templateKey)
    : undefined;
  return cycle !== undefined && mod(year - cycle.first, cycle.every) === 0 ? cycle : null;
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/**
 * Whether the office is elected in `year`. A council, school board or board of supervisors is
 * elected only in its key's schedule years; when no schedule gives its key, only in its derived
 * cycle's years (D-942), and with none never (D-923). Any other office whose years no statewide
 * cycle sets is asked every year, and its template's stagger groups say which years are its own
 * (PIPE-expand step 8).
 */
function electedIn(office: OfficeRef, year: number): boolean {
  if (KEYED_TYPES.has(office.officeTypeId)) {
    // A board carrying explicit verified stagger groups filters its own election years.
    if (office.staggerGroup !== null) {
      return true;
    }
    const cycle = cycleOf(office, KEY_CYCLES.get(office.templateKey));
    return cycle !== undefined && inCycle(cycle, year);
  }
  const cycle = STATE_CYCLES[office.officeTypeId];
  if (cycle !== undefined) {
    return year % cycle.every === cycle.at;
  }
  if (office.templateKey === SHARED_CITY_CLERK_KEY) {
    return mod(year - 2023, 8) === 0;
  }
  if (CONSTITUTIONAL_FOUR_YEAR.has(office.officeTypeId)) {
    if (
      office.jurisdictionKind === 'county' ||
      SHARED_CITY_COUNTY_CYCLE_KEYS.has(office.templateKey)
    ) {
      return year % 4 === 3;
    }
    if (office.jurisdictionKind === 'city') {
      return year % 4 === 1;
    }
  }
  return true;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`va: no rules for ${String(year)}`);
  }
}

/**
 * Virginia Beach and Norfolk mayors and city councils are nominated only by petition under their
 * charters (Virginia Beach City Charter § 3.01; Norfolk City Charter §§ 19, 21), never by party
 * primary.
 */
const PETITION_ONLY_KEYS: ReadonlySet<string> = new Set([
  'virginia-beach-mayor',
  ...prefixed('virginia-beach-city-council-district', [
    ...VIRGINIA_BEACH_ODD,
    ...VIRGINIA_BEACH_EVEN,
  ]),
  'norfolk-mayor',
  'norfolk-city-council-ward',
  'norfolk-city-council-superward-6',
  'norfolk-city-council-superward-7',
]);

function isPetitionOnlyCharterOffice(office: OfficeRef): boolean {
  return PETITION_ONLY_KEYS.has(office.templateKey);
}

/** The November general; a keyed office's general cites the schedule that puts it in this year. */
function generalContest(office: OfficeRef, year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: keyCycleIn(office, year)?.citation ?? ELECTION_DAY,
    electsOutright: false,
  };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case NOVEMBER_GENERAL:
      return electedIn(office, year) ? [generalContest(office, year)] : [];
    case JUNE_PRIMARY: {
      if (!electedIn(office, year)) {
        return [];
      }
      const general = generalContest(office, year);
      if (office.partisan !== true || isPetitionOnlyCharterOffice(office)) {
        return [general];
      }
      const primary = primaryDate(year);
      return [
        ...PRIMARY_PARTIES.map((party): ContestOut => ({
          date: primary.date,
          kind: 'primary',
          party,
          dateCitation: primary.citation,
          electsOutright: false,
        })),
        general,
      ];
    }
    case MAY_GENERAL:
      // § 15.2-1400 E: from 2022 every local election is held at the November general election.
      return [];
    case NO_PUBLIC_ELECTION:
      return [];
    default:
      throw new RangeError(`va: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing deadlines. The statute pages themselves refused the fetcher, so the deadlines are cited
// to the Department of Elections' bulletins, which state each cycle's dates and hours.

type CycleSources = {
  readonly opens: Citation; // noon of the 92nd day before the primary
  readonly closes: Citation; // 5:00 p.m. of the 75th day before the primary
  readonly independentHour: Citation; // 7:00 p.m. on the third Tuesday in June
};

function bulletin(
  url: string,
  year: number,
  opens: string,
  closes: string,
  independent: string,
): CycleSources {
  const from = `${String(year)}-01-01`;
  const to = `${String(year)}-12-31`;
  return {
    opens: cite('Va. Code § 24.2-522', url, opens, from, to),
    closes: cite('Va. Code § 24.2-522', url, closes, from, to),
    independentHour: cite('Va. Code § 24.2-507', url, independent, from, to),
  };
}

const CYCLE_2025 = {
  opens: 'Monday, March 17, 2025, Noon (12:00 p.m.)',
  closes: 'Primary Tuesday, June 17, 2025 Thursday, April 3, 2025, 5:00 p.m.',
  independent: 'General Tuesday, November 4, 2025 Tuesday, June 17, 2025, 7:00 p.m.',
};

// Use the 2027 text for regular cycles. The filing engine has no incumbent filing or
// withdrawal history. Give the ordinary deadline and disclose the exception in its
// proof, without assuming that a particular candidate has five more days.
function chapterFive(section: number, part: string, quote: string): Citation {
  return cite(
    `Va. Code § 24.2-${String(section)}${part}`,
    `https://law.lis.virginia.gov/vacode/title24.2/chapter5/section24.2-${String(section)}/`,
    quote,
    '2027-01-01',
  );
}
const PRIMARY_WINDOW = chapterFive(
  522,
  '(A) (ordinary deadline. Check the conditional extension for other candidates if a listed incumbent does not file by the deadline or withdraws before it.)',
  'Declarations of candidacy, petitions, and receipts indicating the payment of filing fees shall be filed not earlier than noon of the ninety-second day and not later than 5:00 p.m. of the seventy-fifth day before the primary; however, if the declaration of candidacy, petitions, and a receipt indicating the payment of any filing fees for an incumbent United States Senator, member of the United States House of Representatives, member of the Senate of Virginia or the House of Delegates, member of a local governing body, mayor, or constitutional officer are not filed by 5:00 p.m. on the seventy-fifth day before the primary election, or are filed but are subsequently withdrawn before 5:00 p.m. on the seventy-fifth day before the direct primary election, any person other than the person who was the incumbent on the seventy-fifth day shall have until 5:00 p.m. on the seventieth day before the election to file such documents for the respective elective office.',
);
const NOVEMBER_DEADLINE = chapterFive(
  507,
  '',
  'For a general election in November, by 7:00 p.m. on the third Tuesday in June',
);
const PARTY_CHAIR = computed(
  'Chair or chairs of the respective party committee',
  chapterFive(
    522,
    '(B)',
    'Except as provided in subsection C, candidates for nomination shall file their declarations, petitions, and receipts with the chairman or chairmen of the several committees of the respective parties.',
  ),
);
const BOARD = 'Virginia State Board of Elections';
const BOARD_PRIMARY = computed(
  BOARD,
  chapterFive(
    522,
    '(C)',
    'Any candidate for nomination for United States Senator, Governor, Lieutenant Governor, or Attorney General shall file with the State Board',
  ),
);
const BOARD_GENERAL = computed(
  BOARD,
  chapterFive(
    505,
    '(A)',
    'any office to be elected by the qualified voters of the Commonwealth at large or of a congressional district shall file a declaration of candidacy with the State Board',
  ),
);
const REGISTRAR = 'General registrar of the county or city where the candidate resides';
const ASSEMBLY_GENERAL = computed(
  REGISTRAR,
  chapterFive(
    505,
    '(B)',
    'a candidate for election to the General Assembly shall file a declaration of candidacy with the general registrar of the county or city where he resides.',
  ),
);
const LOCAL_GENERAL = computed(
  REGISTRAR,
  chapterFive(
    505,
    '(C)',
    'a candidate at any election for any other office shall file a declaration of candidacy with the general registrar of the county or city where he resides.',
  ),
);
const PRIMARY_SIGNATURES = chapterFive(
  521,
  '(A)',
  'signed by the number of qualified voters specified in this section on and after January 1 of the year in which the election is held',
);
const GENERAL_SIGNATURES = chapterFive(
  506,
  '(A)',
  'signed by the number of qualified voters specified in this subsection on and after January 1 of the year in which the general election is held',
);

// § 24.2-101 defines constitutional offices. In particular, an assessor or
// miscellaneous row qualifies only on the named Virginia template.
const CONSTITUTIONAL_KEYS = new Map([
  ['sheriff', 'sheriff'],
  ['district-attorney', 'commonwealths-attorney'],
  ['county-assessor', 'commissioner-of-revenue'],
  ['county-treasurer', 'treasurer'],
  ['county-row-other', 'clerk-of-circuit-court'],
]);

const PRIMARY_FEE_TWO_PERCENT = chapterFive(
  523,
  '',
  "Every candidate for nomination for any office at any primary shall, before he files his declaration of candidacy, pay a fee equal to two percent of one year's minimum salary attached to the office for which he is candidate in effect in the year in which he files.",
);
const NO_NONPRIMARY_FEE = cite(
  'Virginia Department of Elections, Local Office Candidate Bulletin (Va. Code §§ 24.2-523, 24.2-524)',
  LOCAL_2027,
  'Non-primary party and independent candidates are not required to file.',
  '2026-01-01',
);
const LOCAL_2027_OPENS = cite(
  'Virginia Department of Elections, 2027 Local Office Candidate Bulletin (Va. Code §§ 24.2-503, 24.2-505, 24.2-507)',
  LOCAL_2027,
  'Independent candidates: File starting January 4, 2027. File ending June 15, 2027, at 7:00 p.m.',
  '2027-01-01',
  '2027-12-31',
);
const GA_2027_OPENS = cite(
  'Virginia Department of Elections, 2027 General Assembly Candidate Bulletin (Va. Code §§ 24.2-503, 24.2-505, 24.2-507)',
  GA_2027,
  'Independent candidates: Monday, January 4, 2027 Tuesday, June 15, 2027, 7:00 p.m.',
  '2027-01-01',
  '2027-12-31',
);

/** Statewide generic local-office template keys covered by the Local Office Candidate Bulletin. */
const COUNTY_BOARD_KEYS: ReadonlySet<string> = new Set(['county-board-of-supervisors']);
const CITY_COUNCIL_KEYS: ReadonlySet<string> = new Set([
  'city-council',
  'city-council-partisan',
  'town-council',
]);
const SCHOOL_BOARD_KEYS: ReadonlySet<string> = new Set(['school-board']);
const CITY_MAYOR_KEYS: ReadonlySet<string> = new Set([
  'richmond-mayor',
  'virginia-beach-mayor',
  'norfolk-mayor',
  'city-mayor',
  'city-mayor-partisan',
]);
const TOWN_OFFICER_KEYS: ReadonlySet<string> = new Set(['town-recorder', 'town-treasurer']);

// 2026 Special Session I, HB 30 (Chapter 1), Item 1. The minimum in
// the filing year excludes the Speaker's salary and the January 2028 raise.
// https://budget.lis.virginia.gov/item/2026/2/HB30/Chapter/1/1/
function assemblyPrimaryFee2027(office: OfficeRef): TrackOut['fee'] {
  const minimum = office.officeTypeId === 'state-house' ? 1_764_000 : 1_800_000;
  if (
    office.schedule !== JUNE_PRIMARY ||
    office.templateKey !== office.officeTypeId ||
    office.partisan !== true ||
    office.payAnnualCents !== minimum
  )
    return null;
  return computed(
    { kind: 'percent_of_annual_pay', percent: 2 },
    {
      ...chapterFive(
        523,
        ' (2027 General Assembly primary, minimum salary under 2026 HB 30, Chapter 1, Item 1)',
        "Every candidate for nomination for any office at any primary shall, before he files his declaration of candidacy, pay a fee equal to two percent of one year's minimum salary attached to the office for which he is candidate in effect in the year in which he files.",
      ),
      validTo: '2027-12-31',
    },
  );
}

function isOnCalendarLocalContest(office: OfficeRef, contest: ContestRef, year: number): boolean {
  if (contest.kind === 'general') {
    return contest.party === null && contest.date === novemberElectionDay(year);
  }
  if (contest.kind === 'primary') {
    return (
      office.schedule === JUNE_PRIMARY &&
      office.partisan === true &&
      !isPetitionOnlyCharterOffice(office) &&
      contest.party !== null &&
      (PRIMARY_PARTIES as readonly string[]).includes(contest.party) &&
      contest.date === primaryDate(year).date
    );
  }
  return false;
}

function filingProof(office: OfficeRef, contest: ContestRef, track: TrackOut): TrackOut {
  const year = yearOf(contest.date);
  const primary = track.track === 'party_primary';
  if (
    office.state !== STATE ||
    year < 2027 ||
    (office.schedule !== NOVEMBER_GENERAL && office.schedule !== JUNE_PRIMARY)
  )
    return track;

  const { officeTypeId: type, jurisdictionKind: kind } = office;
  const statewide =
    kind === 'state' &&
    (['us-senate', 'governor', 'attorney-general'].includes(type) ||
      (type === 'statewide-executive-other' && office.templateKey === 'lieutenant-governor'));
  const congress = kind === 'state' && type === 'us-house';
  const assembly = kind === 'state' && (type === 'state-senate' || type === 'state-house');
  const suffix = CONSTITUTIONAL_KEYS.get(type);
  const constitutional =
    (kind === 'county' || kind === 'city') &&
    suffix !== undefined &&
    office.templateKey === `${kind}-${suffix}`;
  const countyBoard =
    kind === 'county' &&
    type === 'county-commission' &&
    (KEY_CYCLES.has(office.templateKey) || COUNTY_BOARD_KEYS.has(office.templateKey));
  const municipalCouncil =
    kind === 'city' &&
    type === 'city-council' &&
    (KEY_CYCLES.has(office.templateKey) || CITY_COUNCIL_KEYS.has(office.templateKey));
  const schoolBoard =
    kind === 'school_district' &&
    type === 'school-board' &&
    (KEY_CYCLES.has(office.templateKey) || SCHOOL_BOARD_KEYS.has(office.templateKey));
  const governing = countyBoard || municipalCouncil || schoolBoard;
  const cityMayor = kind === 'city' && type === 'mayor' && CITY_MAYOR_KEYS.has(office.templateKey);
  const townMayor = kind === 'city' && type === 'mayor' && office.templateKey === 'town-mayor';
  const townOfficer =
    kind === 'city' && type === 'city-officer' && TOWN_OFFICER_KEYS.has(office.templateKey);
  const mayor = cityMayor || townMayor;
  const soil = kind === 'special_district' && type === 'soil-water-conservation-board';

  if (!(
    statewide ||
    congress ||
    assembly ||
    constitutional ||
    governing ||
    mayor ||
    townOfficer ||
    soil
  ))
    return track;

  const scheduled = contests(office, year).some(
    (c) => c.kind === contest.kind && c.date === contest.date && c.party === contest.party,
  );
  const unkeyedLocalBoard =
    (COUNTY_BOARD_KEYS.has(office.templateKey) ||
      CITY_COUNCIL_KEYS.has(office.templateKey) ||
      SCHOOL_BOARD_KEYS.has(office.templateKey)) &&
    !KEY_CYCLES.has(office.templateKey);
  if (!scheduled && !(unkeyedLocalBoard && isOnCalendarLocalContest(office, contest, year))) {
    return track;
  }

  if ((statewide || congress || assembly || constitutional) && track.track === 'nonpartisan')
    return track;
  if ((soil || type === 'school-board' || townOfficer) && track.track !== 'nonpartisan')
    return track;

  const whereToFile = primary
    ? statewide
      ? BOARD_PRIMARY
      : PARTY_CHAIR
    : statewide || congress
      ? BOARD_GENERAL
      : assembly
        ? ASSEMBLY_GENERAL
        : LOCAL_GENERAL;
  function fixed(
    count: number,
    paragraph: number,
    quote: string,
  ): NonNullable<TrackOut['signatures']> {
    return computed(
      { kind: 'fixed', count },
      primary
        ? chapterFive(521, `(B)(${String(paragraph)})`, quote)
        : chapterFive(506, `(A)(${String(paragraph)})`, quote),
    );
  }
  // Statewide totals have a per-district minimum. Local district and town counts can
  // depend on registered voters. Neither is representable as a single number.
  let signatures: TrackOut['signatures'] = null;
  if (congress)
    signatures = fixed(
      1000,
      2,
      'For a candidate for the United States House of Representatives, 1,000 signatures',
    );
  if (assembly && type === 'state-senate')
    signatures = fixed(250, 3, 'For a candidate for the Senate of Virginia, 250 signatures');
  if ((assembly && type === 'state-house') || constitutional)
    signatures = fixed(
      125,
      4,
      'For a candidate for the House of Delegates or for a constitutional office, 125 signatures',
    );
  if (soil)
    signatures = fixed(
      25,
      9,
      'For a candidate for director of a soil and water conservation district created pursuant to Article 3 (§ 10.1-506 et seq.) of Chapter 5 of Title 10.1, 25 signatures',
    );
  if (cityMayor || (schoolBoard && office.templateKey === 'virginia-beach-school-board-at-large'))
    signatures = fixed(
      125,
      5,
      'For a candidate for membership on the governing body or elected school board of any county or city, 125 signatures; or if from an election district not at large containing 1,000 or fewer registered voters, 50 signatures',
    );
  if (townOfficer) signatures = fixed(50, 10, 'For any other candidate, 50 signatures');

  const fee: TrackOut['fee'] = !primary
    ? computed({ kind: 'none' }, NO_NONPRIMARY_FEE)
    : statewide || congress
      ? computed({ kind: 'percent_of_annual_pay', percent: 2 }, PRIMARY_FEE_TWO_PERCENT)
      : assembly && year === 2027
        ? assemblyPrimaryFee2027(office)
        : track.fee;

  const opensOn =
    !primary && year === 2027
      ? computed('2027-01-04', assembly ? GA_2027_OPENS : LOCAL_2027_OPENS)
      : track.opensOn;

  return {
    ...track,
    opensOn,
    fee,
    whereToFile,
    signatures,
    // These clauses date signatures (Jan 1), distinct from the filing opening date (Jan 4, 2027).
    petitionOpens: computed(
      `${String(year)}-01-01`,
      primary ? PRIMARY_SIGNATURES : GENERAL_SIGNATURES,
    ),
    petitionDue: track.closesOn,
  };
}

/** Published bulletins through 2026 and the statutory regular windows from 2027. */
const CYCLE_SOURCES: readonly Versioned<CycleSources>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2022-12-31',
    rule: bulletin(
      LOCAL_2022,
      2022,
      'Monday March 21, 2022 at 12 p.m.',
      'Primary Tuesday, June 21, 2022 Thursday April 7, 2022 5:00 p.m.',
      'General Tuesday, November 8, 2022 Tuesday June 21, 2022 7:00 p.m.',
    ),
  },
  {
    validFrom: '2023-01-01',
    validTo: '2023-12-31',
    rule: bulletin(
      LOCAL_2023,
      2023,
      'File starting March 20, 2023 at 12 pm.',
      'Primary Tuesday, June 20, 2023 Thursday, April 6, 2023 at 5:00 p.m.',
      'General Tuesday, November 7, 2023 Tuesday, June 20, 2023 at 7:00 p.m.',
    ),
  },
  {
    validFrom: '2024-01-01',
    validTo: '2024-12-31',
    rule: bulletin(
      LOCAL_2024,
      2024,
      'File starting March 18, 2024 at 12 pm.',
      'Primary Tuesday, June 18, 2024 Thursday, April 4, 2024 at 5:00 pm',
      'General Tuesday, November 5, 2024 Tuesday, June 18, 2024 at 7:00 pm',
    ),
  },
  {
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    rule: bulletin(LOCAL_2025, 2025, CYCLE_2025.opens, CYCLE_2025.closes, CYCLE_2025.independent),
  },
  {
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    rule: bulletin(
      LOCAL_2026,
      2026,
      'Monday, March 16, 2026, Noon (12:00 pm)',
      'Primary Tuesday, August 4, 2026 Thursday, April 2, 2026, 5:00 pm',
      'General Tuesday, November 3, 2026 Tuesday, June 16, 2026, 7:00 pm',
    ),
  },
  {
    validFrom: '2027-01-01',
    validTo: null,
    rule: {
      opens: PRIMARY_WINDOW,
      closes: PRIMARY_WINDOW,
      independentHour: NOVEMBER_DEADLINE,
    },
  },
];

/** § 24.2-507 as amended by 2021 Sp. Sess. I c. 239, in force from 2022. */
const INDEPENDENT_DEADLINE = cite(
  'Va. Code § 24.2-507',
  CHANGES_2021,
  'This bill also changes the deadline for filing nomination and candidacy papers for an office determined by a November general election from the 2nd Tuesday to the 3rd Tuesday in June.',
  '2022-01-01',
);

/**
 * How a deadline that falls on a holiday moves: the Department of Elections points to § 1-210(C),
 * the next day that is not a Saturday, Sunday or legal holiday (D-889).
 */
const DEADLINE_ON_HOLIDAY = cite(
  'Va. Code § 1-210(C)',
  HANDBOOK_2026,
  'Q: What happens when a major election deadline falls on a state holiday? A: Outside of §24.2, ELECT may reference §1-210 Computation of time in Virginia subparagraph C to provide localities with direction. C states that "when an act of the General Assembly specifies a maximum period of time in which a legal action may be brought and the last day or part of a day on which the clerk\'s office is closed as authorized by an act of the General Assembly, the act may be performed on the next day that is not a Saturday, Sunday, legal holiday, or day or part of a day on which the clerk\'s office is closed as authorized by an act of the General Assembly."',
  '2022-01-01', // the § 24.2-507 deadline it moves applies from 2022
);

/** HB 29 (2026) set the 2026 deadlines of United States House candidates apart from every other office. */
const US_HOUSE_2026_DEADLINES = cite(
  'HB 29 (2026)',
  PRIMARY_MOVED_2026,
  'Candidate filing deadlines for U.S. House of Representative candidates have moved to May 26 (deadline extended due to holiday) for party candidates and August 4 for independent candidates.',
  '2026-02-20',
  '2026-12-31',
);
const US_HOUSE_2026_OPENS = cite(
  'HB 29 (2026)',
  US_HOUSE_2026,
  'Friday, May 1, 2026, Noon (12:00 pm) Tuesday, May 26, 2026',
  '2026-02-20',
  '2026-12-31',
);
const US_HOUSE_2026_CLOSES = cite(
  'HB 29 (2026)',
  US_HOUSE_2026,
  'Primary Tuesday, August 4, 2026 Tuesday, May 26, 2026, 5:00 pm',
  '2026-02-20',
  '2026-12-31',
);
const US_HOUSE_2026_INDEPENDENT = cite(
  'HB 29 (2026)',
  US_HOUSE_2026,
  'General Tuesday, November 3, 2026 Tuesday, August 4, 2026, 7:00 pm',
  '2026-02-20',
  '2026-12-31',
);

/** A filing rule a session law set for one office type and one cycle, in place of the statute's. */
type SessionLawWindow = {
  readonly opensOn: Computed<IsoDate>;
  /** The closing day the law gives, before a weekend or holiday moves it to the next business day. */
  readonly closesUnrolled: IsoDate;
  readonly closesCitation: Citation;
  readonly closesTime: Citation;
  readonly independentDay: Computed<IsoDate>;
  readonly independentTime: Citation;
};

const SESSION_LAW_WINDOWS: readonly Versioned<
  Readonly<Partial<Record<string, SessionLawWindow>>>
>[] = [
  {
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    rule: {
      'us-house': {
        opensOn: computed('2026-05-01', US_HOUSE_2026_OPENS),
        closesUnrolled: '2026-05-25',
        closesCitation: US_HOUSE_2026_DEADLINES,
        closesTime: US_HOUSE_2026_CLOSES,
        independentDay: computed('2026-08-04', US_HOUSE_2026_DEADLINES),
        independentTime: US_HOUSE_2026_INDEPENDENT,
      },
    },
  },
];

function sessionLawWindow(office: OfficeRef, contestDate: IsoDate): SessionLawWindow | null {
  const version = SESSION_LAW_WINDOWS.find(
    (v) => v.validFrom <= contestDate && (v.validTo === null || contestDate <= v.validTo),
  );
  return version?.rule[office.officeTypeId] ?? null;
}

const PRIMARY_CLOSES_AT: LocalTime = '17:00';
const INDEPENDENT_CLOSES_AT: LocalTime = '19:00';

/** Noon of the 92nd day opens the window; `TrackOut` has no opening hour, so the noon is not carried. */
const OPENS_DAYS_BEFORE = 92;
const CLOSES_DAYS_BEFORE = 75;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function emptyTrack(): Omit<TrackOut, 'track' | 'opensOn' | 'closesOn' | 'closesTime'> {
  return {
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

function primaryTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const special = sessionLawWindow(office, contest.date);
  if (special !== null) {
    return {
      track: 'party_primary',
      opensOn: special.opensOn,
      closesOn: computed(
        roll(special.closesUnrolled, 'next_business_day', vaHolidays(year)),
        special.closesCitation,
      ),
      closesTime: computed(PRIMARY_CLOSES_AT, special.closesTime),
      ...emptyTrack(),
    };
  }
  const sources = selectVersion(CYCLE_SOURCES, contest.date);
  // The window counts from the June date § 24.2-515 sets: the primary itself, except in 2026,
  // when HB 29 moved the primary to August and left every other office's window where it was.
  const anchor = thirdTuesdayInJune(year);
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(anchor, OPENS_DAYS_BEFORE), sources.opens),
    closesOn: computed(daysBefore(anchor, CLOSES_DAYS_BEFORE), sources.closes),
    closesTime: computed(PRIMARY_CLOSES_AT, sources.closes),
    ...emptyTrack(),
  };
}

/** The filer who seeks no party's primary: an independent, or any candidate for a nonpartisan office. */
function generalFilerTrack(
  office: OfficeRef,
  contest: ContestRef,
  track: 'independent' | 'nonpartisan',
): TrackOut {
  const year = yearOf(contest.date);
  const special = sessionLawWindow(office, contest.date);
  if (special !== null) {
    return {
      track,
      opensOn: null,
      closesOn: special.independentDay,
      closesTime: computed(INDEPENDENT_CLOSES_AT, special.independentTime),
      ...emptyTrack(),
    };
  }
  const sources = selectVersion(CYCLE_SOURCES, contest.date);
  const unrolled = thirdTuesdayInJune(year);
  const closes = roll(unrolled, 'next_business_day', vaHolidays(year));
  return {
    track,
    opensOn: null,
    closesOn: computed(
      closes,
      closes === unrolled
        ? year >= 2027
          ? NOVEMBER_DEADLINE
          : INDEPENDENT_DEADLINE
        : DEADLINE_ON_HOLIDAY,
    ),
    closesTime: computed(INDEPENDENT_CLOSES_AT, sources.independentHour),
    ...emptyTrack(),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (isPetitionOnlyCharterOffice(office)) {
    return contest.kind === 'general' ? [generalFilerTrack(office, contest, 'nonpartisan')] : [];
  }
  switch (office.trackSet) {
    case PARTISAN:
      if (contest.kind === 'primary' && contest.party !== null) {
        return [primaryTrack(office, contest)];
      }
      if (contest.kind === 'general') {
        return [generalFilerTrack(office, contest, 'independent')];
      }
      return [];
    case NONPARTISAN:
      return contest.kind === 'general' ? [generalFilerTrack(office, contest, 'nonpartisan')] : [];
    case MAY:
      // No May general election is held from 2022 (§ 15.2-1400 E), so no May deadline applies.
      return [];
    default:
      throw new RangeError(`va: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification.

/** The offices whose November results the State Board ascertains (Va. Code § 24.2-679). */
const STATE_BOARD_OFFICES: ReadonlySet<string> = new Set([
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-senate',
  'state-house',
]);

const STATE_BOARD_DECEMBER: readonly Versioned<Citation>[] = [
  {
    validFrom: '2022-07-01',
    validTo: null,
    rule: cite(
      'Va. Code § 24.2-679',
      CHANGES_2022,
      'The bills also extend the certification of the November election by the State Board from the third Monday in November to the first Monday in December.',
      '2022-07-01',
    ),
  },
];

const LOCAL_CANVASS: readonly Versioned<{ readonly days: number; readonly citation: Citation }>[] =
  [
    {
      validFrom: '2022-07-01',
      validTo: '2024-06-30',
      rule: {
        days: 7,
        citation: cite(
          'Va. Code § 24.2-671',
          CANVASS_2022,
          'The board may adjourn to another room of sufficient size in a public building to ascertain the results, and may adjourn as needed, not to exceed seven calendar days from the date of the election',
          '2022-07-01',
          '2024-06-30',
        ),
      },
    },
    {
      validFrom: '2024-07-01',
      validTo: null,
      rule: {
        days: 10,
        citation: cite(
          'Va. Code § 24.2-671',
          CHANGES_2024,
          'This bill extends the deadline for local electoral boards to meet after a general election for the purpose of certifying the election results and submitting the abstract of results to the State Board of Elections from 7 days after the date of the general election to 10 days after such date.',
          '2024-07-01',
        ),
      },
    },
  ];

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    // A primary's canvass (§ 24.2-532) is not served: its text refused the fetcher.
    return null;
  }
  if (STATE_BOARD_OFFICES.has(office.officeTypeId)) {
    return computed(
      nthWeekdayOfMonth(yearOf(contest.date), 12, MONDAY, 1),
      selectVersion(STATE_BOARD_DECEMBER, contest.date),
    );
  }
  const canvass = selectVersion(LOCAL_CANVASS, contest.date);
  return computed(addDays(contest.date, canvass.days), canvass.citation);
}

// ---------------------------------------------------------------------------------------------
// Legal holidays (Va. Code § 2.2-3300).

type HolidayRule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate;
  readonly quote: string;
};

function fixed(month: number, day: number): (year: number) => IsoDate {
  return (year) =>
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The list as 2020 c. 417 left it (Lee-Jackson Day removed, Election Day added), in force from July 1, 2020. */
const LIST_2020: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    date: fixed(1, 1),
    quote:
      "In each year, the following days are designated as legal holidays: January 1 -- New Year's Day.",
  },
  {
    name: 'Martin Luther King, Jr., Day',
    date: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote:
      'The third Monday in January -- Martin Luther King, Jr., Day to honor Martin Luther King, Jr., (1929-1968), defender of causes.',
  },
  {
    name: 'George Washington Day',
    date: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote:
      'The third Monday in February -- George Washington Day to honor George Washington (1732-1799), the first President of the United States.',
  },
];

/** The list as 2020 Sp. Sess. I c. 4 left it (Juneteenth added), in force from March 1, 2021. */
const LIST_2021: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    date: fixed(1, 1),
    quote:
      "In each year, the following days are designated as legal holidays: January 1 — New Year's Day.",
  },
  {
    name: 'Martin Luther King, Jr., Day',
    date: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote:
      'The third Monday in January — Martin Luther King, Jr., Day to honor Martin Luther King, Jr., (1929-1968), defender of causes.',
  },
  {
    name: 'George Washington Day',
    date: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote:
      'The third Monday in February — George Washington Day to honor George Washington (1732-1799), the first President of the United States.',
  },
  {
    name: 'Memorial Day',
    date: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    quote:
      'The last Monday in May — Memorial Day to honor all persons who made the supreme sacrifice in giving their lives in defense of Virginia and the United States',
  },
  {
    name: 'Juneteenth',
    date: fixed(6, 19),
    quote:
      'June 19 — Juneteenth to commemorate the announcement of the abolition of slavery in Texas',
  },
  {
    name: 'Independence Day',
    date: fixed(7, 4),
    quote: 'July 4 — Independence Day to honor the signing of the Declaration of Independence.',
  },
  {
    name: 'Labor Day',
    date: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    quote: 'The first Monday in September — Labor Day to honor all people who work in Virginia.',
  },
  {
    name: 'Columbus Day and Yorktown Victory Day',
    date: (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
    quote:
      'The second Monday in October — Columbus Day and Yorktown Victory Day to honor Christopher Columbus (1451-1506), a discoverer of the Americas',
  },
  {
    name: 'Election Day',
    date: novemberElectionDay,
    quote:
      'The Tuesday following the first Monday in November — Election Day for the right of citizens of a free society to exercise the right to vote.',
  },
  {
    name: 'Veterans Day',
    date: fixed(11, 11),
    quote:
      'November 11 — Veterans Day to honor all persons who served in the Armed Forces of Virginia and the United States',
  },
  {
    name: 'Thanksgiving Day',
    date: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    quote:
      "The fourth Thursday in November and the Friday next following — Thanksgiving Day to honor and give thanks in each person's own manner for the blessings bestowed upon the people of Virginia",
  },
  {
    name: 'Thanksgiving Day (the Friday next following)',
    date: (y) => addDays(nthWeekdayOfMonth(y, 11, THURSDAY, 4), 1),
    quote:
      "The fourth Thursday in November and the Friday next following — Thanksgiving Day to honor and give thanks in each person's own manner for the blessings bestowed upon the people of Virginia",
  },
  {
    name: 'Christmas Day',
    date: fixed(12, 25),
    quote: 'December 25 — Christmas Day.',
  },
];

/** The 2020 list's later days are those of the 2021 list less Juneteenth; their text is unchanged. */
const LIST_2020_FULL: readonly HolidayRule[] = [
  ...LIST_2020,
  ...LIST_2021.slice(3)
    .filter((rule) => rule.name !== 'Juneteenth')
    .map((rule) => ({ ...rule, quote: rule.quote.replace(' — ', ' -- ') })),
];

type HolidayList = { readonly rules: readonly HolidayRule[]; readonly sourceUrl: string };

const HOLIDAY_LISTS: readonly Versioned<HolidayList>[] = [
  {
    validFrom: '2020-07-01',
    validTo: '2021-02-28',
    rule: { rules: LIST_2020_FULL, sourceUrl: HOLIDAYS_2020 },
  },
  { validFrom: '2021-03-01', validTo: null, rule: { rules: LIST_2021, sourceUrl: HOLIDAYS_2021 } },
];

const WEEKEND_QUOTE =
  'Whenever any of such days falls on Saturday, the Friday next preceding such day, or whenever any of such days falls on Sunday, the Monday next following such day';

const FIRST_HOLIDAY_YEAR = 2021;
const LAST_HOLIDAY_YEAR = 2100;

function listOn(date: IsoDate): Versioned<HolidayList> | null {
  return (
    HOLIDAY_LISTS.find(
      (list) => list.validFrom <= date && (list.validTo === null || date <= list.validTo),
    ) ?? null
  );
}

/**
 * The legal holidays whose date falls in `year`: each day of the list in force on that day, and the
 * Friday before or the Monday after one that falls on a weekend, as the statute's last paragraph
 * provides (so New Year's Day of the next year can fall in this year's list).
 */
function vaHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_HOLIDAY_YEAR || year > LAST_HOLIDAY_YEAR) {
    throw new RangeError(`va: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays: Holiday[] = [];
  for (const y of [year, year + 1]) {
    if (y > LAST_HOLIDAY_YEAR) {
      continue;
    }
    for (const candidate of LIST_2021) {
      const date = candidate.date(y);
      const list = listOn(date);
      const rule = list?.rule.rules.find((r) => r.name === candidate.name);
      if (list === null || rule === undefined) {
        continue;
      }
      const citation = cite(
        'Va. Code § 2.2-3300',
        list.rule.sourceUrl,
        rule.quote,
        list.validFrom,
        list.validTo,
      );
      if (date.startsWith(prefix)) {
        holidays.push({ date, name: rule.name, citation });
      }
      const weekday = weekdayOf(date);
      const moved =
        weekday === SATURDAY ? daysBefore(date, 1) : weekday === SUNDAY ? addDays(date, 1) : null;
      if (moved !== null && moved.startsWith(prefix)) {
        holidays.push({
          date: moved,
          name: `${rule.name} (observed)`,
          citation: cite(
            'Va. Code § 2.2-3300',
            list.rule.sourceUrl,
            WEEKEND_QUOTE,
            list.validFrom,
            list.validTo,
          ),
        });
      }
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}

// ---------------------------------------------------------------------------------------------
// County pay (D-317, D-902): the constitutional officers' salaries are "as prescribed in the general
// appropriation act" (Va. Code §§ 15.2-1608.2, 15.2-1636.1, 15.2-1636.2), whose Compensation Board
// items state them by population band for each fiscal year.

const APPROPRIATION_ACT = 'https://budget.lis.virginia.gov/get/budget/5311/HB30/';
const ACT = 'Appropriation Act, 2026 Va. Acts Spec. Sess. I, ch. 1';
const FY_HEADER = 'August 1, 2026 July 1, 2027 to to June 30, 2027 June 30, 2028';

/** The lower edges of the bands above the first, the same in Items 63, 65 and 66. */
const BAND_EDGES: readonly number[] = [10_000, 20_000, 40_000, 70_000, 100_000, 175_000, 250_000];
/**
 * The Act's population is the greater of the last census count and the latest provisional estimate
 * (Item 67 A.1), which the listing's population only approximates: a population within this share of
 * a band edge answers null.
 */
const EDGE_MARGIN_PERCENT = 10;

/** The two columns of every table: the first year from August 1, 2026 (Item 67 Y), the second year. */
const FISCAL_YEARS: readonly {
  readonly startYear: number;
  readonly column: 'first' | 'second';
  readonly validFrom: IsoDate;
  readonly validTo: IsoDate;
}[] = [
  { startYear: 2026, column: 'first', validFrom: '2026-08-01', validTo: '2027-06-30' },
  { startYear: 2027, column: 'second', validFrom: '2027-07-01', validTo: '2028-06-30' },
];

type SalaryTable = {
  readonly item: string;
  /** The item's text from its opening words to the table's column dates. */
  readonly lead: string;
  /** One line per band, in order: its label and its first- and second-year salaries in dollars. */
  readonly rows: readonly (readonly [label: string, first: number, second: number])[];
  /**
   * An officer the Act lets serve two or more localities takes their aggregate population, so only
   * the top band is certain.
   */
  readonly topBandOnly: boolean;
};

/** Whole dollars as the Act prints them: `$169,143`. */
const dollars = (amount: number): string => `$${String(amount).replace(/\B(?=(\d{3})+$)/g, ',')}`;

const COMMISSIONERS: SalaryTable = {
  item: 'Item 63 A',
  lead: `The annual salaries of county or city commissioners of the revenue shall be as hereinafter prescribed, except as otherwise provided in § 15.2-1636.12, Code of Virginia. ${FY_HEADER}`,
  rows: [
    ['Less than 10,000', 83_495, 86_417],
    ['10,000-19,999', 92_778, 96_025],
    ['20,000-39,999', 103_085, 106_693],
    ['40,000-69,999', 114_535, 118_544],
    ['70,000-99,999', 127_263, 131_717],
    ['100,000-174,999', 141_398, 146_347],
    ['175,000 to 249,999', 148_846, 154_056],
    ['250,000 and above', 169_143, 175_063],
  ],
  topBandOnly: false,
};

const CLERKS: SalaryTable = {
  item: 'Item 65 A.1',
  lead: `The annual salaries of clerks of circuit courts shall be as hereinafter prescribed. ${FY_HEADER}`,
  rows: [
    ['Less than 10,000', 106_374, 110_097],
    ['10,000 to 19,999', 130_734, 135_310],
    ['20,000-39,999', 149_470, 154_701],
    ['40,000-69,999', 156_960, 162_454],
    ['70,000-99,999', 170_070, 176_022],
    ['100,000-174,999', 185_060, 191_537],
    ['175,000-249,999', 190_757, 197_433],
    ['250,000 and above', 196_303, 203_174],
  ],
  // Item 65 A.2: a clerk for a county and a city, or for two or more of either.
  topBandOnly: true,
};

const TREASURERS: SalaryTable = {
  item: 'Item 66 A.1',
  // The table crosses a page, whose running head is part of the text.
  lead: 'The annual salaries of treasurers, elected or appointed officers who hold the combined office of city treasurer and commissioner of the revenue, or elected or appointed officers who hold the combined office of county treasurer and commissioner of the revenue subject to the provisions of § 15.2-1636.17, Code of Virginia, shall be as hereinafter prescribed, based on the services provided, except as otherwise provided in § 15.2-1636.12, Code of Virginia. August 1, 2026 July 1, 2027 to to_ 69 Item Details($) Appropriations($) ITEM 66. First Year Second Year First Year Second Year FY2027 FY2028 FY2027 FY2028 June 30, 2027 June 30, 2028',
  rows: [
    ['Less than 10,000', 83_495, 86_417],
    ['10,000 to 19,999', 92_778, 96_025],
    ['20,000-39,999', 103_085, 106_693],
    ['40,000-69,999', 114_535, 118_544],
    ['70,000-99,999', 127_263, 131_717],
    ['100,000-174,999', 141_398, 146_347],
    ['175,000-249,999', 148_846, 154_056],
    ['250,000 and above', 169_143, 175_063],
  ],
  // Item 66 A.3: a treasurer for two or more cities or for a county and a city.
  topBandOnly: true,
};

/**
 * The tables by template key. A sheriff's salary also turns on whether the office runs a jail or
 * enforces the law (Item 60 A.1), a city treasurer's on whether the office collects local taxes
 * (Item 66 A.2), and an attorney for the Commonwealth serving two localities adds $1,000 (Item 64
 * A.2): the office reference says none of these, so those offices answer null.
 */
const SALARY_TABLES: ReadonlyMap<string, SalaryTable> = new Map([
  ['county-commissioner-of-revenue', COMMISSIONERS],
  ['city-commissioner-of-revenue', COMMISSIONERS],
  ['county-clerk-of-circuit-court', CLERKS],
  ['city-clerk-of-circuit-court', CLERKS],
  ['city-clerk-of-circuit-court-shared', CLERKS],
  ['county-treasurer', TREASURERS],
]);

/** The band of a population, or null when it lies near an edge the Act's own figure could cross. */
function salaryBand(population: number): number | null {
  for (const edge of BAND_EDGES) {
    if (Math.abs(population - edge) * 100 < edge * EDGE_MARGIN_PERCENT) {
      return null;
    }
  }
  return BAND_EDGES.filter((edge) => population >= edge).length;
}

/** The salary of the fiscal year that begins in `year`, for the office's population band. */
function countyPay(
  office: OfficeRef,
  year: number,
): Computed<{ amountCents: number; period: 'year' | 'month' }> | null {
  const table = SALARY_TABLES.get(office.templateKey);
  const fiscal = FISCAL_YEARS.find((f) => f.startYear === year);
  if (table === undefined || fiscal === undefined || office.population === null) {
    return null;
  }
  const band = salaryBand(office.population);
  if (band === null || (table.topBandOnly && band !== BAND_EDGES.length)) {
    return null;
  }
  const second = fiscal.column === 'second';
  // The quote runs from the item's opening words through the band's amount for the year.
  const rows = table.rows.slice(0, band + 1).map(([label, first, next], i) => {
    const amounts = i === band && !second ? dollars(first) : `${dollars(first)} ${dollars(next)}`;
    return `${label} ${amounts}`;
  });
  const row = table.rows[band];
  if (row === undefined) {
    return null;
  }
  const amount = second ? row[2] : row[1];
  return computed(
    { amountCents: amount * 100, period: 'year' },
    cite(
      `${ACT}, ${table.item}`,
      APPROPRIATION_ACT,
      `${table.lead} ${rows.join(' ')}`,
      fiscal.validFrom,
      fiscal.validTo,
    ),
  );
}

// ---------------------------------------------------------------------------------------------

export const vaRules: StateRules = {
  state: STATE,
  schedules: [NOVEMBER_GENERAL, JUNE_PRIMARY, MAY_GENERAL, NO_PUBLIC_ELECTION],
  trackSets: [PARTISAN, NONPARTISAN, MAY],
  holidays: vaHolidays,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) =>
    filingTracks(office, contest).map((track) => filingProof(office, contest, track)),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  countyPay: ({ office, year }) => countyPay(office, year),
  runPlan: (officeTypeId, track, on) => selectRunPlan(VA_RUN_PLANS, officeTypeId, track, on),
};
