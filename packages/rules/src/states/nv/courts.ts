// Nevada's courts (D-950): the seven justices of the Supreme Court (Seats A to G) and the three
// judges of the Court of Appeals, elected statewide to six-year terms; the district judges, each
// department a separate office elected by its judicial district to a six-year term; the justices of
// the peace, elected by each township; and the municipal judges, elected by each city on a day the
// city fixes. Every judicial office is nonpartisan: a candidate files a declaration of candidacy in
// the judicial filing period in January, the June primary nominates, and no write-in vote is
// counted. A seat whose election years no source gives has no contest (D-923) unless the office
// carries a derived cycle (D-942).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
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

/** The seven seats of the Supreme Court. */
export const NV_COURT_SUPREME = 'nv_court_supreme';
/** The three departments of the Court of Appeals. */
export const NV_COURT_APPEALS = 'nv_court_appeals';
/** A department of a judicial district, or a district's judges together. */
export const NV_COURT_DISTRICT = 'nv_court_district';
/** A county's justices of the peace, elected by its townships. */
export const NV_COURT_JP = 'nv_court_jp';
/** A city's municipal judges, elected on a day the city fixes. */
export const NV_COURT_MUNICIPAL = 'nv_court_municipal';
/** The declaration of candidacy in the judicial filing period. */
export const NV_COURT_JUDICIAL = 'nv_court_judicial';
/** A municipal judge's filing, which each city's charter or ordinances set. */
export const NV_COURT_MUNICIPAL_FILING = 'nv_court_municipal_filing';

/** The office types this part answers the run plan of. */
export const NV_COURT_OFFICE_TYPES: readonly string[] = [
  'state-appellate-judge',
  'trial-judge',
  'justice-of-the-peace',
];

const STATE = 'NV';
/** The first contest date the part serves: the 2022 filing period is the first version read. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2060;
/** Stats. 2021, 33rd Special Session, ch. 2 (AB 1), section 14(4): sections 6 to 8 ran through 2022. */
export const AB1_TO: IsoDate = '2022-12-31';
/** The first contest date of the January period as NRS 293.177(1)(a) gives it again. */
export const JANUARY_PERIOD_FROM: IsoDate = '2023-01-01';

const NRS = 'https://www.leg.state.nv.us/NRS/NRS-';
const CHARTERS = 'https://www.leg.state.nv.us/CityCharters/';
const CONST = 'https://www.leg.state.nv.us/Const/NvConst.html';
const STATS_2021_SS33 = 'https://www.leg.state.nv.us/Statutes/33rdSS2021/Stats2021SS3301.html';
const OFFICES_2022 =
  'https://www.clarkcountynv.gov/assets/documents/government/departments/elections/officesup-jud-2022.pdf';
const CONTESTS_2024 =
  'https://www.clarkcountynv.gov/assets/documents/government/departments/elections/officesup-24g.pdf';
const JCG_2026 =
  'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:4a6a4d7b-d1fe-414c-b726-f93a67f28997/original/as/JCG26.pdf';
const WASHOE_2026 = 'https://www.washoecounty.gov/voters/information/index.php';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// --- the election days and the terms ---

const PRIMARY_DAY = cite(
  'NRS 293.175(1)',
  `${NRS}293.html`,
  '1. The primary election must be held on the second Tuesday in June of each even-numbered year.',
);
const GENERAL_DAY = cite(
  'NRS 293.12755',
  `${NRS}293.html`,
  'A general election must be held throughout the State on the first Tuesday after the first Monday of November in each even-numbered year.',
);
const SUPREME_TERM = cite(
  'NRS 2.030(1)',
  `${NRS}002.html`,
  'each justice holds office for a term of 6 years from and including the first Monday of January next after the election.',
);
const APPEALS_TERM = cite(
  'NRS 2A.030',
  `${NRS}002A.html`,
  'each judge holds office for a term of 6 years from and including the first Monday of January next after the election.',
);
const DISTRICT_TERM = cite(
  'Nev. Const. art. 6, sec. 5',
  CONST,
  'The district judges shall be elected by the qualified electors of their respective districts, and shall hold office for the term of 6 years (excepting those elected at said first election) from and including the first Monday of January, next succeeding their election and qualification;',
);
const EVERY = 6;

function anchor(first: number, citation: string, sourceUrl: string, quote: string): KeyCycleLike {
  return { first, every: EVERY, citation: cite(citation, sourceUrl, quote) };
}

