// Colorado's school and education boards (D-950, D-951): the boards of education of the school
// districts and the boards of trustees of the local college districts, elected at the regular
// biennial school election on the first Tuesday in November of each odd-numbered year (C.R.S.
// 22-31-104(1), 23-71-110(5)) on nomination petitions (C.R.S. 1-4-803); and the State Board of
// Education and the Regents of the University of Colorado, elected by congressional district and at
// large at the general election, each district in its own six-year cycle (C.R.S. 22-2-105,
// 23-20-102), nominated at the primary by assembly designation or by petition (C.R.S. 1-4-102). The
// one `party_primary` track carries the petition route (PIPE-rules-api, "Nomination by caucus,
// assembly or convention"). Each rule answers only for contests on or after the day the text it
// cites took effect (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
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
import { withPartisanOffice } from './filing-office.ts';

/** A board of education or a board of trustees as a whole: every regular biennial school election. */
export const CO_SCHOOL_BOARD = 'co_school_board';
/** A director district seat elected every fourth year: its result-derived cycle only (D-923, D-942). */
export const CO_SCHOOL_DIRECTOR_SEAT = 'co_school_director_seat';
/** A school director's or a trustee's nomination petition and the write-in affidavit. */
export const CO_SCHOOL_DIRECTOR = 'co_school_director';
/** The State Board of Education and the Regents: the schedule and its track set share this id. */
export const CO_SCHOOL_STATEWIDE_BOARD = 'co_school_statewide_board';

/** The Colorado Revised Statutes as the Office of Legislative Legal Services publishes them. */
export const CRS_TITLE_1 = 'https://olls.info/crs/crs2026-title-01.pdf';
export const CRS_TITLE_22 = 'https://olls.info/crs/crs2026-title-22.pdf';
export const CRS_TITLE_23 = 'https://olls.info/crs/crs2026-title-23.pdf';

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
// Election days.

const SCHOOL_ELECTION_DAY = cite(
  'C.R.S. 22-31-104(1)',
  CRS_TITLE_22,
  'Except as provided in section 22-31-131, pertaining to districts whose boundaries are coterminous with a city and county, the regular biennial school election in each school district shall be held the first Tuesday in November of each odd-numbered year.',
  '1994-07-01',
);
const DENVER_ELECTION_DAY = cite(
  'C.R.S. 22-31-131(1)',
  CRS_TITLE_22,
  'The regular biennial school election in each school district coterminous with a city and county shall be held on the first Tuesday in November of each odd-numbered year',
  '2022-07-01',
);
const TRUSTEE_ELECTION = cite(
  'C.R.S. 23-71-110(5)',
  CRS_TITLE_23,
  'Members of a board of trustees shall be elected at the regular biennial school election of school districts within the local college district.',
  '1993-01-01',
);
const PRIMARY_DAY = cite(
  'C.R.S. 1-4-101(1)',
  CRS_TITLE_1,
  'Except as provided in section 1-4-104.5, a primary election shall be held on the last Tuesday in June of even-numbered years to nominate candidates of political parties to be voted for at the succeeding general election. Except as provided by section 1-4-1304 (1.5), only a major political party, as defined in section 1-1-104 (22), is entitled to nominate candidates in a primary election.',
  '2013-05-10',
);
const GENERAL_DAY = cite(
  'C.R.S. 1-4-201',
  CRS_TITLE_1,
  'A general election shall be held in all precincts in this state on the Tuesday succeeding the first Monday of November in every even-numbered year.',
  '1993-01-01',
);

/** The parties whose primary a State Board of Education or Regent candidate can reach: the two major parties. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first Tuesday in November: the regular biennial school election of an odd-numbered year. */
export function schoolElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 11, TUESDAY, 1);
}

/** The last Tuesday in June of an even-numbered year. */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, -1);
}

/** The Tuesday succeeding the first Monday of November. */
export function generalDay(year: number): IsoDate {
  return novemberElectionDay(year);
}

function isOdd(year: number): boolean {
  return Number.isInteger(year) && Math.abs(year % 2) === 1;
}

function isEven(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 0;
}

