// Arizona's legal holidays for the election code's deadlines (PIPE-rules-api; D-330).
// A.R.S. 1-243(A) excludes a last day that is a holiday, and 1-303 lets an act whose day or last
// day falls on a holiday be done on the next business day; the holidays are those of A.R.S. 1-301:
// subsection A names them, (B) keeps one that falls on a Sunday on the Monday after (except the
// Sunday holidays and the three that (D), (E) and (F) move to a Sunday), and (C) keeps New Year's,
// Independence, Veterans' and Christmas Day on the Friday before when it falls on a Saturday.
// Sunday of each week (1-301(A)(1)) is a weekend day to the roll and is not listed.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'AZ';
const SECTION = 'A.R.S. 1-301(A)';
/** A.R.S. 1-301 as the Arizona Legislature publishes it. */
export const AZ_HOLIDAYS_URL = 'https://www.azleg.gov/ars/1/00301.htm';

/**
 * The first year the list serves: the year before the earliest contest year of the state's rules,
 * so a roll near New Year finds the year before.
 */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

type HolidayId =
  | 'new_year'
  | 'king'
  | 'presidents'
  | 'mothers'
  | 'memorial'
  | 'native_american'
  | 'fathers'
  | 'independence'
  | 'american_family'
  | 'code_talkers'
  | 'labor'
  | 'constitution'
  | 'columbus'
  | 'veterans'
  | 'thanksgiving'
  | 'christmas';

const QUOTES: Readonly<Record<HolidayId, string>> = {
  new_year: 'January 1, "New Year\'s Day".',
  king: 'Third Monday in January, "Martin Luther King, Jr./Civil Rights Day".',
  presidents: 'Third Monday in February, "Lincoln/Washington Presidents\' Day".',
  mothers: 'Second Sunday in May, "Mothers\' Day".',
  memorial: 'Last Monday in May, "Memorial Day".',
  native_american: 'June 2, "Native American Day".',
  fathers: 'Third Sunday in June, "Fathers\' Day".',
  independence: 'July 4, "Independence Day".',
  american_family: 'First Sunday in August, "American Family Day".',
  code_talkers: 'August 14, "National Navajo Code Talkers Day".',
  labor: 'First Monday in September, "Labor Day".',
  constitution: 'September 17, "Constitution Commemoration Day".',
  columbus: 'Second Monday in October, "Columbus Day".',
  veterans: 'November 11, "Veterans\' Day".',
  thanksgiving: 'Fourth Thursday in November, "Thanksgiving Day".',
  christmas: 'December 25, "Christmas Day".',
};

const NAMES: Readonly<Record<HolidayId, string>> = {
  new_year: "New Year's Day",
  king: 'Martin Luther King, Jr./Civil Rights Day',
  presidents: "Lincoln/Washington Presidents' Day",
  mothers: "Mothers' Day",
  memorial: 'Memorial Day',
  native_american: 'Native American Day',
  fathers: "Fathers' Day",
  independence: 'Independence Day',
  american_family: 'American Family Day',
  code_talkers: 'National Navajo Code Talkers Day',
  labor: 'Labor Day',
  constitution: 'Constitution Commemoration Day',
  columbus: 'Columbus Day',
  veterans: "Veterans' Day",
  thanksgiving: 'Thanksgiving Day',
  christmas: 'Christmas Day',
};

/** The holidays (B) keeps on the Monday after a Sunday: every one but paragraphs 1, 5, 7, 8, 10, 11 and 13. */
const SUNDAY_TO_MONDAY: ReadonlySet<HolidayId> = new Set<HolidayId>([
  'new_year',
  'independence',
  'veterans',
  'christmas',
]);
/** Paragraphs 2, 9, 15 and 17, which (C) keeps on the Friday before a Saturday. */
const SATURDAY_TO_FRIDAY: ReadonlySet<HolidayId> = SUNDAY_TO_MONDAY;

const OBSERVED: Readonly<
  Record<'monday' | 'friday' | 'native' | 'code' | 'constitution', Citation>
> = {
  monday: cite(
    'A.R.S. 1-301(B)',
    'When any of the holidays enumerated in subsection A of this section falls on a Sunday, the following Monday shall be observed as a holiday, with the exception of the holidays enumerated in subsection A, paragraphs 1, 5, 7, 8, 10, 11 and 13 of this section.',
  ),
  friday: cite(
    'A.R.S. 1-301(C)',
    'When any of the holidays enumerated in subsection A, paragraphs 2, 9, 15 and 17 of this section falls on a Saturday, the preceding Friday shall be observed as a holiday.',
  ),
  native: cite(
    'A.R.S. 1-301(D)',
    'When the holiday enumerated in subsection A, paragraph 7 of this section falls on a day other than Sunday, the Sunday following June 2 shall be observed as that holiday.',
  ),
  code: cite(
    'A.R.S. 1-301(E)',
    'When the holiday enumerated in subsection A, paragraph 11 of this section falls on a day other than Sunday, the Sunday following August 14 shall be observed as that holiday.',
  ),
  constitution: cite(
    'A.R.S. 1-301(F)',
    'When the holiday enumerated in subsection A, paragraph  13 of this section falls on a day other than Sunday, the Sunday preceding September 17 shall be observed as that holiday.',
  ),
};

