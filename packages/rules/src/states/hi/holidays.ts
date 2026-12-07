// Hawaii's state holidays (HRS § 8-1, D-330), as the Department of Human Resources Development's
// table of state holidays lists them with the rule the statute or the Constitution gives each day,
// and the general election day of Haw. Const. art. II, § 8 in even years. A holiday that falls on a
// Saturday is observed on the Friday before and one that falls on a Sunday on the Monday after, as
// the table's observed dates show (Independence Day 2026, a Saturday, on Friday 3 July; Independence
// Day 2027, a Sunday, on Monday 5 July; Christmas 2027, a Saturday, on Friday 24 December).
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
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

const STATE = 'HI';
export const HI_HOLIDAYS_SOURCE =
  'https://dhrd.hawaii.gov/wp-content/uploads/2026/01/State-Holidays-2026-2027-1.pdf';
const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;
const SECTION = 'HRS § 8-1';

/** One row of the table: the 2026 line, which states the day's rule. */
function row(quote: string, citation = SECTION): Citation {
  return { citation, sourceUrl: HI_HOLIDAYS_SOURCE, quote, validFrom: '2021-01-01', validTo: null };
}

export const HI_HOLIDAY_CITATIONS = {
  newYear: row('New Year’s Day January 01, Thursday The first day in January'),
  king: row('Dr. Martin Luther King, Jr. Day January 19, Monday The third Monday in January'),
  presidents: row('Presidents’ Day February 16, Monday The third Monday in February'),
  kuhio: row(
    'Prince Jonah Kūhiō Kalanianaʻole Day March 26, Thursday The twenty-sixth day in March',
  ),
  goodFriday: row('Good Friday April 3, Friday The Friday preceeding Easter Sunday'),
  memorial: row('Memorial Day May 25, Monday The last Monday in May'),
  kamehameha: row('King Kamehameha I Day June 11, Thursday The eleventh day in June'),
  independence: row('Independence Day July 3, Friday The fourth day in July'),
  statehood: row('Statehood Day August 21, Friday The third Friday in August'),
  labor: row('Labor Day September 7, Monday The first Monday in September'),
  generalElection: row(
    'General Election Day November 3, Tuesday The first Tuesday in November following the first Monday of even numbered years. (Hawaiʻi State Constitution, Article 2 – Section 8)',
    'HRS § 8-1; Haw. Const. art. II, § 8',
  ),
  veterans: row('Veterans’ Day November 11, Wednesday The eleventh day in November'),
  thanksgiving: row('Thanksgiving November 26, Thursday The fourth Thursday in November'),
  christmas: row('Christmas December 25, Friday The twenty-fifth day in December'),
} as const satisfies Record<string, Citation>;

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A Saturday holiday is observed on the Friday before, a Sunday one on the Monday after. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return addDays(date, -1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

/** Hawaii's state holidays of `year` with their observed dates. RangeError outside 2021 to 2100. */
export function hiHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no state holidays for ${String(year)}`);
  }
  const c = HI_HOLIDAY_CITATIONS;
  const days: { date: IsoDate; name: string; citation: Citation }[] = [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day', citation: c.newYear },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Dr. Martin Luther King, Jr. Day',
      citation: c.king,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Presidents’ Day',
      citation: c.presidents,
    },
    {
      date: dateIn(year, 3, 26),
      name: 'Prince Jonah Kūhiō Kalanianaʻole Day',
      citation: c.kuhio,
    },
    { date: addDays(easterSunday(year), -2), name: 'Good Friday', citation: c.goodFriday },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', citation: c.memorial },
    { date: dateIn(year, 6, 11), name: 'King Kamehameha I Day', citation: c.kamehameha },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: c.independence },
    { date: nthWeekdayOfMonth(year, 8, FRIDAY, 3), name: 'Statehood Day', citation: c.statehood },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: c.labor },
    ...(year % 2 === 0
      ? [
          {
            date: novemberElectionDay(year),
            name: 'General Election Day',
            citation: c.generalElection,
          },
        ]
      : []),
    { date: dateIn(year, 11, 11), name: 'Veterans’ Day', citation: c.veterans },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving',
      citation: c.thanksgiving,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas', citation: c.christmas },
  ];
  const holidays: Holiday[] = days.map(({ date, name, citation }) => ({
    date: observed(date),
    name,
    citation,
  }));
  return { state: STATE, year, holidays };
}
