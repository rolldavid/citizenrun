// Oklahoma's holidays, the calendar every family of the state computes with (D-950). The election
// code moves an event off an "official holiday" (26 O.S. § 1-106) and a day of a candidate filing
// period off "any official state holiday" (26 O.S. § 3-101(C)) without listing them; the list is
// 25 O.S. § 82.1(A), copied here from the Legislature's compilation of Title 25. Saturdays and
// Sundays, which the section also names, are not business days anyway. A holiday other than
// Christmas that falls on a Saturday is the Friday before, on a Sunday the Monday after; when
// Christmas falls on a Saturday the Thursday and Friday before are holidays, on a Sunday the Monday
// and Tuesday after. When Christmas falls on a weekday the section adds "the day before or after
// Christmas" without saying which: the Governor's executive order of each year (§ 82.1(B)) names
// it, so that day is not given here. The section's text is unchanged since Laws 2012, c. 304; the
// calendar is given from 2020, the year before the first contest the state's rules serve (the
// April 2021 municipal election).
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

const STATE = 'OK';

/** The first and last years the calendar is given for. */
export const OK_HOLIDAYS_FIRST_YEAR = 2020;
export const OK_HOLIDAYS_LAST_YEAR = 2100;

/** Title 25 of the Oklahoma Statutes as the Legislature publishes it. */
export const OK_TITLE_25 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os25.pdf';
const SECTION = '25 O.S. § 82.1(A)';
const VALID_FROM: IsoDate = '2020-01-01';

/** § 82.1(A)'s weekend rule for every holiday but Christmas. */
export const OK_WEEKEND_RULE: Citation = cite(
  'and if any of such holidays other than Christmas fall on Saturday, the preceding Friday shall be a holiday in that year and if any of such holidays other than Christmas fall on Sunday, the succeeding Monday shall be a holiday in that year.',
);

function cite(quote: string): Citation {
  return { citation: SECTION, sourceUrl: OK_TITLE_25, quote, validFrom: VALID_FROM, validTo: null };
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  readonly quote: string;
};

/** The holidays other than Christmas, each with the words of § 82.1(A) that name it. */
const RULES: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    dateOf: (y) => dateIn(y, 1, 1),
    quote: "New Year's Day on the 1st day of January",
  },
  {
    name: 'Martin Luther King, Jr.’s Birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote: "Martin Luther King, Jr.'s Birthday on the third Monday in January",
  },
  {
    name: 'Presidents’ Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote: "Presidents' Day on the third Monday in February",
  },
  {
    name: 'Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    quote: 'Memorial Day on the last Monday in May',
  },
  {
    name: 'Independence Day',
    dateOf: (y) => dateIn(y, 7, 4),
    quote: 'Independence Day on the 4th day of July',
  },
  {
    name: 'Labor Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    quote: 'Labor Day on the first Monday in September',
  },
  {
    name: 'Veterans’ Day',
    dateOf: (y) => dateIn(y, 11, 11),
    quote: "Veterans' Day on the 11th day of November",
  },
  {
    name: 'Thanksgiving Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    quote: 'Thanksgiving Day on the fourth Thursday in November',
  },
  {
    name: 'The day after Thanksgiving Day',
    dateOf: (y) => addDays(nthWeekdayOfMonth(y, 11, THURSDAY, 4), 1),
    quote: 'the day after Thanksgiving Day',
  },
];

const CHRISTMAS = 'Christmas on the 25th day of December';
const CHRISTMAS_ON_SATURDAY =
  'the Thursday and Friday before Christmas if Christmas is on a Saturday';
const CHRISTMAS_ON_SUNDAY = 'the Monday and Tuesday after Christmas, if Christmas is on a Sunday';

/** The weekend rule of § 82.1(A) for a holiday other than Christmas. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

/** Christmas and the days § 82.1(A) adds to it when it falls on a weekend. */
function christmas(year: number): Holiday[] {
  const day = dateIn(year, 12, 25);
  const holidays: Holiday[] = [{ date: day, name: 'Christmas', citation: cite(CHRISTMAS) }];
  const weekday = weekdayOf(day);
  if (weekday === SATURDAY) {
    for (const date of [daysBefore(day, 2), daysBefore(day, 1)]) {
      holidays.push({ date, name: 'Christmas', citation: cite(CHRISTMAS_ON_SATURDAY) });
    }
  } else if (weekday === SUNDAY) {
    for (const date of [addDays(day, 1), addDays(day, 2)]) {
      holidays.push({ date, name: 'Christmas', citation: cite(CHRISTMAS_ON_SUNDAY) });
    }
  }
  return holidays;
}

function citationOf(rule: HolidayRule, statutory: IsoDate, date: IsoDate): Citation {
  return date === statutory ? cite(rule.quote) : OK_WEEKEND_RULE;
}

/** Oklahoma's holidays of § 82.1(A) observed in `year`, by date. RangeError outside 2020 to 2100. */
export function okHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < OK_HOLIDAYS_FIRST_YEAR || year > OK_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays: Holiday[] = [year - 1, year, year + 1]
    .flatMap((y) => [
      ...RULES.map((rule) => {
        const statutory = rule.dateOf(y);
        const date = observed(statutory);
        return { date, name: rule.name, citation: citationOf(rule, statutory, date) };
      }),
      ...christmas(y),
    ])
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
