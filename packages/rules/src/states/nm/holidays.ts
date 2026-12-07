// New Mexico's legal holidays for the Election Code's deadlines (PIPE-rules-api; D-330).
// NMSA 1978, Section 1-1-22 makes the next business day the deadline when an actual deadline falls
// on "a weekend or state-recognized holiday", unless the deadline is expressed as a day of the
// week; the state's legal public holidays are those of Section 12-5-2, and Section 12-5-3(A) makes
// the Monday after a holiday that falls on a Sunday a legal public holiday too. A holiday on a
// Saturday is not moved. The days the governor sets for state employees each year (a day after
// Thanksgiving in place of Presidents' day, for example) are not in either section and are not
// listed.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'NM';
const SECTION = 'NMSA 1978, § 12-5-2';
const OBSERVED_SECTION = 'NMSA 1978, § 12-5-3(A)';
/** Chapter 12 of the New Mexico Statutes Annotated 1978, as the Compilation Commission publishes it. */
export const NM_CHAPTER_12 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18512/1/document.do';

/**
 * The first year the list serves: the year before the earliest contest year of the state's rules,
 * so a roll near New Year finds the year before.
 */
const FIRST_SERVED_YEAR = 2019;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** Laws 2019, ch. 123 named the second Monday in October Indigenous Peoples' day, effective 1 July 2019. */
const INDIGENOUS_PEOPLES_FROM: IsoDate = '2019-07-01';

type HolidayId =
  | 'new_year'
  | 'king'
  | 'presidents'
  | 'memorial'
  | 'independence'
  | 'labor'
  | 'indigenous_peoples'
  | 'veterans'
  | 'thanksgiving'
  | 'christmas';

const QUOTES: Readonly<Record<HolidayId, string>> = {
  new_year: "A. New Year's day, January 1;",
  king: "B. Martin Luther King, Jr.'s birthday, third Monday in January;",
  presidents: "C. Washington's and Lincoln's birthday, President's day, third Monday in February;",
  memorial: 'D. Memorial day, last Monday in May;',
  independence: 'E. Independence day, July 4;',
  labor: 'F. Labor day, first Monday in September;',
  indigenous_peoples: "G. Indigenous Peoples' day, second Monday in October;",
  veterans: "H. Armistice day and Veterans' day, November 11;",
  thanksgiving: 'I. Thanksgiving day, fourth Thursday in November; and',
  christmas: 'J. Christmas day, December 25.',
};

const NAMES: Readonly<Record<HolidayId, string>> = {
  new_year: "New Year's Day",
  king: "Martin Luther King, Jr.'s Birthday",
  presidents: "President's Day",
  memorial: 'Memorial Day',
  independence: 'Independence Day',
  labor: 'Labor Day',
  indigenous_peoples: "Indigenous Peoples' Day",
  veterans: "Armistice Day and Veterans' Day",
  thanksgiving: 'Thanksgiving Day',
  christmas: 'Christmas Day',
};

const OBSERVED_QUOTE =
  'A. Whenever a legal public holiday falls on Sunday, the following Monday is a legal public holiday.';

function citation(id: HolidayId, observed: boolean): Citation {
  const validFrom = id === 'indigenous_peoples' ? INDIGENOUS_PEOPLES_FROM : SERVED_FROM;
  return observed
    ? {
        citation: OBSERVED_SECTION,
        sourceUrl: NM_CHAPTER_12,
        quote: OBSERVED_QUOTE,
        validFrom,
        validTo: null,
      }
    : { citation: SECTION, sourceUrl: NM_CHAPTER_12, quote: QUOTES[id], validFrom, validTo: null };
}

const day = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

/** The statute's day of each holiday in `year`, before the Sunday rule. */
function statutoryDays(year: number): readonly (readonly [HolidayId, IsoDate])[] {
  return [
    ['new_year', day(year, '01-01')],
    ['king', nthWeekdayOfMonth(year, 1, MONDAY, 3)],
    ['presidents', nthWeekdayOfMonth(year, 2, MONDAY, 3)],
    ['memorial', nthWeekdayOfMonth(year, 5, MONDAY, -1)],
    ['independence', day(year, '07-04')],
    ['labor', nthWeekdayOfMonth(year, 9, MONDAY, 1)],
    ['indigenous_peoples', nthWeekdayOfMonth(year, 10, MONDAY, 2)],
    ['veterans', day(year, '11-11')],
    ['thanksgiving', nthWeekdayOfMonth(year, 11, THURSDAY, 4)],
    ['christmas', day(year, '12-25')],
  ];
}

/**
 * New Mexico's legal public holidays of `year` (12-5-2): each day the section names, and for one
 * that falls on a Sunday the Monday after it as well (12-5-3(A)). RangeError outside 2019 to 2100.
 */
export function nmHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const holidays: Holiday[] = [];
  for (const [id, date] of statutoryDays(year)) {
    holidays.push({ date, name: NAMES[id], citation: citation(id, false) });
    if (weekdayOf(date) === SUNDAY) {
      holidays.push({
        date: addDays(date, 1),
        name: `${NAMES[id]} (observed)`,
        citation: citation(id, true),
      });
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
