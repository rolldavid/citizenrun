// Missouri's courts family part (D-950). The judges of the Supreme Court and of the three districts
// of the Court of Appeals, and the circuit and associate circuit judges of the circuits under the
// nonpartisan court plan (the City of St. Louis, Jackson, St. Louis, Clay, Platte and Greene
// counties), are appointed and stand for retention at a general election, on a separate ballot
// without party designation (Mo. Const. art. V, sec. 25(a) to (c)). Every other circuit judge and
// associate circuit judge is nominated at the August primary on a declaration filed from 8:00 a.m. on
// the last Tuesday in February to 5:00 p.m. on the last Tuesday in March (RSMo 115.349), and
// elected at the November general election; an independent candidate files a petition by 5:00 p.m.
// on the fifteenth Monday before the general election (RSMo 115.329). A retention question has no
// filing track (D-942 O-E).
//
// A circuit judge's seat is elected in the years its circuit's section names, every six years
// (RSMo 478.010 and the circuit sections 478.370 to 478.750). An associate circuit judge of a county
// with one judge stands in the cycle of the magistrates elected in 1978, every four years (Mo.
// Const. art. V, secs. 19 and 27.4(c)); the positions the circuit sections add stand in the years
// those sections name. Every other seat, and every retention question, is elected in a year its
// result-derived cycle gives (D-942), and else in no year (D-923).
import { OTHER_WAIVER, waiverNotice } from './fee-waiver.ts';
import { DISTRICT_SIGNATURES, independentPlan } from './independent.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Circuit judges elected on the party ballot: the August primary and the November general. */
export const MO_COURT_CIRCUIT = 'mo_court_circuit';
/** Associate circuit judges elected on the party ballot: the same contests, in their own years. */
export const MO_COURT_ASSOCIATE = 'mo_court_associate';
/** Judges under the nonpartisan court plan: a retention question at the general election. */
export const MO_COURT_RETENTION = 'mo_court_retention';
/** The filing tracks of a judge elected on the party ballot. */
export const MO_COURT_PARTISAN = 'mo_court_partisan';

/** The office types this part answers the run plan of. */
export const MO_COURT_RUN_PLAN_TYPES: readonly string[] = ['trial-judge'];

const SCHEDULES: readonly string[] = [MO_COURT_CIRCUIT, MO_COURT_ASSOCIATE, MO_COURT_RETENTION];
const TRACK_SETS: readonly string[] = [MO_COURT_PARTISAN, MO_COURT_RETENTION];

const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
const CONSTITUTION_19 =
  'https://revisor.mo.gov/main/PageSelect.aspx?section=V%20%20%20%2019&bid=31914&constit=y';
const CONSTITUTION_27 =
  'https://revisor.mo.gov/main/PageSelect.aspx?section=V%20%20%20%2027&bid=31929&constit=y';
/** The Secretary of State's candidate filing page: the established parties of the 2026 primary. */
export const SOS_CANDIDATES = 'https://www.sos.mo.gov/elections/candidates';

/** The first contest date the texts read govern (the 2022 calendar is the earliest fixtured). */
const IN_FORCE: IsoDate = '2022-01-01';
const FIVE_PM: LocalTime = '17:00';
const AUGUST = 8;
const FEBRUARY = 2;
const MARCH = 3;
const DECEMBER = 12;
/** The fifteenth Monday before a Tuesday general election is 99 days before it. */
const PETITION_DAYS_BEFORE_GENERAL = 99;
/** The second Friday before a Tuesday election is 11 days before it. */
const WRITE_IN_DAYS_BEFORE = 11;
/** The second Tuesday after a Tuesday election is 14 days after it. */
const VERIFICATION_DAYS_AFTER = 14;
const CIRCUIT_TERM = 6;
const ASSOCIATE_TERM = 4;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// The election years each seat is elected in.

/** A seat's cited cycle, with any single year its section names outside the cycle. */
type SeatYears = KeyCycleLike & { readonly also?: readonly number[] };