const OFFICES_2022_TITLE = 'Clark County Election Department, All Offices Up for Election in 2022';
const CONTESTS_2024_TITLE =
  'Clark County Election Department, Contests/Candidates in the 2024 General Election';
const JCG_2026_TITLE =
  'Clark County Election Department, 2026 Judicial Candidate Guide: Judicial Offices Up for Election in 2026';
const WASHOE_2026_TITLE = 'Washoe County Registrar of Voters, 2026 General Election';

/** The departments of the Second Judicial District that are departments of the family court. */
const WASHOE_FAMILY: ReadonlySet<number> = new Set([2, 5, 11, 12, 13, 14, 16]);
/** The family division's departments of the Eighth Judicial District, A to Z. */
const FAMILY_LETTERS: readonly string[] = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(65 + i),
);

/**
 * The year each seat or department is elected to a full term, as an official page of an election
 * authority lists it; it is elected every six years after (NRS 2.030(1), NRS 2A.030, Nev. Const.
 * art. 6, sec. 5).
 */
const ANCHORS: ReadonlyMap<string, KeyCycleLike> = new Map([
  ...['a', 'e'].map((seat): [string, KeyCycleLike] => [
    `supreme-court-seat-${seat}`,
    anchor(
      2022,
      OFFICES_2022_TITLE,
      OFFICES_2022,
      `Justice of the Supreme Court, Seat ${seat.toUpperCase()}`,
    ),
  ]),
  ...['c', 'f', 'g'].map((seat): [string, KeyCycleLike] => [
    `supreme-court-seat-${seat}`,
    anchor(
      2024,
      CONTESTS_2024_TITLE,
      CONTESTS_2024,
      `Justice of the Supreme Court Seat ${seat.toUpperCase()}`,
    ),
  ]),
  ...['b', 'd'].map((seat): [string, KeyCycleLike] => [
    `supreme-court-seat-${seat}`,
    anchor(
      2026,
      JCG_2026_TITLE,
      JCG_2026,
      `Justice of the Supreme Court Seat ${seat.toUpperCase()}`,
    ),
  ]),
  ...[1, 2, 3].map((dept): [string, KeyCycleLike] => [
    `court-of-appeals-department-${String(dept)}`,
    anchor(2022, OFFICES_2022_TITLE, OFFICES_2022, `Court of Appeals Judge, Dept. ${String(dept)}`),
  ]),
  ...Array.from({ length: 32 }, (_, i): [string, KeyCycleLike] => [
    `district-court-judge-8-department-${String(i + 1)}`,
    anchor(2026, JCG_2026_TITLE, JCG_2026, `District Court Judge Department ${String(i + 1)}`),
  ]),
  ...FAMILY_LETTERS.map((letter): [string, KeyCycleLike] => [
    `district-court-judge-8-family-department-${letter.toLowerCase()}`,
    anchor(
      2026,
      JCG_2026_TITLE,
      JCG_2026,
      `District Court Judge Family Division Department ${letter}`,
    ),
  ]),
  ...Array.from({ length: 16 }, (_, i): [string, KeyCycleLike] => [
    `district-court-judge-2-department-${String(i + 1)}`,
    anchor(
      2026,
      WASHOE_2026_TITLE,
      WASHOE_2026,
      `DISTRICT COURT JUDGE, DEPARTMENT ${String(i + 1)}${WASHOE_FAMILY.has(i + 1) ? ', FAMILY COURT' : ''}`,
    ),
  ]),
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NV courts: no rules for ${String(year)}`);
  }
}

/** The June primary: the second Tuesday in June (NRS 293.175(1)). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

const ELECTED_SCHEDULES: readonly string[] = [
  NV_COURT_SUPREME,
  NV_COURT_APPEALS,
  NV_COURT_DISTRICT,
  NV_COURT_JP,
];

/** The cycle a seat is elected on: its cited anchor, else its derived cycle (D-923, D-942). */
function seatCycle(office: OfficeRef): KeyCycleLike | undefined {
  if (office.schedule === NV_COURT_JP) {
    return cycleOf(office, undefined);
  }
  return cycleOf(office, ANCHORS.get(office.templateKey));
}

function termCitation(office: OfficeRef): Citation {
  switch (office.schedule) {
    case NV_COURT_SUPREME:
      return SUPREME_TERM;
    case NV_COURT_APPEALS:
      return APPEALS_TERM;
    case NV_COURT_DISTRICT:
      return DISTRICT_TERM;
    default:
      // A justice of the peace's later years: the derived cycle dates the year, the code the day.
      return GENERAL_DAY;
  }
}

/**
 * Charter-fixed 6-year municipal judge election cycles for Nevada's five major charter cities.
 * Additional departments created by ordinance under the Henderson, Las Vegas, or North Las Vegas
 * charters may begin with a shorter initial term before joining a 6-year rotation; those are
 * tracked separately when observed.
 */
const MUNICIPAL_CHARTER_CYCLES: ReadonlyMap<string, readonly KeyCycleLike[]> = new Map([
  [
    'henderson-municipal-judge',
    [
      anchor(
        2022,
        'Henderson City Charter § 5.020(3)',
        `${CHARTERS}CtyHCC.html`,
        'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 6 years, there must be elected, at a general municipal election to be held for that purpose, a Municipal Judge for Department 2 who shall hold office for a period of 6 years and until his or her successor has been elected and qualified.',
      ),
      anchor(
        2024,
        'Henderson City Charter § 5.020(5)',
        `${CHARTERS}CtyHCC.html`,
        'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 6 years, there must be elected, at a general municipal election to be held for that purpose, a Municipal Judge for Department 3 who shall hold office for a period of 6 years and until his or her successor has been elected and qualified.',
      ),
      anchor(
        2026,
        'Henderson City Charter § 5.020(6)',
        `${CHARTERS}CtyHCC.html`,
        'On the first Tuesday after the first Monday in November 2026, and at each successive interval of 6 years, there must be elected, at a general municipal election held for that purpose, a Municipal Judge for Department 1 who shall hold office for a period of 6 years and until his or her successor has been elected and qualified.',
      ),
    ],
  ],
  [
    'las-vegas-municipal-judge',
    [
      anchor(
        2022,
        'Las Vegas City Charter § 5.020(3)',
        `${CHARTERS}CtyLasVegasCC.html`,
        'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 6 years, there must be elected, at a general municipal election held for that purpose, Municipal Judges for Departments 1, 4 and 6 who shall hold office for a period of 6 years and until their successors have been elected and qualified.',
      ),
      anchor(
        2024,
        'Las Vegas City Charter § 5.020(5)',
        `${CHARTERS}CtyLasVegasCC.html`,
        'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 6 years, there must be elected, at a general municipal election held for that purpose, Municipal Judges for Departments 2, 3 and 5 who shall hold office for a period of 6 years and until their successors have been elected and qualified.',
      ),
    ],
  ],
  [
    'north-las-vegas-municipal-judge',
    [
      anchor(
        2022,
        'North Las Vegas City Charter § 5.010(3)',
        `${CHARTERS}CtyNLVCC.html`,
        'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 6 years, there must be elected, at a general municipal election to be held for that purpose, a Municipal Judge who shall hold office for a period of 6 years and until his or her successor has been elected and qualified.',
      ),
    ],
  ],
  [
    'reno-municipal-judge',
    [
      anchor(
        2002,
        'Reno City Charter § 5.010(1)',
        `${CHARTERS}CtyRCC.html`,
        'On the date fixed by the election laws of the State for the statewide general election in November 2002, and at each successive interval of 6 years, there must be elected at the general election, a Municipal Judge, who holds office for a term of 6 years and until his or her successor has been elected and qualified.',
      ),
      anchor(
        2004,
        'Reno City Charter § 5.010(3)',
        `${CHARTERS}CtyRCC.html`,
        'On the date fixed by the election laws of the State for the statewide general election in November 2004, and at each successive interval of 6 years, there must be elected at the general election, one or more Municipal Judges, other than the Municipal Judge referred to in subsection 1, all of whom hold office for a term of 6 years and until their successors have been elected and qualified.',
      ),
    ],
  ],
  [
    'sparks-municipal-judge',
    [
      anchor(
        2006,
        'Sparks City Charter § 5.010(3)',
        `${CHARTERS}CtySCC.html`,
        'On the Tuesday after the first Monday in November 2006, and at each successive interval of 6 years, there must be elected, at the general election, a Municipal Judge for Department 2, who holds office for a term of 6 years and until his or her successor has been elected and qualified.',
      ),
      anchor(
        2008,
        'Sparks City Charter § 5.010(4)',
        `${CHARTERS}CtySCC.html`,
        'On the Tuesday after the first Monday in November 2008, and at each successive interval of 6 years, there must be elected, at the general election, a Municipal Judge for Department 1, who holds office for a term of 6 years and until his or her successor has been elected and qualified.',
      ),
    ],
  ],
]);

/** The nonpartisan primary in June and the general in November of each year of the seat's cycle. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === NV_COURT_MUNICIPAL) {
    assertServed(year);
    const charterCycles = MUNICIPAL_CHARTER_CYCLES.get(office.templateKey);
    if (charterCycles !== undefined) {
      const matched = charterCycles.find((c) => year % 2 === 0 && inCycle(c, year));
      if (matched === undefined) return [];
      return [
        contest(primaryDay(year), 'primary', PRIMARY_DAY),
        contest(novemberElectionDay(year), 'general', matched.citation),
      ];
    }
    const derived = cycleOf(office, undefined);
    if (derived === undefined || year % 2 !== 0 || !inCycle(derived, year)) {
      return [];
    }
    return [
      contest(primaryDay(year), 'primary', PRIMARY_DAY),
      contest(novemberElectionDay(year), 'general', derived.citation),
    ];
  }
  if (!ELECTED_SCHEDULES.includes(office.schedule)) {
    throw new RangeError(`NV courts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const cycle = seatCycle(office);
  if (cycle === undefined || year % 2 !== 0 || !inCycle(cycle, year)) {
    return [];
  }
  return [
    contest(primaryDay(year), 'primary', PRIMARY_DAY),
    contest(
      novemberElectionDay(year),
      'general',
      year === cycle.first ? cycle.citation : termCitation(office),
    ),
  ];
}

// --- the declaration of candidacy: NRS 293.177(1)(a) ---

type Period = {
  /** The month of the first Monday the period opens on. */
  readonly month: number;
  readonly citation: Citation;
};

const PERIOD: readonly Versioned<Period>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: AB1_TO,
    rule: {
      month: 3,
      citation: cite(
        'Stats. 2021, 33rd Special Session, ch. 2 (AB 1), sec. 6 (NRS 293.177(1), through 2022)',
        STATS_2021_SS33,
        'the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
        FIRST_SERVED_DATE,
        AB1_TO,
      ),
    },
  },
  {
    validFrom: JANUARY_PERIOD_FROM,
    validTo: null,
    rule: {
      month: 1,
      citation: cite(
        'NRS 293.177(1)(a)',
        `${NRS}293.html`,
        '(a) For a candidate for judicial office, the first Monday in January of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in January; and',
        JANUARY_PERIOD_FROM,
      ),
    },
  },
];

