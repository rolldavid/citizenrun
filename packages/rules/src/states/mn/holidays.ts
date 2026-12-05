// Minnesota's legal holidays (Minn. Stat. 645.44, subd. 5), the holidays Minn. Stat. 645.15's
// computation of time omits when a period's last day falls on one, and the state holidays of
// Minn. Stat. 204C.33, subd. 3. Every family of Minnesota's rules module rolls on this calendar.
import type { StateHolidays } from '../../compose.ts';
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MN';
const SECTION = 'https://www.revisor.mn.gov/statutes/cite/645.44';
const SECTION_2022 = 'https://www.revisor.mn.gov/statutes/2022/cite/645.44';

/**
 * Laws 2023, chapter 5, section 2 added Juneteenth; Laws 2023, chapter 62, article 2, section 117
 * made it effective the day following final enactment, which was February 3, 2023. Section 115 of
 * that article renamed Christopher Columbus Day, effective the day after its own final enactment
 * on May 24, 2023.
 */
const JUNETEENTH_FROM: IsoDate = '2023-02-04';
const INDIGENOUS_PEOPLES_DAY_FROM: IsoDate = '2023-05-25';

/** The first and last years the calendar serves. */
export const MN_HOLIDAYS_FIRST_YEAR = 2019;
export const MN_HOLIDAYS_LAST_YEAR = 2100;

/** The 2022 edition's text, before Juneteenth: in force until February 3, 2023. */
const BEFORE_JUNETEENTH: Citation = {
  citation: 'Minn. Stat. 645.44, subd. 5 (2022)',
  sourceUrl: SECTION_2022,
  quote:
    "\"Holiday\" includes New Year's Day, January 1; Martin Luther King's Birthday, the third Monday in January; Washington's and Lincoln's Birthday, the third Monday in February; Memorial Day, the last Monday in May; Independence Day, July 4; Labor Day, the first Monday in September; Christopher Columbus Day, the second Monday in October; Veterans Day, November 11; Thanksgiving Day, the fourth Thursday in November; and Christmas Day, December 25; provided, when New Year's Day, January 1; or Independence Day, July 4; or Veterans Day, November 11; or Christmas Day, December 25; falls on Sunday, the following day shall be a holiday and, provided, when New Year's Day, January 1; or Independence Day, July 4; or Veterans Day, November 11; or Christmas Day, December 25; falls on Saturday, the preceding day shall be a holiday.",
  validFrom: `${String(MN_HOLIDAYS_FIRST_YEAR)}-01-01`,
  validTo: '2023-02-03',
};

/** The text in force since Laws 2023, chapter 5 (Juneteenth) and chapter 62 (Indigenous Peoples Day). */
const WITH_JUNETEENTH: Citation = {
  citation: 'Minn. Stat. 645.44, subd. 5(a)',
  sourceUrl: SECTION,
  quote:
    "(a) \"Holiday\" includes New Year's Day, January 1; Martin Luther King's Birthday, the third Monday in January; Washington's and Lincoln's Birthday, the third Monday in February; Memorial Day, the last Monday in May; Juneteenth, June 19; Independence Day, July 4; Labor Day, the first Monday in September; Indigenous Peoples Day, the second Monday in October; Veterans Day, November 11; Thanksgiving Day, the fourth Thursday in November; and Christmas Day, December 25; provided, when New Year's Day, January 1; or Juneteenth, June 19; or Independence Day, July 4; or Veterans Day, November 11; or Christmas Day, December 25; falls on Sunday, the following day shall be a holiday and, provided, when New Year's Day, January 1; or Juneteenth, June 19; or Independence Day, July 4; or Veterans Day, November 11; or Christmas Day, December 25; falls on Saturday, the preceding day shall be a holiday.",
  validFrom: JUNETEENTH_FROM,
  validTo: null,
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** A fixed-date holiday on a Sunday is held the following day, on a Saturday the preceding day. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  if (weekday === SATURDAY) {
    return addDays(date, -1);
  }
  return date;
}

type Listed = { readonly date: IsoDate; readonly name: string };

/** The holidays of `year`'s statutory dates, with the fixed-date ones moved off a weekend. */
function listed(year: number): readonly Listed[] {
  const fixed = (month: number, day: number, name: string): Listed => ({
    date: observed(dateIn(year, month, day)),
    name,
  });
  const out: Listed[] = [
    fixed(1, 1, "New Year's Day"),
    { date: nthWeekdayOfMonth(year, 1, MONDAY, 3), name: "Martin Luther King's Birthday" },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: "Washington's and Lincoln's Birthday" },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
  ];
  const juneteenth = fixed(6, 19, 'Juneteenth');
  if (juneteenth.date >= JUNETEENTH_FROM) {
    out.push(juneteenth);
  }
  out.push(
    fixed(7, 4, 'Independence Day'),
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    {
      date: nthWeekdayOfMonth(year, 10, MONDAY, 2),
      name:
        dateIn(year, 10, 1) >= INDIGENOUS_PEOPLES_DAY_FROM
          ? 'Indigenous Peoples Day'
          : 'Christopher Columbus Day',
    },
    fixed(11, 11, 'Veterans Day'),
    { date: nthWeekdayOfMonth(year, 11, THURSDAY, 4), name: 'Thanksgiving Day' },
    fixed(12, 25, 'Christmas Day'),
  );
  return out;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < MN_HOLIDAYS_FIRST_YEAR || year > MN_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`MN: no holiday calendar for ${String(year)}`);
  }
}

/**
 * Minnesota's holidays held in `year`, in date order: each of the statute's dates of `year` and of
 * the next year whose held date falls in `year` (New Year's Day on a Saturday is held on the
 * preceding December 31), each with the text in force on its date.
 */
export function mnHolidayList(year: number): readonly Holiday[] {
  assertServed(year);
  const prefix = `${pad(year, 4)}-`;
  const next = year < MN_HOLIDAYS_LAST_YEAR ? listed(year + 1) : [];
  return [...listed(year), ...next]
    .filter((holiday) => holiday.date.startsWith(prefix))
    .map(({ date, name }) => ({
      date,
      name,
      citation: date >= JUNETEENTH_FROM ? WITH_JUNETEENTH : BEFORE_JUNETEENTH,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The state's holiday calendar, as `composeStateRules` and `partRulesForTest` take it. */
export const mnHolidays: StateHolidays = (year) => ({
  state: STATE,
  year,
  holidays: mnHolidayList(year),
});