function section(sec: string, quote: string, validFrom: IsoDate = '1979-01-02'): Citation {
  return cite(`RSMo ${sec}`, `${REVISOR}${sec}`, quote, validFrom);
}

const C478_010_1 = section(
  '478.010',
  'The circuit judge of judicial circuit number one shall be elected in 1980.',
);
const C478_010_36 = section(
  '478.010',
  'The circuit judge of judicial circuit number thirty-six shall be elected in 1984.',
);
const C478_010_REST = section(
  '478.010',
  'The circuit judges of the remaining judicial circuits, except those covered by sections 478.370 through 478.715, shall be elected in 1982.',
);
const C478_370 = section(
  '478.370',
  'The circuit judge in division two shall be elected in 1980. The circuit judges in divisions one, three and four shall be elected in 1982.',
);
const C478_600 = section(
  '478.600',
  'The circuit judge in division two shall be elected in 1980. The circuit judge in division four shall be elected in 1982. The circuit judge in division one shall be elected in 1984. The circuit judge in division three shall be elected in 1992. The circuit judges in divisions five and seven shall be elected for a six-year term in 2006.',
);
const C478_610 = section(
  '478.610',
  'The circuit judge in division two shall be elected in 1980. The circuit judges in divisions one and three shall be elected in 1982. The circuit judge in division four shall be elected in 2008, and every six years thereafter. The circuit judge in division thirteen shall be elected in 2030, and every six years thereafter.',
  '2025-08-28',
);
const C478_570 = section(
  '478.570',
  'The circuit judge in division two shall be elected in 1980. The circuit judge in division one shall be elected in 1982.',
);
const C478_625 = section(
  '478.625',
  'One circuit judge shall be first elected in 1982. The second circuit judge shall be first elected in 1984. The third circuit judge shall be first elected in 2002. The fourth circuit judge shall be elected in 2030, and every six years thereafter.',
  '2025-08-28',
);
const C478_630 = section(
  '478.630',
  'The circuit judge in division two shall be elected in 1980. The circuit judge in division one shall be elected in 1982.',
);
const C478_550 = section(
  '478.550',
  'The circuit judge in division three shall be elected in 1980. The circuit judges in divisions one and four shall be elected in 1982. The circuit judge in division two shall be elected in 1984. The circuit judges in divisions five and six shall be elected for a six-year term in 2006.',
);
const C478_690 = section(
  '478.690',
  'The circuit judges in divisions one and two shall be elected in 1982. The governor shall appoint a circuit judge for division three, and that circuit judge shall serve until January 1, 2031. A circuit judge for division three shall be elected in 2030, and every six years thereafter.',
  '2025-08-28',
);
const C478_700 = section(
  '478.700',
  'The circuit judge in division two shall be elected in 1980. The circuit judge in division one shall be elected in 1982. The circuit judge appointed by the governor in 2025 for division three shall serve until January 1, 2029. A circuit judge for division three shall be elected in 2028 for a four-year term and in 2032 for a full six-year term and every six years thereafter.',
  '2026-08-28',
);
const C478_705 = section(
  '478.705',
  'The circuit judge in division two shall be elected in 1980. The circuit judge in division one shall be elected in 1982. The governor shall appoint a judge for division three and notwithstanding the provisions of section 105.030, that judge shall serve until January 1, 2021. A judge for division three shall be elected in 2020.',
  '2016-08-28',
);
const C478_527 = section(
  '478.527',
  'The circuit judge of division two shall be elected in 1980. The circuit judges of divisions one and three shall be elected in 1982.',
);
const C478_710 = section(
  '478.710',
  'The circuit judge in division two shall be elected in 1982. The circuit judge in division one shall be elected in 1984. The governor shall appoint a circuit judge for division three and that circuit judge shall serve until January 1, 2029. A circuit judge for division three shall be elected in 2028.',
  '2025-08-28',
);
const C478_715 = section(
  '478.715',
  'The circuit judge in division one shall be elected in 1982. The circuit judge in division two shall be elected in 1984.',
);
const C478_730 = section(
  '478.730',
  'The first judge to sit in this circuit shall be appointed by the governor on January 1, 1982, and shall serve until his successor is duly elected in 1982 and takes office on the first Monday in January of 1983.',
);
const C478_740 = section(
  '478.740',
  'The circuit judge in division two shall be elected in 2016, and such judicial position shall not be considered vacant or filled until January 1, 2017. The judge in division one shall be elected in 2018.',
  '2014-07-08',
);
const C478_750 = section('478.750', 'A circuit judge shall be elected for each division in 1982.');
const C478_577 = section(
  '478.577',
  'Beginning January 1, 2017, there shall be one circuit judge in the forty-sixth judicial circuit who shall be elected in 2016 for a two-year term and thereafter in 2018 for a full six-year term.',
  '2016-02-18',
);

