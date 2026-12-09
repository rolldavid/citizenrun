// New Jersey's legal holidays for the computation of time (D-330): a last day for filing that falls
// on a Sunday or a legal holiday moves to the next business day (N.J.S.A. 19:11-1), and the legal
// holidays are those R.S.36:1-1 names, with a named day that falls on a Sunday kept on the Monday
// after (subsection b.). The days the Governor or the President appoints are not computable and are
// not listed. Saturdays are left to the shared calendar's weekend rule. The State's list is given
// alone: no section read adopts the federal list.
import {
  FRIDAY,
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  easterSunday,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'NJ';
/** R.S.36:1-1 as P.L.2020, c.76 amended it, on the Legislature's own host. */
const HOLIDAYS_ACT = 'https://pub.njleg.gov/bills/2020/PL20/76_.HTM';
/** The Division of Elections' copy of Title 19, chapters 10 to 19. */
const TITLE_19_10_19 = 'https://nj.gov/state/dos-statutes-elections-19-10-19.shtml';

/**
 * The first year served: P.L.2020, c.76 ("This act shall take effect immediately", approved
 * September 10, 2020) put Juneteenth Day on the third Friday in June, so the list stands as quoted
 * from 2021, two years before the earliest fixture contest year the families check (2023).
 */
const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;
const SERVED_FROM: IsoDate = '2021-01-01';

/** R.S.36:1-1 a.: the days it names. */
export const NJ_LEGAL_HOLIDAYS: Citation = {
  citation: 'N.J.S.A. 36:1-1(a)',
  sourceUrl: HOLIDAYS_ACT,
  quote:
    "January 1, known as New Year's Day; the third Monday in January, known as Martin Luther King's Birthday; February 12, known as Lincoln's Birthday; the third Monday in February, known as Washington's Birthday; the day designated and known as Good Friday; the last Monday in May, known as Memorial Day; the third Friday in June, Juneteenth Day; July 4, known as Independence Day; the first Monday in September, known as Labor Day; the second Monday in October, known as Columbus Day; November 11, known as Armistice Day or Veterans' Day; the fourth Thursday in November, known as Thanksgiving Day; December 25, known as Christmas Day; any general election day in this State;",
  validFrom: SERVED_FROM,
  validTo: null,
};

/** R.S.36:1-1 b.: a named day that falls on a Sunday is kept on the Monday after. */
export const NJ_SUNDAY_RULE: Citation = {
  citation: 'N.J.S.A. 36:1-1(b)',
  sourceUrl: HOLIDAYS_ACT,
  quote:
    'Whenever any of the days herein enumerated can and shall fall on a Sunday, the Monday next following shall, for any of the purposes herein enumerated be deemed a public holiday,',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** N.J.S.A. 19:11-1: the computation of time the election code's filings follow. */
export const NJ_COMPUTATION_OF_TIME: Citation = {
  citation: 'N.J.S.A. 19:11-1',
  sourceUrl: TITLE_19_10_19,
  quote:
    'Should the day for the filing of any petition, declination, resignation, instrument in writing or other paper or document required to be filed in any office under the provisions of this title, or for the performance of any duty required by this title by any person, candidate or official, fall upon the first day of the week, commonly called Sunday, or any legal holiday, such filing or performance of duty shall be effected upon the next following business day.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Subsection b.: a named day on a Sunday is kept on the Monday after. */
function keptOnMonday(date: IsoDate): { date: IsoDate; citation: Citation } {
  return weekdayOf(date) === SUNDAY
    ? { date: addDays(date, 1), citation: NJ_SUNDAY_RULE }
    : { date, citation: NJ_LEGAL_HOLIDAYS };
}

/**
 * New Jersey's legal holidays of `year` (R.S.36:1-1 a. and b.), in date order. RangeError outside
 * 2021 to 2100.
 */
export function njHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const named = (date: IsoDate, name: string): Holiday => ({ ...keptOnMonday(date), name });
  const holidays = [
    named(dateIn(year, 1, 1), "New Year's Day"),
    named(nthWeekdayOfMonth(year, 1, MONDAY, 3), "Martin Luther King's Birthday"),
    named(dateIn(year, 2, 12), "Lincoln's Birthday"),
    named(nthWeekdayOfMonth(year, 2, MONDAY, 3), "Washington's Birthday"),
    named(daysBefore(easterSunday(year), 2), 'Good Friday'),
    named(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'),
    named(nthWeekdayOfMonth(year, 6, FRIDAY, 3), 'Juneteenth Day'),
    named(dateIn(year, 7, 4), 'Independence Day'),
    named(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    named(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'),
    named(novemberElectionDay(year), 'General election day'),
    named(dateIn(year, 11, 11), "Armistice Day or Veterans' Day"),
    named(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'),
    named(dateIn(year, 12, 25), 'Christmas Day'),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
