// Alabama's school and education boards (D-950). County boards of education, the county
// superintendents of education elected by popular vote and the eight elected members of the State
// Board of Education are nominated at the party primaries and elected at the November general
// election of an even year, as other county and state officers are (Code of Ala. 1975, §§ 16-3-1,
// 16-8-2, 16-9-2(b)). Which even years an office is elected in comes from its key's cited years or
// cycle, else from its result-derived cycle, else none (D-923). A county school office files with the
// county party chairman or the judge of probate; a State Board member with the state party chairman
// or the Secretary of State. The declaration of candidacy is due 116 days before the primary and
// stays there on a holiday (the 2024 calendar); the independent petition is due on the primary, a
// Tuesday.
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';

/** The party primaries, their runoffs and the November general election of a partisan school office. */
export const AL_SCHOOL_PARTISAN = 'al_school_partisan';
/** A county board member or county superintendent: the county party chairman or the judge of probate. */
export const AL_SCHOOL_COUNTY = 'al_school_county';
/** A State Board of Education member: the state party chairman or the Secretary of State. */
export const AL_SCHOOL_STATE = 'al_school_state';

const STATE = 'AL';

const HB247_2019 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2019RS/PrintFiles/HB247-Enr.pdf';
const HB258_2025 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2025RS/HB258-enr.pdf';
const CALENDAR_2024 =
  'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf';
const CALENDAR_2026 =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf';
const ELECTION_CHART =
  'https://www.sos.alabama.gov/sites/default/files/election-data/Alabama%20Election%20Chart%202026-2036%208.7.2026.pdf';
const FILING_GUIDE_2026 =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/2026CandidateFilingGuide.pdf';
const SAMPLE_BALLOTS = 'https://www.sos.alabama.gov/sites/default/files/sample-ballots';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** The 2019 Act's text serves until the day before the 2025 Act passed both houses. */
const TEXT_2019_TO: IsoDate = '2025-04-23';
/** 2025 HB258 passed both houses on 24 April 2025 and took effect on its approval. */
const TEXT_2025_FROM: IsoDate = '2025-04-24';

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

// The primary date (Code of Ala. 1975, § 17-13-3), as each Act that amended it reads.
const OFF_YEAR_PRIMARY_2019 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2019 HB247 (enrolled)',
  HB247_2019,
  'fourth Tuesday in May',
  SERVED_FROM,
  TEXT_2019_TO,
);
const OFF_YEAR_PRIMARY_2025 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2025 HB258 (enrolled)',
  HB258_2025,
  'to change the primary election in off-presidential years to the Tuesday in May preceding Memorial Day.',
  TEXT_2025_FROM,
);
// The 2025 Act restates subsection (b) unchanged; the 2019 Act's printing numbers its lines inside it.
const PRESIDENTIAL_PRIMARY = cite(
  'Code of Ala. 1975, § 17-13-3(b), as restated by 2025 HB258 (enrolled)',
  HB258_2025,
  'In years in which a presidential primary is conducted, the primary election shall be the first Tuesday in March.',
);

// The runoff (§ 17-13-3(a)): four weeks after the primary under the 2019 and 2025 texts; the 2024
// primaries' runoff was held six weeks after the primary, as the Secretary of State's 2024
// calendar publishes it.
const RUNOFF_2019 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2019 HB247 (enrolled)',
  HB247_2019,
  'fourth Tuesday following the primary election',
  SERVED_FROM,
  '2023-12-31',
);
const RUNOFF_2024 = cite(
  "Code of Ala. 1975, § 17-13-3(a), as the Secretary of State's 2024 Administrative Calendar applies it",
  CALENDAR_2024,
  'Alabama Statewide Primary Election - March 5, 2024 Primary Runoff Election - April 16, 2024',
  '2024-01-01',
  '2024-12-31',
);
const RUNOFF_2025 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2025 HB258 (enrolled)',
  HB258_2025,
  'When necessary, as provided in this chapter, a second or runoff primary election shall be held on the fourth Tuesday following the primary election.',
  TEXT_2025_FROM,
);
const GENERAL_DAY = cite(
  'Alabama Secretary of State, Alabama Election Cycle Calendar 2026-2036 (revised 8-7-2026)',
  ELECTION_CHART,
  'General Election is held 1st Tuesday after the 1st Monday in November.',
);