const OFFICES_CLOSE = cite(
  'NRS 236.015(2)',
  `${NRS}236.html`,
  'all state, county and city offices, courts, public schools and the Nevada System of Higher Education must close on the legal holidays enumerated in subsection 1',
);
const LAST_DAY_ROLL = cite(
  'NRS 293.1275(2)',
  `${NRS}293.html`,
  '2. If the last day limited for filing any paper mentioned in this title falls on a Saturday, Sunday, legal holiday or any holiday proclaimed by the Governor, the period so limited must expire on the following business day at 5 p.m.',
);
const WITHDRAWAL = cite(
  'NRS 293.202(1)',
  `${NRS}293.html`,
  '1. A withdrawal of candidacy for office must be in writing and must be presented by the candidate in person, within 7 days, excluding Saturdays, Sundays and holidays, after the last day for filing, to the officer whose duty it is to receive filings for candidacy for that office.',
);
const WITHDRAWAL_DAYS = 7;
const FILED_WITH_SECRETARY = cite(
  'NRS 293.185(1)',
  `${NRS}293.html`,
  '1. For United States Senator, Representative in Congress, statewide offices, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising more than one county, and all other offices whose districts comprise more than one county, with the Secretary of State.',
);
const FILED_WITH_CLERK = cite(
  'NRS 293.185(2)',
  `${NRS}293.html`,
  '2. For Representative in Congress and district offices voted for wholly within one county, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising but one or part of one county, county and township officers, with the county clerk.',
);
const FEE_SUPREME = cite(
  'NRS 293.193(1)',
  `${NRS}293.html`,
  'Justice of the Supreme Court................................................................................ 300',
);
const FEE_STATE = cite(
  'NRS 293.193(1)',
  `${NRS}293.html`,
  'Any state office, other than Governor or justice of the Supreme Court....... 200',
);
const FEE_DISTRICT = cite(
  'NRS 293.193(1)',
  `${NRS}293.html`,
  'District judge........................................................................................................... 150',
);
const FEE_JP = cite(
  'NRS 293.193(1)',
  `${NRS}293.html`,
  'Justice of the peace................................................................................................. 100',
);
const DECLARATION = cite(
  'NRS 293.177(1)',
  `${NRS}293.html`,
  'a name may not be printed on a ballot to be used at a primary election unless the person named has filed a declaration of candidacy with the appropriate filing officer and paid the filing fee required by NRS 293.193 not earlier than:',
);
const FIVE_PM = '17:00';
const SECRETARY_OF_STATE = 'the Secretary of State';
const COUNTY_CLERK = 'the county clerk';
/** The judicial districts of more than one county (NRS 3.010): their judges file with the Secretary of State. */
const MULTI_COUNTY_DISTRICTS: ReadonlySet<number> = new Set([1, 5, 7, 11]);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's holidays of the date's year and its neighbours as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  const days = [year - 1, year, year + 1].flatMap((y) => {
    try {
      return holidays(y).holidays;
    } catch (error) {
      if (error instanceof RangeError) {
        return []; // a year the state's calendar does not serve has no listed holiday
      }
      throw error;
    }
  });
  return { state: STATE, year, holidays: days };
}

