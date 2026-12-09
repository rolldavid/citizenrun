// South Carolina's legal holidays (S.C. Code § 53-5-10) with the weekend substitution of § 53-5-30,
// the calendar every family of the state computes with (D-950). The election code's "next regular
// business day" is a day that is not a Saturday, a Sunday or a legal holiday (§ 7-11-15(A)).
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'SC';

/** The first and last years the calendar is given for: the year before the earliest fixture. */
export const SC_HOLIDAYS_FIRST_YEAR = 2017;
export const SC_HOLIDAYS_LAST_YEAR = 2100;

const CODE_URL = 'https://www.scstatehouse.gov/code/t53c005.php';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: CODE_URL, quote, validFrom: '2017-01-01', validTo: null };
}

const LISTED = cite(
  'S.C. Code § 53-5-10',
  "The first day of January—New Year's Day, the third Monday of January—Martin Luther King, Jr. Day, the third Monday in February—George Washington's birthday/President's Day, the tenth day of May—Confederate Memorial Day, the last Monday of May—National Memorial Day, the fourth day of July—Independence Day, the first Monday in September—Labor Day, the eleventh day of November—Veterans Day, National Thanksgiving Day and the day after, and the twenty-fourth, twenty-fifth, and twenty-sixth days of December in each year are legal holidays.",
);

/** The weekend rule of § 53-5-30, cited by every holiday it moves. */
const SUBSTITUTED = cite(
  'S.C. Code § 53-5-30',
  'Whenever any of the legal holidays mentioned in Section 53-5-10 shall fall upon Sunday the Monday next following shall be deemed a public holiday and whenever any of the holidays mentioned in such section shall fall upon Saturday the Friday next preceding shall be deemed a public holiday for all of the purposes aforesaid.',
);

type Rule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate;
  /** A fixed day of the month moves off a weekend; a weekday rule never lands on one. */
  readonly fixedDay: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fixed = (month: number, day: number) => (year: number) =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;

/** National Thanksgiving Day: the fourth Thursday in November. */
const thanksgiving = (year: number) => nthWeekdayOfMonth(year, 11, THURSDAY, 4);

const RULES: readonly Rule[] = [
  { name: 'New Year’s Day', date: fixed(1, 1), fixedDay: true },
  {
    name: 'Martin Luther King, Jr. Day',
    date: (year) => nthWeekdayOfMonth(year, 1, MONDAY, 3),
    fixedDay: false,
  },
  {
    name: 'George Washington’s Birthday/President’s Day',
    date: (year) => nthWeekdayOfMonth(year, 2, MONDAY, 3),
    fixedDay: false,
  },
  { name: 'Confederate Memorial Day', date: fixed(5, 10), fixedDay: true },
  {
    name: 'National Memorial Day',
    date: (year) => nthWeekdayOfMonth(year, 5, MONDAY, -1),
    fixedDay: false,
  },
  { name: 'Independence Day', date: fixed(7, 4), fixedDay: true },
  {
    name: 'Labor Day',
    date: (year) => nthWeekdayOfMonth(year, 9, MONDAY, 1),
    fixedDay: false,
  },
  { name: 'Veterans Day', date: fixed(11, 11), fixedDay: true },
  { name: 'National Thanksgiving Day', date: thanksgiving, fixedDay: false },
  {
    name: 'The day after Thanksgiving',
    date: (year) => addDays(thanksgiving(year), 1),
    fixedDay: false,
  },
  { name: 'Christmas Eve', date: fixed(12, 24), fixedDay: true },
  { name: 'Christmas Day', date: fixed(12, 25), fixedDay: true },
  { name: 'The day after Christmas', date: fixed(12, 26), fixedDay: true },
];

/** A fixed day on a Saturday is kept on the Friday before it, on a Sunday on the Monday after. */
function substituted(rule: Rule, year: number): Holiday {
  const date = rule.date(year);
  const weekday = weekdayOf(date);
  if (rule.fixedDay && weekday === SATURDAY) {
    return { date: addDays(date, FRIDAY - SATURDAY), name: rule.name, citation: SUBSTITUTED };
  }
  if (rule.fixedDay && weekday === SUNDAY) {
    return { date: addDays(date, MONDAY - SUNDAY), name: rule.name, citation: SUBSTITUTED };
  }
  return { date, name: rule.name, citation: LISTED };
}

/**
 * South Carolina's legal holidays kept in `year`, by date. A New Year's Day kept on the Friday
 * before it is in the calendar of the year it is kept in.
 */
export function scHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < SC_HOLIDAYS_FIRST_YEAR || year > SC_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays = [year, year + 1]
    .filter((y) => y <= SC_HOLIDAYS_LAST_YEAR)
    .flatMap((y) => RULES.map((rule) => substituted(rule, y)))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