function cite(section: string, quote: string): Citation {
  return {
    citation: section,
    sourceUrl: AZ_HOLIDAYS_URL,
    quote,
    validFrom: `${String(FIRST_SERVED_YEAR)}-01-01`,
    validTo: null,
  };
}

const day = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

/** The statute's day of each holiday in `year`, before subsections (B) to (F). */
function statutoryDays(year: number): readonly (readonly [HolidayId, IsoDate])[] {
  return [
    ['new_year', day(year, '01-01')],
    ['king', nthWeekdayOfMonth(year, 1, MONDAY, 3)],
    ['presidents', nthWeekdayOfMonth(year, 2, MONDAY, 3)],
    ['mothers', nthWeekdayOfMonth(year, 5, SUNDAY, 2)],
    ['memorial', nthWeekdayOfMonth(year, 5, MONDAY, -1)],
    ['native_american', day(year, '06-02')],
    ['fathers', nthWeekdayOfMonth(year, 6, SUNDAY, 3)],
    ['independence', day(year, '07-04')],
    ['american_family', nthWeekdayOfMonth(year, 8, SUNDAY, 1)],
    ['code_talkers', day(year, '08-14')],
    ['labor', nthWeekdayOfMonth(year, 9, MONDAY, 1)],
    ['constitution', day(year, '09-17')],
    ['columbus', nthWeekdayOfMonth(year, 10, MONDAY, 2)],
    ['veterans', day(year, '11-11')],
    ['thanksgiving', nthWeekdayOfMonth(year, 11, THURSDAY, 4)],
    ['christmas', day(year, '12-25')],
  ];
}

/** The Sunday on or after `date`, or on or before it. */
function sundayFrom(date: IsoDate, direction: 1 | -1): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return date;
  }
  return direction === 1 ? addDays(date, 7 - weekday) : addDays(date, -weekday);
}

function holiday(id: HolidayId, date: IsoDate, observed: Citation | null): Holiday {
  return observed === null
    ? { date, name: NAMES[id], citation: cite(SECTION, QUOTES[id]) }
    : { date, name: `${NAMES[id]} (observed)`, citation: observed };
}

/** The days of `year` that 1-301 makes holidays, with the days (B) to (F) observe them on. */
function daysOf(year: number): Holiday[] {
  const out: Holiday[] = [];
  for (const [id, date] of statutoryDays(year)) {
    const weekday = weekdayOf(date);
    if (id === 'native_american' || id === 'code_talkers') {
      // (D), (E): observed on the Sunday following the day, or on the day when it is a Sunday.
      const sunday = sundayFrom(date, 1);
      out.push(
        sunday === date
          ? holiday(id, date, null)
          : holiday(id, sunday, id === 'native_american' ? OBSERVED.native : OBSERVED.code),
      );
      continue;
    }
    if (id === 'constitution') {
      // (F): observed on the Sunday preceding the day, or on the day when it is a Sunday.
      const sunday = sundayFrom(date, -1);
      out.push(
        sunday === date ? holiday(id, date, null) : holiday(id, sunday, OBSERVED.constitution),
      );
      continue;
    }
    out.push(holiday(id, date, null));
    if (weekday === SUNDAY && SUNDAY_TO_MONDAY.has(id)) {
      out.push(holiday(id, addDays(date, 1), OBSERVED.monday));
    }
    if (weekdayOf(date) === SATURDAY && SATURDAY_TO_FRIDAY.has(id) && id !== 'new_year') {
      out.push(holiday(id, addDays(date, -1), OBSERVED.friday));
    }
  }
  // (C) keeps a New Year's Day that falls on a Saturday on the Friday before: 31 December.
  const nextNewYear = day(year + 1, '01-01');
  if (weekdayOf(nextNewYear) === SATURDAY) {
    out.push(holiday('new_year', addDays(nextNewYear, -1), OBSERVED.friday));
  }
  return out;
}

/**
 * Arizona's legal holidays of `year` (1-301), each day the section names and each day its
 * subsections observe one on. RangeError outside 2021 to 2100.
 */
export function azHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const holidays = daysOf(year);
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
