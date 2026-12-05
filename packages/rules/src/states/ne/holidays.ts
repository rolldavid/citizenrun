// Nebraska's legal holidays for the Election Act's deadlines (PIPE-rules-api, P6 item 2; D-330).
// Neb. Rev. Stat. 32-206(3) moves a filing due on "a Saturday, Sunday, or legal holiday" to the next
// business day without naming a list; the days the filing officers' offices close are the holidays
// of section 25-2221, which section 84-1001(3) makes the paid holidays of every state office. The
// days a law or the Governor declares on their own are not computable and are not listed.
import {
  FRIDAY,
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

const STATE = 'NE';
const STATUTE_PAGE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=25-2221';

/** The first year the holiday list serves: the earliest election year of the state's rules. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/**
 * Juneteenth joined the list by Laws 2022, LB29, § 1, approved on 18 April 2022 with an emergency
 * clause; every other day quoted stands in the text that act amended.
 */
const JUNETEENTH_FROM: IsoDate = '2022-04-18';
const LIST_FROM: IsoDate = '2022-01-01';

function cite(quote: string, validFrom: IsoDate = LIST_FROM): Citation {
  return {
    citation: 'Neb. Rev. Stat. 25-2221',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom,
    validTo: null,
  };
}

const NEW_YEAR = cite("New Year's Day, January 1;");
const KING = cite('Birthday of Martin Luther King, Jr., the third Monday in January;');
const PRESIDENTS = cite("President's Day, the third Monday in February;");
const ARBOR = cite('Arbor Day, the last Friday in April;');
const MEMORIAL = cite('Memorial Day, the last Monday in May;');
const JUNETEENTH = cite('Juneteenth National Independence Day, June 19;', JUNETEENTH_FROM);
const INDEPENDENCE = cite('Independence Day, July 4;');
const LABOR = cite('Labor Day, the first Monday in September;');
const COLUMBUS = cite("Indigenous Peoples' Day and Columbus Day, the second Monday in October;");
const VETERANS = cite('Veterans Day, November 11;');
const THANKSGIVING = cite('Thanksgiving Day, the fourth Thursday in November;');
const DAY_AFTER = cite('the day after Thanksgiving;');
const CHRISTMAS = cite('Christmas Day, December 25;');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days section 25-2221 names in `year`, before its weekend rule. */
function statutoryHolidays(year: number): readonly Holiday[] {
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  return [
    { date: dateIn(year, 1, 1), name: "New Year's Day", citation: NEW_YEAR },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Birthday of Martin Luther King, Jr.',
      citation: KING,
    },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: "President's Day", citation: PRESIDENTS },
    { date: nthWeekdayOfMonth(year, 4, FRIDAY, -1), name: 'Arbor Day', citation: ARBOR },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: MEMORIAL },
    {
      date: dateIn(year, 6, 19),
      name: 'Juneteenth National Independence Day',
      citation: JUNETEENTH,
    },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    {
      date: nthWeekdayOfMonth(year, 10, MONDAY, 2),
      name: "Indigenous Peoples' Day and Columbus Day",
      citation: COLUMBUS,
    },
    { date: dateIn(year, 11, 11), name: 'Veterans Day', citation: VETERANS },
    { date: thanksgiving, name: 'Thanksgiving Day', citation: THANKSGIVING },
    { date: addDays(thanksgiving, 1), name: 'The day after Thanksgiving', citation: DAY_AFTER },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', citation: CHRISTMAS },
  ];
}

/**
 * Section 25-2221: "If any such holiday falls on Sunday, the following Monday shall be a holiday. If
 * any such holiday falls on Saturday, the preceding Friday shall be a holiday."
 */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  return date;
}

/**
 * Every holiday whose observed day falls in `year` (New Year's Day of the next year on a Saturday is
 * observed on 31 December of this one). A roll near New Year reads the calendar of the year before
 * the served years, so 2021 is served too, without Juneteenth, which the list gained only from
 * 18 April 2022. RangeError outside 2021 to 2100.
 */
export function neHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR - 1 || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays = [...statutoryHolidays(year), ...statutoryHolidays(year + 1)]
    .map((holiday) => ({ ...holiday, date: observed(holiday.date) }))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .filter((holiday) => holiday.citation !== JUNETEENTH || holiday.date >= JUNETEENTH_FROM)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
