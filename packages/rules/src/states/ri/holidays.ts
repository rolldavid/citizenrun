// Rhode Island's legal holidays, the "holiday" of the election code's uniform deadlines (R.I. Gen.
// Laws § 17-1-7, D-330), as § 25-1-1 lists them: each listed day; the following Monday on which
// state employees celebrate New Year's Day, Juneteenth, Independence Day, Veterans' Day and
// Christmas when the day is a Saturday or Sunday, and the day after any other listed day that falls
// on a Sunday; election day in each year of a general election of state officers (even years); and
// Thanksgiving Day, a day of thanksgiving the President and Congress appoint (5 U.S.C. § 6103(a):
// the fourth Thursday in November). Juneteenth joined the list from 1 January 2024 (P.L. 2023,
// ch. 81). Sundays are holidays too; every Sunday is already no business day.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'RI';
const SECTION_25_1_1 = 'https://webserver.rilegislature.gov/Statutes/TITLE25/25-1/25-1-1.htm';

/** The first day of § 25-1-1 as P.L. 2023, ch. 81 left it. */
export const JUNETEENTH_FROM: IsoDate = '2024-01-01';

/** R.I. Gen. Laws § 25-1-1 as P.L. 2023, ch. 81 left it (effective 1 January 2024). */
export const RI_LEGAL_HOLIDAYS: Citation = {
  citation: 'R.I. Gen. Laws § 25-1-1',
  sourceUrl: SECTION_25_1_1,
  quote:
    'The first day of January or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as New Year’s Day), the third Monday of January (as Dr. Martin Luther King, Jr.’s Birthday), the third Monday of February (as Washington’s Birthday), the fourth day of May (as Rhode Island Independence Day), the last Monday of May (as Memorial Day), the nineteenth day of June or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Juneteenth National Freedom Day), the fourth day of July or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Independence Day), the second Monday of August (as Victory Day), the first Monday of September (as Labor Day), the second Monday of October (as Columbus Day), the eleventh day of November or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Veterans’ Day), the twenty-fifth day of December, or in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Christmas Day), and each of the above days in every year, or when either of the above days falls on the first day of the week, then the day following it, the Tuesday next after the first Monday in November in each year in which a general election of state officers is held (as election day), the first day of every week (commonly called Sunday), and any other days as the governor or general assembly of this state or the president or the Congress of the United States shall appoint as holidays for any purpose, days of thanksgiving, or days of solemn fast, shall be holidays.',
  validFrom: JUNETEENTH_FROM,
  validTo: null,
};

/**
 * § 25-1-1 before P.L. 2023, ch. 81: the same list without Juneteenth. The quote is the part of
 * the section the act left unchanged; the module serves this text from 2021.
 */
export const RI_LEGAL_HOLIDAYS_TO_2023: Citation = {
  citation: 'R.I. Gen. Laws § 25-1-1 (before P.L. 2023, ch. 81)',
  sourceUrl: SECTION_25_1_1,
  quote:
    'the fourth day of July or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Independence Day), the second Monday of August (as Victory Day), the first Monday of September (as Labor Day), the second Monday of October (as Columbus Day), the eleventh day of November or, in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Veterans’ Day), the twenty-fifth day of December, or in the event that day is a Saturday or Sunday, then state employees will celebrate the holiday on the following Monday (as Christmas Day), and each of the above days in every year, or when either of the above days falls on the first day of the week, then the day following it, the Tuesday next after the first Monday in November in each year in which a general election of state officers is held (as election day)',
  validFrom: '2021-01-01',
  validTo: '2023-12-31',
};

const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;

const dateIn = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

type Listed = {
  readonly date: IsoDate;
  readonly name: string;
  /** Moved to the following Monday when on a Saturday or a Sunday; otherwise only off a Sunday. */
  readonly weekendMonday: boolean;
};

/**
 * Rhode Island's legal holidays of `year` (§ 25-1-1), each followed by the Monday state employees
 * celebrate it on, or the day after a Sunday, where the section moves it. RangeError outside 2021
 * to 2100.
 */
export function riHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const citation = year >= 2024 ? RI_LEGAL_HOLIDAYS : RI_LEGAL_HOLIDAYS_TO_2023;
  const listed: readonly Listed[] = [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day', weekendMonday: true },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Dr. Martin Luther King, Jr.’s Birthday',
      weekendMonday: false,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Washington’s Birthday',
      weekendMonday: false,
    },
    { date: dateIn(year, 5, 4), name: 'Rhode Island Independence Day', weekendMonday: false },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', weekendMonday: false },
    ...(year >= 2024
      ? [
          {
            date: dateIn(year, 6, 19),
            name: 'Juneteenth National Freedom Day',
            weekendMonday: true,
          },
        ]
      : []),
    { date: dateIn(year, 7, 4), name: 'Independence Day', weekendMonday: true },
    { date: nthWeekdayOfMonth(year, 8, MONDAY, 2), name: 'Victory Day', weekendMonday: false },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', weekendMonday: false },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day', weekendMonday: false },
    ...(year % 2 === 0
      ? [{ date: novemberElectionDay(year), name: 'Election day', weekendMonday: false }]
      : []),
    { date: dateIn(year, 11, 11), name: 'Veterans’ Day', weekendMonday: true },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      weekendMonday: false,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', weekendMonday: true },
  ];
  const holidays: Holiday[] = [];
  for (const { date, name, weekendMonday } of listed) {
    holidays.push({ date, name, citation });
    const weekday = weekdayOf(date);
    if (weekday === SUNDAY || (weekendMonday && weekday === SATURDAY)) {
      holidays.push({
        date: addDays(date, weekday === SUNDAY ? 1 : 2),
        name: `${name} (observed)`,
        citation,
      });
    }
  }
  return { state: STATE, year, holidays };
}
