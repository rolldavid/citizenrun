// Iowa's holidays for the election code's deadlines (PIPE-rules-api; D-330). The Code's rule for
// computing time (Iowa Code 4.1(34)) names the days on which a last day for a filing does not fall:
// a Saturday, a Sunday, and these ten days, with the Monday after one that falls on a Sunday. The
// list is those ten days, each on the day it is kept. The same ten days are the legal public
// holidays of Iowa Code 1C.1. The days a governor or a president appoints for fasting or
// thanksgiving are named by proclamation, not by date, so no list can hold them.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'IA';

/** The first year the list serves: early enough for every family's earliest fixture year and the year before it. */
const FIRST_SERVED_YEAR = 2016;
const LAST_SERVED_YEAR = 2100;

const SECTION_4_1: Citation = {
  citation: 'Iowa Code 4.1(34)',
  sourceUrl: 'https://www.legis.iowa.gov/docs/code/4.1.pdf',
  quote:
    'falls on a Saturday, a Sunday, a day on which the office of the clerk of the district court is closed in whole or in part pursuant to the authority of the supreme court, the first day of January, the third Monday in January, the twelfth day of February, the third Monday in February, the last Monday in May, the fourth day of July, the first Monday in September, the eleventh day of November, the fourth Thursday in November, the twenty-fifth day of December, and the following Monday when any of the foregoing named legal holidays fall on a Sunday,',
  validFrom: '2012-07-01',
  validTo: null,
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A named day that falls on a Sunday is kept on the following Monday (Iowa Code 4.1(34)). */
function kept(date: IsoDate): IsoDate {
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

/** The ten days of Iowa Code 4.1(34) in `year`, in the section's order, each on the day it is kept. */
function namedDays(year: number): readonly Holiday[] {
  const named: [IsoDate, string][] = [
    [dateIn(year, 1, 1), 'New Year’s Day'],
    [nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King, Jr.’s Birthday'],
    [dateIn(year, 2, 12), 'Lincoln’s Birthday'],
    [nthWeekdayOfMonth(year, 2, MONDAY, 3), 'Washington’s Birthday'],
    [nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'],
    [dateIn(year, 7, 4), 'Independence Day'],
    [nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'],
    [dateIn(year, 12, 25), 'Christmas Day'],
  ];
  return named.map(([date, name]) => ({ date: kept(date), name, citation: SECTION_4_1 }));
}

/** The holidays of `year`, sorted by date. Throws RangeError outside 2016 to 2100. */
export function iaHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const holidays = [...namedDays(year)].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  return { state: STATE, year, holidays };
}
