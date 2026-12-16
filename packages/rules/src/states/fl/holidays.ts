// Florida's holidays, the calendar every family of the state computes with (D-950). The Election
// Code has no computation-of-time section of its own; where it moves or counts a day it names the
// "legal holiday" (Fla. Stat. 97.055(2), 106.07(2)(a)), and the legal holidays are those of
// s. 683.01(1), with s. 683.01(2)'s Monday after one that falls on a Sunday. Every Sunday
// (s. 683.01(1)(a)) is left to the weekend rule. Shrove Tuesday (s. 683.01(1)(v)) is a holiday
// only in the counties where carnival associations are organized, which no rule can know, so it
// is not listed. Tuskegee Airmen Commemoration Day is listed from 2025, its first fourth Thursday
// in March after ch. 2024-83 took effect on July 1, 2024. The calendar is given from 2019, the year
// before the first contest the state's rules serve.
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  easterSunday,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'FL';

/** The first and last years the calendar is given for. */
export const FL_HOLIDAYS_FIRST_YEAR = 2019;
export const FL_HOLIDAYS_LAST_YEAR = 2100;

/** Section 683.01 of the Florida Statutes, the legal holidays, as the Legislature publishes it. */
export const FL_SECTION_683_01 =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0600-0699/0683/Sections/0683.01.html';
const VALID_FROM: IsoDate = '2019-01-01';
/** Ch. 2024-83, Laws of Florida: "This act shall take effect July 1, 2024." */
export const FL_TUSKEGEE_FROM: IsoDate = '2024-07-01';
const TUSKEGEE_FIRST_YEAR = 2025;

function cite(citation: string, quote: string, validFrom: IsoDate = VALID_FROM): Citation {
  return { citation, sourceUrl: FL_SECTION_683_01, quote, validFrom, validTo: null };
}

/** s. 683.01(2): a legal holiday on a Sunday makes the Monday after a public holiday. */
export const FL_SUNDAY_RULE: Citation = cite(
  's. 683.01(2), F.S.',
  '(2) Whenever any legal holiday shall fall upon a Sunday, the Monday next following shall be deemed a public holiday for all and any of the purposes aforesaid.',
);

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  /** The holiday's date in a year, or null in a year the law does not give it. */
  readonly dateOf: (year: number) => IsoDate | null;
  readonly citation: Citation;
};

function rule(
  name: string,
  paragraph: string,
  quote: string,
  dateOf: (year: number) => IsoDate | null,
  validFrom: IsoDate = VALID_FROM,
): HolidayRule {
  return { name, dateOf, citation: cite(`s. 683.01(1)(${paragraph}), F.S.`, quote, validFrom) };
}

/** The holidays of s. 683.01(1)(b) to (u), each with the words that name it. */
const RULES: readonly HolidayRule[] = [
  rule('New Year’s Day', 'b', '(b) New Year’s Day, January 1.', (y) => dateIn(y, 1, 1)),
  rule(
    'Birthday of Martin Luther King, Jr.',
    'c',
    '(c) Birthday of Martin Luther King, Jr., January 15.',
    (y) => dateIn(y, 1, 15),
  ),
  rule('Birthday of Robert E. Lee', 'd', '(d) Birthday of Robert E. Lee, January 19.', (y) =>
    dateIn(y, 1, 19),
  ),
  rule('Lincoln’s Birthday', 'e', '(e) Lincoln’s Birthday, February 12.', (y) => dateIn(y, 2, 12)),
  rule('Susan B. Anthony’s Birthday', 'f', '(f) Susan B. Anthony’s Birthday, February 15.', (y) =>
    dateIn(y, 2, 15),
  ),
  rule(
    'Washington’s Birthday',
    'g',
    '(g) Washington’s Birthday, the third Monday in February.',
    (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
  ),
  rule(
    'Tuskegee Airmen Commemoration Day',
    'h',
    '(h) Tuskegee Airmen Commemoration Day, the fourth Thursday in March.',
    (y) => (y >= TUSKEGEE_FIRST_YEAR ? nthWeekdayOfMonth(y, 3, THURSDAY, 4) : null),
    FL_TUSKEGEE_FROM,
  ),
  rule('Good Friday', 'i', '(i) Good Friday.', (y) => addDays(easterSunday(y), -2)),
  rule('Pascua Florida Day', 'j', '(j) Pascua Florida Day, April 2.', (y) => dateIn(y, 4, 2)),
  rule('Confederate Memorial Day', 'k', '(k) Confederate Memorial Day, April 26.', (y) =>
    dateIn(y, 4, 26),
  ),
  rule('Memorial Day', 'l', '(l) Memorial Day, the last Monday in May.', (y) =>
    nthWeekdayOfMonth(y, 5, MONDAY, -1),
  ),
  rule('Birthday of Jefferson Davis', 'm', '(m) Birthday of Jefferson Davis, June 3.', (y) =>
    dateIn(y, 6, 3),
  ),
  rule('Flag Day', 'n', '(n) Flag Day, June 14.', (y) => dateIn(y, 6, 14)),
  rule('Independence Day', 'o', '(o) Independence Day, July 4.', (y) => dateIn(y, 7, 4)),
  rule('Labor Day', 'p', '(p) Labor Day, the first Monday in September.', (y) =>
    nthWeekdayOfMonth(y, 9, MONDAY, 1),
  ),
  rule(
    'Columbus Day and Farmers’ Day',
    'q',
    '(q) Columbus Day and Farmers’ Day, the second Monday in October.',
    (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
  ),
  rule('Veterans’ Day', 'r', '(r) Veterans’ Day, November 11.', (y) => dateIn(y, 11, 11)),
  // The general election is held in even-numbered years (s. 100.031).
  rule('General Election Day', 's', '(s) General Election Day.', (y) =>
    y % 2 === 0 ? novemberElectionDay(y) : null,
  ),
  rule('Thanksgiving Day', 't', '(t) Thanksgiving Day, the fourth Thursday in November.', (y) =>
    nthWeekdayOfMonth(y, 11, THURSDAY, 4),
  ),
  rule('Christmas Day', 'u', '(u) Christmas Day, December 25.', (y) => dateIn(y, 12, 25)),
];

/** A year's holidays, each Sunday holiday with the Monday after it (s. 683.01(2)). */
function holidaysOf(year: number): Holiday[] {
  const out: Holiday[] = [];
  for (const { name, dateOf, citation } of RULES) {
    const date = dateOf(year);
    if (date === null) {
      continue;
    }
    out.push({ date, name, citation });
    if (weekdayOf(date) === SUNDAY) {
      out.push({ date: addDays(date, 1), name, citation: FL_SUNDAY_RULE });
    }
  }
  return out;
}

/** Florida's legal holidays of s. 683.01 in `year`, by date. RangeError outside 2019 to 2100. */
export function flHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FL_HOLIDAYS_FIRST_YEAR || year > FL_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  // A Sunday holiday's Monday stays in its year: no holiday of the list falls on December 31.
  const holidays = holidaysOf(year).sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.name < b.name ? -1 : 1,
  );
  return { state: STATE, year, holidays };
}
