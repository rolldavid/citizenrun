// Utah's legal holidays for the Election Code's deadlines (PIPE-rules-api, P6 item 2; D-330).
// Utah Code 20A-1-102 makes a business day "a Monday, Tuesday, Wednesday, Thursday, or Friday that
// is not a holiday", and 20A-1-104 extends a deadline that ends on a weekend or holiday; the
// holidays are the legal holidays of Utah Code 63G-1-301, each day cited to the version of that
// section in force on it. Sundays (and Easter Sunday) are weekend days already, and the days the
// President or the Governor sets apart by proclamation are not computable, so neither is listed.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  easterSunday,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'UT';
const SECTION = 'Utah Code 63G-1-301';
const PAGE = 'https://le.utah.gov/xcode/Title63G/Chapter1/C63G-1-S301_';

/** The first year the holiday list serves: the earliest contest year of the state's rules. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;

type HolidayId =
  | 'new_year'
  | 'king'
  | 'presidents'
  | 'good_friday'
  | 'memorial'
  | 'juneteenth'
  | 'independence'
  | 'pioneer'
  | 'labor'
  | 'columbus'
  | 'veterans'
  | 'thanksgiving'
  | 'christmas';

/**
 * How a version places Juneteenth: not at all; on a Monday (June 19 when it is a Monday, the
 * Monday before when it is a Tuesday to Friday, the Monday after on a weekend); or on June 19 with
 * the Saturday-to-Friday and Sunday-to-Monday rule of the fixed-date holidays.
 */
type JuneteenthRule = 'none' | 'monday' | 'fixed';

type Version = {
  readonly from: IsoDate;
  readonly to: IsoDate | null;
  /** The version's page: the file name's date part. */
  readonly page: string;
  readonly juneteenth: JuneteenthRule;
  /** The quote of each day the version names; a day it does not name is absent. */
  readonly quotes: Readonly<Partial<Record<HolidayId, string>>>;
  /** For a Monday Juneteenth: the sentence for a Monday, a Tuesday to Friday, and a weekend. */
  readonly juneteenthQuotes?: {
    readonly monday: string;
    readonly midweek: string;
    readonly weekend: string;
  };
};

const CALLED: Readonly<Partial<Record<HolidayId, string>>> = {
  new_year: "January 1, called New Year's Day;",
  king: 'the third Monday of January, called Dr. Martin Luther King, Jr. Day;',
  presidents: 'the third Monday of February, called Washington and Lincoln Day;',
  memorial: 'the last Monday of May, called Memorial Day;',
  independence: 'July 4, called Independence Day;',
  pioneer: 'July 24, called Pioneer Day;',
  labor: 'the first Monday of September, called Labor Day;',
  columbus: 'the second Monday of October, called Columbus Day;',
  veterans: 'November 11, called Veterans Day;',
  thanksgiving: 'the fourth Thursday of November, called Thanksgiving Day;',
  christmas: 'December 25, called Christmas; and',
};

const CALLED_JUNETEENTH = {
  monday: 'The Juneteenth National Freedom Day holiday is on June 19, if that day is on a Monday.',
  midweek:
    'If June 19 is on a Tuesday, Wednesday, Thursday, or Friday, the Juneteenth National Freedom Day holiday is on the immediately preceding Monday.',
  weekend:
    'If June 19 is on a Saturday or Sunday, the Juneteenth National Freedom Day holiday is on the immediately following Monday.',
};

const PLAIN: Readonly<Partial<Record<HolidayId, string>>> = {
  new_year: "January 1, New Year's Day;",
  king: 'the third Monday of January, Dr. Martin Luther King, Jr. Day;',
  presidents: 'the third Monday of February, Washington and Lincoln Day;',
  memorial: 'the last Monday of May, Memorial Day;',
  independence: 'July 4, Independence Day;',
  pioneer: 'July 24, Pioneer Day;',
  labor: 'the first Monday of September, Labor Day;',
  columbus: 'the second Monday of October, Columbus Day;',
  veterans: 'November 11, Veterans Day;',
  thanksgiving: 'the fourth Thursday of November, Thanksgiving Day;',
  christmas: 'December 25, Christmas; and',
};

const PLAIN_JUNETEENTH = {
  monday: 'June 19, Juneteenth National Freedom Day;',
  midweek:
    'If June 19 falls on a Tuesday, Wednesday, Thursday, or Friday, the preceding Monday is the legal holiday.',
  weekend: 'If June 19 falls on Saturday or Sunday, the following Monday is the legal holiday.',
};

