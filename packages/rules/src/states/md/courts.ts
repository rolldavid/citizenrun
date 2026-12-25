// Maryland's courts (D-950): the circuit court judges, elected in each county and in Baltimore City
// at the general election after appearing on the primary ballot without a party label (Md. Const.
// art. IV, §§ 3 and 5; Election Law §§ 5-203(b) and 9-210(g)(3)); the judges of the orphans'
// courts, elected on a party ballot every fourth year with the Governor (art. IV, § 40; art. XVII,
// §§ 2 and 3); and the justices of the Supreme Court of Maryland and the judges of the Appellate
// Court of Maryland, appointed and then retained or rejected by the voters at a general election,
// with no certificate of candidacy (art. IV, § 5A; Election Law § 5-301(f)). A candidate files a
// certificate of candidacy by 9 p.m. on the last Tuesday in February of a gubernatorial year or the
// 95th day before any other primary (Election Law § 5-303(a)); an independent candidate files the
// petition and the certificate by 5 p.m. on the first Monday in August (§ 5-703(d), (f)); a write-in
// candidate files by 5 p.m. on the 7th day before early voting begins (§ 5-303(c)). The primaries of
// 2020, 2022 and 2024 were held on days an order, a proclamation or a one-time act set, and their
// filing days with them: each is its own entry of ONE_TIME, cited to its own text.
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import { inCycle } from '../../cycles.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { MD_CIRCUIT_TERM_ENDS } from './circuit-cycles.ts';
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

/** Circuit court judges: each even year's primary (no party) and general election. */
export const MD_COURT_CIRCUIT = 'md_court_circuit';
/** Judges of the orphans' courts: each party's primary and the general election of a gubernatorial year. */
export const MD_COURT_ORPHANS = 'md_court_orphans';
/** Justices and appellate judges: the continuance-in-office question at each even year's general election. */
export const MD_COURT_APPELLATE = 'md_court_appellate';
/** The certificate of candidacy, the independent's petition and the write-in certificate. */
export const MD_COURT_CANDIDATE = 'md_court_candidate';
/** The continuance in office of an appellate judge, for which no paper is filed. */
export const MD_COURT_RETENTION = 'md_court_retention';

const SCHEDULES: readonly string[] = [MD_COURT_CIRCUIT, MD_COURT_ORPHANS, MD_COURT_APPELLATE];
const TRACK_SETS: readonly string[] = [MD_COURT_CANDIDATE, MD_COURT_RETENTION];

/** The office types this part answers the run plan of. */
export const MD_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/** The principal political parties, whose primaries nominate (Election Law § 1-101(kk)). */
export const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** The first year the part serves: the earliest calendar its fixtures reproduce is 2018's. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/**
 * The day the texts the part cites apply from where no source states one: the first day
 * candidates could file for the 2018 election, as the State Board's 2018 calendar states it (the
 * earliest published application).
 */
export const FIRST_FILING_DATE: IsoDate = '2017-02-28';
/** The first filing day for the 2020 election, the earliest application of the 10-day withdrawal. */
const TEN_DAY_WITHDRAWAL_FROM: IsoDate = '2019-01-24';
/** Chapter 311 of 2025 made the gubernatorial primary the fourth Tuesday in June from this day. */
const FOURTH_TUESDAY_FROM: IsoDate = '2025-10-01';