/** The first business day on or after `d`, cited to `moved` when the day moves. */
function onBusinessDay(
  d: IsoDate,
  citation: Citation,
  moved: Citation,
  calendar: HolidayCalendar,
): Computed<IsoDate> {
  let value = d;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return computed(value, value === d ? citation : moved);
}

/** The seventh day after `closes`, counting neither Saturdays, Sundays nor holidays (NRS 293.202(1)). */
function withdrawalDay(closes: IsoDate, calendar: HolidayCalendar): IsoDate {
  let value = closes;
  let counted = 0;
  while (counted < WITHDRAWAL_DAYS) {
    value = addDays(value, 1);
    if (isBusinessDay(value, calendar)) {
      counted += 1;
    }
  }
  return value;
}

function districtOf(office: OfficeRef): number | null {
  const match = /^district-court-judges?-(\d+)(?:-|$)/.exec(office.templateKey);
  return match === null ? null : Number(match[1]);
}

/** NRS 293.185: statewide and multi-county offices with the Secretary of State, the rest with the county clerk. */
function filingOffice(office: OfficeRef): Computed<string> {
  if (office.schedule === NV_COURT_SUPREME || office.schedule === NV_COURT_APPEALS) {
    return computed(SECRETARY_OF_STATE, FILED_WITH_SECRETARY);
  }
  const district = districtOf(office);
  if (district !== null && MULTI_COUNTY_DISTRICTS.has(district)) {
    return computed(SECRETARY_OF_STATE, FILED_WITH_SECRETARY);
  }
  return computed(COUNTY_CLERK, FILED_WITH_CLERK);
}

