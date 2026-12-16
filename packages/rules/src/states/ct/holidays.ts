// Connecticut's legal holidays for the computation of time (Conn. Gen. Stat. § 9-2, D-330): when the last day
// of a period the election laws prescribe "is a Saturday, Sunday or holiday", the last day is the
// day following. The legal holidays are those of § 1-4, with its rules for a fixed-date day
// that falls on a Sunday (the Monday next following) or on a Saturday (the Friday immediately
// preceding). The days "appointed or recommended by the Governor of this state or the President of
// the United States as a day of thanksgiving, fasting or religious observance" have no date the
// section fixes and are not listed. Juneteenth Independence Day entered the section by P.A. 22-128,
// effective October 1, 2022, so it is a legal holiday from 2023.
import { MONDAY, SATURDAY, SUNDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'CT';
const CHAPTER_2 = 'https://www.cga.ct.gov/current/pub/chap_002.htm';
const CHAPTER_141 = 'https://www.cga.ct.gov/current/pub/chap_141.htm';

/** The first year served: the year before the earliest fixture contest year the families check. */
const FIRST_YEAR = 2014;
const LAST_YEAR = 2100;
const SERVED_FROM: IsoDate = '2014-01-01';
/** P.A. 22-128, effective October 1, 2022: Juneteenth is a legal holiday from 2023. */
const JUNETEENTH_FROM = 2023;

/** C.G.S. § 1-4: the days it designates, and its Sunday and Saturday rules. */
export const CT_LEGAL_HOLIDAYS: Citation = {
  citation: 'Conn. Gen. Stat. § 1-4',
  sourceUrl: CHAPTER_2,
  quote:
    "In each year the first day of January (known as New Year's Day), the fifteenth day of January of each year prior to 1986, and commencing on the twentieth day of January in 1986, the first Monday occurring on or after January fifteenth (known as Martin Luther King, Jr. Day), the twelfth day of February (known as Lincoln Day), the third Monday in February (known as Washington's Birthday), the last Monday in May (known as Memorial Day or Decoration Day), the nineteenth day of June (known as Juneteenth Independence Day), the fourth day of July (known as Independence Day), the first Monday in September (known as Labor Day), the second Monday in October (known as Columbus Day), the eleventh day of November (known as Veterans' Day) and the twenty-fifth day of December (known as Christmas) and any day appointed or recommended by the Governor of this state or the President of the United States as a day of thanksgiving, fasting or religious observance, shall each be a legal holiday, except that whenever any of such days which are not designated to occur on Monday, occurs upon a Sunday, the Monday next following such day shall be a legal holiday and whenever any of such days occurs upon a Saturday, the Friday immediately preceding such day shall be a legal holiday.",
  validFrom: SERVED_FROM,
  validTo: null,
};

/** C.G.S. § 9-2: the computation of time the election laws' deadlines follow. */
export const CT_COMPUTATION_OF_TIME: Citation = {
  citation: 'Conn. Gen. Stat. § 9-2',
  sourceUrl: CHAPTER_141,
  quote:
    'when a period of time is prescribed for the doing of any act, Saturdays, Sundays and holidays shall be included in computing such period, except that, if the last day of such period is a Saturday, Sunday or holiday, such day shall not be counted, and the last day shall be the day following such Saturday, Sunday or holiday.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A fixed-date day: the Monday after when it is a Sunday, the Friday before when a Saturday. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  return weekday === SATURDAY ? addDays(date, -1) : date;
}

function holiday(date: IsoDate, name: string): Holiday {
  return { date, name, citation: CT_LEGAL_HOLIDAYS };
}

/** The fixed-date days of `year`, before the Sunday and Saturday rules. */
function fixedDays(year: number): readonly [IsoDate, string][] {
  return [
    [dateIn(year, 1, 1), "New Year's Day"],
    [dateIn(year, 2, 12), 'Lincoln Day'],
    ...(year >= JUNETEENTH_FROM
      ? [[dateIn(year, 6, 19), 'Juneteenth Independence Day'] as [IsoDate, string]]
      : []),
    [dateIn(year, 7, 4), 'Independence Day'],
    [dateIn(year, 11, 11), "Veterans' Day"],
    [dateIn(year, 12, 25), 'Christmas'],
  ];
}

/**
 * Connecticut's legal holidays of `year`, in date order: each holiday whose observed day falls in
 * `year` (so New Year's Day of the next year, on a Saturday, is kept on this year's 31 December).
 * RangeError outside 2014 to 2100.
 */
export function ctHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const fixed = [...fixedDays(year), ...fixedDays(year + 1).slice(0, 1)]
    .map(([date, name]) => {
      const day = observed(date);
      return holiday(day, day === date ? name : `${name} (observed)`);
    })
    .filter((h) => h.date.startsWith(String(year)));
  const holidays = [
    ...fixed,
    holiday(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King, Jr. Day'),
    holiday(nthWeekdayOfMonth(year, 2, MONDAY, 3), "Washington's Birthday"),
    holiday(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'),
    holiday(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    holiday(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
