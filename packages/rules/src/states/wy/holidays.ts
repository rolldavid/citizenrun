// Wyoming's legal holidays for the election code's deadlines (PIPE-rules-api; D-330).
// W.S. 22-2-110(a) moves the first day of a time period that falls on "a Saturday, Sunday or full
// legal holiday" to the preceding day and the last day to the next day that is none of them; the
// legal holidays are those of W.S. 8-4-101(a), with the Sunday rule of 8-4-101(b). A day the governor
// declares under 8-4-101(a)(xi) is not known in advance and is not listed.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'WY';
const STATUTE_PAGE = 'https://wyoleg.gov/statutes/compress/title08.pdf';

/** The first year the list serves: the year before the earliest election year of the rules. */
const FIRST_SERVED_YEAR = 2019;
const LAST_SERVED_YEAR = 2100;
/** The list's days have stood unchanged since before the first served year. */
const LIST_FROM: IsoDate = '2019-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: STATUTE_PAGE, quote, validFrom: LIST_FROM, validTo: null };
}

const NEW_YEAR = cite('W.S. 8-4-101(a)(i)', "(i) New Year's Day, January 1;");
const PRESIDENTS = cite(
  'W.S. 8-4-101(a)(ii)',
  "(ii) Washington's and Lincoln's birthdays, to be observed on the third Monday in February;",
);
const MEMORIAL = cite(
  'W.S. 8-4-101(a)(iii)',
  '(iii) Memorial Day, to be observed on the last Monday in May;',
);
const INDEPENDENCE = cite('W.S. 8-4-101(a)(iv)', '(iv) Independence Day, July 4;');
const LABOR = cite(
  'W.S. 8-4-101(a)(v)',
  '(v) Labor Day, to be observed on the first Monday in September;',
);
const VETERANS = cite('W.S. 8-4-101(a)(vii)', '(vii) Veterans Day, November 11;');
const THANKSGIVING = cite(
  'W.S. 8-4-101(a)(viii)',
  '(viii) Thanksgiving Day, to be observed on the fourth Thursday in November;',
);
const CHRISTMAS = cite('W.S. 8-4-101(a)(ix)', '(ix) Christmas Day, December 25;');
const KING = cite(
  'W.S. 8-4-101(a)(xii)',
  '(xii) Martin Luther King, Jr., Wyoming Equality Day, to be observed on the third Monday in January.',
);
const SUNDAY_RULE = cite(
  'W.S. 8-4-101(b)',
  "(b) If New Year's Day, Independence Day, Christmas Day or Veterans Day fall upon a Sunday, the Monday following is a legal holiday.",
);

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A fixed-date holiday, and the Monday after it when it falls on a Sunday (8-4-101(b)). */
function fixed(year: number, month: number, day: number, name: string, citation: Citation) {
  const date = dateIn(year, month, day);
  const days: Holiday[] = [{ date, name, citation }];
  if (weekdayOf(date) === SUNDAY) {
    days.push({
      date: addDays(date, 1),
      name: `${name} (Monday following)`,
      citation: SUNDAY_RULE,
    });
  }
  return days;
}

/**
 * The legal holidays of W.S. 8-4-101 whose day falls in `year`, in date order. RangeError outside
 * 2019 to 2100.
 */
export function wyHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const holidays: Holiday[] = [
    ...fixed(year, 1, 1, "New Year's Day", NEW_YEAR),
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr., Wyoming Equality Day',
      citation: KING,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: "Washington's and Lincoln's birthdays",
      citation: PRESIDENTS,
    },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: MEMORIAL },
    ...fixed(year, 7, 4, 'Independence Day', INDEPENDENCE),
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    ...fixed(year, 11, 11, 'Veterans Day', VETERANS),
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
    },
    ...fixed(year, 12, 25, 'Christmas Day', CHRISTMAS),
  ];
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