/** A contest is given only when the text that dates it was in force on its day (D-330). */
function inForce(contest: ContestOut): boolean {
  const { validFrom, validTo } = contest.dateCitation;
  return validFrom <= contest.date && (validTo === null || contest.date <= validTo);
}

function general(date: IsoDate, citation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation: citation, electsOutright: false };
}

/** The citation that dates an office's regular biennial school election. */
function boardDayCitation(office: OfficeRef): Citation {
  if (office.officeTypeId === 'community-college-board') {
    return TRUSTEE_ELECTION;
  }
  return office.templateKey.startsWith('denver-') ? DENVER_ELECTION_DAY : SCHOOL_ELECTION_DAY;
}

function boardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isOdd(year)) {
    return [];
  }
  return [general(schoolElectionDay(year), boardDayCitation(office))].filter(inForce);
}

/** A seat no cited text gives years: its derived cycle's odd years, none without one (D-923). */
function seatContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = cycleOf(office, undefined);
  if (cycle === undefined || !isOdd(year) || !inCycle(cycle, year)) {
    return [];
  }
  return boardContests(office, year);
}

// ---------------------------------------------------------------------------------------------
// The State Board of Education and the Regents: each district's six-year cycle.

const STATEWIDE_TERM = 6;

const REGENTS_2022 = cite(
  'C.R.S. 23-20-102(2)(a)(II)',
  CRS_TITLE_23,
  'At the general election held in 2022, and each six years thereafter, three regents shall be elected, one of whom shall be a qualified elector of, and elected by the qualified electors of, the first congressional district;',
  '2022-02-25',
);
const REGENTS_2022_REST = cite(
  'C.R.S. 23-20-102(2)(a)(II)',
  CRS_TITLE_23,
  'qualified electors of, the fourth congressional district; and one of whom shall be a qualified elector of, and elected by the qualified electors of, the eighth congressional district.',
  '2022-02-25',
);
const REGENTS_1976 = cite(
  'C.R.S. 23-20-102(2)(b)',
  CRS_TITLE_23,
  'At the general election held in 1976, and each six years thereafter, three regents shall be elected, one of whom shall be a qualified elector of, and elected by the qualified electors of, the third congressional district; one of whom shall be a qualified elector of, and elected by the qualified electors of, the fifth congressional district; and one of whom shall be a qualified elector of this state and elected at large by the qualified electors of this state.',
  '2022-02-25',
);
const REGENTS_2002 = cite(
  'C.R.S. 23-20-102(2)(c)(II)',
  CRS_TITLE_23,
  'At the general election held in 2002, and each six years thereafter, three regents shall be elected, one of whom shall be a resident of, and elected by the qualified electors of, the second congressional district, one of whom shall be a resident of, and elected by the qualified electors of, the sixth congressional district, and one of whom shall be a resident of, and elected by the qualified electors of, the seventh congressional district.',
  '2022-02-25',
);
const BOARD_1982 = cite(
  'C.R.S. 22-2-105(1)',
  CRS_TITLE_22,
  'At the general election held in 1982, one member shall be elected from the second congressional district for a six-year term, one member shall be elected from the fourth congressional district',
  '2022-02-25',
);
const BOARD_1984 = cite(
  'C.R.S. 22-2-105(1)',
  CRS_TITLE_22,
  'At the general election held in 1984, one member shall be elected from the first congressional district for a six-year term, and one member shall be elected from the third congressional district for a six-year term, all such terms commencing on the second Tuesday in January 1985.',
  '2022-02-25',
);
const BOARD_1986 = cite(
  'C.R.S. 22-2-105(1)',
  CRS_TITLE_22,
  'At the general election held in 1986, one member shall be elected from the fifth congressional district for a six-year term, and one member shall be elected from the sixth congressional district for a six-year term, all such terms commencing on the second Tuesday in January 1987.',
  '2022-02-25',
);
const BOARD_2002 = cite(
  'C.R.S. 22-2-105(1)',
  CRS_TITLE_22,
  'At the general election held in 2002, one member shall be elected from the seventh congressional district for a six-year term commencing',
  '2022-02-25',
);
const BOARD_2022 = cite(
  'C.R.S. 22-2-105(1)',
  CRS_TITLE_22,
  'At the general election held in 2022, one member shall be elected from the eighth congressional district for a two-year term, and one member shall be elected from the state at large for a six-year term, both terms commencing on the second Tuesday in January 2023.',
  '2022-02-25',
);