function every6(first: number, citation: Citation, also?: readonly number[]): SeatYears {
  return also === undefined
    ? { first, every: CIRCUIT_TERM, citation }
    : { first, every: CIRCUIT_TERM, citation, also };
}

/** The circuits whose one judge 478.010 places in 1982. */
const ONE_JUDGE_1982: readonly number[] = [
  2, 3, 4, 8, 9, 10, 12, 14, 15, 18, 27, 28, 30, 33, 34, 35, 37, 39, 40, 41, 45,
];

/** Each circuit seat's cited years, by template key. */
export const CIRCUIT_YEARS: ReadonlyMap<string, SeatYears> = new Map<string, SeatYears>([
  ['circuit-1-judge', every6(1980, C478_010_1)],
  ['circuit-36-judge', every6(1984, C478_010_36)],
  ...ONE_JUDGE_1982.map((n): [string, SeatYears] => [
    `circuit-${String(n)}-judge`,
    every6(1982, C478_010_REST),
  ]),
  ['circuit-5-judge-division-1', every6(1982, C478_370)],
  ['circuit-5-judge-division-2', every6(1980, C478_370)],
  ['circuit-5-judge-division-3', every6(1982, C478_370)],
  ['circuit-5-judge-division-4', every6(1982, C478_370)],
  ['circuit-11-judge-division-1', every6(1984, C478_600)],
  ['circuit-11-judge-division-2', every6(1980, C478_600)],
  ['circuit-11-judge-division-3', every6(1992, C478_600)],
  ['circuit-11-judge-division-4', every6(1982, C478_600)],
  ['circuit-11-judge-division-5', every6(2006, C478_600)],
  ['circuit-11-judge-division-7', every6(2006, C478_600)],
  ['circuit-13-judge-division-1', every6(1982, C478_610)],
  ['circuit-13-judge-division-2', every6(1980, C478_610)],
  ['circuit-13-judge-division-3', every6(1982, C478_610)],
  ['circuit-13-judge-division-4', every6(2008, C478_610)],
  ['circuit-13-judge-division-13', every6(2030, C478_610)],
  ['circuit-17-judge-division-1', every6(1982, C478_570)],
  ['circuit-17-judge-division-2', every6(1980, C478_570)],
  ['circuit-19-judge-seat-1982', every6(1982, C478_625)],
  ['circuit-19-judge-seat-1984', every6(1984, C478_625)],
  ['circuit-19-judge-seat-2002', every6(2002, C478_625)],
  ['circuit-19-judge-seat-2030', every6(2030, C478_625)],
  ['circuit-20-judge-division-1', every6(1982, C478_630)],
  ['circuit-20-judge-division-2', every6(1980, C478_630)],
  ['circuit-23-judge-division-1', every6(1982, C478_550)],
  ['circuit-23-judge-division-2', every6(1984, C478_550)],
  ['circuit-23-judge-division-3', every6(1980, C478_550)],
  ['circuit-23-judge-division-4', every6(1982, C478_550)],
  ['circuit-23-judge-division-5', every6(2006, C478_550)],
  ['circuit-23-judge-division-6', every6(2006, C478_550)],
  ['circuit-24-judge-division-1', every6(1982, C478_690)],
  ['circuit-24-judge-division-2', every6(1982, C478_690)],
  ['circuit-24-judge-division-3', every6(2030, C478_690)],
  ['circuit-25-judge-division-1', every6(1982, C478_700)],
  ['circuit-25-judge-division-2', every6(1980, C478_700)],
  // Division three: a four-year term from 2028, then six-year terms from 2032.
  ['circuit-25-judge-division-3', every6(2032, C478_700, [2028])],
  ['circuit-26-judge-division-1', every6(1982, C478_705)],
  ['circuit-26-judge-division-2', every6(1980, C478_705)],
  ['circuit-26-judge-division-3', every6(2020, C478_705)],
  ['circuit-29-judge-division-1', every6(1982, C478_527)],
  ['circuit-29-judge-division-2', every6(1980, C478_527)],
  ['circuit-29-judge-division-3', every6(1982, C478_527)],
  ['circuit-32-judge-division-1', every6(1984, C478_710)],
  ['circuit-32-judge-division-2', every6(1982, C478_710)],
  ['circuit-32-judge-division-3', every6(2028, C478_710)],
  ['circuit-38-judge-division-1', every6(2018, C478_740)],
  ['circuit-38-judge-division-2', every6(2016, C478_740)],
  ['circuit-42-judge-division-1', every6(1982, C478_715)],
  ['circuit-42-judge-division-2', every6(1984, C478_715)],
  ['circuit-43-judge-division-1', every6(1982, C478_750)],
  ['circuit-43-judge-division-2', every6(1982, C478_750)],
  ['circuit-44-judge', every6(1982, C478_730)],
  ['circuit-46-judge', every6(2018, C478_577)],
]);

