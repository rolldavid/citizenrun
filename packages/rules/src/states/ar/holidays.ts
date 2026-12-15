// Arkansas's holidays for the election code's deadlines (PIPE-rules-api; D-330). Ark. Code § 7-1-108
// advances a deadline that falls on a Saturday, a Sunday or a legal holiday to the next business
// day, and the Secretary of State's election calendars read "legal holiday" as "an official state
// holiday and an official federal holiday in which the deadline is affected by the availability of
// mail services through the United States Postal Service". So the list is the state holidays of
// Ark. Code §§ 1-5-101 to 104 as the Office of Personnel Management's holiday policy lists them
// (the employee's birthday aside, which closes no office), each kept on the day the policy
// observes it (a Saturday holiday on the Friday before, a Sunday holiday on the Monday after), and
// beside them every federal legal public holiday as 5 U.S.C. 6103 observes it. A day both lists
// name is listed once, as a state holiday.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  federalHolidays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'AR';

/** The first year the list serves: the year before the earliest election year of the rules. */
const FIRST_SERVED_YEAR = 2019;
const LAST_SERVED_YEAR = 2100;
/** `federalHolidays` serves from this year; before it, the federal days are worked here. */
const FIRST_FEDERAL_LIST_YEAR = 2021;

const POLICY_URL =
  'https://sas.arkansas.gov/wp-content/uploads/52-Holidays-and-Birthday-Leave-5.23.2025.pdf';
const POLICY_LIST =
  'Arkansas state government observes the following holidays: New Year’s Day January 1 Dr. Martin Luther King, Jr. Birthday The third Monday in January George Washington’s Birthday and Daisy Gatson Bates Day The third Monday in February Memorial Day The last Monday in May Independence Day July 4 Labor Day The first Monday in September Veterans Day November 11 Thanksgiving Day The fourth Thursday in November Christmas Eve December 24 Christmas Day December 25';
const POLICY_OBSERVED =
  'Holidays which occur on a Saturday will be observed on the preceding Friday. Holidays which occur on a Sunday will be observed on the following Monday.';

const STATE_HOLIDAYS: Citation = {
  citation: 'Ark. Code §§ 1-5-101 to 104',
  sourceUrl: POLICY_URL,
  quote: POLICY_LIST,
  validFrom: '2019-01-01',
  validTo: null,
};
const OBSERVED: Citation = {
  citation: 'Ark. Code §§ 1-5-101 to 104',
  sourceUrl: POLICY_URL,
  quote: POLICY_OBSERVED,
  validFrom: '2019-01-01',
  validTo: null,
};
/** Columbus Day before `federalHolidays` serves; the section's words for it are unchanged since. */
const FEDERAL_BEFORE_2021: Citation = {
  citation: '5 U.S.C. 6103',
  sourceUrl: 'https://uscode.house.gov/us/usc/t5/s6103/',
  quote: 'Columbus Day, the second Monday in October.',
  validFrom: '2019-01-01',
  validTo: '2020-12-31',
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The day the policy observes a holiday on: Saturday to the Friday before, Sunday to the Monday after. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return addDays(date, -1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

/** The state holidays whose statutory day falls in `year`, each on its observed day. */
function statutoryDays(year: number): readonly [IsoDate, string][] {
  return [
    [dateIn(year, 1, 1), 'New Year’s Day'],
    [nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Dr. Martin Luther King, Jr. Birthday'],
    [
      nthWeekdayOfMonth(year, 2, MONDAY, 3),
      'George Washington’s Birthday and Daisy Gatson Bates Day',
    ],
    [nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'],
    [dateIn(year, 7, 4), 'Independence Day'],
    [nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'],
    [dateIn(year, 12, 24), 'Christmas Eve'],
    [dateIn(year, 12, 25), 'Christmas Day'],
  ];
}

/** The state holidays observed in `year` (New Year's Day of the next year may be observed on 31 December). */
function stateDays(year: number): readonly Holiday[] {
  const prefix = `${String(year).padStart(4, '0')}-`;
  const out: Holiday[] = [];
  const seen = new Set<IsoDate>();
  for (const y of [year, year + 1]) {
    for (const [statutory, name] of statutoryDays(y)) {
      const date = observed(statutory);
      if (!date.startsWith(prefix) || seen.has(date)) {
        continue;
      }
      seen.add(date);
      out.push({ date, name, citation: date === statutory ? STATE_HOLIDAYS : OBSERVED });
    }
  }
  return out;
}

/** The federal observed days of `year` that are not already state holidays. */
function federalDays(year: number, taken: ReadonlySet<IsoDate>): readonly Holiday[] {
  if (year >= FIRST_FEDERAL_LIST_YEAR) {
    return federalHolidays(year).filter((h) => !taken.has(h.date));
  }
  // 2019 and 2020: of the federal days of 5 U.S.C. 6103 then in force, only Columbus Day is not
  // also a state holiday (Juneteenth was added in 2021).
  const columbus = nthWeekdayOfMonth(year, 10, MONDAY, 2);
  return taken.has(columbus)
    ? []
    : [{ date: columbus, name: 'Columbus Day', citation: FEDERAL_BEFORE_2021 }];
}

/**
 * The holidays of `year`: the state's observed days and the federal observed days, sorted by date.
 * Throws RangeError outside 2019 to 2100.
 */
export function arHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const state = stateDays(year);
  const taken = new Set(state.map((h) => h.date));
  const holidays = [...state, ...federalDays(year, taken)].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  return { state: STATE, year, holidays };
}
