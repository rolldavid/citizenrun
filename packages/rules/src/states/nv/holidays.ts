// Nevada's legal holidays for the election code's deadlines (PIPE-rules-api; D-330). NRS 293.1275
// moves the last day for filing a paper that falls on a Saturday, a Sunday, a legal holiday or a
// holiday the Governor proclaims to the following business day at 5 p.m., and excludes those days
// from a period the provision measures in working days; the legal holidays are those of NRS
// 236.015. A day the President or the Governor appoints is not known in advance and is left out
// (D-330: the earlier date stands).
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'NV';
const STATUTE_PAGE = 'https://www.leg.state.nv.us/NRS/NRS-236.html';

/**
 * The first year the holiday list serves: well before the year before the earliest fixture year of
 * any family, whose roll walk reads it.
 */
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** The list's other days have stood unchanged since 1999, before the first served year. */
const LIST_FROM: IsoDate = '2018-01-01';
/** Chapter 231, Statutes of Nevada 2023 (Assembly Bill 140), "effective upon passage and approval". */
const JUNETEENTH_FROM: IsoDate = '2023-06-08';

function cite(quote: string, validFrom: IsoDate = LIST_FROM): Citation {
  return {
    citation: 'NRS 236.015(1)',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom,
    validTo: null,
  };
}

const NEW_YEAR = cite('January 1 (New Year’s Day)');
const KING = cite(
  'Martin Luther King, Jr.’s birthday is on January 15 but is to be observed on the third Monday in January',
);
const WASHINGTON = cite(
  'Washington’s birthday is on February 22 but is to be observed on the third Monday in February',
);
const MEMORIAL = cite('Last Monday in May (Memorial Day)');
const JUNETEENTH = cite('June 19 (Juneteenth Day)', JUNETEENTH_FROM);
const INDEPENDENCE = cite('July 4 (Independence Day)');
const LABOR = cite('First Monday in September (Labor Day)');
const NEVADA_DAY = cite(
  'Nevada Day is October 31 but is to be observed on the last Friday in October',
);
const VETERANS = cite('November 11 (Veterans Day)');
const THANKSGIVING = cite('Fourth Thursday in November (Thanksgiving Day)');
const FAMILY_DAY = cite('Friday following the fourth Thursday in November (Family Day)');
const CHRISTMAS = cite('December 25 (Christmas Day)');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A day of a fixed date that subsection 3 moves off a weekend. */
type Dated = Holiday & { readonly observedOffWeekend: boolean };

/** The days NRS 236.015 names in `year`, before subsection 3's weekend rule. */
function statutoryHolidays(year: number): readonly Dated[] {
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  const days: Dated[] = [
    {
      date: dateIn(year, 1, 1),
      name: 'New Year’s Day',
      citation: NEW_YEAR,
      observedOffWeekend: true,
    },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Martin Luther King, Jr.’s birthday',
      citation: KING,
      observedOffWeekend: false,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Washington’s birthday',
      citation: WASHINGTON,
      observedOffWeekend: false,
    },
    {
      date: nthWeekdayOfMonth(year, 5, MONDAY, -1),
      name: 'Memorial Day',
      citation: MEMORIAL,
      observedOffWeekend: false,
    },
    {
      date: dateIn(year, 7, 4),
      name: 'Independence Day',
      citation: INDEPENDENCE,
      observedOffWeekend: true,
    },
    {
      date: nthWeekdayOfMonth(year, 9, MONDAY, 1),
      name: 'Labor Day',
      citation: LABOR,
      observedOffWeekend: false,
    },
    {
      date: nthWeekdayOfMonth(year, 10, FRIDAY, -1),
      name: 'Nevada Day',
      citation: NEVADA_DAY,
      observedOffWeekend: false,
    },
    {
      date: dateIn(year, 11, 11),
      name: 'Veterans Day',
      citation: VETERANS,
      observedOffWeekend: true,
    },
    {
      date: thanksgiving,
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
      observedOffWeekend: false,
    },
    {
      date: addDays(thanksgiving, 1),
      name: 'Family Day',
      citation: FAMILY_DAY,
      observedOffWeekend: false,
    },
    {
      date: dateIn(year, 12, 25),
      name: 'Christmas Day',
      citation: CHRISTMAS,
      observedOffWeekend: true,
    },
  ];
  const juneteenth = dateIn(year, 6, 19);
  if (juneteenth >= JUNETEENTH_FROM) {
    days.push({
      date: juneteenth,
      name: 'Juneteenth Day',
      citation: JUNETEENTH,
      observedOffWeekend: true,
    });
  }
  return days;
}

/**
 * NRS 236.015(3): "If January 1, June 19, July 4, November 11 or December 25 falls upon a: (a)
 * Sunday, the Monday following must be observed as a legal holiday. (b) Saturday, the Friday
 * preceding must be observed as a legal holiday."
 */
function observed(holiday: Dated): IsoDate {
  if (!holiday.observedOffWeekend) {
    return holiday.date;
  }
  const weekday = weekdayOf(holiday.date);
  if (weekday === SUNDAY) {
    return addDays(holiday.date, 1);
  }
  if (weekday === SATURDAY) {
    return daysBefore(holiday.date, 1);
  }
  return holiday.date;
}

/**
 * Every holiday whose observed day falls in `year` (New Year's Day of the next year on a Saturday
 * is observed on 31 December of this one). RangeError outside 2018 to 2100.
 */
export function nvHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays: Holiday[] = [...statutoryHolidays(year), ...statutoryHolidays(year + 1)]
    .map((holiday) => ({ date: observed(holiday), name: holiday.name, citation: holiday.citation }))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
