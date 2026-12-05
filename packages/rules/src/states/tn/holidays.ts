// Tennessee's legal holidays (Tenn. Code Ann. § 15-1-101), the calendar every family of the state
// computes with (D-950). Each date and the weekend substitution are copied from the list a Davidson
// County office publishes under that section, because the code's own host refuses automated reading.
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  easterSunday,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'TN';

/** The first and last years the calendar is given for. */
export const TN_HOLIDAYS_FIRST_YEAR = 2021;
export const TN_HOLIDAYS_LAST_YEAR = 2100;

const LIST_URL = 'https://chanceryclerkandmaster.nashville.gov/contact-us/holiday-schedule/';
const LIST_CITATION = 'Tenn. Code Ann. § 15-1-101';
const COLUMBUS_CITATION = 'Tenn. Code Ann. §§ 15-1-101, 4-4-105(a)(3)';

function listed(quote: string, citation = LIST_CITATION): Citation {
  return { citation, sourceUrl: LIST_URL, quote, validFrom: '2021-01-01', validTo: null };
}

/** The weekend rule of the list, cited by every holiday it moves. */
const SUBSTITUTED = listed(
  'When any of these days falls on Sunday, the following Monday shall be substituted. When any of these days falls on Saturday, the preceding Friday shall be substituted.',
);

type Rule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate;
  readonly citation: Citation;
  /** A fixed day of the month moves off a weekend; a weekday rule never lands on one. */
  readonly fixedDay: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fixed = (month: number, day: number) => (year: number) =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;

const RULES: readonly Rule[] = [
  {
    name: 'New Year’s Day',
    date: fixed(1, 1),
    citation: listed('January 1 – New Year’s Day'),
    fixedDay: true,
  },
  {
    name: 'Martin Luther King Jr. Day',
    date: (year) => nthWeekdayOfMonth(year, 1, MONDAY, 3),
    citation: listed('Third Monday in January – Martin Luther King Jr. Day'),
    fixedDay: false,
  },
  {
    name: 'Presidents’ Day',
    date: (year) => nthWeekdayOfMonth(year, 2, MONDAY, 3),
    citation: listed('Third Monday in February – Presidents’ Day'),
    fixedDay: false,
  },
  {
    name: 'Good Friday',
    date: (year) => addDays(easterSunday(year), -2),
    citation: listed('Good Friday'),
    fixedDay: false,
  },
  {
    name: 'Memorial Day',
    date: (year) => nthWeekdayOfMonth(year, 5, MONDAY, -1),
    citation: listed('Last Monday in May – Memorial Day'),
    fixedDay: false,
  },
  {
    name: 'Juneteenth',
    date: fixed(6, 19),
    citation: listed('June 19 – Juneteenth'),
    fixedDay: true,
  },
  {
    name: 'Independence Day',
    date: fixed(7, 4),
    citation: listed('July 4 – Independence Day'),
    fixedDay: true,
  },
  {
    name: 'Labor Day',
    date: (year) => nthWeekdayOfMonth(year, 9, MONDAY, 1),
    citation: listed('First Monday in September – Labor Day'),
    fixedDay: false,
  },
  {
    name: 'Veterans’ Day',
    date: fixed(11, 11),
    citation: listed('November 11 – Veterans’ Day'),
    fixedDay: true,
  },
  {
    name: 'Thanksgiving Day',
    date: (year) => nthWeekdayOfMonth(year, 11, THURSDAY, 4),
    citation: listed('Fourth Thursday in November – Thanksgiving Day'),
    fixedDay: false,
  },
  {
    // The Governor has substituted the Friday after Thanksgiving for Columbus Day.
    name: 'Columbus Day (observed)',
    date: (year) => addDays(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 1),
    citation: listed(
      'Pursuant to T.C.A 4-4-105(a)(3), the Governor has designated that the Columbus Day holiday shall be substituted for the Friday after Thanksgiving.',
      COLUMBUS_CITATION,
    ),
    fixedDay: false,
  },
  {
    name: 'Christmas Day',
    date: fixed(12, 25),
    citation: listed('December 25 – Christmas Day'),
    fixedDay: true,
  },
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
  return { date, name: rule.name, citation: rule.citation };
}

/**
 * Tennessee's legal holidays observed in `year`, by date. A New Year's Day kept on the Friday before
 * it is in the calendar of the year it is kept in.
 */
export function tnHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < TN_HOLIDAYS_FIRST_YEAR || year > TN_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays = [year, year + 1]
    .filter((y) => y <= TN_HOLIDAYS_LAST_YEAR)
    .flatMap((y) => RULES.map((rule) => substituted(rule, y)))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
