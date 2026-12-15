// Oregon's legal holidays for the election code's deadlines (PIPE-rules-api; D-330). ORS 246.021
// moves an election document due on a Saturday, a Sunday or a holiday to the next business day; the
// holidays are those of ORS 187.010, whose subsection (2) moves a holiday that falls on a Sunday to
// the Monday after and one that falls on a Saturday to the Friday before. Every Sunday, a holiday of
// 187.010 (1)(a), is a weekend day for every roll. A day the Governor appoints under 187.020 is not
// known in advance and is left out (D-330: the earlier date stands). Juneteenth is served from 2022,
// the first June 19 after chapter 201, Oregon Laws 2021 took effect (D-1000 item 3).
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

const STATE = 'OR';
const STATUTE_PAGE = 'https://www.oregonlegislature.gov/bills_laws/ors/ors187.html';

/**
 * The first year the holiday list serves: the year before the earliest date a fixture states (the
 * window of the 2018 primary opened on September 7, 2017), whose roll walk reads it.
 */
const FIRST_SERVED_YEAR = 2016;
const LAST_SERVED_YEAR = 2100;
/** The other days of the list have stood since 1985 c.518, before the first served year. */
const LIST_FROM: IsoDate = '2016-01-01';
/** Chapter 201, Oregon Laws 2021 (House Bill 2168): "Effective date September 25, 2021". */
const JUNETEENTH_FROM: IsoDate = '2021-09-25';
const JUNETEENTH_FIRST_YEAR = 2022;

function cite(quote: string, validFrom: IsoDate = LIST_FROM): Citation {
  return {
    citation: 'ORS 187.010(1)',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom,
    validTo: null,
  };
}

const NEW_YEAR = cite('New Year’s Day on January 1.');
const KING = cite('Martin Luther King, Jr.’s Birthday on the third Monday in January.');
const PRESIDENTS = cite(
  'Presidents Day, for the purpose of commemorating Presidents Washington and Lincoln, on the third Monday in February.',
);
const MEMORIAL = cite('Memorial Day on the last Monday in May.');
/** Added as (1)(f) by chapter 201, Oregon Laws 2021. */
const JUNETEENTH = cite('Juneteenth on June 19.', JUNETEENTH_FROM);
const INDEPENDENCE = cite('Independence Day on July 4.');
const LABOR = cite('Labor Day on the first Monday in September.');
const VETERANS = cite('Veterans Day on November 11.');
const THANKSGIVING = cite('Thanksgiving Day on the fourth Thursday in November.');
const CHRISTMAS = cite('Christmas Day on December 25.');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days section 187.010 (1) names in `year` (Sundays aside), before its subsection (2). */
function statutoryHolidays(year: number): readonly Holiday[] {
  const juneteenth: readonly Holiday[] =
    year >= JUNETEENTH_FIRST_YEAR
      ? [{ date: dateIn(year, 6, 19), name: 'Juneteenth', citation: JUNETEENTH }]
      : [];
  return [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day', citation: NEW_YEAR },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr.’s Birthday',
      citation: KING,
    },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: 'Presidents Day', citation: PRESIDENTS },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: MEMORIAL },
    ...juneteenth,
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    { date: dateIn(year, 11, 11), name: 'Veterans Day', citation: VETERANS },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', citation: CHRISTMAS },
  ];
}

/**
 * Section 187.010 (2): "Each time a holiday, other than Sunday, listed in subsection (1) of this
 * section falls on Sunday, the succeeding Monday shall be a legal holiday. Each time a holiday
 * listed in subsection (1) of this section falls on Saturday, the preceding Friday shall be a legal
 * holiday."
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
 * is observed on 31 December of this one). RangeError outside 2016 to 2100.
 */
export function orHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const next = year < LAST_SERVED_YEAR ? statutoryHolidays(year + 1) : [];
  const holidays: Holiday[] = [...statutoryHolidays(year), ...next]
    .map((holiday) => ({ date: observed(holiday), name: holiday.name, citation: holiday.citation }))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
