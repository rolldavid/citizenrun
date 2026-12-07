// Maryland's legal holidays, the calendar every family of the state computes with (D-950). Election
// Law § 1-301(b) moves an act that falls on a Saturday, Sunday or legal holiday to the next regular
// business day, and General Provisions § 1-111 defines "legal holiday" for the Code. The calendar
// holds the holidays of § 1-111 that are also State employee holidays (State Personnel and Pensions
// § 9-201), the days the State Board of Elections closes and moves deadlines over. Lincoln's
// birthday (12 February), Maryland Day (25 March), Good Friday and Defenders' Day (12 September),
// which § 1-111 lists and § 9-201 does not, are left out: the State Board's published calendars
// leave deadlines on them unmoved, and leaving a holiday out never gives a later deadline than the
// statewide rule. A day the President or the Governor designates (§ 1-111(a)(18)) has no rule and
// is not listed. A holiday that falls on a Sunday is observed on the next Monday (§ 1-111(b)).
import {
  MONDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'MD';

/** The first and last years the calendar is given for. */
export const MD_HOLIDAYS_FIRST_YEAR = 2016;
export const MD_HOLIDAYS_LAST_YEAR = 2100;

const SECTION_URL =
  'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=ggp&section=1-111&enactments=false';

function section(quote: string, validFrom: IsoDate = '2016-01-01'): Citation {
  return {
    citation: 'Md. Code, General Provisions § 1-111(a)',
    sourceUrl: SECTION_URL,
    quote,
    validFrom,
    validTo: null,
  };
}

/** The Sunday rule of subsection (b), cited by every holiday it moves. */
export const MD_SUNDAY_RULE: Citation = {
  citation: 'Md. Code, General Provisions § 1-111(b)',
  sourceUrl: SECTION_URL,
  quote:
    'Except as otherwise expressly provided in the Code, a legal holiday shall be observed on: (1) the date specified in subsection (a) of this section; or (2) if that date falls on a Sunday, on the next Monday after that date.',
  validFrom: '2016-01-01',
  validTo: null,
};

/** Juneteenth is a legal holiday of § 1-111 and a State employee holiday from 2022. */
const JUNETEENTH_FROM = 2022;

type Rule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate | null;
  readonly citation: Citation;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fixed = (month: number, day: number) => (year: number) =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;

const RULES: readonly Rule[] = [
  {
    name: "New Year's Day",
    date: fixed(1, 1),
    citation: section('(1) January 1, for New Year’s Day;'),
  },
  {
    // The day the United States Congress designates: the third Monday in January.
    name: "Dr. Martin Luther King, Jr.'s birthday",
    date: (year) => nthWeekdayOfMonth(year, 1, MONDAY, 3),
    citation: section(
      '(2) (i) January 15, for Dr. Martin Luther King, Jr.’s birthday; or (ii) if the United States Congress designates another day for observance of Dr. Martin Luther King, Jr.’s birthday, the day designated by the United States Congress;',
    ),
  },
  {
    name: "Washington's birthday",
    date: (year) => nthWeekdayOfMonth(year, 2, MONDAY, 3),
    citation: section('(4) the third Monday in February, for Washington’s birthday;'),
  },
  {
    // The day the United States Congress designates: the last Monday in May.
    name: 'Memorial Day',
    date: (year) => nthWeekdayOfMonth(year, 5, MONDAY, -1),
    citation: section(
      '(7) (i) May 30, for Memorial Day; or (ii) if the United States Congress designates another day for observance of Memorial Day, the day designated by the United States Congress;',
    ),
  },
  {
    name: 'Juneteenth National Independence Day',
    date: (year) => (year >= JUNETEENTH_FROM ? fixed(6, 19)(year) : null),
    citation: section(
      '(8) June 19, for Juneteenth National Independence Day;',
      `${String(JUNETEENTH_FROM)}-01-01`,
    ),
  },
  {
    name: 'Independence Day',
    date: fixed(7, 4),
    citation: section('(9) July 4, for Independence Day;'),
  },
  {
    name: 'Labor Day',
    date: (year) => nthWeekdayOfMonth(year, 9, MONDAY, 1),
    citation: section('(10) the first Monday in September, for Labor Day;'),
  },
  {
    // The day the United States Congress designates: the second Monday in October.
    name: 'Columbus Day',
    date: (year) => nthWeekdayOfMonth(year, 10, MONDAY, 2),
    citation: section(
      '(12) (i) October 12, for Columbus Day; or (ii) if the United States Congress designates another day for observance of Columbus Day, the day designated by the United States Congress;',
    ),
  },
  {
    // The statewide general election of every even year.
    name: 'Statewide general election day',
    date: (year) => (year % 2 === 0 ? novemberElectionDay(year) : null),
    citation: section('(17) each statewide general election day in the State; and'),
  },
  {
    name: "Veterans' Day",
    date: fixed(11, 11),
    citation: section('(13) November 11, for Veterans’ Day;'),
  },
  {
    name: 'Thanksgiving Day',
    date: (year) => nthWeekdayOfMonth(year, 11, THURSDAY, 4),
    citation: section('(14) the fourth Thursday in November, for Thanksgiving Day;'),
  },
  {
    name: 'American Indian Heritage Day',
    date: (year) => addDays(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 1),
    citation: section('(15) the Friday after Thanksgiving Day, for American Indian Heritage Day;'),
  },
  {
    name: 'Christmas Day',
    date: fixed(12, 25),
    citation: section('(16) December 25, for Christmas Day;'),
  },
];

/** A holiday on a Sunday is observed on the Monday after it; a Saturday keeps its date. */
function observed(rule: Rule, year: number): Holiday | null {
  const date = rule.date(year);
  if (date === null) {
    return null;
  }
  if (weekdayOf(date) === SUNDAY) {
    return { date: addDays(date, MONDAY - SUNDAY), name: rule.name, citation: MD_SUNDAY_RULE };
  }
  return { date, name: rule.name, citation: rule.citation };
}

/** Maryland's legal holidays observed in `year`, by date. */
export function mdHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < MD_HOLIDAYS_FIRST_YEAR || year > MD_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const holidays = RULES.map((rule) => observed(rule, year))
    .filter((holiday): holiday is Holiday => holiday !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
