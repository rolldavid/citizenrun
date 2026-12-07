// Indiana's legal holidays for the election code's deadlines (PIPE-rules-api, P6 item 2; D-330).
// IC 3-5-4-1.5 moves a filing whose last day falls when the office is not open, "or the office is
// open, but it is a state holiday under IC 1-1-9", to noon of the next day the office is open. The
// Governor sets the day each IC 1-1-9 holiday is observed, so the list is the observed days the
// Indiana Election Division's calendars and the Governor's holiday memoranda publish; between and
// after those publications a day is computed as every published designation from 2021 to 2027 set
// it, and Washington's Birthday, whose observed day differs from year to year, is left out there.
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  easterSunday,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar } from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const STATE = 'IN';
const FILES = 'https://www.in.gov/sos/elections/files/';
const CALENDAR_2022 = `${FILES}2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
const CALENDAR_2023 = `${FILES}2023-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
const CALENDAR_2024 = `${FILES}2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
const CALENDAR_2026 = `${FILES}2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf`;
const MEMO_2026 = 'https://www.in.gov/spd/benefits/files/2026-Holidays-Memorandum.pdf';
const MEMO_2027 = 'https://www.in.gov/spd/benefits/files/2027%20Holidays%20Memorandum.pdf';
const POLICY = 'https://www.in.gov/spd/files/Holidays-Policy.pdf';

/** The first and last years the list serves (the year before the earliest election year served). */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

function cite(sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation: 'IC 1-1-9', sourceUrl, quote, validFrom, validTo: null };
}

/** The State Personnel Department's holiday policy: the holidays IC 1-1-9 names. */
const POLICY_LIST = cite(
  POLICY,
  'Holiday: New Year’s Day, Martin Luther King, Jr. Day, Lincoln’s Birthday, Washington’s Birthday, Good Friday, Primary Election Day, Memorial Day, Independence Day, Labor Day, Columbus Day, General Election Day, Veterans Day, Thanksgiving Day, and Christmas Day.',
  '2021-01-01',
);

type Published = readonly [date: IsoDate, name: string, quote: string];

/**
 * A publication of observed days and the stretch of days it covers: a day in that stretch is a
 * holiday only when the publication lists it.
 */
type Publication = {
  readonly url: string;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly days: readonly Published[];
};

const CLOSED = 'Indiana Election Division closed';

const PUBLICATIONS: readonly Publication[] = [
  {
    url: CALENDAR_2022,
    from: '2021-11-25',
    to: '2022-12-31',
    days: [
      ['2021-11-25', 'Thanksgiving Day', `Thanksgiving Day ${CLOSED}.`],
      ['2021-11-26', 'Lincoln’s Birthday', `Lincoln’s Birthday (observed) ${CLOSED}`],
      ['2021-12-23', 'Washington’s Birthday', `Washington’s Birthday (observed) ${CLOSED}`],
      ['2021-12-24', 'Christmas Day', `Christmas Day (observed) ${CLOSED}`],
      ['2021-12-31', 'New Year’s Day', `New Year’s Day (observed) ${CLOSED}`],
      ['2022-01-17', 'Martin Luther King Jr. Day', `Martin Luther King Jr. Day ${CLOSED}`],
      ['2022-04-15', 'Good Friday', `Good Friday ${CLOSED}`],
      ['2022-05-30', 'Memorial Day', `Memorial Day ${CLOSED}`],
      ['2022-07-04', 'Independence Day', `Independence Day ${CLOSED}`],
      ['2022-09-05', 'Labor Day', `Labor Day ${CLOSED}`],
      ['2022-10-10', 'Columbus Day', `Columbus Day ${CLOSED}`],
      ['2022-11-11', 'Veterans Day', `Veterans Day ${CLOSED}`],
      ['2022-11-24', 'Thanksgiving Day', `Thanksgiving Day ${CLOSED}`],
      ['2022-11-25', 'Lincoln’s Birthday', `Lincoln’s Birthday (observed) ${CLOSED}`],
      ['2022-12-23', 'Washington’s Birthday', `Washington’s Birthday (observed) ${CLOSED}`],
      ['2022-12-26', 'Christmas Day', `Christmas Day (observed) ${CLOSED}`],
    ],
  },
  {
    url: CALENDAR_2023,
    from: '2023-01-01',
    to: '2023-12-31',
    days: [
      ['2023-01-02', 'New Year’s Day', `New Year’s Day (observed) ${CLOSED}`],
      ['2023-01-16', 'Martin Luther King Jr. Day', `Martin Luther King Jr. Day ${CLOSED}`],
      ['2023-04-07', 'Good Friday', `Good Friday ${CLOSED}`],
      ['2023-05-29', 'Memorial Day', `Memorial Day ${CLOSED}`],
      ['2023-07-04', 'Independence Day', `Independence Day ${CLOSED}`],
      ['2023-09-04', 'Labor Day', `Labor Day ${CLOSED}`],
      ['2023-10-09', 'Columbus Day', `Columbus Day ${CLOSED}`],
      ['2023-11-10', 'Veterans Day', `Veterans Day (Observed) ${CLOSED}`],
      ['2023-11-23', 'Thanksgiving Day', `Thanksgiving Day ${CLOSED}`],
      ['2023-11-24', 'Lincoln’s Birthday', `Lincoln’s Birthday (observed) ${CLOSED}`],
      ['2023-12-25', 'Christmas Day', `Christmas Day (observed) ${CLOSED}`],
      ['2023-12-26', 'Washington’s Birthday', `Washington’s Birthday (observed) ${CLOSED}`],
    ],
  },
  {
    url: CALENDAR_2024,
    from: '2024-01-01',
    to: '2025-01-20',
    days: [
      ['2024-01-01', 'New Year’s Day', `NEW YEAR’S DAY ${CLOSED}`],
      ['2024-01-15', 'Martin Luther King Jr. Day', `Martin Luther King Jr. Day ${CLOSED}`],
      ['2024-03-29', 'Good Friday', `GOOD FRIDAY ${CLOSED}`],
      ['2024-05-27', 'Memorial Day', `MEMORIAL DAY ${CLOSED}`],
      ['2024-07-04', 'Independence Day', `INDEPENDENCE DAY ${CLOSED}`],
      ['2024-09-02', 'Labor Day', `LABOR DAY ${CLOSED}`],
      ['2024-10-14', 'Columbus Day', `COLUMBUS DAY ${CLOSED}`],
      ['2024-11-11', 'Veterans Day', `VETERANS DAY ${CLOSED}`],
      ['2024-11-28', 'Thanksgiving Day', `THANKSGIVING DAY ${CLOSED}`],
      ['2024-11-29', 'Lincoln’s Birthday', `LINCOLN’S BIRTHDAY ${CLOSED}`],
      ['2024-12-24', 'Washington’s Birthday', `WASHINGTON’S BIRTHDAY ${CLOSED}`],
      ['2024-12-25', 'Christmas Day', `CHRISTMAS DAY ${CLOSED}`],
      ['2025-01-01', 'New Year’s Day', `NEW YEAR’S DAY ${CLOSED}`],
      ['2025-01-20', 'Martin Luther King Jr. Day', `MARTIN LUTHER KING DAY ${CLOSED}`],
    ],
  },
  {
    url: CALENDAR_2026,
    from: '2025-12-25',
    to: '2027-01-18',
    days: [
      ['2025-12-25', 'Christmas Day', `Christmas Day (observed) ${CLOSED}`],
      ['2025-12-26', 'Washington’s Birthday', `Washington’s Birthday (observed) ${CLOSED}`],
      ['2026-01-01', 'New Year’s Day', `NEW YEAR’S DAY ${CLOSED}`],
      ['2026-01-19', 'Martin Luther King Jr. Day', `Martin Luther King Jr. Day ${CLOSED}`],
      ['2026-04-03', 'Good Friday', `GOOD FRIDAY ${CLOSED}`],
      ['2026-05-25', 'Memorial Day', `MEMORIAL DAY ${CLOSED}`],
      ['2026-07-03', 'Independence Day', `INDEPENDENCE DAY (OBSERVED) ${CLOSED}`],
      ['2026-09-07', 'Labor Day', `LABOR DAY ${CLOSED}`],
      ['2026-10-12', 'Columbus Day', `COLUMBUS DAY ${CLOSED}`],
      ['2026-11-11', 'Veterans Day', `VETERANS DAY ${CLOSED}`],
      ['2026-11-26', 'Thanksgiving Day', `THANKSGIVING DAY ${CLOSED}`],
      ['2026-11-27', 'Lincoln’s Birthday', `LINCOLN’S BIRTHDAY ${CLOSED}`],
      ['2026-12-24', 'Washington’s Birthday', `WASHINGTON’S BIRTHDAY ${CLOSED}`],
      ['2026-12-25', 'Christmas Day', `CHRISTMAS DAY ${CLOSED}`],
      ['2027-01-01', 'New Year’s Day', `NEW YEAR’S DAY ${CLOSED}`],
      ['2027-01-18', 'Martin Luther King Jr. Day', `MARTIN LUTHER KING DAY ${CLOSED}`],
    ],
  },
  {
    url: MEMO_2026,
    from: '2026-05-05',
    to: '2026-11-03',
    days: [
      ['2026-05-05', 'Primary Election Day', 'Primary Election Day Tuesday May 5, 2026'],
      ['2026-11-03', 'General Election Day', 'General Election Day Tuesday November 3, 2026'],
    ],
  },
  {
    url: MEMO_2027,
    from: '2027-01-19',
    to: '2027-12-31',
    days: [
      ['2027-03-26', 'Good Friday', 'Good Friday Friday March 26, 2027'],
      ['2027-05-04', 'Primary Election Day', 'Primary Election Day Tuesday May 4, 2027'],
      ['2027-05-31', 'Memorial Day', 'Memorial Day Monday May 31, 2027'],
      ['2027-07-05', 'Independence Day', 'Independence Day Monday July 5, 2027*'],
      ['2027-09-06', 'Labor Day', 'Labor Day Monday September 6, 2027'],
      ['2027-10-11', 'Columbus Day', 'Columbus Day Monday October 11, 2027'],
      ['2027-11-02', 'General Election Day', 'General Election Day Tuesday November 2, 2027'],
      ['2027-11-11', 'Veterans Day', 'Veterans Day Thursday November 11, 2027'],
      ['2027-11-25', 'Thanksgiving Day', 'Thanksgiving Day Thursday November 25, 2027'],
      ['2027-11-26', 'Lincoln’s Birthday', "Lincoln's Birthday Friday November 26, 2027"],
      ['2027-12-23', 'Washington’s Birthday', 'Washington’s Birthday Thursday December 23, 2027'],
      ['2027-12-24', 'Christmas Day', 'Christmas Day Friday December 24, 2027*'],
      ['2027-12-31', 'New Year’s Day', 'New Year’s Day Friday December 31, 2027*'],
    ],
  },
];

/** The election days are state holidays though the Election Division's calendars list them open. */
const ELECTION_DAYS = new Set(['Primary Election Day', 'General Election Day']);

/** Whether a publication covers `date` for a holiday of the kind `name` names. */
function covered(date: IsoDate, name: string): boolean {
  const election = ELECTION_DAYS.has(name);
  return PUBLICATIONS.some(
    (p) =>
      p.from <= date &&
      date <= p.to &&
      // The calendars list closings only; an election day is covered by a memorandum alone.
      (!election || p.days.some(([, n]) => ELECTION_DAYS.has(n))),
  );
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Saturday to the Friday before, Sunday to the Monday after, as every published designation. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  return date;
}

/** The first Tuesday after the first Monday in May. */
function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(firstWeekdayAfter(dateIn(year, 4, 30), MONDAY), TUESDAY);
}

/** The days a year's holidays are observed on where no publication covers them. */
function computedHolidays(year: number): readonly Holiday[] {
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  const day = (date: IsoDate, name: string): Holiday => ({ date, name, citation: POLICY_LIST });
  return [
    day(observed(dateIn(year, 1, 1)), 'New Year’s Day'),
    day(nthWeekdayOfMonth(year, 1, MONDAY, 3), 'Martin Luther King Jr. Day'),
    day(daysBefore(easterSunday(year), 2), 'Good Friday'),
    day(primaryDay(year), 'Primary Election Day'),
    day(nthWeekdayOfMonth(year, 5, MONDAY, -1), 'Memorial Day'),
    day(observed(dateIn(year, 7, 4)), 'Independence Day'),
    day(nthWeekdayOfMonth(year, 9, MONDAY, 1), 'Labor Day'),
    day(nthWeekdayOfMonth(year, 10, MONDAY, 2), 'Columbus Day'),
    day(novemberElectionDay(year), 'General Election Day'),
    day(observed(dateIn(year, 11, 11)), 'Veterans Day'),
    day(thanksgiving, 'Thanksgiving Day'),
    day(addDays(thanksgiving, 1), 'Lincoln’s Birthday'),
    day(observed(dateIn(year, 12, 25)), 'Christmas Day'),
  ];
}

function publishedHolidays(): readonly Holiday[] {
  return PUBLICATIONS.flatMap((p) =>
    p.days.map(([date, name, quote]): Holiday => ({
      date,
      name,
      citation: cite(p.url, quote, p.from),
    })),
  );
}

const PUBLISHED = publishedHolidays();

/**
 * Every holiday observed in `year`: the published days, and the computed days no publication
 * covers. RangeError outside 2021 to 2100.
 */
export function inHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holiday list for ${String(year)}`);
  }
  const prefix = `${String(year)}-`;
  const computed = [...computedHolidays(year), ...computedHolidays(year + 1)].filter(
    (h) => !covered(h.date, h.name),
  );
  const holidays = [...PUBLISHED, ...computed]
    .filter((h) => h.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}
