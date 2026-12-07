// West Virginia's legal holidays (W. Va. Code § 2-2-1), the calendar every family of the state
// computes with (D-950). Section 2-2-1(a) also makes the day of a general, primary or special
// election a holiday where the election is held: the statewide primary and general of every even
// year are listed; a local or special election day is not, because no rule gives its date. A day
// the Governor proclaims (subdivision 15) has no rule either and is not listed.
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'WV';

/** The first and last years the calendar is given for. */
export const WV_HOLIDAYS_FIRST_YEAR = 2019;
export const WV_HOLIDAYS_LAST_YEAR = 2100;

const SECTION_URL = 'https://code.wvlegislature.gov/2-2-1/';
const PRIMARY_URL = 'https://code.wvlegislature.gov/3-5-1/';

function section(quote: string, citation = 'W. Va. Code § 2-2-1(a)'): Citation {
  return { citation, sourceUrl: SECTION_URL, quote, validFrom: '2019-01-01', validTo: null };
}

/** The weekend rule of subsection (b), cited by every holiday it moves. */
export const WV_WEEKEND_RULE = section(
  'If a holiday otherwise described in subsection (a) of this section falls on a Sunday, then the following Monday is the legal holiday. If a holiday otherwise described in subsection (a) of this section falls on a Saturday, then the preceding Friday is the legal holiday: Provided, That this subsection shall not apply to subdivisions (13), (14), and (15), subsection (a) of this section.',
  'W. Va. Code § 2-2-1(b)',
);

const ELECTION_DAY = section(
  '(13) Any day on which a general, primary or special election is held is a holiday throughout the state, a political subdivision of the state, a district or an incorporated city, town or village in which the election is conducted;',
);
const SUSAN_B_ANTHONY_DAY = section(
  '(14) General election day on even years shall be designated Susan B. Anthony Day, in accordance with the provisions of §2-2-1a(b) of this code; and',
);
const PRIMARY_DAY: Citation = {
  citation: 'W. Va. Code § 3-5-1',
  sourceUrl: PRIMARY_URL,
  quote:
    'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
  validFrom: '2019-01-01',
  validTo: null,
};

type Rule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate | null;
  readonly citations: readonly Citation[];
  /** A fixed day of the month moves off a weekend (subsection (b)); an election day never does. */
  readonly fixedDay: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fixed = (month: number, day: number) => (year: number) =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
const evenYear = (date: (year: number) => IsoDate) => (year: number) =>
  year % 2 === 0 ? date(year) : null;

const RULES: readonly Rule[] = [
  {
    name: "New Year's Day",
    date: fixed(1, 1),
    citations: [section('(1) January 1 is "New Year\'s Day";')],
    fixedDay: true,
  },
  {
    name: "Martin Luther King's Birthday",
    date: (year) => nthWeekdayOfMonth(year, 1, MONDAY, 3),
    citations: [section('(2) The third Monday of January is "Martin Luther King\'s Birthday";')],
    fixedDay: false,
  },
  {
    name: "Presidents' Day",
    date: (year) => nthWeekdayOfMonth(year, 2, MONDAY, 3),
    citations: [section('(3) The third Monday of February is "Presidents\' Day";')],
    fixedDay: false,
  },
  {
    // The statewide primary of every even year (subdivision 13).
    name: 'Primary election day',
    date: evenYear((year) => nthWeekdayOfMonth(year, 5, TUESDAY, 2)),
    citations: [ELECTION_DAY, PRIMARY_DAY],
    fixedDay: false,
  },
  {
    name: 'Memorial Day',
    date: (year) => nthWeekdayOfMonth(year, 5, MONDAY, -1),
    citations: [section('(4) The last Monday in May is "Memorial Day";')],
    fixedDay: false,
  },
  {
    name: 'West Virginia Day',
    date: fixed(6, 20),
    citations: [section('(5) June 20 is "West Virginia Day";')],
    fixedDay: true,
  },
  {
    name: 'Independence Day',
    date: fixed(7, 4),
    citations: [section('(6) July 4 is "Independence Day";')],
    fixedDay: true,
  },
  {
    name: 'Labor Day',
    date: (year) => nthWeekdayOfMonth(year, 9, MONDAY, 1),
    citations: [section('(7) The first Monday of September is "Labor Day";')],
    fixedDay: false,
  },
  {
    name: 'Columbus Day',
    date: (year) => nthWeekdayOfMonth(year, 10, MONDAY, 2),
    citations: [section('(8) The second Monday of October is "Columbus Day";')],
    fixedDay: false,
  },
  {
    // The statewide general of every even year (subdivisions 13 and 14).
    name: 'General election day (Susan B. Anthony Day)',
    date: evenYear(novemberElectionDay),
    citations: [ELECTION_DAY, SUSAN_B_ANTHONY_DAY],
    fixedDay: false,
  },
  {
    name: "Veterans' Day",
    date: fixed(11, 11),
    citations: [section('(9) November 11 is "Veterans\' Day";')],
    fixedDay: true,
  },
  {
    name: 'Thanksgiving Day',
    date: (year) => nthWeekdayOfMonth(year, 11, THURSDAY, 4),
    citations: [section('(10) The fourth Thursday of November is "Thanksgiving Day";')],
    fixedDay: false,
  },
  {
    name: "Lincoln's Day",
    date: (year) => addDays(nthWeekdayOfMonth(year, 11, THURSDAY, 4), 1),
    citations: [section('(11) The day after Thanksgiving Day is "Lincoln\'s Day";')],
    fixedDay: false,
  },
  {
    name: 'Christmas Day',
    date: fixed(12, 25),
    citations: [section('(12) December 25 is "Christmas Day";')],
    fixedDay: true,
  },
];

/** One citation for a holiday: the first of the rule's, the general one when it names several. */
function citationOf(rule: Rule): Citation {
  const [first, second] = rule.citations;
  if (first === undefined) {
    throw new Error(`${STATE}: ${rule.name} has no citation`);
  }
  if (second === undefined) {
    return first;
  }
  return {
    ...first,
    citation: rule.citations.map((c) => c.citation).join('; '),
    quote: rule.citations.map((c) => c.quote).join(' '),
    sourceUrl: first.sourceUrl,
  };
}

/** A fixed day on a Sunday is kept on the Monday after it, on a Saturday on the Friday before. */
function observed(rule: Rule, year: number): Holiday | null {
  const date = rule.date(year);
  if (date === null) {
    return null;
  }
  const weekday = weekdayOf(date);
  if (rule.fixedDay && weekday === SATURDAY) {
    return { date: addDays(date, FRIDAY - SATURDAY), name: rule.name, citation: WV_WEEKEND_RULE };
  }
  if (rule.fixedDay && weekday === SUNDAY) {
    return { date: addDays(date, MONDAY - SUNDAY), name: rule.name, citation: WV_WEEKEND_RULE };
  }
  return { date, name: rule.name, citation: citationOf(rule) };
}

/**
 * West Virginia's legal holidays observed in `year`, by date. A New Year's Day kept on the Friday
 * before it is in the calendar of the year it is kept in.
 */
export function wvHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < WV_HOLIDAYS_FIRST_YEAR || year > WV_HOLIDAYS_LAST_YEAR) {
    throw new RangeError(`${STATE}: no holiday calendar for ${String(year)}`);
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  const holidays = [year, year + 1]
    .filter((y) => y <= WV_HOLIDAYS_LAST_YEAR)
    .flatMap((y) => RULES.map((rule) => observed(rule, y)))
    .filter((holiday): holiday is Holiday => holiday !== null && holiday.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
