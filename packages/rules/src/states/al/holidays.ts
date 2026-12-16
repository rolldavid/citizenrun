// Alabama's legal holidays, the calendar every family of the state computes with (D-950). Code of
// Alabama § 1-3-8 names the state holidays; the 2025 amendment (2025 Regular Session HB165,
// effective 1 June 2025) restated them, added Juneteenth and wrote the weekend rule into
// subsection (b): a Sunday holiday is observed the Monday after, a Saturday holiday the Friday
// before. The quotes are copied from the enrolled act as the Legislature publishes it, whose text
// layer prints the struck words of the old section beside the new ones. Before the amendment each
// holiday cites the old section's own line where the act prints one. Mardi Gras is a holiday only in
// Mobile and Baldwin Counties (§ 1-3-8(e)(1)) and is not on the state's calendar; Thanksgiving Day
// is the day the Governor designates, which every published calendar of the Secretary of State
// gives as the fourth Thursday in November. The old section's holidays and weekend rule stood
// unchanged from 2015 to the amendment: Act 2018-527, the one amendment between, added only
// subsection (g), Mrs. Rosa L. Parks Day, which each county and municipality may elect to observe.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'AL';

/** The first and last years the calendar is given for. */
export const AL_HOLIDAYS_FIRST_YEAR = 2015;
export const AL_HOLIDAYS_LAST_YEAR = 2100;

/** The enrolled 2025 act that restated § 1-3-8. */
export const AL_HOLIDAYS_ACT =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2025RS/HB165-enr.pdf';
/** The day the 2025 amendment took effect. */
export const AL_HOLIDAYS_AMENDED_ON: IsoDate = '2025-06-01';
const BEFORE_AMENDMENT_FROM: IsoDate = '2015-01-01';
const BEFORE_AMENDMENT_TO: IsoDate = '2025-05-31';

const SECTION = 'Ala. Code § 1-3-8(a)';
const SECTION_BEFORE = 'Ala. Code § 1-3-8(b) (before the 2025 amendment)';

/** § 1-3-8(b) as amended: the weekend rule. */
export const AL_WEEKEND_RULE: Citation = {
  citation: 'Ala. Code § 1-3-8(b)',
  sourceUrl: AL_HOLIDAYS_ACT,
  quote:
    '(b) If any holiday falls on Sunday, the following day is the holiday. If any holiday falls on Saturday, the preceding day is the holiday.',
  validFrom: AL_HOLIDAYS_AMENDED_ON,
  validTo: null,
};

type HolidayRule = {
  readonly name: string;
  readonly dateOf: (year: number) => IsoDate;
  /** The amended section's line. */
  readonly now: string;
  /** The old section's line as the act prints it; null when the act prints none of its own. */
  readonly before: string | null;
  /** The first day the holiday is a state holiday, when later than the calendar's start. */
  readonly since?: IsoDate;
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const RULES: readonly HolidayRule[] = [
  {
    name: 'New Year’s Day',
    dateOf: (y) => dateIn(y, 1, 1),
    now: "(1) New Year's Day, January 1.",
    before: null,
  },
  {
    name: 'Martin Luther King, Jr.’s birthday and Robert E. Lee’s birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    now: "(2) Martin Luther King, Jr.'s birthday, and Robert E. Lee's birthday, the third Monday in January.",
    before: "(1) Robert E. Lee's birthday - the third Monday in January.",
  },
  {
    name: 'George Washington’s birthday and Thomas Jefferson’s birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    now: "(3) George Washington's birthday, and Thomas Jefferson's birthday, Confederate Memorial Day, Nationalthe third Monday in February.",
    before: "(2) George Washington's birthday - the third Monday in February.",
  },
  {
    name: 'Confederate Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 4, MONDAY, 4),
    now: '(4) Confederate Memorial Day, the fourth Monday in April.',
    before: '(3) Confederate Memorial Day - the fourth Monday in April.',
  },
  {
    name: 'Memorial Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    now: '(5) Memorial Day, the last Monday in May.',
    before: '(8) National Memorial Day - the last Monday in May.',
  },
  {
    name: 'Jefferson Davis’ birthday',
    dateOf: (y) => nthWeekdayOfMonth(y, 6, MONDAY, 1),
    now: "(6) Jefferson Davis' birthday, the first Monday in June.",
    before: "(4) Jefferson Davis' birthday - the first Monday in June.",
  },
  {
    name: 'Juneteenth',
    dateOf: (y) => dateIn(y, 6, 19),
    now: '(7) Juneteenth, June 19.',
    before: null,
    since: AL_HOLIDAYS_AMENDED_ON,
  },
  {
    name: 'Independence Day',
    dateOf: (y) => dateIn(y, 7, 4),
    now: '(8) The Fourthfourth day of July, July 4.',
    before: null,
  },
  {
    name: 'Labor Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    now: '(9) Labor Day, the first Monday in September.',
    before: null,
  },
  {
    name: 'Columbus Day, Fraternal Day and American Indian Heritage Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
    now: '(10) Columbus Day, and Fraternal Day, and American',
    before: '(5) Columbus Day and Fraternal Day - the second Monday in October.',
  },
  {
    name: 'Veterans’ Day',
    dateOf: (y) => dateIn(y, 11, 11),
    now: "(11) Veterans' Day, November 11.",
    before: "(6) Veterans' Day - the eleventh day of November.",
  },
  {
    name: 'Thanksgiving Day',
    dateOf: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    now: '(12) Thanksgiving Day, as designated by the Governor',
    before: null,
  },
  {
    name: 'Christmas Day',
    dateOf: (y) => dateIn(y, 12, 25),
    now: '(13) Christmas Day, December 25.',
    before: null,
  },
];

/** The weekend rule of § 1-3-8(b). */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

function citationOf(rule: HolidayRule, date: IsoDate): Citation {
  if (date >= AL_HOLIDAYS_AMENDED_ON || rule.before === null) {
    return {
      citation: SECTION,
      sourceUrl: AL_HOLIDAYS_ACT,
      quote: rule.now,
      validFrom: date >= AL_HOLIDAYS_AMENDED_ON ? AL_HOLIDAYS_AMENDED_ON : BEFORE_AMENDMENT_FROM,
      validTo: null,
    };
  }
  return {
    citation: SECTION_BEFORE,
    sourceUrl: AL_HOLIDAYS_ACT,
    quote: rule.before,
    validFrom: BEFORE_AMENDMENT_FROM,
    validTo: BEFORE_AMENDMENT_TO,
  };
}

/** Alabama's state holidays observed in `year`, by date. RangeError outside 2015 to 2100. */
export function alHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < AL_HOLIDAYS_FIRST_YEAR || year > AL_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays: Holiday[] = [year, year + 1]
    .flatMap((y) =>
      RULES.map((rule) => ({ rule, statutory: rule.dateOf(y) })).filter(
        ({ rule, statutory }) => rule.since === undefined || statutory >= rule.since,
      ),
    )
    .map(({ rule, statutory }) => {
      const date = observed(statutory);
      return { date, name: rule.name, citation: citationOf(rule, date) };
    })
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
