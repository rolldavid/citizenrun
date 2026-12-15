// Kansas's holidays, the calendar every family of the state computes with (D-950). The election
// code moves a filing deadline that falls on "Saturday, Sunday or a holiday" to the next day that
// is none of them (K.S.A. 25-205(a)(1), (h) and (i); K.S.A. 25-305(a)) without listing the
// holidays; K.S.A. 35-107(b) makes every reference in the state's laws to legal holidays a
// reference to the days of K.S.A. 35-107(a), copied here from the Revisor of Statutes. The section
// gives each holiday its own date and moves none of them off a weekend, so a holiday on a Saturday
// or a Sunday is not moved here either. Its list is in force from 1 January 2006; the calendar is
// given from 2019, the year before the first contest the state's rules serve.
import { MONDAY, THURSDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'KS';

/** The first and last years the calendar is given for. */
export const KS_HOLIDAYS_FIRST_YEAR = 2019;
export const KS_HOLIDAYS_LAST_YEAR = 2100;

/** K.S.A. 35-107 as the Revisor of Statutes publishes it. */
export const KS_35_107 = 'https://www.ksrevisor.gov/statutes/chapters/ch35/035_001_0007.html';
const SECTION = 'K.S.A. 35-107(a)';
const VALID_FROM: IsoDate = '2019-01-01';

function cite(quote: string): Citation {
  return { citation: SECTION, sourceUrl: KS_35_107, quote, validFrom: VALID_FROM, validTo: null };
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  readonly quote: string;
};

/** The ten legal public holidays of § 35-107(a), each with the words that name it. */
const RULES: readonly HolidayRule[] = [
  { name: 'New Year’s Day', dateOf: (y) => dateIn(y, 1, 1), quote: "New Year's Day, January 1;" },
  {
    name: 'Martin Luther King, Jr. Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote: 'Martin Luther King, Jr. Day, the third Monday in January;',
  },
  {
    name: 'President’s Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote: "President's Day, the third Monday in February;",
  },
  {
    name: 'Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    quote: 'Memorial Day, the last Monday in May;',
  },
  { name: 'Independence Day', dateOf: (y) => dateIn(y, 7, 4), quote: 'Independence Day, July 4;' },
  {
    name: 'Labor Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    quote: 'Labor Day, the first Monday in September;',
  },
  {
    name: 'Columbus Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
    quote: 'Columbus Day, the second Monday in October;',
  },
  {
    name: 'Veterans’ Day',
    dateOf: (y) => dateIn(y, 11, 11),
    quote: "Veterans' Day, the eleventh day in November;",
  },
  {
    name: 'Thanksgiving Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    quote: 'Thanksgiving Day, the fourth Thursday in November;',
  },
  { name: 'Christmas Day', dateOf: (y) => dateIn(y, 12, 25), quote: 'Christmas Day, December 25.' },
];

/** Kansas's legal public holidays of § 35-107(a) in `year`, by date. RangeError outside 2019 to 2100. */
export function ksHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < KS_HOLIDAYS_FIRST_YEAR || year > KS_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const holidays: Holiday[] = RULES.map((rule) => ({
    date: rule.dateOf(year),
    name: rule.name,
    citation: cite(rule.quote),
  })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
