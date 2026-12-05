// Mississippi's legal holidays for the Election Code's deadlines (PIPE-rules-api, P6 item 2; D-330).
// The qualifying sections (Miss. Code Ann. 23-15-299) move a deadline that falls "on a Saturday,
// Sunday or legal holiday" to the next business day without naming a list; the legal holidays are
// those of section 3-3-7(1). A holiday falling on a Sunday is also kept on the next day; one falling
// on a Saturday stays where it falls (the section names no Saturday rule). A day a county or city
// declares under subsection (2), and a day the Governor proclaims on his own, are not computable and
// are not listed.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MS';
/**
 * Section 3-3-7 as the Legislature's own site prints it in 2025 House Bill 847 (as introduced, which
 * died in committee): its unchanged words are the section in force. The codified code is published by
 * a vendor whose terms page refuses automated reading (OI-local-fetches).
 */
const STATUTE_PAGE =
  'https://billstatus.ls.state.ms.us/documents/2025/html/HB/0800-0899/HB0847IN.htm';

/** The first year the list serves: the year before the earliest contest year of the state's rules. */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;
const LIST_FROM: IsoDate = '2021-01-01';

function cite(quote: string): Citation {
  return {
    citation: 'Miss. Code Ann. 3-3-7(1)',
    sourceUrl: STATUTE_PAGE,
    quote,
    validFrom: LIST_FROM,
    validTo: null,
  };
}

const NEW_YEAR = cite("the first day of January (New Year's Day);");
const KING_AND_LEE = cite('the third Monday of January');
const WASHINGTON = cite("the third Monday of February (Washington's birthday);");
const CONFEDERATE_MEMORIAL = cite('the last Monday of April');
const MEMORIAL = cite(
  "the last Monday of May (National Memorial Day and Jefferson Davis' birthday);",
);
const INDEPENDENCE = cite('the fourth day of July (Independence Day);');
const LABOR = cite('the first Monday of September (Labor Day);');
const VETERANS = cite("the eleventh day of November (Armistice or Veterans' Day);");
/**
 * The Governor's proclamation is "fixed to correspond to the date proclaimed by the President", whose
 * Thanksgiving Day is the fourth Thursday in November (5 U.S.C. 6103(a)).
 */
const THANKSGIVING = cite(
  'the day fixed by proclamation by the Governor of Mississippi as a day of Thanksgiving, which shall be fixed to correspond to the date proclaimed by the President of the United States (Thanksgiving Day);',
);
const CHRISTMAS = cite('the twenty-fifth day of December (Christmas Day).');
const SUNDAY_RULE = cite('then the next following day shall be a legal holiday.');

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The days section 3-3-7(1) names in `year`, before its Sunday rule. */
function statutoryHolidays(year: number): readonly Holiday[] {
  return [
    { date: dateIn(year, 1, 1), name: "New Year's Day", citation: NEW_YEAR },
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: "Robert E. Lee's birthday and Dr. Martin Luther King, Jr.'s birthday",
      citation: KING_AND_LEE,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: "Washington's birthday",
      citation: WASHINGTON,
    },
    {
      date: nthWeekdayOfMonth(year, 4, MONDAY, -1),
      name: 'Confederate Memorial Day',
      citation: CONFEDERATE_MEMORIAL,
    },
    {
      date: nthWeekdayOfMonth(year, 5, MONDAY, -1),
      name: "National Memorial Day and Jefferson Davis' birthday",
      citation: MEMORIAL,
    },
    { date: dateIn(year, 7, 4), name: 'Independence Day', citation: INDEPENDENCE },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', citation: LABOR },
    { date: dateIn(year, 11, 11), name: "Armistice or Veterans' Day", citation: VETERANS },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      citation: THANKSGIVING,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', citation: CHRISTMAS },
  ];
}

/** Section 3-3-7(1): a holiday on a Sunday makes "the next following day" a legal holiday too. */
function withSundayRule(holidays: readonly Holiday[]): readonly Holiday[] {
  return holidays.flatMap((holiday) =>
    weekdayOf(holiday.date) === SUNDAY
      ? [
          holiday,
          {
            date: addDays(holiday.date, 1),
            name: `${holiday.name} (the following day)`,
            citation: SUNDAY_RULE,
          },
        ]
      : [holiday],
  );
}

/** Every legal holiday of `year`, in date order. RangeError outside 2021 to 2100. */
export function msHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const holidays = withSundayRule([...statutoryHolidays(year), ...statutoryHolidays(year + 1)])
    .filter((holiday) => holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
