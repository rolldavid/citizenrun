// Pennsylvania's legal holidays for the computation of time (1 Pa.C.S. § 1908, D-330): a last day
// that falls on a Saturday, a Sunday or "any day made a legal holiday by the laws of this
// Commonwealth or of the United States" is omitted. The Commonwealth's days are those of section 1
// of the Legal Holiday Law (Act of May 31, 1893, P.L.188, No.138, as amended in 1985), with the
// Sunday rule of its section 2(a); the days the Governor or the President appoints are not
// computable and are not listed. The United States' days are `federalHolidays` from 2021, the first
// year that list serves; before 2021 the Commonwealth's list alone is given.
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  easterSunday,
  federalHolidays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'PA';
const LEGAL_HOLIDAY_LAW = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1893/0/0138..HTM';
const TITLE_1 = 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/01/00.019.008.000..HTM';

/** The first year served: the year before the earliest contest year of the state's rules. */
const FIRST_YEAR = 2017;
const LAST_YEAR = 2100;
/** The first year of `federalHolidays`. */
const FIRST_FEDERAL_YEAR = 2021;
/** The text of section 1 has stood since its 1985 amendment; the list serves from 2017. */
const SERVED_FROM: IsoDate = '2017-01-01';

/** Section 1 of the Legal Holiday Law: the days it names. */
export const PA_LEGAL_HOLIDAYS: Citation = {
  citation: '44 P.S. § 11 (Legal Holiday Law § 1)',
  sourceUrl: LEGAL_HOLIDAY_LAW,
  quote:
    "That the following days and half days, namely: the first day of January, commonly called New Year's Day, the third Monday of January, known as Dr. Martin Luther King, Jr. Day, the third Monday of February, known as Presidents' Day, Good Friday, the last Monday in May, known as Memorial Day, the fourteenth day of June, known as Flag Day, the fourth of July, called Independence Day, the first Monday of September, known as Labor Day, the second Monday in October, known as Columbus Day, the first Tuesday after the first Monday of November, Election Day, the eleventh day of November, known as Veterans' Day, the fourth Thursday in November, known as Thanksgiving Day, the twenty-fifth day of December, known as Christmas Day;",
  validFrom: SERVED_FROM,
  validTo: null,
};

/** Section 2(a): a fixed-date holiday on a Sunday is kept on the Monday. */
export const PA_SUNDAY_RULE: Citation = {
  citation: '44 P.S. § 12(a) (Legal Holiday Law § 2(a))',
  sourceUrl: LEGAL_HOLIDAY_LAW,
  quote:
    'Whenever the first day of January, the twelfth day of February, the fourteenth day of June, the fourth day of July, the eleventh day of November or the twenty-fifth day of December, shall any of them occur on Sunday, the following day (Monday) shall be deemed and declared a public holiday.',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** 1 Pa.C.S. § 1908: the computation of time the Election Code's periods follow. */
export const PA_COMPUTATION_OF_TIME: Citation = {
  citation: '1 Pa.C.S. § 1908',
  sourceUrl: TITLE_1,
  quote:
    'Whenever the last day of any such period shall fall on Saturday or Sunday, or on any day made a legal holiday by the laws of this Commonwealth or of the United States, such day shall be omitted from the computation.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Section 2(a)'s Sunday rule, for the fixed-date days it names. */
function keptOnMonday(date: IsoDate): { date: IsoDate; citation: Citation } {
  return weekdayOf(date) === SUNDAY
    ? { date: addDays(date, 1), citation: PA_SUNDAY_RULE }
    : { date, citation: PA_LEGAL_HOLIDAYS };
}

/** The Commonwealth's legal holidays of `year`, in date order. */
export function paStateHolidays(year: number): readonly Holiday[] {
  const fixed = (month: number, day: number, name: string): Holiday => ({
    ...keptOnMonday(dateIn(year, month, day)),
    name,
  });
  const moving = (date: IsoDate, name: string): Holiday => ({
    date,
    name,
    citation: PA_LEGAL_HOLIDAYS,
  });
  return [
    fixed(1, 1, "New Year's Day"),
    moving(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Dr. Martin Luther King, Jr. Day'),
    moving(nthWeekdayOfMonth(year, 2, MONDAY, 3), "Presidents' Day"),
    moving(daysBefore(easterSunday(year), 2), 'Good Friday'),
    moving(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'),
    fixed(6, 14, 'Flag Day'),
    fixed(7, 4, 'Independence Day'),
    moving(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    moving(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'),
    moving(novemberElectionDay(year), 'Election Day'),
    fixed(11, 11, "Veterans' Day"),
    moving(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'),
    fixed(12, 25, 'Christmas Day'),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Pennsylvania's holidays of `year` for 1 Pa.C.S. § 1908: the Commonwealth's, then each federal
 * day (from 2021) whose date the Commonwealth's list does not hold. RangeError outside 2017 to 2100.
 */
export function paHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const state = paStateHolidays(year);
  const dates = new Set(state.map((holiday) => holiday.date));
  const federal =
    year >= FIRST_FEDERAL_YEAR
      ? federalHolidays(year).filter((holiday) => !dates.has(holiday.date))
      : [];
  const holidays = [...state, ...federal].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  return { state: STATE, year, holidays };
}