const STATUTE = (article: string, section: string): string =>
  `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
const CONST_IV = 'https://msa.maryland.gov/msa/mdmanual/43const/html/04art4.html';
const CONST_XVII = 'https://msa.maryland.gov/msa/mdmanual/43const/html/17art17.html';
const BOARD = 'https://elections.maryland.gov/elections';
const CALENDAR_2018 = `${BOARD}/archive/2018/2018_Election_Calendar.pdf`;
const CALENDAR_2020 = `${BOARD}/archive/2020/2020%20Election%20Calendar.pdf`;
const CALENDAR_2022 = `${BOARD}/archive/2022/2022%20Election%20Calendar.pdf`;
const CHAPTER_152_OF_2023 = 'https://mgaleg.maryland.gov/2023RS/Chapters_noln/CH_152_sb0379e.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_FILING_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function inYear(year: number): readonly [IsoDate, IsoDate] {
  return [`${String(year - 1)}-01-01`, `${String(year)}-12-31`];
}

// --- election days ---

const PRIMARY_LAST_TUESDAY_OF_JUNE = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i), as the State Board of Elections’ 2018 calendar states it',
  CALENDAR_2018,
  'Gubernatorial Primary Election Day. Last Tuesday in June. EL § 8-201(a)(2)(i)',
  FIRST_FILING_DATE,
  '2025-09-30',
);
const PRIMARY_FOURTH_TUESDAY_OF_JUNE = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i)',
  STATUTE('gel', '8-201'),
  '(i) in the year in which the Governor is elected, on the fourth Tuesday in June; and',
  FOURTH_TUESDAY_FROM,
);
const PRIMARY_FOURTH_TUESDAY_OF_APRIL = cite(
  'Md. Code, Election Law § 8-201(a)(2)(ii)',
  STATUTE('gel', '8-201'),
  '(ii) in the year in which the President of the United States is elected, on the fourth Tuesday in April.',
);
const CIRCUIT_ELECTION = cite(
  'Md. Const. art. IV, § 3',
  CONST_IV,
  'all of the said Judges to be elected at the general election to be held on the Tuesday after the first Monday in November, as now provided for in the Constitution.',
);
const CIRCUIT_TERM_END_ELECTION = cite(
  'Md. Const. art. IV, § 5',
  CONST_IV,
  'Upon every occurrence or recurrence of a vacancy through death, resignation, removal, disqualification by reason of age or otherwise, or expiration of the term of fifteen years of any judge of a circuit court, or creation of the office of any such judge, or in any other way, the Governor shall appoint a person duly qualified to fill said office, who shall hold the same until the election and qualification of his successor. His successor shall be elected at the first biennial general election for Representatives in Congress after the expiration of the term of fifteen years (if the vacancy occurred in that way) or the first such general election after one year after the occurrence of the vacancy in any other way than through expiration of such term.',
);
const ORPHANS_ELECTION = cite(
  'Md. Const. art. XVII, § 2',
  CONST_XVII,
  'elections by qualified voters for State and county officers shall be held on the Tuesday next after the first Monday of November, in the year nineteen hundred and twenty-six, and on the same day in every fourth year thereafter',
);
const SUPREME_COURT_RETENTION = cite(
  'Md. Const. art. IV, § 5A(c)',
  CONST_IV,
  'The continuance in office of a justice of the Supreme Court of Maryland is subject to approval or rejection by the registered voters of the appellate judicial circuit from which he was appointed at the next general election following the expiration of one year from the date of the occurrence of the vacancy which he was appointed to fill, and at the general election next occurring every ten years thereafter.',
);
const APPELLATE_COURT_RETENTION = cite(
  'Md. Const. art. IV, § 5A(d)',
  CONST_IV,
  'The continuance in office of a judge of the Appellate Court of Maryland is subject to approval or rejection by the registered voters of the geographical area prescribed by law at the next general election following the expiration of one year from the date of the occurrence of the vacancy which the Judge was appointed to fill, and at the general election next occurring every ten years thereafter.',
);

// --- the certificate of candidacy ---

const CERTIFICATE_GUBERNATORIAL = cite(
  'Md. Code, Election Law § 5-303(a)(1)',
  STATUTE('gel', '5-303'),
  '(1) in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held; and',
);
const CERTIFICATE_OTHER = cite(
  'Md. Code, Election Law § 5-303(a)(2)',
  STATUTE('gel', '5-303'),
  '(2) for any other regularly scheduled election, a certificate of candidacy shall be filed not later than 9 p.m. on the 95th day before the day on which the primary election will be held.',
);
const WITHDRAWAL_TWO_DAYS = cite(
  'Md. Code, Election Law § 5-502(a), as the State Board of Elections’ 2018 calendar states it',
  CALENDAR_2018,
  'Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 2 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)',
  FIRST_FILING_DATE,
  daysBefore(TEN_DAY_WITHDRAWAL_FROM, 1),
);
const WITHDRAWAL_TEN_DAYS = cite(
  'Md. Code, Election Law § 5-502(a)',
  STATUTE('gel', '5-502'),
  '(a) Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title.',
  TEN_DAY_WITHDRAWAL_FROM,
);
const DAY_MOVES = cite(
  'Md. Code, Election Law § 1-301(b)',
  STATUTE('gel', '1-301'),
  '(b) If a computation of time would require an act to be performed on a Saturday, Sunday, or legal holiday, the act shall be performed on the next regular business day following that Saturday, Sunday, or legal holiday.',
);
const FEE = cite(
  'Md. Code, Election Law § 5-401(b)(12)',
  STATUTE('gel', '5-401'),
  '(12) any other public office $25',
);
const NO_FEE_WRITE_IN = cite(
  'Md. Code, Election Law § 5-401(a)(1)',
  STATUTE('gel', '5-401'),
  '(1) This section does not apply to a write–in candidate.',
);
const FILED_WITH_STATE_BOARD = cite(
  'Md. Code, Election Law § 5-302(b)(4)',
  STATUTE('gel', '5-302'),
  '(b) The certificate of candidacy shall be filed with the State Board if the candidacy is for: (1) an office to be voted upon by the voters of the entire State; (2) the General Assembly of Maryland; (3) Representative in Congress; (4) the office of judge of the circuit court for a county; or',
);
const FILED_WITH_LOCAL_BOARD = cite(
  'Md. Code, Election Law § 5-302(c)(1)',
  STATUTE('gel', '5-302'),
  '(c) (1) If the candidacy is for an office other than an office described in subsection (b) of this section, the certificate of candidacy shall be filed with the local board of the applicable county.',
);

// --- nomination by petition ---

const PETITION_CERTIFICATE = cite(
  'Md. Code, Election Law § 5-703(d)(1)',
  STATUTE('gel', '5-703'),
  '(d) (1) A candidate for public office who seeks nomination by petition shall file a certificate of candidacy not later than 5 p.m. on the first Monday in August in the year of the general election for the office.',
);
const PETITION_DUE = cite(
  'Md. Code, Election Law § 5-703(f)(1)',
  STATUTE('gel', '5-703'),
  '(f) (1) Except as provided in paragraph (2) of this subsection, a petition that contains the required number of signatures specified under subsection (e)(1) of this section shall be filed with the appropriate board by 5 p.m. on the first Monday in August in the year in which the general election is held.',
);
const PETITION_SIGNATURES = cite(
  'Md. Code, Election Law § 5-703(e)(1)',
  STATUTE('gel', '5-703'),
  '(e) (1) A candidate who seeks nomination by petition may not have the candidate’s name placed on the general election ballot unless the candidate files with the appropriate board petitions signed by the lesser of 10,000 registered voters or 1% of the total number of registered voters who are eligible to vote for the office for which the nomination by petition is sought, except that the petitions shall be signed by at least 250 registered voters who are eligible to vote for the office.',
);
const PETITION_WHERE = cite(
  'Md. Code, Election Law § 5-703(c)(2)',
  STATUTE('gel', '5-703'),
  '(2) The declaration of intent shall be filed with the board at which the candidate files a certificate of candidacy under Subtitle 3 of this title.',
);
const DECLARATION_OF_INTENT = cite(
  'Md. Code, Election Law § 5-703(c)(3)(i)',
  STATUTE('gel', '5-703'),
  '(3) The declaration of intent shall be filed as follows: (i) not later than the first Monday in July; and',
);

// --- the write-in certificate ---

const WRITE_IN = cite(
  'Md. Code, Election Law § 5-303(c)(2)',
  STATUTE('gel', '5-303'),
  '(2) 5 p.m. on the 7th day preceding the start of early voting for which the certificate is filed.',
);
const WRITE_IN_WHERE = cite(
  'Md. Code, Election Law § 5-301(e)',
  STATUTE('gel', '5-301'),
  '(e) A write–in candidate shall file a certificate of candidacy as provided under this subtitle.',
);

// --- the continuance in office of an appellate judge ---

const NO_CERTIFICATE_FOR_CONTINUANCE = cite(
  'Md. Code, Election Law § 5-301(f)(2)',
  STATUTE('gel', '5-301'),
  '(2) An incumbent justice of the Supreme Court of Maryland or Appellate Court of Maryland is not required to file a certificate of candidacy for an election for continuance in office.',
);
const CLERK_NAMES_THE_JUSTICE = cite(
  'Md. Code, Election Law § 5-301(f)(1)(i)',
  STATUTE('gel', '5-301'),
  '(f) (1) (i) On or before the first Monday in August in the year in which a justice of the Supreme Court of Maryland must stand for continuance in office, the Clerk of the Supreme Court of Maryland shall provide written notice to the State Board of the name of the justice that is to be placed on the ballot at the next succeeding general election together with the identification of the judicial circuit from which the qualified voters of that circuit may cast a vote for the justice’s continuance in office.',
);
const RETENTION_BALLOT = cite(
  'Md. Const. art. IV, § 5A(e)',
  CONST_IV,
  "The judge's name shall be on the appropriate ballot, without opposition, and the voters shall vote yes or no for the justice's or judge's retention in office.",
);

// --- the one-time days of 2020, 2022 and 2024 ---

type Dated = { readonly date: IsoDate; readonly citation: Citation };
type OneTime = {
  readonly primary?: Dated;
  readonly certificate?: Dated;
  readonly withdrawal?: Dated;
  readonly writeIn?: Dated;
};

/**
 * The days an order, a proclamation or a one-time act set, each with its own text: 2020's primary
 * moved by the Governor's proclamation after the 95-day filing day had passed, and early voting
 * moved by the State Board; 2022's primary and filing days set by the Court of Appeals' order;
 * 2024's primary moved by Chapter 152 of 2023.
 */
const ONE_TIME: Readonly<Record<number, OneTime>> = {
  2020: {
    primary: {
      date: '2020-06-02',
      citation: cite(
        'Governor’s proclamation, as the State Board of Elections’ 2020 calendar states it',
        CALENDAR_2020,
        "Tuesday, June 2, 2020 7 am to 8 pm Primary Election Primary Election Day: Presidential Primary & Baltimore City Municipal Primary. Governor's Proclamation",
        ...inYear(2020),
      ),
    },
    certificate: {
      date: '2020-01-24',
      citation: cite(
        'Md. Code, Election Law § 5-303(a)(2), as the State Board of Elections’ 2020 calendar states it',
        CALENDAR_2020,
        'Friday, January 24, 2020 9 pm Certificate of Candidacy Deadline for candidates to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2)',
        ...inYear(2020),
      ),
    },
    writeIn: {
      date: '2020-10-19',
      citation: cite(
        'Md. Code, Election Law § 5-303(c), as the State Board of Elections’ 2020 calendar states it',
        CALENDAR_2020,
        'Monday, October 19, 2020 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)',
        ...inYear(2020),
      ),
    },
  },
  2022: {
    primary: {
      date: '2022-07-19',
      citation: cite(
        'Order of the Court of Appeals, as the State Board of Elections’ 2022 calendar states it',
        CALENDAR_2022,
        'Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals',
        ...inYear(2022),
      ),
    },
    certificate: {
      date: '2022-04-15',
      citation: cite(
        'Order of the Court of Appeals, as the State Board of Elections’ 2022 calendar states it',
        CALENDAR_2022,
        'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals',
        ...inYear(2022),
      ),
    },
    withdrawal: {
      date: '2022-04-18',
      citation: cite(
        'Order of the Court of Appeals, as the State Board of Elections’ 2022 calendar states it',
        CALENDAR_2022,
        'Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals',
        ...inYear(2022),
      ),
    },
  },
  2024: {
    primary: {
      date: nthWeekdayOfMonth(2024, 5, TUESDAY, 2),
      citation: cite(
        'Chapter 152 of the Acts of 2023, § 2',
        CHAPTER_152_OF_2023,
        'That, notwithstanding § 8–201 of the Election Law Article, in 2024, the statewide primary election and the primary election for municipal offices in Baltimore City shall be held on the second Tuesday in May.',
        '2023-10-01',
        '2024-12-31',
      ),
    },
  },
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isGubernatorialYear(year: number): boolean {
  return year % 4 === 2;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MD courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (!SCHEDULES.includes(office.schedule)) {
    throw new RangeError(`MD courts: unknown schedule ${office.schedule}`);
  }
}

/** The statewide primary of an even year, with the text that sets its day (§ 8-201 and ONE_TIME). */
export function primaryDay(year: number): Dated {
  const oneTime = ONE_TIME[year]?.primary;
  if (oneTime !== undefined) {
    return oneTime;
  }
  if (!isGubernatorialYear(year)) {
    return {
      date: nthWeekdayOfMonth(year, 4, TUESDAY, 4),
      citation: PRIMARY_FOURTH_TUESDAY_OF_APRIL,
    };
  }
  const last = nthWeekdayOfMonth(year, 6, TUESDAY, -1);
  const fourth = nthWeekdayOfMonth(year, 6, TUESDAY, 4);
  return fourth < FOURTH_TUESDAY_FROM
    ? { date: last, citation: PRIMARY_LAST_TUESDAY_OF_JUNE }
    : { date: fourth, citation: PRIMARY_FOURTH_TUESDAY_OF_JUNE };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  citation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation: citation, electsOutright: false };
}

const MD_CIRCUIT_TERM_YEARS = 15;
const MD_CIRCUIT_MIN_TERM_END = 2027;

/**
 * First biennial even-year general election after a Maryland circuit court judge's 15-year term
 * expires (Md. Const. art. IV, §§ 3 and 5). Odd term-end years from `minTermEndYear` onward map to
 * `termEndYear + 1`; even or past term-end years are held (`null`).
 */
export function circuitElectionYearFromTermEnd(
  termEndYear: number,
  minTermEndYear: number = MD_CIRCUIT_MIN_TERM_END,
): number | null {
  if (!Number.isInteger(termEndYear) || termEndYear < minTermEndYear || termEndYear % 2 === 0) {
    return null;
  }
  return termEndYear + 1;
}

/**
 * Contests for a single Maryland circuit judge's stored term-end year, or empty when held.
 */
export function circuitContestsForTermEnd(
  termEndYear: number,
  minTermEndYear: number = MD_CIRCUIT_MIN_TERM_END,
): readonly ContestOut[] {
  const electionYear = circuitElectionYearFromTermEnd(termEndYear, minTermEndYear);
  if (electionYear === null) {
    return [];
  }
  assertServed(electionYear);
  const primary = primaryDay(electionYear);
  return [
    contest(primary.date, 'primary', null, primary.citation),
    contest(novemberElectionDay(electionYear), 'general', null, CIRCUIT_TERM_END_ELECTION),
  ];
}

function circuitCourtElectedIn(office: OfficeRef, year: number): boolean {
  const derived = office.derivedCycle;
  if (derived !== null) {
    if (derived.first % 2 === 1) {
      const nextEven = circuitElectionYearFromTermEnd(derived.first);
      return nextEven !== null && year === nextEven;
    }
    return inCycle(derived, year);
  }
  const termEnds = MD_CIRCUIT_TERM_ENDS[office.templateKey];
  if (termEnds === undefined) {
    return false;
  }
  for (const rawTermEnd of Object.keys(termEnds)) {
    const termEnd = Number(rawTermEnd);
    const nextEven = circuitElectionYearFromTermEnd(termEnd);
    if (nextEven === year || termEnd - MD_CIRCUIT_TERM_YEARS === year) {
      return true;
    }
  }
  return false;
}

/**
 * The circuit judges' primary (one contest with no party: a judicial candidate appears on each
 * principal party's ballot without being of that party, Election Law § 5-203(b)) and general
 * election in the even years their 15-year terms expire or began; the orphans' court judges' party
 * primaries and general election of a gubernatorial year; the appellate judges' continuance
 * question at every even year's general election.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const electionDay = novemberElectionDay(year);
  switch (office.schedule) {
    case MD_COURT_CIRCUIT: {
      if (!circuitCourtElectedIn(office, year)) {
        return [];
      }
      const primary = primaryDay(year);
      return [
        contest(primary.date, 'primary', null, primary.citation),
        contest(electionDay, 'general', null, CIRCUIT_ELECTION),
      ];
    }
    case MD_COURT_ORPHANS: {
      if (!isGubernatorialYear(year)) {
        return [];
      }
      const primary = primaryDay(year);
      return [
        ...PRIMARY_PARTIES.map((party) =>
          contest(primary.date, 'primary', party, primary.citation),
        ),
        contest(electionDay, 'general', null, ORPHANS_ELECTION),
      ];
    }
    default: {
      const citation =
        office.officeTypeId === 'state-appellate-judge' &&
        office.templateKey.startsWith('supreme-court')
          ? SUPREME_COURT_RETENTION
          : APPELLATE_COURT_RETENTION;
      return [contest(electionDay, 'retention', null, citation)];
    }
  }
}

/**
 * The state's holiday calendar of `year`; a year the calendar does not serve (a RangeError) lists
 * no holiday, so only a Saturday or a Sunday moves a day of that year.
 */
function calendarOf(year: number, holidays: StateHolidays): HolidayCalendar {
  try {
    return holidays(year);
  } catch (error) {
    if (error instanceof RangeError) {
      return { state: 'MD', year, holidays: [] };
    }
    throw error;
  }
}

/** A day a computation of time gives, moved off a Saturday, Sunday or legal holiday (§ 1-301(b)). */
function computedDay(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const value = roll(unrolled, 'next_business_day', calendarOf(yearOf(unrolled), holidays));
  return computed(value, value === unrolled ? citation : DAY_MOVES);
}

function track(
  kind: TrackKind,
  fields: Partial<Omit<TrackOut, 'track' | 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>> &
    Pick<TrackOut, 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...fields,
  };
}

function isCircuit(office: OfficeRef): boolean {
  return office.schedule === MD_COURT_CIRCUIT;
}

/** The board a circuit judge files with is the State Board; any other office's, the county's (§ 5-302). */
function whereToFile(office: OfficeRef): Computed<string> {
  return isCircuit(office)
    ? computed('the State Board of Elections', FILED_WITH_STATE_BOARD)
    : computed('the local board of elections', FILED_WITH_LOCAL_BOARD);
}

/** The certificate of candidacy's last day and the text that states its 9 p.m. hour (§ 5-303(a)). */
function certificateDay(
  year: number,
  primary: IsoDate,
  holidays: StateHolidays,
): { readonly closes: Computed<IsoDate>; readonly hour: Citation } {
  const oneTime = ONE_TIME[year]?.certificate;
  if (oneTime !== undefined) {
    return { closes: computed(oneTime.date, oneTime.citation), hour: oneTime.citation };
  }
  if (isGubernatorialYear(year)) {
    return {
      closes: computed(nthWeekdayOfMonth(year, 2, TUESDAY, -1), CERTIFICATE_GUBERNATORIAL),
      hour: CERTIFICATE_GUBERNATORIAL,
    };
  }
  return {
    closes: computedDay(daysBefore(primary, 95), CERTIFICATE_OTHER, holidays),
    hour: CERTIFICATE_OTHER,
  };
}

/** The last day to withdraw: 10 days after the filing day (2 days for the 2018 election, § 5-502(a)). */
function withdrawalDay(
  year: number,
  primary: IsoDate,
  closes: IsoDate,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const oneTime = ONE_TIME[year]?.withdrawal;
  if (oneTime !== undefined) {
    return computed(oneTime.date, oneTime.citation);
  }
  return primary < TEN_DAY_WITHDRAWAL_FROM
    ? computedDay(addDays(closes, 2), WITHDRAWAL_TWO_DAYS, holidays)
    : computedDay(addDays(closes, 10), WITHDRAWAL_TEN_DAYS, holidays);
}

/** The certificate of candidacy for the primary: a party's for an orphans' court judge, none for a circuit judge. */
function certificate(office: OfficeRef, contestDate: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(contestDate);
  const primary = primaryDay(year).date;
  const { closes, hour } = certificateDay(year, primary, holidays);
  return track(isCircuit(office) ? 'nonpartisan' : 'party_primary', {
    closesOn: closes,
    closesTime: computed('21:00', hour),
    fee: computed({ kind: 'fixed', cents: 2500 }, FEE),
    signatures: computed({ kind: 'none' }, closes.citation),
    whereToFile: whereToFile(office),
    withdrawalDeadline: withdrawalDay(year, primary, closes.value, holidays),
  });
}

/** Nomination by petition: the petition and the certificate by 5 p.m. on the first Monday in August (§ 5-703). */
function independent(office: OfficeRef, year: number): TrackOut {
  const day = nthWeekdayOfMonth(year, 8, MONDAY, 1);
  return track('independent', {
    closesOn: computed(day, PETITION_CERTIFICATE),
    closesTime: computed('17:00', PETITION_CERTIFICATE),
    petitionDue: computed(day, PETITION_DUE),
    fee: computed({ kind: 'fixed', cents: 2500 }, FEE),
    // "The lesser of" 10,000 and 1% of the registered voters: the stated number (PIPE-rules-api).
    signatures: computed({ kind: 'fixed', count: 10_000 }, PETITION_SIGNATURES),
    whereToFile: computed(whereToFile(office).value, PETITION_WHERE),
  });
}

/** The write-in certificate: by 5 p.m. on the 7th day before early voting begins, the second Thursday before the election. */
function writeIn(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const oneTime = ONE_TIME[yearOf(election)]?.writeIn;
  const closes =
    oneTime !== undefined
      ? computed(oneTime.date, oneTime.citation)
      : computedDay(daysBefore(election, 19), WRITE_IN, holidays);
  return track('write_in', {
    closesOn: closes,
    closesTime: computed('17:00', oneTime === undefined ? WRITE_IN : oneTime.citation),
    fee: computed({ kind: 'none' }, NO_FEE_WRITE_IN),
    signatures: computed({ kind: 'none' }, closes.citation),
    whereToFile: computed(whereToFile(office).value, WRITE_IN_WHERE),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (!TRACK_SETS.includes(office.trackSet)) {
    throw new RangeError(`MD courts: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  if (office.trackSet === MD_COURT_RETENTION || year < FIRST_SERVED_YEAR) {
    // No certificate is filed for continuance in office (§ 5-301(f)(2)).
    return [];
  }
  if (contest.kind === 'primary') {
    return [certificate(office, contest.date, holidays)];
  }
  if (contest.kind === 'general') {
    return [independent(office, year), writeIn(office, contest.date, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order (03b section 4.14), with the code's words where needed. */
function template(notes: {
  readonly declaration: Note | null;
  readonly file: Note | null;
  readonly confirm: Note | null;
}): RunPlanTemplate {
  return {
    state: 'MD',
    validFrom: FIRST_FILING_DATE,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], notes.declaration),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], notes.file),
      step('confirm_on_ballot', 'always', null, [], notes.confirm),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: Readonly<Partial<Record<TrackKind, RunPlanTemplate>>> = {
  party_primary: template({
    declaration: note(CERTIFICATE_GUBERNATORIAL),
    file: note(FILED_WITH_LOCAL_BOARD),
    confirm: null,
  }),
  nonpartisan: template({
    declaration: note(CERTIFICATE_OTHER),
    file: note(FILED_WITH_STATE_BOARD),
    confirm: null,
  }),
  independent: template({
    declaration: note(DECLARATION_OF_INTENT),
    file: note(PETITION_CERTIFICATE),
    confirm: null,
  }),
  write_in: template({ declaration: note(WRITE_IN), file: note(WRITE_IN_WHERE), confirm: null }),
};

/** A sitting appellate judge files nothing; the clerk names the judge to the State Board (§ 5-301(f)). */
const CONTINUANCE_PLAN = template({
  declaration: note(NO_CERTIFICATE_FOR_CONTINUANCE),
  file: note(CLERK_NAMES_THE_JUSTICE),
  confirm: note(RETENTION_BALLOT),
});

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!MD_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_FILING_DATE) {
    return null;
  }
  if (officeTypeId === 'state-appellate-judge') {
    return kind === null ? CONTINUANCE_PLAN : null;
  }
  return kind === null ? null : (PLANS[kind] ?? null);
}

export const mdCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: SCHEDULES,
  trackSets: TRACK_SETS,
  runPlanOfficeTypes: MD_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The local boards canvass and the Board of State Canvassers convenes "within 30 days after each
  // election" (§ 11-503(a)(1)); no section read gives a day by which the result is certified (D-322).
  certificationDate: ({ office }) => {
    assertSchedule(office);
    return null;
  },
  runPlan,
};
