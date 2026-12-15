// Alaska's holidays, the calendar every family of the state computes with (D-950). The election
// code moves the declaration of candidacy deadline when June 1 "is a Sunday or holiday" (AS
// 15.25.040(b)), and AS 01.10.080 excludes a last day that "is a holiday", without listing the
// holidays; AS 44.12.010(a) lists the legal holidays, copied here from the Legislature's official
// text. The list's "every Sunday" (a)(13) is a weekend day, which every roll already skips, and its
// days "designated by public proclamation" (a)(14) cannot be known in advance, so neither is listed.
// AS 44.12.020 makes the Monday after a listed holiday that falls on a Sunday a legal holiday too,
// and that Monday is listed. AS 44.12.025 makes the Friday before a Saturday holiday a holiday only
// "for officers and employees of the state", which moves no public deadline, so it is not listed:
// a holiday listed in error would make a rolled deadline look later than it is. Juneteenth Day was
// added by SB 22 (2024), which has no effective-date clause and so took effect 90 days after it
// became law on 27 June 2024 (AS 01.10.070(b)): from 25 September 2024, so from the 2025 holiday.
// The calendar is given from 2021, the year before the first contest the state's rules serve.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'AK';

/** The first and last years the calendar is given for. */
export const AK_HOLIDAYS_FIRST_YEAR = 2021;
export const AK_HOLIDAYS_LAST_YEAR = 2100;

/** AS 44.12.010 to 44.12.090 as the Legislature publishes them. */
export const AK_44_12 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=44.12.010&secEnd=44.12.090';
const VALID_FROM: IsoDate = '2021-01-01';
/** SB 22 (2024) took effect 90 days after it became law on 27 June 2024 (AS 01.10.070(b)). */
export const AK_JUNETEENTH_FROM: IsoDate = '2024-09-25';

function cite(citation: string, quote: string, validFrom: IsoDate = VALID_FROM): Citation {
  return { citation, sourceUrl: AK_44_12, quote, validFrom, validTo: null };
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  readonly citation: Citation;
  /** A day of the month fixed by the statute, which AS 44.12.020 can move off a Sunday. */
  readonly fixedDay: boolean;
};

const SUNDAY_RULE = cite(
  'AS 44.12.020',
  'If a holiday listed in AS 44.12.010, except AS 44.12.010(a)(13), falls on a Sunday, Sunday and the following Monday are both legal holidays.',
);

function rule(
  name: string,
  paragraph: string,
  dateOf: (year: number) => IsoDate,
  quote: string,
  fixedDay: boolean,
  validFrom: IsoDate = VALID_FROM,
): HolidayRule {
  return {
    name,
    dateOf,
    fixedDay,
    citation: cite(`AS 44.12.010(a)(${paragraph})`, quote, validFrom),
  };
}

/** The twelve named legal holidays of AS 44.12.010(a)(1) to (12), each with the words that name it. */
const RULES: readonly HolidayRule[] = [
  rule(
    'New Year’s Day',
    '1',
    (y) => dateIn(y, 1, 1),
    "(1) the first of January, known as New Year's Day;",
    true,
  ),
  rule(
    'Martin Luther King, Jr.’s Birthday',
    '2',
    (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    "(2) the third Monday of January, known as Martin Luther King, Jr.'s Birthday as provided in (b) of this section;",
    false,
  ),
  rule(
    'Presidents’ Day',
    '3',
    (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    "(3) the third Monday in February, known as Presidents' Day;",
    false,
  ),
  rule(
    'Seward’s Day',
    '4',
    (y) => nthWeekdayOfMonth(y, 3, MONDAY, -1),
    "(4) the last Monday of March, known as Seward's Day;",
    false,
  ),
  rule(
    'Memorial Day',
    '5',
    (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    '(5) the last Monday in May, known as Memorial Day;',
    false,
  ),
  rule(
    'Juneteenth Day',
    '6',
    (y) => dateIn(y, 6, 19),
    '(6) the 19th of June, known as Juneteenth Day;',
    true,
    AK_JUNETEENTH_FROM,
  ),
  rule(
    'Independence Day',
    '7',
    (y) => dateIn(y, 7, 4),
    '(7) the fourth of July, known as Independence Day;',
    true,
  ),
  rule(
    'Labor Day',
    '8',
    (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    '(8) the first Monday in September, known as Labor Day;',
    false,
  ),
  rule(
    'Alaska Day',
    '9',
    (y) => dateIn(y, 10, 18),
    '(9) the 18th of October, known as Alaska Day;',
    true,
  ),
  rule(
    'Veterans’ Day',
    '10',
    (y) => dateIn(y, 11, 11),
    "(10) the 11th of November, known as Veterans' Day;",
    true,
  ),
  rule(
    'Thanksgiving Day',
    '11',
    (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    '(11) the fourth Thursday in November, known as Thanksgiving Day;',
    false,
  ),
  rule(
    'Christmas Day',
    '12',
    (y) => dateIn(y, 12, 25),
    '(12) the 25th of December, known as Christmas Day;',
    true,
  ),
];

/** Alaska's legal holidays of AS 44.12.010(a) and 44.12.020 in `year`, by date. RangeError outside 2021 to 2100. */
export function akHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < AK_HOLIDAYS_FIRST_YEAR || year > AK_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const holidays: Holiday[] = [];
  for (const r of RULES) {
    const date = r.dateOf(year);
    if (date < r.citation.validFrom) {
      continue;
    }
    holidays.push({ date, name: r.name, citation: r.citation });
    if (r.fixedDay && weekdayOf(date) === SUNDAY) {
      holidays.push({
        date: addDays(date, 1),
        name: `${r.name} (observed)`,
        citation: SUNDAY_RULE,
      });
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
