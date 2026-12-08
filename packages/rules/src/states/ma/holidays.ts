// Massachusetts's legal holidays for the computation of time (M.G.L. c. 4, § 9, D-330): when the
// last day for an act "falls on Sunday or a legal holiday", the act may be performed on the next
// succeeding business day. The legal holidays are those of M.G.L. c. 4, § 7, clause Eighteenth,
// with its Sunday rule for the fixed-date days. Evacuation Day and Bunker Hill Day are legal
// holidays "with respect to Suffolk county only" and are left out of the state's calendar, so a
// deadline never rolls later than the statewide rule gives. Thanksgiving Day is named without a
// date, which the clause does not fix, and is not listed.
import { MONDAY, SUNDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MA';
const CHAPTER_4_SECTION_7 =
  'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7';
const CHAPTER_4_SECTION_9 =
  'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section9';

/** The first year served: the year before the earliest fixture contest year the families check. */
const FIRST_YEAR = 2014;
const LAST_YEAR = 2100;
const SERVED_FROM: IsoDate = '2014-01-01';
/**
 * June nineteenth entered clause Eighteenth by the supplemental budget approved on 24 July 2020,
 * after that year's June 19, so it is a legal holiday from 2021.
 */
const JUNETEENTH_FROM = 2021;

/** Clause Eighteenth: the days it names for the whole Commonwealth. */
export const MA_LEGAL_HOLIDAYS: Citation = {
  citation: 'M.G.L. c. 4, § 7, cl. Eighteenth',
  sourceUrl: CHAPTER_4_SECTION_7,
  quote:
    "\"Legal holiday'' shall include January first, June nineteenth, July fourth, November eleventh, and Christmas Day, or the day following when any of said days occurs on Sunday, and the third Monday in January, the third Monday in February, the third Monday in April, the last Monday in May, the first Monday in September, the second Monday in October, and Thanksgiving Day.",
  validFrom: SERVED_FROM,
  validTo: null,
};

/** M.G.L. c. 4, § 9: the computation of time the election code's deadlines follow. */
export const MA_COMPUTATION_OF_TIME: Citation = {
  citation: 'M.G.L. c. 4, § 9',
  sourceUrl: CHAPTER_4_SECTION_9,
  quote:
    'Except as otherwise provided, when the day or the last day for the performance of any act, including the making of any payment or tender of payment, authorized or required by statute or by contract, falls on Sunday or a legal holiday, the act may, unless it is specifically authorized or required to be performed on Sunday or on a legal holiday, be performed on the next succeeding business day.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A fixed-date day, or the day following when it occurs on Sunday. */
function fixed(year: number, month: number, day: number, name: string): Holiday {
  const date = dateIn(year, month, day);
  return {
    date: weekdayOf(date) === SUNDAY ? addDays(date, 1) : date,
    name,
    citation: MA_LEGAL_HOLIDAYS,
  };
}

function moving(date: IsoDate, name: string): Holiday {
  return { date, name, citation: MA_LEGAL_HOLIDAYS };
}

/**
 * Massachusetts's statewide legal holidays of `year`, in date order. RangeError outside 2014 to
 * 2100.
 */
export function maHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const holidays = [
    fixed(year, 1, 1, "New Year's Day"),
    moving(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King, Jr. Day'),
    moving(nthWeekdayOfMonth(year, 2, MONDAY, 3), "Washington's Birthday"),
    moving(nthWeekdayOfMonth(year, 4, MONDAY, 3), "Patriots' Day"),
    moving(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'),
    ...(year >= JUNETEENTH_FROM ? [fixed(year, 6, 19, 'Juneteenth Independence Day')] : []),
    fixed(year, 7, 4, 'Independence Day'),
    moving(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    moving(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'),
    fixed(year, 11, 11, 'Veterans Day'),
    fixed(year, 12, 25, 'Christmas Day'),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
