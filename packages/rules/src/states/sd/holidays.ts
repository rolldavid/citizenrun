// South Dakota's legal holidays for the election code's deadlines (PIPE-rules-api; D-330).
// SDCL 12-1-17 moves a filing period's last day off "a Saturday, a Sunday, or a legal holiday"; the
// legal holidays are those of SDCL 1-5-1. The days the President or the Governor appoints are not
// computable and are not listed; Sunday, also a holiday of 1-5-1, is a weekend day for every roll.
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

const STATE = 'SD';
const STATUTE_PAGE = 'https://sdlegislature.gov/api/Statutes/1-5-1.html';

/** The first year the holiday list serves: the year before the earliest election year of the rules. */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

/**
 * Juneteenth joined the list by SL 2022, ch 1, § 1, an act with no date of its own, which takes
 * effect on the first day of July after its passage (SDCL 2-14-16).
 */
const JUNETEENTH_FROM: IsoDate = '2022-07-01';
const LIST_FROM: IsoDate = '2021-01-01';

function cite(quote: string, validFrom: IsoDate = LIST_FROM): Citation {
  return {
    citation: 'SDCL 1-5-1',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom,
    validTo: null,
  };
}

const NEW_YEAR = cite("the first day of January, commonly known as New Year's Day;");
const KING = cite('the third Monday in January, commonly known as Martin Luther King, Jr. Day;');
const PRESIDENTS = cite(
  'the third Monday in February, the anniversary of the birthdays of Lincoln and Washington;',
);
const MEMORIAL = cite('the last Monday of May, commonly known as Memorial Day;');
const JUNETEENTH = cite(
  'the nineteenth day of June, commonly known as Juneteenth;',
  JUNETEENTH_FROM,
);
const INDEPENDENCE = cite('the fourth day of July, commonly known as Independence Day;');
const LABOR = cite('the first Monday in September, commonly known as Labor Day;');
const NATIVE_AMERICANS = cite(
  "the second Monday in October, commonly known as Native Americans' Day;",
);
const VETERANS = cite("the eleventh day of November, known as Veterans' Day;");
const THANKSGIVING = cite('the fourth Thursday in November, commonly known as Thanksgiving Day;');
const CHRISTMAS = cite('the twenty-fifth day of December, commonly known as Christmas Day;');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type Named = Holiday & { readonly moves: boolean };

/** The days section 1-5-1 names in `year`, before its weekend rule; `moves` marks the dated ones. */
function statutoryHolidays(year: number): readonly Named[] {
  return [
    { date: dateIn(year, 1, 1), name: "New Year's Day", citation: NEW_YEAR, moves: true },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr. Day',
      citation: KING,
      moves: false,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'The anniversary of the birthdays of Lincoln and Washington',
      citation: PRESIDENTS,
      moves: false,
    },
    {
      date: nthWeekdayOfMonth(year, 5, MONDAY, -1),
      name: 'Memorial Day',
      citation: MEMORIAL,
      moves: false,
    },
    { date: dateIn(year, 6, 19), name: 'Juneteenth', citation: JUNETEENTH, moves: true },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE, moves: true },
    {
      date: nthWeekdayOfMonth(year, 9, MONDAY, 1),
      name: 'Labor Day',
      citation: LABOR,
      moves: false,
    },
    {
      date: nthWeekdayOfMonth(year, 10, MONDAY, 2),
      name: "Native Americans' Day",
      citation: NATIVE_AMERICANS,
      moves: false,
    },
    { date: dateIn(year, 11, 11), name: "Veterans' Day", citation: VETERANS, moves: true },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
      moves: false,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', citation: CHRISTMAS, moves: true },
  ];
}

/**
 * Section 1-5-1: "If the first day of January, the nineteenth day of June, the fourth day of July,
 * the eleventh day of November, or the twenty-fifth day of December falls upon a Sunday, the Monday
 * following is a legal holiday and shall be so observed; and if any such day falls upon a Saturday,
 * the preceding Friday is a legal holiday and shall be so observed."
 */
function observed(holiday: Named): IsoDate {
  if (!holiday.moves) {
    return holiday.date;
  }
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
 * Every holiday whose observed day falls in `year` and in force on that day (New Year's Day of the
 * next year on a Saturday is observed on 31 December of this one). RangeError outside 2021 to 2100.
 */
export function sdHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays: Holiday[] = [...statutoryHolidays(year), ...statutoryHolidays(year + 1)]
    .map((holiday) => ({
      date: observed(holiday),
      name: holiday.name,
      citation: holiday.citation,
    }))
    .filter(
      (holiday) => holiday.date.startsWith(prefix) && holiday.date >= holiday.citation.validFrom,
    )
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
