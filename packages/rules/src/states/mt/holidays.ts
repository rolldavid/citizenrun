// Montana's legal holidays for the election code's deadlines (PIPE-rules-api; D-330).
// MCA 1-1-307 moves an act appointed for a day that "falls upon a holiday or a Saturday" to the next
// business day; the holidays are those of MCA 1-1-216. Sunday, a holiday of 1-1-216 (1)(a), is a
// weekend day for every roll. "State general election day" is the general election of 13-1-104
// (2), held in every even-numbered year.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MT';
const STATUTE_PAGE =
  'https://mca.legmt.gov/bills/mca/title_0010/chapter_0010/part_0020/section_0160/0010-0010-0020-0160.html';

/** The first year the holiday list serves: the year before the earliest election year of the rules. */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;
/** The list's dates have stood unchanged since before the first served year (MCA 2023 and 2025). */
const LIST_FROM: IsoDate = '2021-01-01';

function cite(quote: string): Citation {
  return {
    citation: 'MCA 1-1-216',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom: LIST_FROM,
    validTo: null,
  };
}

const NEW_YEAR = cite("(b) New Year's Day, January 1;");
const KING = cite('(c) Martin Luther King Jr. Day, the third Monday in January;');
const PRESIDENTS = cite("(d) Presidents' Day, the third Monday in February;");
const MEMORIAL = cite('(e) Memorial Day, the last Monday in May;');
const INDEPENDENCE = cite('(f) Independence Day, July 4;');
const LABOR = cite('(g) Labor Day, the first Monday in September;');
const OCTOBER = cite("(h) Indigenous Peoples' Day and Columbus Day, the second Monday in October;");
const VETERANS = cite("(i) Veterans' Day, November 11;");
const THANKSGIVING = cite('(j) Thanksgiving Day, the fourth Thursday in November;');
const CHRISTMAS = cite('(k) Christmas Day, December 25;');
const ELECTION_DAY = cite('(l) state general election day.');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days section 1-1-216 (1)(b) to (1)(l) names in `year`, before its weekend rule. */
function statutoryHolidays(year: number): readonly Holiday[] {
  const days: Holiday[] = [
    { date: dateIn(year, 1, 1), name: "New Year's Day", citation: NEW_YEAR },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King Jr. Day',
      citation: KING,
    },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: "Presidents' Day", citation: PRESIDENTS },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: MEMORIAL },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    {
      date: nthWeekdayOfMonth(year, 10, MONDAY, 2),
      name: "Indigenous Peoples' Day and Columbus Day",
      citation: OCTOBER,
    },
    { date: dateIn(year, 11, 11), name: "Veterans' Day", citation: VETERANS },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', citation: CHRISTMAS },
  ];
  if (year % 2 === 0) {
    days.push({
      date: novemberElectionDay(year),
      name: 'State general election day',
      citation: ELECTION_DAY,
    });
  }
  return days;
}

/**
 * Section 1-1-216 (2): "(a) If any of the holidays in subsections (1)(b) through (1)(l) fall on a
 * Sunday, the Monday following is a holiday. (b) If any of the holidays in subsections (1)(b)
 * through (1)(l) fall on a Saturday, the Friday preceding is a holiday."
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
 * is observed on 31 December of this one). RangeError outside 2021 to 2100.
 */
export function mtHolidays(year: number): HolidayCalendar {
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