const MAGISTRATES_1978 = cite(
  'Mo. Const. art. V, sec. 27.4(c); art. V, sec. 19',
  CONSTITUTION_27,
  'In 1978, all magistrates shall be elected as provided by law. On the effective date of this article all magistrates who are then in office shall become associate circuit judges and shall serve out the remainder of their terms as such.',
  '1979-01-02',
);
/** The term the 1978 cycle repeats on. */
export const ASSOCIATE_TERM_CITATION = cite(
  'Mo. Const. art. V, sec. 19',
  CONSTITUTION_19,
  'Judges of the supreme court and of the court of appeals shall be selected for terms of twelve years, judges of the circuit courts for terms of six years, and associate circuit judges for terms of four years.',
  '1979-01-02',
);

function every4(first: number, citation: Citation): SeatYears {
  return { first, every: ASSOCIATE_TERM, citation };
}

/** Each associate circuit seat's cited years, by template key. */
export const ASSOCIATE_YEARS: ReadonlyMap<string, SeatYears> = new Map<string, SeatYears>([
  // The one associate circuit judge of a county of thirty thousand or fewer people.
  ['associate-circuit-judge-1', every4(1978, MAGISTRATES_1978)],
  [
    'associate-circuit-judge-jefferson-division-11',
    every4(
      2006,
      section(
        '478.550',
        'The associate circuit judge in division eleven shall be elected in 2006 for a full four-year term.',
        '2018-12-18',
      ),
    ),
  ],
  [
    'associate-circuit-judge-jefferson-division-12',
    every4(
      2006,
      section(
        '478.550',
        'The associate circuit judge in division twelve shall be elected in 2006 for a full four-year term.',
        '2018-12-18',
      ),
    ),
  ],
  [
    'associate-circuit-judge-st-charles-treatment-court',
    every4(
      2006,
      section(
        '478.600',
        'Such associate circuit judge shall be elected in 2006 for a full four-year term.',
        '2022-08-28',
      ),
    ),
  ],
  [
    'associate-circuit-judge-st-charles-2015',
    every4(
      2016,
      section(
        '478.600',
        'Beginning in fiscal year 2015, there shall be one additional associate circuit judge position in the eleventh judicial circuit. The associate circuit judge shall be elected in 2016.',
        '2022-08-28',
      ),
    ),
  ],
  [
    'associate-circuit-judge-st-charles-2019',
    every4(
      2020,
      section(
        '478.600',
        'Beginning in fiscal year 2019, there shall be one additional associate circuit judge position in the eleventh judicial circuit. The associate circuit judge shall be elected in 2020.',
        '2022-08-28',
      ),
    ),
  ],
]);