export const DECLARATION = cite(
  "Code of Ala. 1975, § 17-13-5(a), as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)]',
);
const PRIMARY_WITHDRAWAL_76 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2024,
  'The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)]',
  SERVED_FROM,
  '2024-12-31',
);
const PRIMARY_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2026,
  'The deadline for persons who do not wish to accept nomination in a primary is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);
const GENERAL_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2026,
  'The last day candidates can withdraw their name from ballot is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);
/** The declaration is due 116 days before the primary; the calendars leave it there (2024: a holiday). */
export const DECLARATION_DAYS_BEFORE = 116;

export const INDEPENDENT_PETITION = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)]',
);
const INDEPENDENT_SIGNATURES = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Candidate Filing Guide states it",
  FILING_GUIDE_2026,
  'The number of signatures on the petition must equal or exceed at least three (3) percent of the qualified electors who cast ballots for the office of Governor in the last general election in the statewide, county, district, or other political subdivision for which they are seeking ballot access.',
);
const INDEPENDENT_NO_FEE = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Candidate Filing Guide states it",
  FILING_GUIDE_2026,
  'No qualifying fee is required.',
);

const COUNTY_CANVASS = cite(
  "Code of Ala. 1975, § 17-12-15, as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'The county canvassing board must make in writing a public declaration of results by noon on the second Friday after the election. (§ 17-12-15)',
);
/** The second Friday after a Tuesday election is ten days after it. */
const CANVASS_DAYS_AFTER = 10;

/** The political parties whose primaries the published calendars and sample ballots show. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

// ---------------------------------------------------------------------------------------------
// The years each keyed office is elected in.

/** The Bibb County superintendent: on the general election sample ballots of 2022 and 2026. */
export const BIBB_SUPERINTENDENT_KEY = 'bibb-county-superintendent-of-education';
/** The Cullman County superintendent: elected in 2024 for four years by its local amendment. */
export const CULLMAN_SUPERINTENDENT_KEY = 'cullman-county-superintendent-of-education';
/** The State Board of Education's member of district `n`. */
export function stateBoardKey(n: number): string {
  return `state-board-of-education-district-${String(n)}`;
}

/**
 * The other county superintendents of education elected by popular vote: the key, the county, the
 * name of its general election sample ballot on the Secretary of State's host, and each general
 * election year whose sample ballot lists the office, with the ballot's words.
 */
