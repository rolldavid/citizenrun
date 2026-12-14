// Wisconsin's legal holidays (Wis. Stat. 995.20), the holidays Wis. Stat. 990.001 (4) (b) and (e)
// pass over when the last day for an act falls on one. Every family of Wisconsin's rules module rolls
// on this calendar.
import type { StateHolidays } from '../../compose.ts';
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'WI';

/** The first and last years the calendar serves. */
export const WI_HOLIDAYS_FIRST_YEAR = 2012;
export const WI_HOLIDAYS_LAST_YEAR = 2100;

/**
 * 2015 Wis. Act 198 replaced January 15 by the 3rd Monday in January. Published March 1, 2016, it
 * took effect the next day (Wis. Stat. 991.11).
 */
export const WI_THIRD_MONDAY_FROM: IsoDate = '2016-03-02';

const SUNDAY_RULE =
  'Whenever any legal holiday falls on Sunday, the succeeding Monday shall be the legal holiday.';

/** The 2011-12 edition's text: in force until March 1, 2016. */
const BEFORE_ACT_198: Citation = {
  citation: 'Wis. Stat. 995.20 (2011-12)',
  sourceUrl: 'https://docs.legis.wisconsin.gov/2011/statutes/statutes/995/20',
  quote: `Legal holidays. January 1, January 15, the 3rd Monday in February (which shall be the day of celebration for February 12 and 22), the last Monday in May (which shall be the day of celebration for May 30), June 19, which shall be the day of observation for Juneteenth Day, July 4, the 1st Monday in September which shall be known as Labor day, the 2nd Monday in October, November 11, the 4th Thursday in November (which shall be the day of celebration for Thanksgiving), December 25, the day of holding the partisan primary election, and the day of holding the general election in November are legal holidays. … ${SUNDAY_RULE}`,
  validFrom: `${String(WI_HOLIDAYS_FIRST_YEAR)}-01-01`,
  validTo: '2016-03-01',
};

/** The text in force since 2015 Wis. Act 198. */
const SINCE_ACT_198: Citation = {
  citation: 'Wis. Stat. 995.20',
  sourceUrl: 'https://docs.legis.wisconsin.gov/statutes/statutes/995/20',
  quote: `Legal holidays. January 1, the 3rd Monday in January (which shall be the day of celebration for January 15), the 3rd Monday in February (which shall be the day of celebration for February 12 and 22), the last Monday in May (which shall be the day of celebration for May 30), June 19, which shall be the day of observation for Juneteenth Day, July 4, the 1st Monday in September which shall be known as Labor day, the 2nd Monday in October, November 11, the 4th Thursday in November (which shall be the day of celebration for Thanksgiving), December 25, the day of holding the partisan primary election, and the day of holding the general election in November are legal holidays. … ${SUNDAY_RULE}`,
  validFrom: WI_THIRD_MONDAY_FROM,
  validTo: null,
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** A holiday on a Sunday is held the succeeding Monday; a Saturday holiday stays where it falls. */
function observed(date: IsoDate): IsoDate {
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

type Listed = { readonly date: IsoDate; readonly name: string };

/**
 * The day of the partisan primary, the 2nd Tuesday in August (Wis. Stat. 5.02 (12s)), held in the
 * even-numbered years of the general election (Wis. Stat. 5.02 (5)).
 */
function partisanPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** The holidays of `year`'s statutory dates, each moved off a Sunday. */
function listed(year: number): readonly Listed[] {
  const day = (date: IsoDate, name: string): Listed => ({ date: observed(date), name });
  const january15 = dateIn(year, 1, 15);
  const out: Listed[] = [
    day(dateIn(year, 1, 1), 'January 1'),
    january15 < WI_THIRD_MONDAY_FROM
      ? day(january15, 'January 15')
      : day(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'the 3rd Monday in January'),
    day(nthWeekdayOfMonth(year, 2, MONDAY, 3), 'the 3rd Monday in February'),
    day(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'the last Monday in May'),
    day(dateIn(year, 6, 19), 'Juneteenth Day'),
    day(dateIn(year, 7, 4), 'July 4'),
    day(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor day'),
    day(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'the 2nd Monday in October'),
    day(dateIn(year, 11, 11), 'November 11'),
    day(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving'),
    day(dateIn(year, 12, 25), 'December 25'),
  ];
  if (year % 2 === 0) {
    out.push(
      day(partisanPrimary(year), 'the day of holding the partisan primary election'),
      day(novemberElectionDay(year), 'the day of holding the general election in November'),
    );
  }
  return out;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < WI_HOLIDAYS_FIRST_YEAR || year > WI_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`WI: no holiday calendar for ${String(year)}`);
  }
}

/**
 * Wisconsin's holidays held in `year`, in date order, each with the text in force on its date. A
 * holiday of December 31 moved to January 1 cannot occur (none falls on December 31), so each
 * year's list comes from that year's statutory dates alone.
 */
export function wiHolidayList(year: number): readonly Holiday[] {
  assertServed(year);
  return listed(year)
    .map(({ date, name }) => ({
      date,
      name,
      citation: date >= WI_THIRD_MONDAY_FROM ? SINCE_ACT_198 : BEFORE_ACT_198,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The state's holiday calendar, as `composeStateRules` and `partRulesForTest` take it. */
export const wiHolidays: StateHolidays = (year) => ({
  state: STATE,
  year,
  holidays: wiHolidayList(year),
});
