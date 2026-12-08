// Idaho's legal holidays for the election code's deadlines (PIPE-rules-api; D-330). Idaho Code
// 73-109 excludes a last day that is a holiday, and 73-110 lets an act appointed for a holiday be
// performed on the next business day; the holidays are those of 73-108. Every Sunday, a holiday of
// 73-108, is a weekend day for every roll. A day the President or the Governor appoints is not
// known in advance and is left out (D-330: the earlier date stands).
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'ID';
const STATUTE_PAGE =
  'https://legislature.idaho.gov/statutesrules/idstat/Title73/T73CH1/SECT73-108/';

/**
 * The first year the holiday list serves: the year before the earliest fixture year (the 2019 city
 * election), whose roll walk reads it.
 */
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** The list's days have stood unchanged since 2002 Idaho Sess. Laws ch. 146, before the first served year. */
const LIST_FROM: IsoDate = '2018-01-01';

function cite(quote: string): Citation {
  return {
    citation: 'Idaho Code § 73-108',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom: LIST_FROM,
    validTo: null,
  };
}

const NEW_YEAR = cite('January 1 (New Year’s Day);');
const KING = cite('Third Monday in January (Martin Luther King, Jr.-Idaho Human Rights Day);');
const WASHINGTON = cite('Third Monday in February (Washington’s Birthday);');
const MEMORIAL = cite('Last Monday in May (Memorial Day);');
const INDEPENDENCE = cite('July 4 (Independence Day);');
const LABOR = cite('First Monday in September (Labor Day);');
const COLUMBUS = cite('Second Monday in October (Columbus Day);');
const VETERANS = cite('November 11 (Veterans Day);');
const THANKSGIVING = cite('Fourth Thursday in November (Thanksgiving Day);');
const CHRISTMAS = cite('December 25 (Christmas);');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days section 73-108 names in `year`, before its weekend rule. */
function statutoryHolidays(year: number): readonly Holiday[] {
  return [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day', citation: NEW_YEAR },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr.-Idaho Human Rights Day',
      citation: KING,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Washington’s Birthday',
      citation: WASHINGTON,
    },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: MEMORIAL },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day', citation: COLUMBUS },
    { date: dateIn(year, 11, 11), name: 'Veterans Day', citation: VETERANS },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas', citation: CHRISTMAS },
  ];
}

/**
 * Section 73-108: "Any legal holiday that falls on Saturday, the preceding Friday shall be a
 * holiday and any legal holiday enumerated herein other than Sunday that falls on Sunday, the
 * following Monday shall be a holiday."
 */
function observed(holiday: Holiday): IsoDate {
  const weekday = weekdayOf(holiday.date);
  if (weekday === SUNDAY) {
    return addDays(holiday.date, 1);
  }
  if (weekday === SATURDAY) {
    return daysBefore(holiday.date, 1);
  }
  return holiday.date;
}

/**
 * Every holiday whose observed day falls in `year` (New Year's Day of the next year on a Saturday
 * is observed on 31 December of this one). RangeError outside 2018 to 2100.
 */
export function idHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays: Holiday[] = [...statutoryHolidays(year), ...statutoryHolidays(year + 1)]
    .map((holiday) => ({ date: observed(holiday), name: holiday.name, citation: holiday.citation }))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
