// Michigan's holidays, the calendar every family of the state computes with (D-950). The election
// law moves a thing "required by this act to be done by a day certain" off a "Saturday, Sunday or
// legal holiday" to the next secular day (MCL 168.13) without listing the holidays; the list is
// MCL 435.101(1), copied here from the Legislature's compilation, with MCL 435.102's rule that a
// January 1, February 12, June 19, July 4, November 11 or December 25 falling on a Sunday makes the
// Monday after a holiday. 2023 PA 54, in force from 12 July 2023, added June 19, Juneteenth, to both
// sections; the 2022 compilation of 1865 PA 124 lists the other days unchanged, so Juneteenth is
// given only from that day. The Saturday half-holiday of § 1(1)(m) is not listed: a Saturday is
// not a business day anyway. Before 2023 PA 54 the sections were last amended by 1984 PA 4
// (§ 435.101) and 1973 PA 97 (§ 435.102), as the Legislature's history notes give them, so the
// days below held unchanged from 2019. The calendar is given from 2019, the year before the
// earliest fixtured calendar (the Bureau of Elections' 2020 booklet, whose roll walk reads 2019).
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MI';

/** The first and last years the calendar is given for. */
export const MI_HOLIDAYS_FIRST_YEAR = 2019;
export const MI_HOLIDAYS_LAST_YEAR = 2100;

/** MCL 435.101, the holidays, as the Legislature publishes it. */
export const MI_MCL_435_101 = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-435-101';
/** MCL 435.102, the Monday after a holiday that falls on a Sunday. */
export const MI_MCL_435_102 = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-435-102';
const VALID_FROM: IsoDate = '2019-01-01';
/** 2023 PA 54 took effect on 12 July 2023. */
export const MI_JUNETEENTH_FROM: IsoDate = '2023-07-12';

/** § 435.102's Sunday rule. */
export const MI_SUNDAY_RULE: Citation = {
  citation: 'MCL 435.102',
  sourceUrl: MI_MCL_435_102,
  quote:
    'When January 1, February 12, June 19, July 4, November 11, or December 25 is a Sunday, the next succeeding Monday is a public holiday for the purposes aforesaid.',
  validFrom: MI_JUNETEENTH_FROM,
  validTo: null,
};

function cite(quote: string, validFrom: IsoDate = VALID_FROM): Citation {
  return { citation: 'MCL 435.101(1)', sourceUrl: MI_MCL_435_101, quote, validFrom, validTo: null };
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  readonly quote: string;
  /** A fixed date that § 435.102 moves to Monday when it falls on a Sunday. */
  readonly sundayMoves: boolean;
  readonly validFrom: IsoDate;
};

/** The holidays of § 435.101(1)(a) to (l), each with the words that name it. */
const RULES: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    dateOf: (y) => dateIn(y, 1, 1),
    quote: "(a) January 1, New Year's Day.",
    sundayMoves: true,
    validFrom: VALID_FROM,
  },
  {
    name: 'Martin Luther King, Jr. Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote:
      '(b) The third Monday of January in conjunction with the federal holiday, Martin Luther King, Jr. Day.',
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Lincoln’s Birthday',
    dateOf: (y) => dateIn(y, 2, 12),
    quote: "(c) February 12, Lincoln's Birthday.",
    sundayMoves: true,
    validFrom: VALID_FROM,
  },
  {
    name: 'Washington’s Birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote: "(d) The third Monday of February, Washington's Birthday.",
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    quote: '(e) The last Monday of May, Memorial or Decoration Day.',
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Juneteenth',
    dateOf: (y) => dateIn(y, 6, 19),
    quote: '(f) June 19, Juneteenth.',
    sundayMoves: true,
    validFrom: MI_JUNETEENTH_FROM,
  },
  {
    name: 'Independence Day',
    dateOf: (y) => dateIn(y, 7, 4),
    quote: '(g) July 4, Independence Day.',
    sundayMoves: true,
    validFrom: VALID_FROM,
  },
  {
    name: 'Labor Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    quote: '(h) The first Monday of September, Labor Day.',
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Columbus Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
    quote: '(i) The second Monday of October, Columbus Day.',
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Veterans Day',
    dateOf: (y) => dateIn(y, 11, 11),
    quote: '(j) November 11, Veterans Day.',
    sundayMoves: true,
    validFrom: VALID_FROM,
  },
  {
    name: 'Thanksgiving Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    quote: '(k) The fourth Thursday of November, Thanksgiving Day.',
    sundayMoves: false,
    validFrom: VALID_FROM,
  },
  {
    name: 'Christmas Day',
    dateOf: (y) => dateIn(y, 12, 25),
    quote: '(l) December 25, Christmas Day.',
    sundayMoves: true,
    validFrom: VALID_FROM,
  },
];

/** The Sunday rule's citation: the 2023 text, or the earlier one, which did not name June 19. */
function sundayRule(date: IsoDate): Citation {
  if (date >= MI_JUNETEENTH_FROM) {
    return MI_SUNDAY_RULE;
  }
  return {
    citation: 'MCL 435.102 (before 2023 PA 54)',
    sourceUrl:
      'https://www.legislature.mi.gov/documents/mcl/archive/2022/May/mcl-Act-124-of-1865.pdf',
    quote:
      'Whenever January 1; February 12; July 4; November 11; or December 25 shall fall upon Sunday, the next Monday following shall be deemed a public holiday for any or all of the purposes aforesaid.',
    validFrom: VALID_FROM,
    validTo: '2023-07-11',
  };
}

/** The holidays of one year's rules: each day, and the Monday § 435.102 adds after a Sunday one. */
function holidaysOf(year: number): Holiday[] {
  const out: Holiday[] = [];
  for (const rule of RULES) {
    const date = rule.dateOf(year);
    if (date < rule.validFrom) {
      continue;
    }
    out.push({ date, name: rule.name, citation: cite(rule.quote, rule.validFrom) });
    if (rule.sundayMoves && weekdayOf(date) === SUNDAY) {
      const monday = addDays(date, 1);
      out.push({ date: monday, name: rule.name, citation: sundayRule(date) });
    }
  }
  return out;
}

/** Michigan's holidays of MCL 435.101 and 435.102 in `year`, by date. RangeError outside 2019 to 2100. */
export function miHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < MI_HOLIDAYS_FIRST_YEAR || year > MI_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays = [year - 1, year]
    .flatMap((y) => (y < MI_HOLIDAYS_FIRST_YEAR ? [] : holidaysOf(y)))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