/** Whether `year` is one of the seat's cited years: none before the first year its section names. */
function citedYear(seat: SeatYears, year: number): boolean {
  const also = seat.also ?? [];
  if (year < Math.min(seat.first, ...also)) {
    return false;
  }
  return inCycle(seat, year) || also.includes(year);
}

/** Missouri elects judges at the even-year general election: a derived cycle in an odd year elects none. */
function derivedYear(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && year % 2 === 0 && inCycle(cycle, year);
}

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY_DAY = section(
  '115.121',
  'The primary election day shall be the first Tuesday after the first Monday in August of even-numbered years.',
  '2014-08-28',
);
const GENERAL_DAY = section(
  '115.121',
  'The general election day shall be the first Tuesday after the first Monday in November of even-numbered years.',
  '2014-08-28',
);

/**
 * The established parties, whose nominees the August primary chooses, as the Secretary of State
 * lists them for the 2026 primary; the newest published list stands for later primaries. No list
 * read names the parties of an earlier primary, so a primary before 2026 gives no party contest.
 */
export const ESTABLISHED_PARTIES = {
  from: 2026,
  parties: ['democratic', 'libertarian', 'republican'],
  citation: cite(
    'Missouri Secretary of State, Candidate Information (RSMo 115.121.2)',
    SOS_CANDIDATES,
    'The three established parties in Missouri are: Republican, Democratic, and Libertarian.',
    '2026-01-01',
  ),
} as const;

