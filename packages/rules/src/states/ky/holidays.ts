// Kentucky's holidays for the election code's deadlines (PIPE-rules-api; D-330). KRS 446.030(1)(a)
// runs a period past its last day when that day is "a Saturday, a Sunday, a legal holiday, or a
// day on which the public office in which a document is required to be filed is actually and
// legally closed". So the list is the legal holidays of KRS 2.110, each on its own day (the section
// moves none of them), the presidential election day of KRS 2.190, and the days KRS 18A.190 closes
// the state offices, a Saturday holiday on the Friday before and a Sunday holiday on the Monday
// after. The days the Governor designates beside New Year's Day, Thanksgiving and Christmas, the
// days of thanksgiving the President or the Governor appoints and the half day of Good Friday are
// not computable from the text, so none is listed. A day two sections name is listed once, with the
// first section's citation.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'KY';

/** The first year the list serves: two years before the earliest contest year of the rules (a 2023 contest opens in November 2022). */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

const KRS_2_110_URL = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=46';
const KRS_2_190_URL = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=61';
const KRS_18A_190_URL = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=1386';

const LEGAL_HOLIDAYS: Citation = {
  citation: 'KRS 2.110(1)',
  sourceUrl: KRS_2_110_URL,
  quote:
    "The first day of January (New Year's Day), the third Monday of January (Birthday of Martin Luther King, Jr.), the nineteenth day of January (Robert E. Lee Day), the thirtieth day of January (Franklin D. Roosevelt Day), the twelfth day of February (Lincoln's Birthday), the third Monday in February (Washington's Birthday), the last Monday in May (Memorial Day), the third day of June (Confederate Memorial Day, and Jefferson Davis Day), the fourth day of July (Independence Day), the first Monday in September (Labor Day), the second Monday in October (Columbus Day), the eleventh day of November (Veterans Day), the twenty-fifth day of December (Christmas Day) of each year, and all days appointed by the President of the United States or by the Governor as days of thanksgiving, are holidays, on which all the public offices of this Commonwealth may be closed.",
  validFrom: '1992-07-14',
  validTo: null,
};
const PRESIDENTIAL_ELECTION_DAY: Citation = {
  citation: 'KRS 2.190',
  sourceUrl: KRS_2_190_URL,
  quote:
    'The Tuesday after the first Monday in November in Presidential election years shall be a state holiday on which all state offices, all schools and all state universities and colleges shall be closed.',
  validFrom: '1992-07-14',
  validTo: null,
};
const STATE_OFFICES_CLOSED: Citation = {
  citation: 'KRS 18A.190(1)',
  sourceUrl: KRS_18A_190_URL,
  quote:
    'State offices shall be closed and state employees shall be given a holiday on the following days: (a) The first day of January plus one (1) extra day; (b) The third Monday in January; (c) Good Friday, one-half (1/2) day; (d) The last Monday in May; (e) The fourth day of July; (f) The first Monday in September; (g) The eleventh day of November; (h) Presidential election day as required under KRS 2.190; (i) The fourth Thursday in November plus one (1) extra day; and (j) The twenty-fifth day of December plus one (1) extra day.',
  validFrom: '2006-04-25',
  validTo: null,
};
const OBSERVED: Citation = {
  citation: 'KRS 18A.190(2)',
  sourceUrl: KRS_18A_190_URL,
  quote:
    'When any of the days enumerated in subsection (1) falls on a Saturday, the preceding Friday shall be observed as the holiday, and when any of the days enumerated in subsection (1) falls on a Sunday, the following Monday shall be observed as the holiday.',
  validFrom: '2006-04-25',
  validTo: null,
};

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The legal holidays of KRS 2.110(1) in `year`, each on its own day. */
function legalHolidays(year: number): readonly Holiday[] {
  const days: readonly [IsoDate, string][] = [
    [dateIn(year, 1, 1), "New Year's Day"],
    [nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Birthday of Martin Luther King, Jr.'],
    [dateIn(year, 1, 19), 'Robert E. Lee Day'],
    [dateIn(year, 1, 30), 'Franklin D. Roosevelt Day'],
    [dateIn(year, 2, 12), "Lincoln's Birthday"],
    [nthWeekdayOfMonth(year, 2, MONDAY, 3), "Washington's Birthday"],
    [nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'],
    [dateIn(year, 6, 3), 'Confederate Memorial Day, and Jefferson Davis Day'],
    [dateIn(year, 7, 4), 'Independence Day'],
    [nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'],
    [nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [dateIn(year, 12, 25), 'Christmas Day'],
  ];
  return days.map(([date, name]) => ({ date, name, citation: LEGAL_HOLIDAYS }));
}

/** A year the office of President of the United States is on the general election ballot. */
const isPresidentialYear = (year: number): boolean => year % 4 === 0;

/** The day the state offices observe a closing day on: Saturday to the Friday before, Sunday to the Monday after. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return addDays(date, -1);
  }
  return weekday === SUNDAY ? addDays(date, 1) : date;
}

/** The days of KRS 18A.190(1) whose own day falls in `year`, the Governor's extra days and Good Friday aside. */
function closingDays(year: number): readonly [IsoDate, string][] {
  const days: [IsoDate, string][] = [
    [dateIn(year, 1, 1), "New Year's Day"],
    [nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Birthday of Martin Luther King, Jr.'],
    [nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'],
    [dateIn(year, 7, 4), 'Independence Day'],
    [nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'],
    [dateIn(year, 11, 11), 'Veterans Day'],
    [nthWeekdayOfMonth(year, 11, THURSDAY, 4), 'Thanksgiving Day'],
    [dateIn(year, 12, 25), 'Christmas Day'],
  ];
  if (isPresidentialYear(year)) {
    days.push([novemberElectionDay(year), 'Presidential election day']);
  }
  return days;
}

/** The state offices' closing days observed in `year` (1 January of the next year may be observed on 31 December). */
function stateOfficeDays(year: number): readonly Holiday[] {
  const prefix = `${String(year).padStart(4, '0')}-`;
  const out: Holiday[] = [];
  for (const y of [year, year + 1]) {
    for (const [own, name] of closingDays(y)) {
      const date = observed(own);
      if (date.startsWith(prefix)) {
        out.push({ date, name, citation: date === own ? STATE_OFFICES_CLOSED : OBSERVED });
      }
    }
  }
  return out;
}

/**
 * The holidays of `year`: the legal holidays, the presidential election day and the state
 * offices' observed closing days, each date once, sorted by date. Throws RangeError outside 2021
 * to 2100.
 */
export function kyHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const election: readonly Holiday[] = isPresidentialYear(year)
    ? [
        {
          date: novemberElectionDay(year),
          name: 'Presidential election day',
          citation: PRESIDENTIAL_ELECTION_DAY,
        },
      ]
    : [];
  const seen = new Set<IsoDate>();
  const holidays: Holiday[] = [];
  for (const holiday of [...legalHolidays(year), ...election, ...stateOfficeDays(year)]) {
    if (!seen.has(holiday.date)) {
      seen.add(holiday.date);
      holidays.push(holiday);
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
