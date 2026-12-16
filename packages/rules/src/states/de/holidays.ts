// Delaware's legal holidays for the computation of time (15 Del. C. § 102, D-330): "all deadlines in
// this title that fall on a Saturday, Sunday or holiday shall be the next official business day at
// 4:30 p.m.". The legal holidays are those of 1 Del. C. § 501, with its rules for a day that falls on
// a Sunday (the Monday following) or on a Saturday (the Friday preceding). Saturdays, which the
// section also makes legal holidays, are never business days for the roll and are not listed.
// Return Day, a legal holiday "In Sussex County" only, is left out (a holiday observed in one county
// only, D-330): no statewide deadline moves for it. Juneteenth entered the section by 83 Del. Laws,
// c. 257, approved October 27, 2021, so it is a legal holiday from 2022. The year before the first
// contest year served (2022) is served too, for the roll checks that span a year's end.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  easterSunday,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'DE';
const TITLE_1_CHAPTER_5 = 'https://delcode.delaware.gov/title1/c005/index.html';
const TITLE_15_CHAPTER_1 = 'https://delcode.delaware.gov/title15/c001/index.html';

/** The text read is the section in force; no year before 2021 is served. */
const FIRST_YEAR = 2021;
/** 83 Del. Laws, c. 257, approved October 27, 2021: Juneteenth is a legal holiday from 2022. */
const JUNETEENTH_FROM = 2022;
const LAST_YEAR = 2100;
const SERVED_FROM: IsoDate = '2021-01-01';

/** 1 Del. C. § 501(a) and (b): the days it designates and its Sunday and Saturday rules. */
export const DE_LEGAL_HOLIDAYS: Citation = {
  citation: '1 Del. C. § 501',
  sourceUrl: TITLE_1_CHAPTER_5,
  quote:
    '(a) The following days shall be legal holidays in this State: (1) January 1, known as New Year’s Day. (2) The third Monday in January, known as Martin Luther King, Jr. Day. (3) Good Friday. (4) June 19, known as Juneteenth. (5) July 4, known as Independence Day. (6) The first Monday in September, known as Labor Day. (7) November 11, known as Veterans Day. (8) The fourth Thursday in November, known as Thanksgiving Day. (9) The Friday following Thanksgiving Day. (10) December 25, known as Christmas. (11) Saturdays. (12) The day of the General Election as it biennially occurs; and (13) In Sussex County, Return Day, the second day after the General Election, after 12:00 Noon. (b) If any of the legal holidays fall on Sunday, the Monday following shall be a legal holiday. If any of the legal holidays other than Saturday fall on Saturday, the Friday preceding shall be a legal holiday.',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** 1 Del. C. § 501(c): Memorial Day. */
export const DE_MEMORIAL_DAY: Citation = {
  citation: '1 Del. C. § 501(c)',
  sourceUrl: TITLE_1_CHAPTER_5,
  quote:
    '(c) The last Monday in May shall be the legal holiday, known as Memorial Day, in the State.',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** 15 Del. C. § 102: the computation of time the election laws' deadlines follow. */
export const DE_COMPUTATION_OF_TIME: Citation = {
  citation: '15 Del. C. § 102',
  sourceUrl: TITLE_15_CHAPTER_1,
  quote:
    'Except for deadlines that are specifically set on a Saturday, Sunday or a holiday, all deadlines in this title that fall on a Saturday, Sunday or holiday shall be the next official business day at 4:30 p.m.',
  validFrom: SERVED_FROM,
  validTo: null,
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A fixed-date day: the Monday following when it is a Sunday, the Friday preceding when a Saturday. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  return weekday === SATURDAY ? addDays(date, -1) : date;
}

function holiday(date: IsoDate, name: string, citation: Citation = DE_LEGAL_HOLIDAYS): Holiday {
  return { date, name, citation };
}

/** The fixed-date days of `year`, before the Sunday and Saturday rules. */
function fixedDays(year: number): readonly [IsoDate, string][] {
  return [
    [dateIn(year, 1, 1), 'New Year’s Day'],
    ...(year >= JUNETEENTH_FROM ? [[dateIn(year, 6, 19), 'Juneteenth'] as [IsoDate, string]] : []),
    [dateIn(year, 7, 4), 'Independence Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [dateIn(year, 12, 25), 'Christmas'],
  ];
}

/**
 * Delaware's legal holidays of `year`, in date order, Saturdays and Sussex County's Return Day left
 * out: each holiday whose observed day falls in `year` (so New Year's Day of the next year, on a
 * Saturday, is kept on this year's 31 December). RangeError outside 2021 to 2100.
 */
export function deHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const fixed = [...fixedDays(year), ...fixedDays(year + 1).slice(0, 1)]
    .map(([date, name]) => {
      const day = observed(date);
      return holiday(day, day === date ? name : `${name} (observed)`);
    })
    .filter((h) => h.date.startsWith(String(year)));
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  const holidays = [
    ...fixed,
    holiday(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King, Jr. Day'),
    holiday(addDays(easterSunday(year), -2), 'Good Friday'),
    holiday(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day', DE_MEMORIAL_DAY),
    holiday(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    holiday(thanksgiving, 'Thanksgiving Day'),
    holiday(addDays(thanksgiving, 1), 'The Friday following Thanksgiving Day'),
    // "The day of the General Election as it biennially occurs" (Del. Const. art. V, § 1: even years).
    ...(year % 2 === 0 ? [holiday(novemberElectionDay(year), 'General Election Day')] : []),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
