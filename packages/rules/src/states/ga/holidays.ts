// Georgia's legal holidays, the calendar every family of the state computes with (D-950). Election
// Code § 21-2-14 moves the last day for an act that falls on a Saturday, Sunday or legal holiday to
// the next business day, and § 1-4-1(a)(1) makes legal holidays of the days the federal government
// had designated as of 1 January 2022 (as of 1 January 1984 before the 2022 amendment, in force
// from 4 April 2022). The calendar is the federal list with its weekend rule, without Juneteenth
// before that amendment. The days the Governor designates under § 1-4-1(a)(2) have no rule in the
// Code and are not listed; leaving a holiday out never gives a later deadline than the statute's.
// The calendar serves 2020, the year before the earliest fixture year (2021), whose days are worked
// here from 5 U.S.C. 6103 because `federalHolidays` starts in 2021.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  federalHolidays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'GA';

/** The first and last years the calendar is given for. */
export const GA_HOLIDAYS_FIRST_YEAR = 2020;
export const GA_HOLIDAYS_LAST_YEAR = 2100;
/** The first year `federalHolidays` serves. */
const FIRST_FEDERAL_YEAR = 2021;

const TITLE_1_SUPPLEMENT =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t1-3-(v3)-pdf.pdf?sfvrsn=d5cb9302_0';

/** The day the 2022 amendment of § 1-4-1(a)(1) took effect. */
const AMENDED_ON: IsoDate = '2022-04-04';
const JUNETEENTH = 'Juneteenth National Independence Day';

/** § 1-4-1(a)(1) as amended in 2022. */
export const GA_HOLIDAYS_RULE: Citation = {
  citation: 'O.C.G.A. § 1-4-1(a)(1)',
  sourceUrl: TITLE_1_SUPPLEMENT,
  quote:
    '(a) The State of Georgia shall recognize and observe as public and legal holidays: (1) All days which have been designated as of January 1, 2022, as public and legal holidays by the federal government; and',
  validFrom: AMENDED_ON,
  validTo: null,
};

/** § 1-4-1(a)(1) before the 2022 amendment, as the Code's amendment note states it. */
export const GA_HOLIDAYS_RULE_1984: Citation = {
  citation: 'O.C.G.A. § 1-4-1(a)(1) (before Ga. L. 2022, p. 73)',
  sourceUrl: TITLE_1_SUPPLEMENT,
  quote:
    'The 2022 amendment, effective April 4, 2022, substituted “January 1, 2022” for “January 1, 1984” in paragraph (a)(1);',
  validFrom: '2020-01-01',
  validTo: '2022-04-03',
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The federal days designated as of 1 January 1984, on their statutory dates in `year`. */
function designatedBy1984(year: number): readonly { date: IsoDate; name: string }[] {
  return [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day' },
    { date: nthWeekdayOfMonth(year, 1, MONDAY, 3), name: 'Birthday of Martin Luther King, Jr.' },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: 'Washington’s Birthday' },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
    { date: dateIn(year, 7, 4), name: 'Independence Day' },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day' },
    { date: dateIn(year, 11, 11), name: 'Veterans Day' },
    { date: nthWeekdayOfMonth(year, 11, THURSDAY, 4), name: 'Thanksgiving Day' },
    { date: dateIn(year, 12, 25), name: 'Christmas Day' },
  ];
}

/** The federal weekend rule: a Saturday holiday on the Friday before, a Sunday one on the Monday. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

/**
 * The federal list with its weekend rule for a year before `federalHolidays` serves: every observed
 * date of the days designated as of 1 January 1984 that falls in `year`.
 */
function federalDaysBefore2021(year: number): readonly { date: IsoDate; name: string }[] {
  const prefix = `${String(year).padStart(4, '0')}-`;
  return [...designatedBy1984(year), ...designatedBy1984(year + 1)]
    .map(({ date, name }) => ({ date: observed(date), name }))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Georgia's legal holidays observed in `year`, by date. RangeError outside 2020 to 2100. */
export function gaHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < GA_HOLIDAYS_FIRST_YEAR || year > GA_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const federal = year >= FIRST_FEDERAL_YEAR ? federalHolidays(year) : federalDaysBefore2021(year);
  const holidays: Holiday[] = federal
    .filter((holiday) => holiday.name !== JUNETEENTH || holiday.date >= AMENDED_ON)
    .map((holiday) => ({
      date: holiday.date,
      name: holiday.name,
      citation: holiday.date >= AMENDED_ON ? GA_HOLIDAYS_RULE : GA_HOLIDAYS_RULE_1984,
    }));
  return { state: STATE, year, holidays };
}
