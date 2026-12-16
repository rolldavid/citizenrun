// New Hampshire's legal holidays, the "official state holiday" of the election code's computation
// of time (RSA 652:18, II, D-330), as RSA 288:1 lists them, with the Monday RSA 288:2 observes when
// one falls on a Sunday. "The day on which the biennial election is held" is the state general
// election day of even years (RSA 653:7). "Thanksgiving Day, whenever appointed" is listed on the
// fourth Thursday in November, the day 5 U.S.C. § 6103(a) appoints.
import {
  MONDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'NH';
const CHAPTER_288 = 'https://gc.nh.gov/rsa/html/XXV/288/288-mrg.htm';

/** RSA 288:1, unchanged since 1999, 105:2 and 106:2. */
export const NH_LEGAL_HOLIDAYS: Citation = {
  citation: 'RSA 288:1',
  sourceUrl: CHAPTER_288,
  quote:
    "January 1; the third Monday in January, known as Martin Luther King, Jr. Civil Rights Day; the third Monday in February, known as Washington's Birthday; the last Monday in May, known as Memorial Day or, on a date to coincide with the federal observance if it is held on a different day; July 4, known as Independence Day; the first Monday in September, known as Labor Day; the second Monday in October, known as Columbus Day; the day on which the biennial election is held; November 11, known as Veterans Day; Thanksgiving Day, whenever appointed; and Christmas Day are legal holidays.",
  validFrom: '1999-08-06',
  validTo: null,
};

/** RSA 288:2: a holiday on a Sunday is observed on the following day. */
export const NH_SUNDAY_HOLIDAYS: Citation = {
  citation: 'RSA 288:2',
  sourceUrl: CHAPTER_288,
  quote:
    'When any holiday listed in RSA 288:1 falls on Sunday, the following day shall be observed as a holiday.',
  validFrom: '1999-08-06',
  validTo: null,
};

const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;

const dateIn = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/**
 * New Hampshire's legal holidays of `year` (RSA 288:1), each followed by its observed Monday when
 * it falls on a Sunday (RSA 288:2). RangeError outside 2021 to 2100.
 */
export function nhHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const days: readonly { date: IsoDate; name: string }[] = [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day' },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr. Civil Rights Day',
    },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: 'Washington’s Birthday' },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
    { date: dateIn(year, 7, 4), name: 'Independence Day' },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day' },
    ...(year % 2 === 0 ? [{ date: novemberElectionDay(year), name: 'Biennial election day' }] : []),
    { date: dateIn(year, 11, 11), name: 'Veterans Day' },
    { date: nthWeekdayOfMonth(year, 11, THURSDAY, 4), name: 'Thanksgiving Day' },
    { date: dateIn(year, 12, 25), name: 'Christmas Day' },
  ];
  const holidays: Holiday[] = [];
  for (const { date, name } of days) {
    holidays.push({ date, name, citation: NH_LEGAL_HOLIDAYS });
    if (weekdayOf(date) === 0) {
      holidays.push({
        date: addDays(date, 1),
        name: `${name} (observed)`,
        citation: NH_SUNDAY_HOLIDAYS,
      });
    }
  }
  return { state: STATE, year, holidays };
}
