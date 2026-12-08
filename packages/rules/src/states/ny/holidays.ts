// New York's public holidays for the computation of time (D-330): a last day for filing that falls
// on a Saturday, a Sunday or a legal holiday moves to the next business day (Election Law
// § 1-106(1)), and the holidays are those General Construction Law § 24 names. The days the
// President or the Governor appoints are not computable and are not listed. The State's list is
// given alone: no section read adopts the federal list.
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'NY';
const GENERAL_CONSTRUCTION_LAW = 'https://www.nysenate.gov/legislation/laws/GCN/24';
const ELECTION_LAW_1_106 = 'https://www.nysenate.gov/legislation/laws/ELN/1-106';

/**
 * The first year served: the year before the earliest fixture contest year the families check
 * (2021). The section stood in 2020 as chapter 347 of the laws of 1984 amended it.
 */
const FIRST_YEAR = 2020;
const LAST_YEAR = 2100;
const SERVED_FROM: IsoDate = '2020-01-01';
/**
 * The nineteenth day of June entered the section by chapter 249 of the laws of 2020 (Senate bill
 * 8598, "This act shall take effect immediately"), signed after that year's June 19, so it is a
 * public holiday from 2021.
 */
const JUNETEENTH_FROM = 2021;

/** General Construction Law § 24: the days it names. */
export const NY_PUBLIC_HOLIDAYS: Citation = {
  citation: 'N.Y. General Construction Law § 24',
  sourceUrl: GENERAL_CONSTRUCTION_LAW,
  quote:
    "The term public holiday includes the following days in each year: the first day of January, known as New Year's day; the third Monday of January, known as Dr. Martin Luther King, Jr. day; the twelfth day of February, known as Lincoln's birthday; the third Monday in February, known as Washington's birthday; the last Monday in May, known as Memorial day; the second Sunday in June, known as Flag day; the nineteenth day of June, known as Juneteenth; the fourth day of July, known as Independence day; the first Monday in September, known as Labor day; the second Monday in October, known as Columbus day; the eleventh day of November, known as Veterans' day; the fourth Thursday in November, known as Thanksgiving day; and the twenty-fifth day of December, known as Christmas day,",
  validFrom: SERVED_FROM,
  validTo: null,
};

/** The same section's Sunday rule: a named day other than Flag day that is a Sunday moves to Monday. */
export const NY_SUNDAY_RULE: Citation = {
  citation: 'N.Y. General Construction Law § 24',
  sourceUrl: GENERAL_CONSTRUCTION_LAW,
  quote: 'and if any of such days except Flag day is Sunday, the next day thereafter;',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** The same section: each general election day. */
export const NY_ELECTION_DAY: Citation = {
  citation: 'N.Y. General Construction Law § 24',
  sourceUrl: GENERAL_CONSTRUCTION_LAW,
  quote: 'each general election day',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** Election Law § 1-106(1): the computation of time the filing periods follow. */
export const NY_COMPUTATION_OF_TIME: Citation = {
  citation: 'N.Y. Election Law § 1-106(1)',
  sourceUrl: ELECTION_LAW_1_106,
  quote:
    'If the last day for filing shall fall on a Saturday, Sunday or legal holiday, the next business day shall become the last day for filing.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** The Sunday rule, for the fixed-date days. */
function keptOnMonday(date: IsoDate): { date: IsoDate; citation: Citation } {
  return weekdayOf(date) === SUNDAY
    ? { date: addDays(date, 1), citation: NY_SUNDAY_RULE }
    : { date, citation: NY_PUBLIC_HOLIDAYS };
}

/**
 * New York's public holidays of `year` (General Construction Law § 24), in date order.
 * RangeError outside 2020 to 2100.
 */
export function nyHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no public holidays for ${String(year)}`);
  }
  const fixed = (month: number, day: number, name: string): Holiday => ({
    ...keptOnMonday(dateIn(year, month, day)),
    name,
  });
  const moving = (date: IsoDate, name: string, citation = NY_PUBLIC_HOLIDAYS): Holiday => ({
    date,
    name,
    citation,
  });
  const holidays = [
    fixed(1, 1, "New Year's day"),
    moving(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Dr. Martin Luther King, Jr. day'),
    fixed(2, 12, "Lincoln's birthday"),
    moving(nthWeekdayOfMonth(year, 2, MONDAY, 3), "Washington's birthday"),
    moving(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial day'),
    // Flag day is a Sunday and is not moved.
    moving(nthWeekdayOfMonth(year, 6, SUNDAY, 2), 'Flag day'),
    ...(year >= JUNETEENTH_FROM ? [fixed(6, 19, 'Juneteenth')] : []),
    fixed(7, 4, 'Independence day'),
    moving(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor day'),
    moving(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus day'),
    moving(novemberElectionDay(year), 'General election day', NY_ELECTION_DAY),
    fixed(11, 11, "Veterans' day"),
    moving(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving day'),
    fixed(12, 25, 'Christmas day'),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
