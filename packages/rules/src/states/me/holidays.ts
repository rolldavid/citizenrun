// Maine's legal holidays, the "legal holiday" of the election code's computation-of-time section
// (21-A M.R.S. § 6, D-330). The section names the annual Thanksgiving only as the day designated
// for it, and the statute gives no rule for that day, so the list leaves it out. Each holiday cites
// the text of 4 M.R.S. § 1051 in force on its date.
import { MONDAY, SUNDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'ME';
const LAWS = 'https://lldc.mainelegislature.org/Open/Laws/2021';

const COMMON_TEXT =
  'The Chief Justice of the Supreme Judicial Court may order that court be held on a legal holiday when the Chief Justice finds that the interests of justice and judicial economy in any particular case will be served. ' +
  'The public offices in county buildings may be closed to business on the holidays named in this section. ' +
  'When any one of the holidays named in this section falls on Sunday, the Monday following must be observed as a holiday, with all the privileges applying to any of the days named in this section.';

/** The section as PL 2021, c. 293 re-enacted it, in force from 21 June 2021: no Juneteenth. */
export const ME_LEGAL_HOLIDAYS_JUNE_2021: Citation = {
  citation: '4 M.R.S. § 1051 (PL 2021, c. 293, Pt. A, § 1)',
  sourceUrl: `${LAWS}/2021_PL_c293.pdf`,
  quote:
    "Court may not be held on Sunday or any day designated for the annual Thanksgiving; New Year's Day, January 1st; Martin Luther King, Jr., Day, the 3rd Monday in January; Washington's Birthday, the 3rd Monday in February; Patriot's Day, the 3rd Monday in April; Memorial Day, the last Monday in May, but if the Federal Government designates May 30th as the date for observance of Memorial Day, the 30th of May; the 4th of July; Labor Day, the first Monday of September; Indigenous Peoples Day, the 2nd Monday in October; Veterans Day, November 11th; or Christmas Day. " +
    COMMON_TEXT,
  validFrom: '2021-06-21',
  validTo: '2021-10-17',
};

/** The section as PL 2021, c. 140 re-enacted it, in force from 18 October 2021: Juneteenth added. */
export const ME_LEGAL_HOLIDAYS_OCTOBER_2021: Citation = {
  citation: '4 M.R.S. § 1051 (PL 2021, c. 140, § 1)',
  sourceUrl: `${LAWS}/2021_PL_c140.pdf`,
  quote:
    "Court may not be held on Sunday or any day designated for the annual Thanksgiving; New Year's Day, January 1st; Martin Luther King, Jr., Day, the 3rd Monday in January; Washington's Birthday, the 3rd Monday in February; Patriot's Day, the 3rd Monday in April; Memorial Day, the last Monday in May, but if the Federal Government designates May 30th as the date for observance of Memorial Day, the 30th of May; Juneteenth, June 19th; the 4th of July; Labor Day, the first Monday of September; Indigenous Peoples Day, the 2nd Monday in October; Veterans Day, November 11th; or on Christmas Day. " +
    COMMON_TEXT,
  validFrom: '2021-10-18',
  validTo: '2022-05-01',
};

/** The section as PL 2021, c. 676 left it, in force from 2 May 2022 (the current text). */
export const ME_LEGAL_HOLIDAYS: Citation = {
  citation: '4 M.R.S. § 1051',
  sourceUrl: 'https://legislature.maine.gov/statutes/4/title4sec1051-1.html',
  quote:
    "Court may not be held on Sunday or any day designated for the annual Thanksgiving; New Year's Day, January 1st; Martin Luther King, Jr., Day, the 3rd Monday in January; Washington's Birthday, the 3rd Monday in February; Patriot's Day, the 3rd Monday in April; Memorial Day, the last Monday in May, but if the Federal Government designates May 30th as the date for observance of Memorial Day, the 30th of May; Juneteenth, June 19th; the 4th of July; Labor Day, the first Monday of September; Indigenous Peoples Day, the 2nd Monday in October; Veterans Day, November 11th; or on Christmas Day. " +
    COMMON_TEXT,
  validFrom: '2022-05-02',
  validTo: null,
};

const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;
/** Juneteenth is a legal holiday from PL 2021, c. 140's effective day. */
const JUNETEENTH_FROM: IsoDate = '2021-10-18';

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** A holiday on a Sunday is observed on the Monday following; the section moves no other day. */
function observed(date: IsoDate): IsoDate {
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

/**
 * The text in force on `date`. A day of 2021 before 21 June falls under the 2019 amendments, which
 * PL 2021, c. 293 restated as it found them; it is cited to that restatement.
 */
function textOn(date: IsoDate): Citation {
  if (date >= ME_LEGAL_HOLIDAYS.validFrom) {
    return ME_LEGAL_HOLIDAYS;
  }
  return date >= ME_LEGAL_HOLIDAYS_OCTOBER_2021.validFrom
    ? ME_LEGAL_HOLIDAYS_OCTOBER_2021
    : ME_LEGAL_HOLIDAYS_JUNE_2021;
}

/**
 * Maine's legal holidays of `year` with their observed dates. Memorial Day is the last Monday in
 * May: the federal list (5 U.S.C. 6103) designates that Monday, not May 30th. RangeError outside
 * 2021 to 2100.
 */
export function meHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const juneteenth = dateIn(year, 6, 19);
  const days: readonly { date: IsoDate; name: string }[] = [
    { date: dateIn(year, 1, 1), name: "New Year's Day" },
    { date: nthWeekdayOfMonth(year, 1, MONDAY, 3), name: 'Martin Luther King, Jr., Day' },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: "Washington's Birthday" },
    { date: nthWeekdayOfMonth(year, 4, MONDAY, 3), name: "Patriot's Day" },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
    ...(juneteenth >= JUNETEENTH_FROM ? [{ date: juneteenth, name: 'Juneteenth' }] : []),
    { date: dateIn(year, 7, 4), name: 'the 4th of July' },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Indigenous Peoples Day' },
    { date: dateIn(year, 11, 11), name: 'Veterans Day' },
    { date: dateIn(year, 12, 25), name: 'Christmas Day' },
  ];
  const holidays: Holiday[] = days.map(({ date, name }) => ({
    date: observed(date),
    name,
    citation: textOn(date),
  }));
  return { state: STATE, year, holidays };
}