/** Every version of section 63G-1-301 in force from 2020 on, oldest first. */
const VERSIONS: readonly Version[] = [
  {
    from: '2018-05-08',
    to: '2021-05-04',
    page: '2018050820180508',
    juneteenth: 'none',
    quotes: CALLED,
  },
  {
    from: '2021-05-05',
    to: '2021-06-30',
    page: '2021050520210505',
    juneteenth: 'none',
    quotes: CALLED,
  },
  {
    from: '2021-07-01',
    to: '2022-05-03',
    page: '2021050520210701',
    juneteenth: 'none',
    quotes: CALLED,
  },
  {
    from: '2022-05-04',
    to: '2025-03-24',
    page: '2022050420220504',
    juneteenth: 'monday',
    quotes: CALLED,
    juneteenthQuotes: CALLED_JUNETEENTH,
  },
  {
    from: '2025-03-25',
    to: '2025-05-06',
    page: '2025032520250507',
    juneteenth: 'monday',
    quotes: CALLED,
    juneteenthQuotes: CALLED_JUNETEENTH,
  },
  {
    from: '2025-05-07',
    to: '2026-05-05',
    page: '2025050720250507',
    juneteenth: 'monday',
    quotes: PLAIN,
    juneteenthQuotes: PLAIN_JUNETEENTH,
  },
  {
    from: '2026-05-06',
    to: '2026-12-31',
    page: '2026050620260506',
    juneteenth: 'monday',
    quotes: {
      ...PLAIN,
      presidents: "the third Monday of February, Presidents' Day;",
      good_friday: 'the Friday preceding Easter Sunday, Good Friday;',
    },
    juneteenthQuotes: PLAIN_JUNETEENTH,
  },
  {
    from: '2027-01-01',
    to: null,
    page: '2026050620270101',
    juneteenth: 'fixed',
    quotes: {
      ...PLAIN,
      presidents: "the third Monday of February, Presidents' Day;",
      good_friday: 'the Friday preceding Easter Sunday, Good Friday;',
      juneteenth: 'June 19, Juneteenth National Freedom Day;',
      christmas: 'December 25, Christmas; and',
    },
  },
];

const NAMES: Readonly<Record<HolidayId, string>> = {
  new_year: "New Year's Day",
  king: 'Dr. Martin Luther King, Jr. Day',
  presidents: "Presidents' Day",
  good_friday: 'Good Friday',
  memorial: 'Memorial Day',
  juneteenth: 'Juneteenth National Freedom Day',
  independence: 'Independence Day',
  pioneer: 'Pioneer Day',
  labor: 'Labor Day',
  columbus: 'Columbus Day',
  veterans: 'Veterans Day',
  thanksgiving: 'Thanksgiving Day',
  christmas: 'Christmas',
};

/** The days a Saturday moves to the Friday before and a Sunday to the Monday after. */
const FIXED_DAYS: ReadonlySet<HolidayId> = new Set([
  'new_year',
  'independence',
  'pioneer',
  'veterans',
  'christmas',
]);

function versionOn(date: IsoDate): Version | null {
  return VERSIONS.find((v) => v.from <= date && (v.to === null || date <= v.to)) ?? null;
}

function cite(version: Version, quote: string): Citation {
  return {
    citation: SECTION,
    sourceUrl: `${PAGE}${version.page}.html`,
    quote,
    validFrom: version.from,
    validTo: version.to,
  };
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days the section names in `year`, before any weekend rule. */
function namedDays(year: number): readonly (readonly [HolidayId, IsoDate])[] {
  return [
    ['new_year', dateIn(year, 1, 1)],
    ['king', nthWeekdayOfMonth(year, 1, MONDAY, 3)],
    ['presidents', nthWeekdayOfMonth(year, 2, MONDAY, 3)],
    ['good_friday', daysBefore(easterSunday(year), 2)],
    ['memorial', nthWeekdayOfMonth(year, 5, MONDAY, -1)],
    ['juneteenth', dateIn(year, 6, 19)],
    ['independence', dateIn(year, 7, 4)],
    ['pioneer', dateIn(year, 7, 24)],
    ['labor', nthWeekdayOfMonth(year, 9, MONDAY, 1)],
    ['columbus', nthWeekdayOfMonth(year, 10, MONDAY, 2)],
    ['veterans', dateIn(year, 11, 11)],
    ['thanksgiving', nthWeekdayOfMonth(year, 11, THURSDAY, 4)],
    ['christmas', dateIn(year, 12, 25)],
  ];
}

/** A fixed-date day on a Saturday is held the Friday before, on a Sunday the Monday after. */
function weekendRule(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  return date;
}

/** The Monday Juneteenth is held on under the Monday rule. */
function juneteenthMonday(june19: IsoDate): {
  readonly date: IsoDate;
  readonly case: 'monday' | 'midweek' | 'weekend';
} {
  const weekday = weekdayOf(june19);
  if (weekday === MONDAY) {
    return { date: june19, case: 'monday' };
  }
  if (weekday === SATURDAY) {
    return { date: addDays(june19, 2), case: 'weekend' };
  }
  if (weekday === SUNDAY) {
    return { date: addDays(june19, 1), case: 'weekend' };
  }
  return { date: daysBefore(june19, weekday - MONDAY), case: 'midweek' };
}

/** The holiday a named day gives under the version in force on it, or null when it names none. */
function held(id: HolidayId, date: IsoDate): Holiday | null {
  const version = versionOn(date);
  if (version === null) {
    return null;
  }
  if (id === 'juneteenth') {
    if (version.juneteenth === 'monday' && version.juneteenthQuotes !== undefined) {
      const monday = juneteenthMonday(date);
      return {
        date: monday.date,
        name: NAMES.juneteenth,
        citation: cite(version, version.juneteenthQuotes[monday.case]),
      };
    }
    if (version.juneteenth === 'none') {
      return null;
    }
  }
  const quote = version.quotes[id];
  if (quote === undefined) {
    return null;
  }
  const observed = FIXED_DAYS.has(id) || id === 'juneteenth' ? weekendRule(date) : date;
  return { date: observed, name: NAMES[id], citation: cite(version, quote) };
}

/**
 * Every holiday held in `year` (New Year's Day of the next year on a Saturday is held on 31
 * December of this one). RangeError outside 2020 to 2100.
 */
export function utHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const days =
    year < LAST_SERVED_YEAR ? [...namedDays(year), ...namedDays(year + 1)] : namedDays(year);
  const holidays = days
    .map(([id, date]) => held(id, date))
    .filter((holiday): holiday is Holiday => holiday !== null && holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
