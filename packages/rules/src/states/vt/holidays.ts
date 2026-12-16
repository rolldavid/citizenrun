// Vermont's legal holidays, the "legal holiday" of the election code's filing-day rule (17 V.S.A.
// § 2103(13), D-330), as 1 V.S.A. § 371(a) lists them. The list is the days the section names; its
// subsection (b) on the days State offices observe a weekend holiday moves no filing day, so no
// observed day is listed. Juneteenth is a legal holiday from 30 May 2024 (2023, No. 140 (Adj. Sess.)).
import { MONDAY, THURSDAY, TUESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'VT';

/** Juneteenth is a legal holiday from the day 2023, No. 140 (Adj. Sess.) was signed. */
export const JUNETEENTH_FROM: IsoDate = '2024-05-30';

/** The section as 2023, No. 140 (Adj. Sess.) found it: in force before 30 May 2024. */
export const VT_LEGAL_HOLIDAYS_BEFORE_2024: Citation = {
  citation: '1 V.S.A. § 371(a) (before 2023, No. 140 (Adj. Sess.), § 1)',
  sourceUrl:
    'https://legislature.vermont.gov/Documents/2024/Docs/ACTS/ACT140/ACT140%20As%20Enacted.pdf',
  quote:
    '(a) The following shall be legal holidays: (1) New Year’s Day, January 1; (2) Martin Luther King, Jr.’s Birthday, the third Monday in January; (3) Presidents’ Day, the third Monday in February; (4) Town Meeting Day, the first Tuesday in March; (5) Memorial Day, the last Monday in May; (6) Juneteenth, June 19; (6)(7) Independence Day, July 4; (7)(8) Bennington Battle Day, August 16; (8)(9) Labor Day, the first Monday in September; (9)(10) Indigenous Peoples’ Day, the second Monday in October; (10)(11) Veterans’ Day, November 11; (11)(12) Thanksgiving Day, the fourth Thursday in November; (12)(13) Christmas Day, December 25.',
  validFrom: '2019-01-01',
  validTo: '2024-05-29',
};

/** The section as 2023, No. 140 (Adj. Sess.) left it (the current text). */
export const VT_LEGAL_HOLIDAYS: Citation = {
  citation: '1 V.S.A. § 371(a)',
  sourceUrl: 'https://legislature.vermont.gov/statutes/fullchapter/01/007',
  quote:
    '(a) The following shall be legal holidays: (1) New Year’s Day, January 1; (2) Martin Luther King, Jr.’s Birthday, the third Monday in January; (3) Presidents’ Day, the third Monday in February; (4) Town Meeting Day, the first Tuesday in March; (5) Memorial Day, the last Monday in May; (6) Juneteenth, June 19; (7) Independence Day, July 4; (8) Bennington Battle Day, August 16; (9) Labor Day, the first Monday in September; (10) Indigenous Peoples’ Day, the second Monday in October; (11) Veterans’ Day, November 11; (12) Thanksgiving Day, the fourth Thursday in November; (13) Christmas Day, December 25.',
  validFrom: JUNETEENTH_FROM,
  validTo: null,
};

const FIRST_YEAR = 2019;
const LAST_YEAR = 2100;

const dateIn = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The text in force on `date`. */
function textOn(date: IsoDate): Citation {
  return date >= JUNETEENTH_FROM ? VT_LEGAL_HOLIDAYS : VT_LEGAL_HOLIDAYS_BEFORE_2024;
}

/**
 * Vermont's legal holidays of `year` on the days 1 V.S.A. § 371(a) names. Juneteenth is listed
 * from 2024, the first year it falls on or after 30 May 2024. RangeError outside 2019 to 2100.
 */
export function vtHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const juneteenth = dateIn(year, 6, 19);
  const days: readonly { date: IsoDate; name: string }[] = [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day' },
    { date: nthWeekdayOfMonth(year, 1, MONDAY, 3), name: 'Martin Luther King, Jr.’s Birthday' },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: 'Presidents’ Day' },
    { date: nthWeekdayOfMonth(year, 3, TUESDAY, 1), name: 'Town Meeting Day' },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
    ...(juneteenth >= JUNETEENTH_FROM ? [{ date: juneteenth, name: 'Juneteenth' }] : []),
    { date: dateIn(year, 7, 4), name: 'Independence Day' },
    { date: dateIn(year, 8, 16), name: 'Bennington Battle Day' },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Indigenous Peoples’ Day' },
    { date: dateIn(year, 11, 11), name: 'Veterans’ Day' },
    { date: nthWeekdayOfMonth(year, 11, THURSDAY, 4), name: 'Thanksgiving Day' },
    { date: dateIn(year, 12, 25), name: 'Christmas Day' },
  ];
  const holidays: Holiday[] = days.map(({ date, name }) => ({
    date,
    name,
    citation: textOn(date),
  }));
  return { state: STATE, year, holidays };
}