function fixed(cents: number, citation: Citation): Computed<{ kind: 'fixed'; cents: number }> {
  return computed({ kind: 'fixed', cents }, citation);
}

function filingFee(office: OfficeRef): Computed<{ kind: 'fixed'; cents: number }> {
  switch (office.schedule) {
    case NV_COURT_SUPREME:
      return fixed(30_000, FEE_SUPREME);
    case NV_COURT_APPEALS:
      return fixed(20_000, FEE_STATE);
    case NV_COURT_DISTRICT:
      return fixed(15_000, FEE_DISTRICT);
    default:
      return fixed(10_000, FEE_JP);
  }
}

/** The declaration of candidacy, in the judicial filing period before the primary. */
function declaration(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const period = selectVersion(PERIOD, primary);
  const firstMonday = nthWeekdayOfMonth(yearOf(primary), period.month, MONDAY, 1);
  const calendar = calendarAround(firstMonday, holidays);
  // The second Friday after the first Monday: four days to the first Friday, a week to the second.
  const closes = onBusinessDay(addDays(firstMonday, 11), period.citation, LAST_DAY_ROLL, calendar);
  return {
    track: 'nonpartisan',
    opensOn: onBusinessDay(firstMonday, period.citation, OFFICES_CLOSE, calendar),
    closesOn: closes,
    closesTime: computed(FIVE_PM, period.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: filingFee(office),
    signatures: computed({ kind: 'none' }, DECLARATION),
    alternatives: [],
    whereToFile: filingOffice(office),
    withdrawalDeadline: computed(withdrawalDay(closes.value, calendar), WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === NV_COURT_MUNICIPAL_FILING) {
    // NRS 293.175(5)(b): the state's nomination sections do not apply to city officers.
    return [];
  }
  if (office.trackSet !== NV_COURT_JUDICIAL) {
    throw new RangeError(`NV courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE || contestRef.kind !== 'primary') {
    // The general's nominees come from the primary (NRS 293.260), and no write-in vote is
    // counted (NRS 293.270(2)), so a general has no filing.
    return [];
  }
  return [declaration(office, contestRef.date, holidays)];
}

// --- certification: NRS 293.395(2) ---

const STATE_CANVASS = cite(
  'NRS 293.395(2)',
  `${NRS}293.html`,
  '2. On the fourth Tuesday of November after each general election, the justices of the Supreme Court, or a majority thereof, shall meet with the Secretary of State, and shall open and canvass the vote for the number of presidential electors to which this State may be entitled, United States Senator, Representative in Congress, members of the Legislature, state officers who are elected statewide or by district, district judges, or district officers whose districts include area in more than one county and for and against any question submitted.',
);
const STATE_CANVASSED: readonly string[] = [NV_COURT_SUPREME, NV_COURT_APPEALS, NV_COURT_DISTRICT];

/**
 * The state canvass of the general for justices, appeals judges and district judges; a primary,
 * whose canvass NRS 293.387 bounds only by a latest day, and a township or city office have none.
 */
function certificationDate(office: OfficeRef, contestRef: ContestRef): Computed<IsoDate> | null {
  if (contestRef.kind !== 'general' || !STATE_CANVASSED.includes(office.schedule)) {
    return null;
  }
  return computed(nthWeekdayOfMonth(yearOf(contestRef.date), 11, TUESDAY, 4), STATE_CANVASS);
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const QUALIFICATIONS = cite(
  'NRS 3.060(1)',
  `${NRS}003.html`,
  '1. A person may not be a candidate for and is not eligible to the office of district judge unless the person:',
);
const SUPREME_QUALIFICATIONS = cite(
  'NRS 2.020(1)',
  `${NRS}002.html`,
  '1. A person may not be a candidate for or be eligible to the office of justice of the Supreme Court unless the person:',
);
const JP_QUALIFICATIONS = cite(
  'NRS 4.010(1)',
  `${NRS}004.html`,
  '1. A person may not be a candidate for or be eligible to the office of justice of the peace unless the person is a qualified elector, is registered to vote in the township and has never been removed or retired from any judicial office by the Commission on Judicial Discipline.',
);
const FEE_PAID = cite(
  'NRS 293.193(1)',
  `${NRS}293.html`,
  '1. Fees as listed in this section for filing declarations of candidacy must be paid to the filing officer by cash, cashier’s check or certified check.',
);
const FILE_WHERE = cite(
  'NRS 293.185',
  `${NRS}293.html`,
  'A declaration of candidacy must be filed with the appropriate filing officer, during regular office hours, as follows:',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchorId: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor: anchorId,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(qualifications: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FIRST_SERVED_DATE,
    steps: steps({
      check_eligibility: note(qualifications),
      prepare_declaration: note(DECLARATION),
      pay_filing_fee: note(FEE_PAID),
      file_paperwork: note(FILE_WHERE),
    }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: ReadonlyMap<string, RunPlanTemplate> = new Map([
  ['trial-judge', template(QUALIFICATIONS)],
  ['state-appellate-judge', template(SUPREME_QUALIFICATIONS)],
  ['justice-of-the-peace', template(JP_QUALIFICATIONS)],
]);

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < FIRST_SERVED_DATE || (kind !== 'nonpartisan' && kind !== null)) {
    return null;
  }
  return PLANS.get(officeTypeId) ?? null;
}

export const nvCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [
    NV_COURT_SUPREME,
    NV_COURT_APPEALS,
    NV_COURT_DISTRICT,
    NV_COURT_JP,
    NV_COURT_MUNICIPAL,
  ],
  trackSets: [NV_COURT_JUDICIAL, NV_COURT_MUNICIPAL_FILING],
  runPlanOfficeTypes: NV_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  certificationDate: ({ office, contest: contestRef }) => certificationDate(office, contestRef),
  runPlan,
};
