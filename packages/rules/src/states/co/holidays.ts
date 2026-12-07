// Colorado's legal holidays for the Election Code's deadlines (PIPE-rules-api; D-330).
// C.R.S. 1-1-106(4) extends a period whose last day is "a Saturday, Sunday, or legal holiday" to
// the next day that is none of them, and 1-1-106(5) shortens a period counted back from an election
// to the prior such day; the legal holidays are those of C.R.S. 24-11-101(1), with a holiday that
// falls on a Sunday kept on the Monday after (24-11-101(2)). A holiday on a Saturday is not moved.
// The days the Governor or the President appoints by proclamation are not computable, so none is
// listed. The list is the section's text as amended in 2022, which added Juneteenth from 2 May 2022.
import { MONDAY, SUNDAY, THURSDAY, addDays, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'CO';
const SECTION = 'C.R.S. 24-11-101(1)';
const OBSERVED_SECTION = 'C.R.S. 24-11-101(2)';
/** The Colorado Revised Statutes 2026, Title 24, as the Office of Legislative Legal Services publishes it. */
export const CO_TITLE_24 = 'https://olls.info/crs/crs2026-title-24.pdf';

/**
 * The first year the list serves: the year before the earliest contest year of the state's rules,
 * so a roll near New Year finds the year before. The days other than Juneteenth stand as HB 20-1031
 * left them from 14 September 2020.
 */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;
/** SB 22-139 added Juneteenth to 24-11-101(1), effective 2 May 2022. */
const JUNETEENTH_FROM: IsoDate = '2022-05-02';

type HolidayId =
  | 'new_year'
  | 'king'
  | 'washington_lincoln'
  | 'memorial'
  | 'juneteenth'
  | 'independence'
  | 'labor'
  | 'cabrini'
  | 'veterans'
  | 'thanksgiving'
  | 'christmas';

const QUOTES: Readonly<Record<HolidayId, string>> = {
  new_year: "The first day of January, commonly called New Year's day;",
  king: 'the third Monday in January, which shall be observed as the birthday of Dr. Martin Luther King, Jr.;',
  washington_lincoln: 'the third Monday in February, commonly called Washington-Lincoln day;',
  memorial: 'the last Monday in May, commonly called Memorial day;',
  juneteenth: 'the nineteenth day of June, commonly called Juneteenth;',
  independence: 'the fourth day of July, commonly called Independence day;',
  labor: 'the first Monday in September, commonly called Labor day;',
  cabrini: 'the first Monday in October, commonly called Frances Xavier Cabrini day;',
  veterans: "the eleventh day of November, commonly called Veterans' day;",
  thanksgiving: 'the fourth Thursday in November, commonly called Thanksgiving day;',
  christmas: 'the twenty-fifth day of December, commonly called Christmas day;',
};

const NAMES: Readonly<Record<HolidayId, string>> = {
  new_year: "New Year's Day",
  king: 'Dr. Martin Luther King, Jr. Day',
  washington_lincoln: 'Washington-Lincoln Day',
  memorial: 'Memorial Day',
  juneteenth: 'Juneteenth',
  independence: 'Independence Day',
  labor: 'Labor Day',
  cabrini: 'Frances Xavier Cabrini Day',
  veterans: "Veterans' Day",
  thanksgiving: 'Thanksgiving Day',
  christmas: 'Christmas Day',
};

const OBSERVED_QUOTE =
  'In case any of said holidays or any other legal holiday so designated falls upon a Sunday, then the Monday following shall be considered as the holiday,';

function citation(id: HolidayId, observed: boolean): Citation {
  const validFrom = id === 'juneteenth' ? JUNETEENTH_FROM : `${String(FIRST_SERVED_YEAR)}-01-01`;
  return observed
    ? {
        citation: OBSERVED_SECTION,
        sourceUrl: CO_TITLE_24,
        quote: OBSERVED_QUOTE,
        validFrom,
        validTo: null,
      }
    : { citation: SECTION, sourceUrl: CO_TITLE_24, quote: QUOTES[id], validFrom, validTo: null };
}

const day = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

/** The statute's day of each holiday in `year`, before the Sunday rule. */
function statutoryDays(year: number): readonly (readonly [HolidayId, IsoDate])[] {
  const days: (readonly [HolidayId, IsoDate])[] = [
    ['new_year', day(year, '01-01')],
    ['king', nthWeekdayOfMonth(year, 1, MONDAY, 3)],
    ['washington_lincoln', nthWeekdayOfMonth(year, 2, MONDAY, 3)],
    ['memorial', nthWeekdayOfMonth(year, 5, MONDAY, -1)],
    ['juneteenth', day(year, '06-19')],
    ['independence', day(year, '07-04')],
    ['labor', nthWeekdayOfMonth(year, 9, MONDAY, 1)],
    ['cabrini', nthWeekdayOfMonth(year, 10, MONDAY, 1)],
    ['veterans', day(year, '11-11')],
    ['thanksgiving', nthWeekdayOfMonth(year, 11, THURSDAY, 4)],
    ['christmas', day(year, '12-25')],
  ];
  return days.filter(([id, date]) => id !== 'juneteenth' || date >= JUNETEENTH_FROM);
}

/**
 * Colorado's legal holidays of `year` (24-11-101): each day the section names, and for one that
 * falls on a Sunday the Monday after it as well (24-11-101(2)). RangeError outside 2021 to 2100.
 */
export function coHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const holidays: Holiday[] = [];
  for (const [id, date] of statutoryDays(year)) {
    holidays.push({ date, name: NAMES[id], citation: citation(id, false) });
    if (weekdayOf(date) === SUNDAY) {
      holidays.push({
        date: addDays(date, 1),
        name: `${NAMES[id]} (observed)`,
        citation: citation(id, true),
      });
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
