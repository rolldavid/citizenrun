// Missouri's holidays for the election code's deadlines (PIPE-rules-api; D-330). The election code
// moves a filing deadline only where a section says so, and the section that does (RSMo 115.127.5,
// the closing day of filing for a political subdivision or special district office) moves it off
// "a state or federal holiday". So the list is the public holidays of RSMo 9.010, with a holiday
// that falls on a Sunday kept on the Monday after (a Saturday holiday is not moved), and beside
// them every federal legal public holiday as 5 U.S.C. 6103 observes it (a Saturday holiday on the
// Friday before). A day both lists name is listed once, under RSMo 9.010. The 2022 amendment of
// RSMo 9.010 (in force 28 August 2022) added the nineteenth day of June; before it the section
// named the other twelve days.
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  federalHolidays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MO';
const SECTION = 'RSMo 9.010';
const SECTION_NOW = 'https://revisor.mo.gov/main/OneSection.aspx?section=9.010';
const SECTION_1986 = 'https://revisor.mo.gov/main/OneSection.aspx?section=9.010&bid=263';
/** The 2022 text of RSMo 9.010 is in force from this day; the 1986 text before it. */
const AMENDED_ON: IsoDate = '2022-08-28';

/** The first year the list serves: the year before the earliest election year of the rules. */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

const QUOTE_NOW =
  'The first day of January, the third Monday of January, the twelfth day of February, the third Monday in February, the eighth day of May, the last Monday in May, the nineteenth day of June, the fourth day of July, the first Monday in September, the second Monday in October, the eleventh day of November, the fourth Thursday in November, and the twenty-fifth of December, are declared and established public holidays; and when any of such holidays falls upon Sunday, the Monday next following shall be considered the holiday.';
const QUOTE_1986 =
  'The first day of January, the third Monday of January, the twelfth day of February, the third Monday in February, the eighth day of May, the last Monday in May, the fourth day of July, the first Monday in September, the second Monday in October, the eleventh day of November, the fourth Thursday in November, and the twenty-fifth of December, are declared and established public holidays; and when any of such holidays falls upon Sunday, the Monday next following shall be considered the holiday.';

const CURRENT: Citation = {
  citation: SECTION,
  sourceUrl: SECTION_NOW,
  quote: QUOTE_NOW,
  validFrom: AMENDED_ON,
  validTo: null,
};
const BEFORE_2022: Citation = {
  citation: SECTION,
  sourceUrl: SECTION_1986,
  quote: QUOTE_1986,
  validFrom: '1986-08-28',
  validTo: '2022-08-27',
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A holiday that falls on a Sunday is the Monday next following (RSMo 9.010). */
function sundayToMonday(date: IsoDate): IsoDate {
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

/** The days RSMo 9.010 names in `year`, in its order, each on the day it is kept. */
function stateDays(year: number): readonly Holiday[] {
  const named: [IsoDate, string][] = [
    [dateIn(year, 1, 1), 'New Year’s Day'],
    [nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King Jr. Day'],
    [dateIn(year, 2, 12), 'Lincoln’s Birthday'],
    [nthWeekdayOfMonth(year, 2, MONDAY, 3), 'Washington’s Birthday'],
    [dateIn(year, 5, 8), 'Truman Day'],
    [nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'],
    [dateIn(year, 6, 19), 'Juneteenth'],
    [dateIn(year, 7, 4), 'Independence Day'],
    [nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'],
    [nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'],
    [dateIn(year, 12, 25), 'Christmas Day'],
  ];
  const out: Holiday[] = [];
  for (const [statutory, name] of named) {
    const date = sundayToMonday(statutory);
    // Juneteenth is a state holiday only under the 2022 text.
    if (name === 'Juneteenth' && statutory < AMENDED_ON) {
      continue;
    }
    out.push({ date, name, citation: date < AMENDED_ON ? BEFORE_2022 : CURRENT });
  }
  return out;
}

/**
 * The holidays of `year`: RSMo 9.010's days and the federal observed days, sorted by date. Throws
 * RangeError outside 2021 to 2100.
 */
export function moHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const state = stateDays(year);
  const taken = new Set(state.map((h) => h.date));
  const federal = federalHolidays(year).filter((h) => !taken.has(h.date));
  const holidays = [...state, ...federal].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  return { state: STATE, year, holidays };
}