type SeatCycle = { readonly first: number; readonly citation: Citation };

/**
 * Each seat's first year from 2022 on and the text that sets it; every sixth year after. The eighth
 * district's member of the State Board of Education elected in 2022 served two years, so its
 * six-year cycle starts in 2024 (C.R.S. 22-2-105(1) and (3)).
 */
export const STATEWIDE_SEAT_CYCLES: ReadonlyMap<string, SeatCycle> = new Map([
  ['cu-regent-district-1', { first: 2022, citation: REGENTS_2022 }],
  ['cu-regent-district-4', { first: 2022, citation: REGENTS_2022_REST }],
  ['cu-regent-district-8', { first: 2022, citation: REGENTS_2022_REST }],
  ['cu-regent-district-3', { first: 2024, citation: REGENTS_1976 }],
  ['cu-regent-district-5', { first: 2024, citation: REGENTS_1976 }],
  ['cu-regent-at-large', { first: 2024, citation: REGENTS_1976 }],
  ['cu-regent-district-2', { first: 2026, citation: REGENTS_2002 }],
  ['cu-regent-district-6', { first: 2026, citation: REGENTS_2002 }],
  ['cu-regent-district-7', { first: 2026, citation: REGENTS_2002 }],
  ['state-board-of-education-district-1', { first: 2026, citation: BOARD_1984 }],
  ['state-board-of-education-district-3', { first: 2026, citation: BOARD_1984 }],
  ['state-board-of-education-district-7', { first: 2026, citation: BOARD_2002 }],
  ['state-board-of-education-district-2', { first: 2024, citation: BOARD_1982 }],
  ['state-board-of-education-district-4', { first: 2024, citation: BOARD_1982 }],
  ['state-board-of-education-district-8', { first: 2024, citation: BOARD_2022 }],
  ['state-board-of-education-district-5', { first: 2022, citation: BOARD_1986 }],
  ['state-board-of-education-district-6', { first: 2022, citation: BOARD_1986 }],
  ['state-board-of-education-at-large', { first: 2022, citation: BOARD_2022 }],
]);

function statewideElectedIn(cycle: SeatCycle, year: number): boolean {
  return isEven(year) && year >= cycle.first && (year - cycle.first) % STATEWIDE_TERM === 0;
}

function statewideContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cited = STATEWIDE_SEAT_CYCLES.get(office.templateKey);
  const elected =
    cited !== undefined
      ? statewideElectedIn(cited, year)
      : (() => {
          const derived = cycleOf(office, undefined);
          return derived !== undefined && isEven(year) && inCycle(derived, year);
        })();
  if (!elected) {
    return [];
  }
  const day = general(generalDay(year), cited?.citation ?? GENERAL_DAY);
  if (!inForce(day)) {
    return [];
  }
  const primaries: ContestOut[] = PRIMARY_PARTIES.map((party) => ({
    date: primaryDay(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
  return [...primaries.filter(inForce), day];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case CO_SCHOOL_BOARD:
      return boardContests(input.office, input.year);
    case CO_SCHOOL_DIRECTOR_SEAT:
      return seatContests(input.office, input.year);
    case CO_SCHOOL_STATEWIDE_BOARD:
      return statewideContests(input.office, input.year);
    default:
      throw new RangeError(`co schools: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Computation of time (C.R.S. 1-1-106).

const SHORTENED = cite(
  'C.R.S. 1-1-106(5)',
  CRS_TITLE_1,
  'If the state constitution or a state statute requires doing an act in "not less than" or "no later than" or "at least" a certain number of days or "prior to" a certain number of days or a certain number of months "before" the date of an election, or any phrase that suggests a similar meaning, the period is shortened to and ends on the prior business day that is not a Saturday, Sunday, or legal holiday, except as provided in section 1-2-201 (3).',
  '1999-05-20',
);
const EXTENDED = cite(
  'C.R.S. 1-1-106(4)',
  CRS_TITLE_1,
  'If the last day for any act to be done or the last day of any period is a Saturday, Sunday, or legal holiday and completion of such act involves a filing or other action during business hours, the period is extended to include the next day which is not a Saturday, Sunday, or legal holiday.',
  '1999-05-20',
);

/** The calendar of `year` with the holidays of the years either side of it. */
function calendarOf(holidays: StateHolidays, year: number): HolidayCalendar {
  return {
    ...holidays(year),
    holidays: [year - 1, year, year + 1].flatMap((y) => holidays(y).holidays),
  };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A day counted back from an election, moved to the prior business day when it is not one. */
function shortened(unrolled: IsoDate, text: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const day = roll(unrolled, 'previous_business_day', calendarOf(holidays, yearOf(unrolled)));
  return computed(day, day === unrolled ? text : SHORTENED);
}

/** A last day that is not a business day, extended to the next one. */
function extended(unrolled: IsoDate, text: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const day = roll(unrolled, 'next_business_day', calendarOf(holidays, yearOf(unrolled)));
  return computed(day, day === unrolled ? text : EXTENDED);
}

function fromDay(citation: Citation, contest: ContestRef): boolean {
  return (
    citation.validFrom <= contest.date &&
    (citation.validTo === null || contest.date <= citation.validTo)
  );
}

type PartialWhereTrack = Omit<TrackOut, 'whereToFile'> & {
  readonly whereToFile?: TrackOut['whereToFile'];
};

function emptyTrack(kind: TrackKind, closesOn: Computed<IsoDate>): Omit<TrackOut, 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    // Petition/assembly/write-in filing; Colorado charges no statutory filing fee.
    fee: computed({ kind: 'none' }, closesOn.citation),
    signatures: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

// ---------------------------------------------------------------------------------------------
// School directors and trustees.

const PETITION_OPENS = cite(
  'C.R.S. 1-4-803(1)(b)',
  CRS_TITLE_1,
  'A person who desires to be a candidate for the office of school director may not circulate the nomination petition for signatures prior to ninety days before the election.',
  '2017-08-09',
);
const PETITION_DUE = cite(
  'C.R.S. 1-4-803(2)',
  CRS_TITLE_1,
  'The nomination petition must be filed no later than sixty-seven days before the election date.',
  '2017-08-09',
);
const DIRECTOR_NOTICE = cite(
  'C.R.S. 22-31-107(2)',
  CRS_TITLE_22,
  'Any person who desires to be a candidate for the office of school director shall file a written notice of intention, no later than sixty-seven days before the election date, with the secretary of the board of education of the school district in which the person resides together with a nomination petition according to the provisions of section 1-4-803 and part 9 of article 4 of title 1, C.R.S.',
  '2006-05-25',
);
const TRUSTEE_PETITION = cite(
  'C.R.S. 23-71-110(5)',
  CRS_TITLE_23,
  'Any person desiring to be a candidate for the office of trustee shall file a petition for nomination pursuant to section 1-4-803 and part 9 of article 4 of title 1, C.R.S.',
  '1993-01-01',
);
const DIRECTOR_SIGNATURES: Note = {
  ruleCitation: 'C.R.S. 1-4-803(1)(a)',
  sourceUrl: 'https://olls.info/crs/crs2026-title-01.htm',
  quote:
    "Any person who desires to be a candidate for the office of school director in a school district in which fewer than one thousand students are enrolled shall file a nomination petition signed by at least twenty-five eligible electors from throughout the school district, regardless of the school district's plan of representation. Any person who desires to be a candidate for the office of school director in a school district in which one thousand students or more are enrolled shall file a nomination petition signed by at least fifty eligible electors from throughout the school district, regardless of the school district's plan of representation.",
};
const DIRECTOR_SIGNATURES_RULE = cite(
  'C.R.S. 1-4-803(1)(a)',
  DIRECTOR_SIGNATURES.sourceUrl,
  DIRECTOR_SIGNATURES.quote,
  '2017-08-09',
);
const WRITE_IN_AFFIDAVIT = {
  ruleCitation: 'C.R.S. 1-4-1101(1)',
  sourceUrl: 'https://olls.info/crs/crs2026-title-01.htm',
  quote:
    'A person who wishes to be a write-in candidate for an office in an election shall file an affidavit of intent stating that he or she desires the office and is qualified to assume its duties if elected.',
} satisfies Note;
const LOCAL_PETITION_WHERE = cite(
  'C.R.S. 1-4-907',
  CRS_TITLE_1,
  'The petition, when executed and acknowledged as prescribed in this part 9, shall be filed as follows: With the secretary of state if it is for an office that is voted on by the electors of the entire state or of a congressional district or for the offices of members of the general assembly or district attorney or a district office of state concern; with the county clerk and recorder if it is for a county office; and with the designated election official if it is for a nonpartisan local election.',
  '1995-07-01',
);
const LOCAL_AFFIDAVIT = cite(
  WRITE_IN_AFFIDAVIT.ruleCitation,
  WRITE_IN_AFFIDAVIT.sourceUrl,
  'The affidavit shall be filed with the county clerk and recorder if it is for a county office and with the designated election official if it is for a local office.',
  '2022-01-01',
);
const WRITE_IN_NONPARTISAN = cite(
  'C.R.S. 1-4-1102(2)',
  CRS_TITLE_1,
  'In a nonpartisan election, the affidavit of intent shall be filed by the close of business on the sixty-fourth day before the election.',
  '1996-07-01',
);

/**
 * The nomination petition: circulated from ninety days before the election and filed, with the
 * director's written notice of intention, no later than sixty-seven days before it. A school
 * director needs 25 or 50 signers depending on enrollment (C.R.S. 1-4-803(1)(a)), expressed as a
 * range because the office reference does not carry enrollment.
 */
function petitionTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut | null {
  if (!fromDay(PETITION_OPENS, contest) || !fromDay(PETITION_DUE, contest)) {
    return null;
  }
  const due = shortened(daysBefore(contest.date, 67), PETITION_DUE, holidays);
  const director = office.officeTypeId === 'school-board';
  return {
    ...emptyTrack('nonpartisan', due),
    petitionOpens: computed(daysBefore(contest.date, 90), PETITION_OPENS),
    petitionDue: due,
    signatures:
      director && fromDay(DIRECTOR_SIGNATURES_RULE, contest)
        ? computed<SignatureRule>({ kind: 'range', min: 25, max: 50 }, DIRECTOR_SIGNATURES_RULE)
        : null,
    whereToFile:
      director && fromDay(DIRECTOR_NOTICE, contest)
        ? computed(
            'the secretary of the board of education of the school district',
            DIRECTOR_NOTICE,
          )
        : !director && fromDay(LOCAL_PETITION_WHERE, contest)
          ? computed('the designated election official', LOCAL_PETITION_WHERE)
          : null,
  };
}

function nonpartisanWriteIn(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut | null {
  if (!fromDay(WRITE_IN_NONPARTISAN, contest)) {
    return null;
  }
  return {
    ...emptyTrack(
      'write_in',
      shortened(daysBefore(contest.date, 64), WRITE_IN_NONPARTISAN, holidays),
    ),
    signatures: computed({ kind: 'none' }, WRITE_IN_NONPARTISAN),
    whereToFile: fromDay(LOCAL_AFFIDAVIT, contest)
      ? computed(
          office.officeTypeId === 'school-board'
            ? 'the school district’s designated election official'
            : 'the designated election official',
          LOCAL_AFFIDAVIT,
        )
      : null,
  };
}

// ---------------------------------------------------------------------------------------------
// The State Board of Education and the Regents.

const PARTY_PETITIONS = cite(
  'C.R.S. 1-4-801(5)(a)',
  CRS_TITLE_1,
  'Party petitions shall not be circulated nor any signatures be obtained prior to the first business day in January. Petitions must be filed no later than the close of business on the third Tuesday in March, or on the seventy-fifth day after the first business day in January, whichever is later.',
  '2024-08-07',
);
const UNAFFILIATED_OPENS = cite(
  'C.R.S. 1-4-802(1)(d)(I)',
  CRS_TITLE_1,
  'No petition to nominate an unaffiliated candidate, except petitions for candidates for vacancies to unexpired terms of representatives in congress, shall be circulated or any signatures obtained thereon earlier than one hundred seventy-three days before the general election.',
  '2024-06-06',
);
const UNAFFILIATED_DUE = cite(
  'C.R.S. 1-4-802(1)(f)(I)',
  CRS_TITLE_1,
  'Except as provided in subsection (1)(f)(II) of this section, petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election or, for a congressional vacancy election, no later than 5 p.m. on the tenth day before the deadline for the secretary of state to certify the ballot content for the election.',
  '2026-06-01',
);
const WRITE_IN_PARTISAN = cite(
  'C.R.S. 1-4-1102(1)',
  CRS_TITLE_1,
  'Except as provided in subsection (2) of this section, the affidavit of intent shall be filed by the close of business on the sixty-seventh day before a primary election and by the close of business on the one hundred tenth day before any other election.',
  '2011-05-27',
);

/** The first business day in January of `year`. */
function firstBusinessDayInJanuary(year: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-01-01`, 'next_business_day', calendarOf(holidays, year));
}

/**
 * A major party's candidate: the petition route's circulation start and filing deadline, the later
 * of the third Tuesday in March and the seventy-fifth day after the first business day in January,
 * extended to the next business day when it is not one (C.R.S. 1-1-106(4)).
 */
function partyPrimaryTrack(contest: ContestRef, holidays: StateHolidays): PartialWhereTrack | null {
  if (!fromDay(PARTY_PETITIONS, contest)) {
    return null;
  }
  const year = yearOf(contest.date);
  const opens = firstBusinessDayInJanuary(year, holidays);
  const thirdTuesday = nthWeekdayOfMonth(year, 3, TUESDAY, 3);
  const seventyFifth = addDays(opens, 75);
  const later = thirdTuesday > seventyFifth ? thirdTuesday : seventyFifth;
  const due = extended(later, PARTY_PETITIONS, holidays);
  return {
    ...emptyTrack('party_primary', due),
    petitionOpens: computed(opens, PARTY_PETITIONS),
    petitionDue: due,
  };
}

/** An unaffiliated candidate's petition: from 173 days before the general to 5 p.m. on the 117th. */
function unaffiliatedTrack(contest: ContestRef, holidays: StateHolidays): PartialWhereTrack | null {
  if (!fromDay(UNAFFILIATED_OPENS, contest) || !fromDay(UNAFFILIATED_DUE, contest)) {
    return null;
  }
  const due = shortened(daysBefore(contest.date, 117), UNAFFILIATED_DUE, holidays);
  return {
    ...emptyTrack('independent', due),
    closesTime: computed('17:00', UNAFFILIATED_DUE),
    petitionOpens: computed(daysBefore(contest.date, 173), UNAFFILIATED_OPENS),
    petitionDue: due,
  };
}

/** The write-in affidavit: 67 days before a primary, 110 days before the general. */
function partisanWriteIn(contest: ContestRef, holidays: StateHolidays): PartialWhereTrack | null {
  if (!fromDay(WRITE_IN_PARTISAN, contest)) {
    return null;
  }
  const days = contest.kind === 'primary' ? 67 : 110;
  return {
    ...emptyTrack(
      'write_in',
      shortened(daysBefore(contest.date, days), WRITE_IN_PARTISAN, holidays),
    ),
    signatures: computed({ kind: 'none' }, WRITE_IN_PARTISAN),
  };
}

function present(tracks: readonly (PartialWhereTrack | null)[]): readonly PartialWhereTrack[] {
  return tracks.filter((t): t is PartialWhereTrack => t !== null);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly PartialWhereTrack[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case CO_SCHOOL_DIRECTOR:
      return contest.kind === 'general'
        ? present([
            petitionTrack(office, contest, holidays),
            nonpartisanWriteIn(office, contest, holidays),
          ])
        : [];
    case CO_SCHOOL_STATEWIDE_BOARD:
      if (contest.kind === 'primary') {
        return present([partyPrimaryTrack(contest, holidays), partisanWriteIn(contest, holidays)]);
      }
      return contest.kind === 'general'
        ? present([unaffiliatedTrack(contest, holidays), partisanWriteIn(contest, holidays)])
        : [];
    default:
      throw new RangeError(`co schools: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614).

const RUN_PLAN_FROM = '2026-06-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** C.R.S. 1-4-102: assembly designation and petition both reach the primary ballot. */
export const ASSEMBLY_OR_PETITION: Note = {
  quote:
    'All candidates for nominations to be made at any primary election shall be placed on the primary election ballot either by certificate of designation by assembly or by petition.',
  sourceUrl: CRS_TITLE_1,
  ruleCitation: 'C.R.S. 1-4-102',
};

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The generic steps in their order, each with its generic `when` and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  return GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    note: notes[step.id] ?? null,
  }));
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: 'CO',
    validFrom: RUN_PLAN_FROM,
    steps: steps(notes),
    // No section read sets a notary charge, a paid notice or a child care use of campaign funds.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

type RunPlanGroup = {
  readonly officeTypes: readonly string[];
  readonly tracks: 'all' | readonly (TrackKind | null)[];
  readonly versions: readonly Versioned<RunPlanTemplate>[];
};

function only(t: RunPlanTemplate): readonly Versioned<RunPlanTemplate>[] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

const STATEWIDE_TYPES: readonly string[] = ['state-education-board', 'university-regent'];
const LOCAL_TYPES: readonly string[] = ['school-board', 'community-college-board'];
const OFFICE_TYPES: readonly string[] = [...LOCAL_TYPES, ...STATEWIDE_TYPES];

export const CO_SCHOOL_RUN_PLANS: readonly RunPlanGroup[] = [
  {
    officeTypes: STATEWIDE_TYPES,
    tracks: ['party_primary'],
    versions: only(template({ collect_signatures: ASSEMBLY_OR_PETITION })),
  },
  {
    officeTypes: STATEWIDE_TYPES,
    tracks: ['independent'],
    versions: only(template({ collect_signatures: note(UNAFFILIATED_OPENS) })),
  },
  {
    officeTypes: ['school-board'],
    tracks: ['nonpartisan'],
    versions: only(
      template({
        collect_signatures: DIRECTOR_SIGNATURES,
        prepare_declaration: note(DIRECTOR_NOTICE),
      }),
    ),
  },
  {
    officeTypes: ['school-board'],
    tracks: ['write_in'],
    versions: only(
      template({
        prepare_declaration: WRITE_IN_AFFIDAVIT,
        file_paperwork: note(WRITE_IN_NONPARTISAN),
      }),
    ),
  },
  {
    officeTypes: ['community-college-board'],
    tracks: ['nonpartisan'],
    versions: only(template({ collect_signatures: note(TRUSTEE_PETITION) })),
  },
  {
    officeTypes: OFFICE_TYPES,
    tracks: 'all',
    versions: only(template({})),
  },
];

/** The first group that admits the office type and track, then its version in force on `on`. */
function selectPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const group = CO_SCHOOL_RUN_PLANS.find(
    (candidate) =>
      candidate.officeTypes.includes(officeTypeId) &&
      (candidate.tracks === 'all' || candidate.tracks.includes(track)),
  );
  if (group === undefined || group.versions.every((version) => on < version.validFrom)) {
    return null;
  }
  return selectVersion(group.versions, on);
}

/** Colorado's school and education family. */
export const coSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [CO_SCHOOL_BOARD, CO_SCHOOL_DIRECTOR_SEAT, CO_SCHOOL_STATEWIDE_BOARD],
  trackSets: [CO_SCHOOL_DIRECTOR, CO_SCHOOL_STATEWIDE_BOARD],
  runPlanOfficeTypes: OFFICE_TYPES,
  contests,
  filingTracks: (input, holidays) =>
    withPartisanOffice(input.office, input.contest, filingTracks(input, holidays)),
  // A school election is canvassed by its county and a congressional-district or at-large seat by
  // the state board of canvassers (C.R.S. 1-10-102, 1-10-103): which canvass finishes an office is
  // not in the office reference and those sections were not read for a day, so none is given.
  certificationDate: () => null,
  runPlan: selectPlan,
};