const SUPERINTENDENT_BALLOTS: readonly (readonly [
  string,
  string,
  string,
  readonly (readonly [number, string])[],
])[] = [
  [
    'blount-county-superintendent-of-education',
    'Blount',
    'Blount',
    [[2024, 'FOR SUPERINTENDENT, BLOUNT COUNTY BOARD OF EDUCATION']],
  ],
  [
    'chambers-county-superintendent-of-education',
    'Chambers',
    'Chambers',
    [[2024, 'FOR SUPERINTENDENT, CHAMBERS COUNTY, BOARD OF EDUCATION']],
  ],
  [
    'cherokee-county-superintendent-of-education',
    'Cherokee',
    'Cherokee',
    [[2024, 'FOR SUPERINTENDENT, CHEROKEE COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'chilton-county-superintendent-of-education',
    'Chilton',
    'Chilton',
    [
      [2022, 'FOR SUPERINTENDENT, CHILTON COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, CHILTON COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'choctaw-county-superintendent-of-education',
    'Choctaw',
    'Choctaw',
    [
      [2022, 'FOR SUPERINTENDENT, CHOCTAW COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, CHOCTAW COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'clarke-county-superintendent-of-education',
    'Clarke',
    'Clarke',
    [[2024, 'FOR SUPERINTENDENT, CLARKE COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'clay-county-superintendent-of-education',
    'Clay',
    'Clay',
    [[2024, 'FOR SUPERINTENDENT, CLAY COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'cleburne-county-superintendent-of-education',
    'Cleburne',
    'Cleburne',
    [[2024, 'FOR SUPERINTENDENT, CLEBURNE COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'colbert-county-superintendent-of-education',
    'Colbert',
    'Colbert',
    [[2024, 'FOR SUPERINTENDENT, COLBERT COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'conecuh-county-superintendent-of-education',
    'Conecuh',
    'Conecuh',
    [[2024, 'FOR SUPERINTENDENT, CONECUH COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'coosa-county-superintendent-of-education',
    'Coosa',
    'Coosa',
    [[2024, 'FOR SUPERINTENDENT, COOSA COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'dale-county-superintendent-of-education',
    'Dale',
    'Dale',
    [[2024, 'FOR SUPERINTENDENT, DALE COUNTY BOARD OF EDUCATION']],
  ],
  [
    'dekalb-county-superintendent-of-education',
    'DeKalb',
    'DeKalb',
    [[2024, 'FOR SUPERINTENDENT, DEKALB COUNTY BOARD OF EDUCATION']],
  ],
  [
    'fayette-county-superintendent-of-education',
    'Fayette',
    'Fayette',
    [
      [2022, 'FOR SUPERINTENDENT, FAYETTE COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, FAYETTE COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'franklin-county-superintendent-of-education',
    'Franklin',
    'Franklin',
    [[2024, 'FOR SUPERINTENDENT, FRANKLIN COUNTY BOARD OF EDUCATION']],
  ],
  [
    'geneva-county-superintendent-of-education',
    'Geneva',
    'Geneva',
    [[2024, 'FOR SUPERINTENDENT, GENEVA COUNTY BOARD OF EDUCATION']],
  ],
  [
    'henry-county-superintendent-of-education',
    'Henry',
    'Henry',
    [[2024, 'FOR SUPERINTENDENT, HENRY COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'houston-county-superintendent-of-education',
    'Houston',
    'Houston',
    [[2024, 'FOR SUPERINTENDENT, HOUSTON COUNTY BOARD OF EDUCATION']],
  ],
  [
    'jackson-county-superintendent-of-education',
    'Jackson',
    'Jackson',
    [[2024, 'FOR SUPERINTENDENT, JACKSON COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'lamar-county-superintendent-of-education',
    'Lamar',
    'Lamar',
    [[2024, 'FOR SUPERINTENDENT, LAMAR COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'lauderdale-county-superintendent-of-education',
    'Lauderdale',
    'Lauderdale',
    [[2024, 'FOR SUPERINTENDENT, LAUDERDALE COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'lawrence-county-superintendent-of-education',
    'Lawrence',
    'Lawrence',
    [[2024, 'FOR SUPERINTENDENT, LAWRENCE COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'madison-county-superintendent-of-education',
    'Madison',
    'Madison',
    [
      [2022, 'FOR SUPERINTENDENT, MADISON COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, MADISON COUNTY BOARD OF EDUCATION'],
    ],
  ],
  [
    'marion-county-superintendent-of-education',
    'Marion',
    'Marion',
    [[2024, 'FOR SUPERINTENDENT, MARION COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'marshall-county-superintendent-of-education',
    'Marshall',
    'Marshall',
    [
      [2022, 'FOR SUPERINTENDENT, MARSHALL COUNTY BOARD OF EDUCATION'],
      [2026, 'FOR SUPERINTENDENT, MARSHALL COUNTY BOARD OF EDUCATION'],
    ],
  ],
  [
    'morgan-county-superintendent-of-education',
    'Morgan',
    'Morgan',
    [
      [2022, 'FOR SUPERINTENDENT, MORGAN COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, MORGAN COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'pickens-county-superintendent-of-education',
    'Pickens',
    'Pickens',
    [[2024, 'FOR SUPERINTENDENT, PICKENS COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'randolph-county-superintendent-of-education',
    'Randolph',
    'Randolph',
    [[2024, 'FOR SUPERINTENDENT, RANDOLPH COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'shelby-county-superintendent-of-education',
    'Shelby',
    'Shelby',
    [
      [2022, 'FOR SUPERINTENDENT, SHELBY COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, SHELBY COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'st-clair-county-superintendent-of-education',
    'St. Clair',
    'StClair',
    [
      [2022, 'FOR SUPERINTENDENT, ST. CLAIR COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, ST. CLAIR COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'tallapoosa-county-superintendent-of-education',
    'Tallapoosa',
    'Tallapoosa',
    [[2024, 'FOR SUPERINTENDENT, TALLAPOOSA COUNTY BOARD OF EDUCATION']],
  ],
  [
    'walker-county-superintendent-of-education',
    'Walker',
    'Walker',
    [
      [2022, 'FOR SUPERINTENDENT, WALKER COUNTY BOARD OF EDUCATION (Vote for One)'],
      [2026, 'FOR SUPERINTENDENT, WALKER COUNTY BOARD OF EDUCATION (Vote for One)'],
    ],
  ],
  [
    'washington-county-superintendent-of-education',
    'Washington',
    'Washington',
    [[2024, 'FOR SUPERINTENDENT, WASHINGTON COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
  [
    'winston-county-superintendent-of-education',
    'Winston',
    'Winston',
    [[2024, 'FOR SUPERINTENDENT, WINSTON COUNTY BOARD OF EDUCATION (Vote for One)']],
  ],
];

/** The general election day of each year whose sample ballots the table cites. */
const GENERAL_DATES: ReadonlyMap<number, string> = new Map([
  [2022, 'November 8, 2022'],
  [2024, 'November 5, 2024'],
  [2026, 'November 3, 2026'],
]);

/** The keys of every county superintendent the fragment writes, Bibb's and Cullman's among them. */
export const SUPERINTENDENT_KEYS: readonly string[] = [
  'bibb-county-superintendent-of-education',
  'cullman-county-superintendent-of-education',
  ...SUPERINTENDENT_BALLOTS.map(([key]) => key),
].sort();

function superintendentYears(
  county: string,
  file: string,
  years: readonly (readonly [number, string])[],
): ReadonlyMap<number, Citation> {
  return new Map(
    years.map(([year, quote]): [number, Citation] => [
      year,
      cite(
        `${county} County general election sample ballot, ${GENERAL_DATES.get(year) ?? String(year)} (Code of Ala. 1975, § 16-9-2(b))`,
        `${SAMPLE_BALLOTS}/${String(year)}/gen/${file}-Sample.pdf`,
        quote,
      ),
    ]),
  );
}

/** Years an official ballot lists a keyed office, each with the ballot that lists it. */
export const CITED_YEARS: ReadonlyMap<string, ReadonlyMap<number, Citation>> = new Map([
  ...SUPERINTENDENT_BALLOTS.map(
    ([key, county, file, years]): [string, ReadonlyMap<number, Citation>] => [
      key,
      superintendentYears(county, file, years),
    ],
  ),
  [
    BIBB_SUPERINTENDENT_KEY,
    new Map([
      [
        2022,
        cite(
          'Bibb County general election sample ballot, November 8, 2022 (Code of Ala. 1975, § 16-9-2(b))',
          `${SAMPLE_BALLOTS}/2022/gen/Bibb-Sample.pdf`,
          'FOR SUPERINTENDENT, BIBB COUNTY BOARD OF EDUCATION',
        ),
      ],
      [
        2026,
        cite(
          'Bibb County Republican primary sample ballot, May 19, 2026 (Code of Ala. 1975, § 16-9-2(b))',
          `${SAMPLE_BALLOTS}/2026/pri/Bibb%20-%20Rep.pdf`,
          'FOR SUPERINTENDENT, BIBB COUNTY BOARD OF EDUCATION',
        ),
      ],
    ]),
  ],
]);

const ODD_DISTRICTS = cite(
  'Alabama Secretary of State, Alabama Election Cycle Calendar 2026-2036 (revised 8-7-2026); Code of Ala. 1975, § 16-3-1',
  ELECTION_CHART,
  'Odd Districts (1,3,5,7) 4 x x x',
);
const EVEN_DISTRICTS = cite(
  'Alabama Secretary of State, Alabama Election Cycle Calendar 2026-2036 (revised 8-7-2026); Code of Ala. 1975, § 16-3-1',
  ELECTION_CHART,
  'Even Districts (2,4,6,8) 4 x x x',
);

const CULLMAN_ACT = 'https://alison.legislature.state.al.us/code-of-alabama?section=45-22-100.01';
/** The Cullman County Board of Education's member of district `n` (Code of Ala. 1975, § 45-22-100.01). */
export function cullmanBoardKey(n: number): string {
  return `cullman-county-board-of-education-district-${String(n)}`;
}
const CULLMAN_ODD = cite(
  'Code of Ala. 1975, § 45-22-100.01(b)',
  CULLMAN_ACT,
  'The members for districts one, three, and five shall be elected at the general election in November 1968, and every four years thereafter.',
);
const CULLMAN_TWO_FOUR = cite(
  'Code of Ala. 1975, § 45-22-100.01(b)',
  CULLMAN_ACT,
  'The members of the commission for districts two and four shall each be elected at the general election in November 1970, and every four years thereafter.',
);
const CULLMAN_SIX_SEVEN = cite(
  'Code of Ala. 1975, § 45-22-100.01(b)',
  CULLMAN_ACT,
  'The first members of the commission for districts six and seven shall be appointed by the Governor, and their successors shall be elected at the general election in November 1970, and every four years thereafter.',
);

/**
 * Keys elected on a cycle a source states: the State Board's odd districts in 2028, 2032 and 2036
 * and its even districts in 2026, 2030 and 2034, every four years (the chart's columns; § 16-3-1);
 * the Cullman County board's districts one, three and five from 1968 and its other districts from
 * 1970, every four years; and the Cullman County superintendent, elected in 2024 for four years.
 */
export const CITED_CYCLES: ReadonlyMap<string, KeyCycleLike> = new Map([
  ...[1, 3, 5].map((n): [string, KeyCycleLike] => [
    cullmanBoardKey(n),
    { first: 1968, every: 4, citation: CULLMAN_ODD },
  ]),
  ...[2, 4].map((n): [string, KeyCycleLike] => [
    cullmanBoardKey(n),
    { first: 1970, every: 4, citation: CULLMAN_TWO_FOUR },
  ]),
  ...[6, 7].map((n): [string, KeyCycleLike] => [
    cullmanBoardKey(n),
    { first: 1970, every: 4, citation: CULLMAN_SIX_SEVEN },
  ]),
  ...[1, 3, 5, 7].map((n): [string, KeyCycleLike] => [
    stateBoardKey(n),
    { first: 2028, every: 4, citation: ODD_DISTRICTS },
  ]),
  ...[2, 4, 6, 8].map((n): [string, KeyCycleLike] => [
    stateBoardKey(n),
    { first: 2026, every: 4, citation: EVEN_DISTRICTS },
  ]),
  [
    CULLMAN_SUPERINTENDENT_KEY,
    {
      first: 2024,
      every: 4,
      citation: cite(
        'Cullman County Local Amendment 1 (Act 2021-343), as the Cullman County general election sample ballot of November 8, 2022 states it',
        `${SAMPLE_BALLOTS}/2022/gen/Cullman-Sample.pdf`,
        'Relating to Cullman County, proposing an amendment to the Constitution of Alabama of 1901, to provide that the county superintendent of education shall be elected by the qualified electors of the county in 2024 for a four-year term.',
      ),
    },
  ],
]);

/** Whether the office is elected in `year`: a ballot-listed year, else its cycle's years. */
function electedIn(office: OfficeRef, year: number): boolean {
  if (CITED_YEARS.get(office.templateKey)?.has(year) === true) {
    return true;
  }
  const cycle = cycleOf(office, CITED_CYCLES.get(office.templateKey));
  return cycle !== undefined && inCycle(cycle, year);
}

// ---------------------------------------------------------------------------------------------
// Contests.

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`al schools: no rules for ${String(year)}`);
  }
}

function assertSchedule(id: string): void {
  if (id !== AL_SCHOOL_PARTISAN) {
    throw new RangeError(`al schools: unknown schedule ${id}`);
  }
}

/** Whether the track set is the State Board's; throws for an id this part does not export. */
function isState(id: string): boolean {
  if (id !== AL_SCHOOL_COUNTY && id !== AL_SCHOOL_STATE) {
    throw new RangeError(`al schools: unknown track set ${id}`);
  }
  return id === AL_SCHOOL_STATE;
}

function presidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/** The primary of an even year and the citation of its date (§ 17-13-3(a) and (b)). */
export function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  const from2025 = year >= 2025;
  if (presidentialYear(year)) {
    return {
      date: nthWeekdayOfMonth(year, 3, TUESDAY, 1),
      citation: PRESIDENTIAL_PRIMARY,
    };
  }
  if (from2025) {
    // The Tuesday in May before Memorial Day, the last Monday in May: six days before it.
    return {
      date: daysBefore(nthWeekdayOfMonth(year, 5, MONDAY, -1), 6),
      citation: OFF_YEAR_PRIMARY_2025,
    };
  }
  return { date: nthWeekdayOfMonth(year, 5, TUESDAY, 4), citation: OFF_YEAR_PRIMARY_2019 };
}

/** The runoff and its citation: six weeks after the 2024 primary, four weeks otherwise. */
function runoffOf(
  year: number,
  primaryDate: IsoDate,
): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2024) {
    return { date: addDays(primaryDate, 42), citation: RUNOFF_2024 };
  }
  return { date: addDays(primaryDate, 28), citation: year >= 2025 ? RUNOFF_2025 : RUNOFF_2019 };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertSchedule(office.schedule);
  if (year % 2 !== 0 || !electedIn(office, year)) {
    return [];
  }
  const first = primaryOf(year);
  const second = runoffOf(year, first.date);
  const byParty = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind,
      party,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...byParty(first.date, 'primary', first.citation),
    ...byParty(second.date, 'primary_runoff', second.citation),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const NO_TRACK_FIELDS = {
  petitionOpens: null,
  petitionDue: null,
  alternatives: [],
  withdrawalDeadline: null,
} as const;

/**
 * The declaration of candidacy with the county party chairman (a State Board member: the state
 * party chairman), by 5 p.m. 116 days before the primary (§ 17-13-5(a)). The opening of qualifying
 * and the qualifying fee are each party's: no section read sets them, so both are null.
 */
function partyPrimaryTrack(primaryDate: IsoDate, state: boolean): TrackOut {
  const year = Number(primaryDate.slice(0, 4));
  return {
    ...NO_TRACK_FIELDS,
    track: 'party_primary',
    opensOn: openingNotSet(DECLARATION, '2026-12-24', [DECLARATION.citation]),
    closesOn: computed(daysBefore(primaryDate, DECLARATION_DAYS_BEFORE), DECLARATION),
    closesTime: computed('17:00', DECLARATION),
    fee: null,
    signatures: computed({ kind: 'none' } as const, DECLARATION),
    whereToFile: computed(
      state ? 'The state party chairman' : 'The county party chairman',
      DECLARATION,
    ),
    withdrawalDeadline:
      year <= 2024
        ? computed(daysBefore(primaryDate, 76), PRIMARY_WITHDRAWAL_76)
        : computed(daysBefore(primaryDate, 71), PRIMARY_WITHDRAWAL_71),
  };
}

/**
 * The independent candidate's petition, filed with the judge of probate (a State Board member: the
 * Secretary of State) by 5 p.m. on the day of the primary (§ 17-9-3(a)(3)), signed by three percent
 * of the votes for Governor in the county or the district.
 */
function independentTrack(primaryDate: IsoDate, generalDate: IsoDate, state: boolean): TrackOut {
  const due = computed(primaryDate, INDEPENDENT_PETITION);
  const year = Number(generalDate.slice(0, 4));
  return {
    ...NO_TRACK_FIELDS,
    track: 'independent',
    opensOn: openingNotSet(INDEPENDENT_PETITION, '2026-12-24', [INDEPENDENT_PETITION.citation]),
    closesOn: due,
    closesTime: computed('17:00', INDEPENDENT_PETITION),
    petitionDue: due,
    fee: computed({ kind: 'none' } as const, INDEPENDENT_NO_FEE),
    signatures: computed(
      { kind: 'percent_of_votes', percent: 3, base: 'last_governor' } as const,
      INDEPENDENT_SIGNATURES,
    ),
    whereToFile: computed(
      state ? 'The Secretary of State' : 'The judge of probate of the county',
      INDEPENDENT_PETITION,
    ),
    withdrawalDeadline:
      year >= 2025 ? computed(daysBefore(generalDate, 71), GENERAL_WITHDRAWAL_71) : null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  const state = isState(office.trackSet);
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primaryDate = primaryOf(year).date;
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(primaryDate, state)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(primaryDate, contest.date, state)];
  }
  // A runoff takes no filing.
  return [];
}

/**
 * The county canvassing board's declaration of the general election's results (§ 17-12-15). A
 * State Board member's result is the state's to declare, by a section not read: null.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office.schedule);
  if (isState(office.trackSet) || contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS_AFTER), COUNTY_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format): the generic steps with their generic `when`, anchors and form
// kinds. An independent candidate's petition is the filing itself, due when the track closes. The
// campaign committee is due within five days of becoming a candidate, a date no track carries, so
// the plan has no register_committee step.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], independent ? null : note(DECLARATION)),
      independent
        ? step(
            'collect_signatures',
            'signatures',
            'closes_on',
            ['petition'],
            note(INDEPENDENT_PETITION),
          )
        : step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: every type the fragment gives an office. */
export const AL_SCHOOL_RUN_PLAN_TYPES = [
  'school-board',
  'school-superintendent',
  'state-education-board',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(AL_SCHOOL_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const alSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [AL_SCHOOL_PARTISAN],
  trackSets: [AL_SCHOOL_COUNTY, AL_SCHOOL_STATE],
  runPlanOfficeTypes: AL_SCHOOL_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