/** The first Tuesday after the first Monday in August (RSMo 115.121.2). */
export function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function partisanContests(year: number): readonly ContestOut[] {
  const parties = year >= ESTABLISHED_PARTIES.from ? ESTABLISHED_PARTIES.parties : [];
  return [
    ...parties.map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function assertSchedule(schedule: string): void {
  if (!SCHEDULES.includes(schedule)) {
    throw new RangeError(`mo courts: unknown schedule ${schedule}`);
  }
}

function assertTrackSet(trackSet: string): void {
  if (!TRACK_SETS.includes(trackSet)) {
    throw new RangeError(`mo courts: unknown track set ${trackSet}`);
  }
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  assertSchedule(office.schedule);
  if (!Number.isInteger(year) || novemberElectionDay(year) < IN_FORCE || year % 2 !== 0) {
    return [];
  }
  if (office.schedule === MO_COURT_RETENTION) {
    // A retention question stands at the general election (Mo. Const. art. V, sec. 25(c)(1)).
    return derivedYear(office, year)
      ? [
          {
            date: novemberElectionDay(year),
            kind: 'retention',
            party: null,
            dateCitation: GENERAL_DAY,
            electsOutright: false,
          },
        ]
      : [];
  }
  const table = office.schedule === MO_COURT_CIRCUIT ? CIRCUIT_YEARS : ASSOCIATE_YEARS;
  const seat = table.get(office.templateKey);
  if (seat !== undefined) {
    return citedYear(seat, year) && novemberElectionDay(year) >= seat.citation.validFrom
      ? partisanContests(year)
      : [];
  }
  return derivedYear(office, year) ? partisanContests(year) : [];
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

/** The 1999 text of RSMo 115.349, in force until 27 August 2022, with the same window. */
const DECLARATION_1999 = 'https://revisor.mo.gov/main/PageSelect.aspx?section=115.349&bid=6105';
const DECLARATION_OPENS_1999 = cite(
  'RSMo 115.349.2 (1999)',
  DECLARATION_1999,
  'No declaration of candidacy for nomination in a primary election shall be accepted for filing prior to 8:00 a.m. on the last Tuesday in February immediately preceding the primary election.',
  '1999-08-28',
  '2022-08-27',
);
const DECLARATION_CLOSES_1999 = cite(
  'RSMo 115.349.1 (1999)',
  DECLARATION_1999,
  "Except as otherwise provided in sections 115.361 to 115.383 or sections 115.755 to 115.785, no candidate's name shall be printed on any official primary ballot unless the candidate has filed a written declaration of candidacy in the office of the appropriate election official by 5:00 p.m. on the last Tuesday in March immediately preceding the primary election.",
  '1999-08-28',
  '2022-08-27',
);
const DECLARATION_OPENS = section(
  '115.349',
  'No declaration of candidacy for nomination in a primary election shall be accepted for filing prior to 8:00 a.m. on the last Tuesday in February immediately preceding the primary election.',
  '2022-08-28',
);
const DECLARATION_CLOSES = section(
  '115.349',
  "Except as otherwise provided in sections 115.361 to 115.383, no candidate's name shall be printed on any official primary ballot unless the candidate has filed a written declaration of candidacy in the office of the appropriate election official by 5:00 p.m. on the last Tuesday in March immediately preceding the primary election.",
  '2022-08-28',
);
const CIRCUIT_FEE = section(
  '115.357',
  'To the treasurer of the state central committee, five hundred dollars if he or she is a candidate for statewide office or for United States senator, three hundred dollars if he or she is a candidate for representative in Congress, circuit judge or state senator, and one hundred fifty dollars if he or she is a candidate for state representative;',
  '2020-08-28',
);
const COUNTY_FEE = section(
  '115.357',
  'To the treasurer of the county central committee, one hundred dollars if he or she is a candidate for county office.',
  '2020-08-28',
);
const NO_INDEPENDENT_FEE = section(
  '115.357',
  'No filing fee shall be required of any person who proposes to be an independent candidate, the candidate of a new party or a candidate for presidential elector.',
  '2020-08-28',
);
const WHERE_CIRCUIT = section(
  '115.353',
  'For presidential elector, United States senator, representative in Congress, statewide office, circuit judge not subject to the provisions of Article V, Section 25 of the Missouri Constitution, state senator and state representative, in the office of the secretary of state;',
  '1984-08-28',
);
const WHERE_ASSOCIATE = section(
  '115.353',
  'For all county offices which for the purpose of election procedures shall include associate circuit judges not subject to the provisions of Article V, Section 25 of the Missouri Constitution, in the office of the county election authority;',
  '1984-08-28',
);
const PETITION_WINDOW = section(
  '115.329',
  'The secretary of state or any election authority shall not accept for filing any petition for the formation of a new party or for the nomination of an independent candidate which is submitted prior to 8:00 a.m. on the day immediately following the general election next preceding the general election for which the petition is submitted or which is submitted after 5:00 p.m. on the fifteenth Monday immediately preceding the general election for which the petition is submitted.',
  '2018-11-07',
);
const PETITION_WHERE_CIRCUIT = section(
  '115.321',
  'Any person desiring to be an independent candidate for any office to be filled by voters throughout the state, or for any congressional district, state senate district, state representative district, or circuit judge district, shall file a petition with the secretary of state.',
  '1993-08-28',
);
const PETITION_WHERE_COUNTY = section(
  '115.321',
  'Any person desiring to be an independent candidate for any county office shall file a petition with the election authority of the county.',
  '1993-08-28',
);
const WRITE_IN = section(
  '115.453',
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day;',
  '2026-08-28',
);
const WITHDRAWAL_PRIMARY = section(
  '115.359',
  "Any person who has filed a declaration of candidacy for nomination and who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the primary election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
  '2018-11-07',
);
const WITHDRAWAL_GENERAL = section(
  '115.359',
  "Any person nominated for an office who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the general election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
  '2018-11-07',
);

/** The eleventh Tuesday before a Tuesday election: 77 days. */
const WITHDRAWAL_DAYS_BEFORE = 77;

/** The most signatures an independent's petition needs: the lesser of two percent and 10,000. */
const PETITION_SIGNATURE_CAP = 10_000;
const FEE_CIRCUIT_CENTS = 30_000;
const FEE_COUNTY_CENTS = 10_000;

/** Whether the office is an associate circuit judge's, which files with the county. */
function isAssociate(office: OfficeRef): boolean {
  return office.schedule === MO_COURT_ASSOCIATE;
}

function lastTuesday(year: number, month: number): IsoDate {
  return nthWeekdayOfMonth(year, month, TUESDAY, -1);
}

/** The declaration of candidacy for a party's nomination at the August primary. */
function declarationTrack(office: OfficeRef, contestDate: IsoDate): TrackOut {
  const associate = isAssociate(office);
  const year = yearOf(contestDate);
  // The text in force on the primary (D-330): the 1999 and the 2022 texts give the same window.
  const current = contestDate >= DECLARATION_OPENS.validFrom;
  const opens = current ? DECLARATION_OPENS : DECLARATION_OPENS_1999;
  const closes = current ? DECLARATION_CLOSES : DECLARATION_CLOSES_1999;
  return {
    track: 'party_primary',
    opensOn: computed(lastTuesday(year, FEBRUARY), opens),
    closesOn: computed(lastTuesday(year, MARCH), closes),
    closesTime: computed(FIVE_PM, closes),
    petitionOpens: null,
    petitionDue: null,
    fee: associate
      ? computed({ kind: 'fixed', cents: FEE_COUNTY_CENTS }, COUNTY_FEE)
      : computed({ kind: 'fixed', cents: FEE_CIRCUIT_CENTS }, CIRCUIT_FEE),
    signatures: computed({ kind: 'none' }, closes),
    alternatives: [OTHER_WAIVER],
    whereToFile: associate
      ? computed('the county election authority', WHERE_ASSOCIATE)
      : computed('the Secretary of State', WHERE_CIRCUIT),
    withdrawalDeadline: computed(
      daysBefore(contestDate, WITHDRAWAL_DAYS_BEFORE),
      WITHDRAWAL_PRIMARY,
    ),
  };
}

/** The independent candidate's petition, which is itself the filing. */
function petitionTrack(office: OfficeRef, general: IsoDate): TrackOut {
  const due = computed(daysBefore(general, PETITION_DAYS_BEFORE_GENERAL), PETITION_WINDOW);
  const previousGeneral = novemberElectionDay(yearOf(general) - 2);
  const opens = computed(addDays(previousGeneral, 1), PETITION_WINDOW);
  return {
    track: 'independent',
    opensOn: opens,
    closesOn: due,
    closesTime: computed(FIVE_PM, PETITION_WINDOW),
    petitionOpens: opens,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NO_INDEPENDENT_FEE),
    signatures: computed({ kind: 'fixed', count: PETITION_SIGNATURE_CAP }, DISTRICT_SIGNATURES),
    alternatives: [],
    whereToFile: isAssociate(office)
      ? computed('the county election authority', PETITION_WHERE_COUNTY)
      : computed('the Secretary of State', PETITION_WHERE_CIRCUIT),
    withdrawalDeadline: computed(daysBefore(general, WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL_GENERAL),
  };
}

/** The declaration of intent to be a write-in candidate (in force from 28 August 2026). */
function writeInTrack(general: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(general, WRITE_IN_DAYS_BEFORE), WRITE_IN),
    closesTime: computed(FIVE_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the proper election authority', WRITE_IN),
    withdrawalDeadline: null,
  };
}

/**
 * A partisan seat: the declaration for the primary; the independent petition and, from the 2026
 * text, the write-in declaration for the general. A retention question: none.
 */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  const { office, contest } = input;
  assertTrackSet(office.trackSet);
  if (office.trackSet === MO_COURT_RETENTION || contest.date < IN_FORCE) {
    return [];
  }
  const year = yearOf(contest.date);
  if (contest.kind === 'primary' && contest.date === primaryDate(year)) {
    return [declarationTrack(office, contest.date)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    const tracks = [petitionTrack(office, contest.date)];
    return contest.date >= WRITE_IN.validFrom ? [...tracks, writeInTrack(contest.date)] : tracks;
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322).

const STATE_CANVASS = section(
  '115.511',
  'The secretary of state shall convene the board of state canvassers to total the abstracts of each general election and the board shall, not later than the second Tuesday in December following the general election, issue a statement announcing the results of the general election for federal officers, governor, lieutenant governor, state senators and representatives, circuit judges, appellate and circuit judges subject to the provisions of Article V, Section 25 of the State Constitution, secretary of state, attorney general, state treasurer and state auditor.',
  '1997-08-28',
);
const LOCAL_CANVASS = section(
  '115.507',
  'Not later than the second Tuesday after the election, the verification board shall issue a statement announcing the results of each election held within its jurisdiction and shall certify the returns to each political subdivision and special district submitting a candidate or question at the election.',
  '2018-11-07',
);

/**
 * An associate circuit judge's contest is certified by the county's verification board by the
 * second Tuesday after it (RSMo 115.507.1); a circuit or appellate judge's general election by the
 * board of state canvassers by the second Tuesday in December (RSMo 115.511.2). A circuit judge's
 * primary is announced two weeks after the board receives the abstracts, which is no computable day.
 */
function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { office, contest } = input;
  assertSchedule(office.schedule);
  if (contest.date < IN_FORCE) {
    return null;
  }
  const countyCanvass =
    office.schedule === MO_COURT_ASSOCIATE ||
    (office.schedule === MO_COURT_RETENTION && office.jurisdictionKind === 'county');
  if (countyCanvass) {
    return computed(addDays(contest.date, VERIFICATION_DAYS_AFTER), LOCAL_CANVASS);
  }
  if (contest.kind === 'general' || contest.kind === 'retention') {
    return computed(nthWeekdayOfMonth(yearOf(contest.date), DECEMBER, TUESDAY, 2), STATE_CANVASS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'write_in'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  stepNote: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * A trial judge's run plan: the declaration and fee go to the party's primary, a petition to the
 * general; circuit judges file with the Secretary of State, associate circuit judges with the
 * county election authority (RSMo 115.353).
 */
export const MO_COURT_RUN_PLAN: RunPlanTemplate = {
  state: 'MO',
  validFrom: IN_FORCE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const waiver = waiverNotice('other');
const PRIMARY_PLAN: RunPlanTemplate = {
  ...MO_COURT_RUN_PLAN,
  steps: MO_COURT_RUN_PLAN.steps.map((step) =>
    step.id === 'pay_filing_fee'
      ? {
          ...step,
          note: { quote: waiver.quote, sourceUrl: waiver.sourceUrl, ruleCitation: waiver.citation },
        }
      : step,
  ),
};

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !MO_COURT_RUN_PLAN_TYPES.includes(officeTypeId) ||
    (kind !== null && !RUN_PLAN_TRACKS.includes(kind)) ||
    on < MO_COURT_RUN_PLAN.validFrom
  ) {
    return null;
  }
  if (kind === 'party_primary') return PRIMARY_PLAN;
  return kind === 'independent'
    ? independentPlan(MO_COURT_RUN_PLAN, DISTRICT_SIGNATURES)
    : MO_COURT_RUN_PLAN;
}

/** Missouri's courts family. */
export const moCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [...SCHEDULES],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...MO_COURT_RUN_PLAN_TYPES],
  contests: (input) => contests(input),
  filingTracks: (input) => filingTracks(input),
  certificationDate: (input) => certificationDate(input),
  runPlan,
};
