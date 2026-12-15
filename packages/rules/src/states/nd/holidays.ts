// North Dakota's holidays, the calendar every family of the state computes with (D-950). The
// election code has no computation-of-time section of its own; the Century Code's general rules
// apply: the last day of a period that is a holiday is excluded (N.D.C.C. § 1-02-15), and an act
// appointed for a day that falls on a Saturday or a holiday may be done on the next business day
// (§ 1-03-05). The holidays are those of § 1-03-01, with § 1-03-02's Monday after a January 1,
// July 4, November 11 or December 25 that falls on a Sunday and § 1-03-02.1's Friday before one
// that falls on a Saturday. Every Sunday (§ 1-03-01(1)) is not listed, since no weekend day is a
// business day anyway; nor is a day the President or the Governor appoints (§ 1-03-01(12)), which
// no rule can know ahead. The calendar is given from 2021, the year before the first contest the
// state's rules serve.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  easterSunday,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'ND';

/** The first and last years the calendar is given for. */
export const ND_HOLIDAYS_FIRST_YEAR = 2021;
export const ND_HOLIDAYS_LAST_YEAR = 2100;

/** Chapter 1-03 of the Century Code, the holidays, as the Legislative Assembly publishes it. */
export const ND_CHAPTER_1_03 = 'https://ndlegis.gov/cencode/t01c03.pdf';
const VALID_FROM: IsoDate = '2021-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: ND_CHAPTER_1_03, quote, validFrom: VALID_FROM, validTo: null };
}

/** § 1-03-02: the Monday after a fixed holiday that falls on a Sunday. */
export const ND_SUNDAY_RULE: Citation = cite(
  'N.D.C.C. § 1-03-02',
  'If the first day of January, the fourth day of July, the eleventh day of November, or the twenty-fifth day of December falls upon a Sunday, the Monday following shall be the holiday.',
);
/** § 1-03-02.1: the Friday before a fixed holiday that falls on a Saturday. */
export const ND_SATURDAY_RULE: Citation = cite(
  'N.D.C.C. § 1-03-02.1',
  'If any of the holidays enumerated in section 1-03-02 fall on a Saturday, the Friday immediately before shall be the holiday.',
);
/** § 1-03-05: an act due on a Saturday or a holiday may be done on the next business day. */
export const ND_NEXT_BUSINESS_DAY: Citation = cite(
  'N.D.C.C. § 1-03-05',
  'Whenever an act of a secular nature, other than a work of necessity or mercy, is appointed by law or contract to be performed upon a particular day, that falls upon a Saturday or a holiday, the act may be performed upon the next business day with the same effect as if it had been performed upon the day appointed.',
);

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  readonly quote: string;
  /** A fixed date that §§ 1-03-02 and 1-03-02.1 move off a Sunday or a Saturday. */
  readonly observed: boolean;
};

/** The holidays of § 1-03-01(2) to (11), each with the words that name it. */
const RULES: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    dateOf: (y) => dateIn(y, 1, 1),
    quote: "2. The first day of January, which is New Year's Day.",
    observed: true,
  },
  {
    name: 'Martin Luther King Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    quote:
      '3. The third Monday of January, which is Martin Luther King Day, in recognition of the life, legacy, and dream of Martin Luther King, Jr.',
    observed: false,
  },
  {
    name: 'Washington’s Birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    quote: '4. The third Monday in February, in recognition of the birthday of George Washington.',
    observed: false,
  },
  {
    name: 'Good Friday',
    dateOf: (y) => addDays(easterSunday(y), -2),
    quote: '5. The Friday next preceding Easter Sunday and commonly known as Good Friday.',
    observed: false,
  },
  {
    name: 'Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    quote: '6. The last Monday in May, which is Memorial Day.',
    observed: false,
  },
  {
    name: 'Independence Day',
    dateOf: (y) => dateIn(y, 7, 4),
    quote:
      '7. The fourth day of July, which is the anniversary of the Declaration of Independence.',
    observed: true,
  },
  {
    name: 'Labor Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    quote: '8. The first Monday in September, which is Labor Day.',
    observed: false,
  },
  {
    name: 'Veterans’ Day',
    dateOf: (y) => dateIn(y, 11, 11),
    quote: "9. The eleventh day of November, which is Veterans' Day.",
    observed: true,
  },
  {
    name: 'Thanksgiving Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    quote: '10. The fourth Thursday in November, which is Thanksgiving Day.',
    observed: false,
  },
  {
    name: 'Christmas Day',
    dateOf: (y) => dateIn(y, 12, 25),
    quote: '11. The twenty-fifth day of December, which is Christmas Day.',
    observed: true,
  },
];

/** The holidays a year's rules give, with the Monday or Friday a fixed holiday moves to. */
function holidaysOf(year: number): Holiday[] {
  const out: Holiday[] = [];
  for (const rule of RULES) {
    const date = rule.dateOf(year);
    out.push({ date, name: rule.name, citation: cite('N.D.C.C. § 1-03-01', rule.quote) });
    if (rule.observed && weekdayOf(date) === SUNDAY) {
      out.push({ date: addDays(date, 1), name: rule.name, citation: ND_SUNDAY_RULE });
    }
    if (rule.observed && weekdayOf(date) === SATURDAY) {
      out.push({ date: addDays(date, -1), name: rule.name, citation: ND_SATURDAY_RULE });
    }
  }
  return out;
}

/** North Dakota's holidays of N.D.C.C. ch. 1-03 in `year`, by date. RangeError outside 2021 to 2100. */
export function ndHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < ND_HOLIDAYS_FIRST_YEAR || year > ND_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  // A January 1 on a Saturday makes the Friday before, in the year before, a holiday; a December
  // 25 on a Sunday makes the Monday after, in the same year.
  const holidays = [year - 1, year, year + 1]
    .flatMap((y) => (y < ND_HOLIDAYS_FIRST_YEAR || y > ND_HOLIDAYS_LAST_YEAR ? [] : holidaysOf(y)))
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
