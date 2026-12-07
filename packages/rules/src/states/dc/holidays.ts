// The District of Columbia's legal holidays: the "legal holiday" of the election code's timeliness
// section (D.C. Code § 1-1021.01, D-330), which are the holidays D.C. Code § 28-2701 sets "in the
// District for all purposes". A day the President appoints for public feasting or thanksgiving has
// no rule a module can compute, and every Saturday afternoon is already outside a business day, so
// the list leaves both out. Each holiday cites the text of § 28-2701 in force on its date.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'DC';

const SECTION_TEXT =
  "The following days in each year, namely, New Year’s Day, January 1; Dr. Martin Luther King, Jr.’s Birthday, the third Monday in January; Washington’s Birthday, the third Monday in February; District of Columbia Emancipation Day, April 16; Memorial Day, the last Monday in May; Juneteenth National Independence Day, June 19; Independence Day, July 4; Labor Day, the first Monday in September; Indigenous Peoples' Day, the second Monday in October; Veteran’s Day, November 11; Thanksgiving Day, the fourth Thursday in November; Christmas Day, December 25; every Saturday, after twelve o’clock noon; any day appointed by the President of the United States as a day of public feasting or thanksgiving; and the day of the inauguration of the President, in every fourth year, are holidays in the District for all purposes. When a day set apart as a legal holiday, other than the day of the inauguration of the President, falls on a Saturday, the next preceding day is a holiday. When a day set apart as a legal holiday falls on a Sunday, the next succeeding day is a holiday.";

/** The section as D.C. Law 24-147 left it, in force from 12 July 2022 (the current text). */
export const DC_LEGAL_HOLIDAYS: Citation = {
  citation: 'D.C. Code § 28-2701',
  sourceUrl: 'https://code.dccouncil.gov/us/dc/council/code/sections/28-2701',
  quote: SECTION_TEXT,
  validFrom: '2022-07-12',
  validTo: null,
};

/**
 * The section before D.C. Law 24-147, § 133(a), which added Juneteenth on 12 July 2022; the
 * session law's own text shows the words it struck. Indigenous Peoples' Day stood in it from D.C.
 * Law 23-149 (3 December 2020).
 */
export const DC_LEGAL_HOLIDAYS_BEFORE_JULY_2022: Citation = {
  citation: 'D.C. Code § 28-2701 (before D.C. Law 24-147, § 133(a))',
  sourceUrl: 'https://code.dccouncil.gov/us/dc/council/laws/24-147',
  quote:
    '(a) Section 2701 is amended by striking the phrase "May; Independence Day," and inserting the phrase "May; Juneteenth National Independence Day, June 19; Independence Day," in its place.',
  validFrom: '2020-12-03',
  validTo: '2022-07-11',
};

const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;
/** Juneteenth is a holiday from D.C. Law 24-147's effective day. */
const JUNETEENTH_FROM: IsoDate = DC_LEGAL_HOLIDAYS.validFrom;
/** The inauguration of the President falls in 2021 and every fourth year after. */
const FIRST_INAUGURATION_YEAR = 2021;

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * A holiday on a Saturday is observed on the Friday before, and one on a Sunday on the Monday after
 * (§ 28-2701); the inauguration day is not moved off a Saturday.
 */
function observed(date: IsoDate, movesOffSaturday: boolean): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  return weekday === SATURDAY && movesOffSaturday ? addDays(date, -1) : date;
}

function textOn(date: IsoDate): Citation {
  return date >= DC_LEGAL_HOLIDAYS.validFrom
    ? DC_LEGAL_HOLIDAYS
    : DC_LEGAL_HOLIDAYS_BEFORE_JULY_2022;
}

/** The District's legal holidays of `year` with their observed dates. RangeError outside 2021 to 2100. */
export function dcHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no legal holidays for ${String(year)}`);
  }
  const juneteenth = dateIn(year, 6, 19);
  const inauguration = (year - FIRST_INAUGURATION_YEAR) % 4 === 0;
  const days: readonly { date: IsoDate; name: string; movesOffSaturday: boolean }[] = [
    { date: dateIn(year, 1, 1), name: 'New Year’s Day', movesOffSaturday: true },
    ...(inauguration
      ? [{ date: dateIn(year, 1, 20), name: 'Inauguration Day', movesOffSaturday: false }]
      : []),
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Dr. Martin Luther King, Jr.’s Birthday',
      movesOffSaturday: true,
    },
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Washington’s Birthday',
      movesOffSaturday: true,
    },
    {
      date: dateIn(year, 4, 16),
      name: 'District of Columbia Emancipation Day',
      movesOffSaturday: true,
    },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day', movesOffSaturday: true },
    ...(observed(juneteenth, true) >= JUNETEENTH_FROM
      ? [
          {
            date: juneteenth,
            name: 'Juneteenth National Independence Day',
            movesOffSaturday: true,
          },
        ]
      : []),
    { date: dateIn(year, 7, 4), name: 'Independence Day', movesOffSaturday: true },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day', movesOffSaturday: true },
    {
      date: nthWeekdayOfMonth(year, 10, MONDAY, 2),
      name: 'Indigenous Peoples’ Day',
      movesOffSaturday: true,
    },
    { date: dateIn(year, 11, 11), name: 'Veteran’s Day', movesOffSaturday: true },
    {
      date: nthWeekdayOfMonth(year, 11, THURSDAY, 4),
      name: 'Thanksgiving Day',
      movesOffSaturday: true,
    },
    { date: dateIn(year, 12, 25), name: 'Christmas Day', movesOffSaturday: true },
  ];
  const holidays: Holiday[] = days.map(({ date, name, movesOffSaturday }) => {
    const day = observed(date, movesOffSaturday);
    return { date: day, name, citation: textOn(day) };
  });
  return { state: STATE, year, holidays };
}
