// Ohio deadline rules (PIPE-rules-api, D-330): the Revised Code's election dates, the 90-day
// declaration and nonpartisan petition deadlines, the independent candidate's day before the
// primary, the write-in declaration's 72nd day, and the canvass, with the legal holidays of R.C. 1.14
// and its next-day rule; the party committees' terms, minor parties' primaries, county officers' pay
// and the campaign committee's treasurer (D-317, D-318, D-479); and the charter cities' council
// years by template key (./charter-cities.ts). Only the helpers of ../dates.ts and the tables below.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  addDays,
  daysBefore,
  firstWeekdayAfter,
  MONDAY,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  CountyPayValue,
  IsoDate,
  OfficeRef,
  SignatureRule,
  StateRules,
  TrackOut,
} from '../../types.ts';
import { withBallotNameRule } from '../../ballot-name.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import { openingNotSet } from '../../opening.ts';
import { selectRunPlan } from '../run-plan-table.ts';
import {
  OH_CITY_OFFICER_FIRST_YEAR,
  OH_COMMON_PLEAS_CYCLE_YEARS,
  OH_VILLAGE_MAYOR_2025_CYCLE,
} from './cycle-data.ts';
import type { RunPlanTable } from '../run-plan-table.ts';
import { CHARTER_KEY_CYCLES, charterCycle, OH_CITY_CHARTER } from './charter-cities.ts';
import { OHIO_NEWTON_FALLS_UNIT_KEY, OHIO_PARTISAN_PLACES } from './municipal-ballot.ts';
import { judicialFilings, localJudicialFee, regularFilings } from './regular-filings.ts';
import { OHIO_COUNTY_CENSUS } from './county-census.ts';

const STATE = 'OH';

const ORC = 'https://codes.ohio.gov/ohio-revised-code';
const ORC_1_14 = `${ORC}/section-1.14`;
const ORC_3505_32 = `${ORC}/section-3505.32`;
const ORC_3513_041 = `${ORC}/section-3513.041`;
const ORC_3513_251 = `${ORC}/section-3513.251`;
const ORC_3513_253 = `${ORC}/section-3513.253`;
const ORC_3513_254 = `${ORC}/section-3513.254`;
const ORC_3513_257 = `${ORC}/section-3513.257`;
const ORC_3517_10 = `${ORC}/section-3517.10`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/**
 * One text in force over the versions the official code site lists, each version's page holding
 * the same words: a citation per version, so a contest cites the version in force on its date.
 */
function versions(
  citation: string,
  section: string,
  quote: string,
  spans: readonly (readonly [IsoDate, IsoDate | null, string])[],
): readonly Versioned<Citation>[] {
  return spans.map(([validFrom, validTo, path]) => ({
    validFrom,
    validTo,
    rule: cite(citation, `${ORC}/${section}${path}`, quote, validFrom, validTo),
  }));
}

function inForce(table: readonly Versioned<Citation>[], date: IsoDate): Citation {
  return selectVersion(table, date);
}

// --- election dates: R.C. 3501.01, as each version listed on the code site reads ---

const R3501_01_SPANS = [
  ['2019-10-17', '2021-09-29', '/10-17-2019'],
  ['2021-09-30', '2023-04-06', '/9-30-2021'],
  ['2023-04-07', '2023-10-02', '/4-7-2023'],
  ['2023-10-03', '2025-09-29', '/10-3-2023'],
  ['2025-09-30', '2026-03-19', '/9-30-2025'],
  ['2026-03-20', '2026-06-15', '/3-20-2026'],
  ['2026-06-16', null, ''],
] as const;

const MUNICIPAL_GENERAL = versions(
  'R.C. 3501.01(B)',
  'section-3501.01',
  'means the election held on the first Tuesday after the first Monday in November in each odd-numbered year',
  R3501_01_SPANS,
);
const STATE_GENERAL = versions(
  'R.C. 3501.01(C)',
  'section-3501.01',
  'means the election held on the first Tuesday after the first Monday in November in each even-numbered year',
  R3501_01_SPANS,
);
const PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(1)',
  'section-3501.01',
  'Primary elections shall be held on the first Tuesday after the first Monday in May of each year except in years in which a presidential primary election is held.',
  R3501_01_SPANS,
);
const PRESIDENTIAL_PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(2)',
  'section-3501.01',
  'In years in which a presidential primary election is held, all primary elections shall be held on the third Tuesday after the first Monday in March except as otherwise authorized by a municipal or county charter.',
  R3501_01_SPANS,
);

// --- filing: R.C. 3513.05 (the 2014 text and the 2026 text read alike here) ---

const R3513_05_SPANS = [
  ['2014-02-05', '2026-06-15', '/2-5-2014'],
  ['2026-06-16', null, ''],
] as const;

const DECLARATION_DEADLINE = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'not later than four p.m. of the ninetieth day before the day of the primary election',
  R3513_05_SPANS,
);
const DECLARATION_FILED_WITH_COUNTY = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'the petition shall be filed with the board of elections of the county',
  R3513_05_SPANS,
);
const DECLARATION_SIGNERS = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'shall be signed by not less than fifty qualified electors',
  R3513_05_SPANS,
);
const WARD_SIGNERS = versions(
  'R.C. 3513.05 (municipal legislative authority elected by ward)',
  'section-3513.05',
  'municipal corporation elected by ward, the petition shall be signed by not less than twenty-five qualified electors',
  R3513_05_SPANS,
);
const GUIDE_2027 = 'https://www.ohiosos.gov/assets/candidate-requirement-guide-2027.pdf';
// The guide gives the whole number for the half-minimum on this cycle's ward petition.
const MINOR_WARD_SIGNERS_2027 = cite(
  'Ohio Secretary of State, 2027 Candidate Requirement Guide, p. 18, minor party (R.C. 3513.05)',
  GUIDE_2027,
  'For Ward Representative: 13 valid signatures',
  '2027-01-01',
  '2027-12-31',
);
const STATEWIDE_SIGNERS: Citation = cite(
  'R.C. 3513.05',
  `${ORC}/section-3513.05`,
  'shall be signed by at least one thousand qualified electors',
  '2026-06-16',
);
/** A minor party's candidate needs half the signers; a committee candidate the same (R.C. 3513.05). */
const MINOR_PARTY_SIGNERS = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'If the declaration of candidacy declares a candidacy for party nomination or for election as a candidate of a minor party, the minimum number of signatures on such petition is one-half the minimum number provided in this section',
  R3513_05_SPANS,
);
const MINOR_PARTY_STATEWIDE_SIGNERS: Citation = cite(
  'R.C. 3513.05',
  `${ORC}/section-3513.05`,
  'If the declaration of candidacy declares a candidacy for party nomination or for election as a candidate of a minor party, the minimum number of signatures on such petition is one-half the minimum number provided in this section',
  '2026-06-16',
);
const COMMITTEE_SIGNERS: Citation = cite(
  'R.C. 3513.05',
  `${ORC}/section-3513.05`,
  'the petition shall be signed by five qualified electors',
  '2026-06-16',
);

// --- independent candidates: R.C. 3513.257 (the text in force from 2021-09-30) ---

const FROM_2021_09_30 = '2021-09-30';
const INDEPENDENT_DEADLINE = cite(
  'R.C. 3513.257',
  ORC_3513_257,
  'shall file no later than four p.m. of the day before the day of the primary election',
  FROM_2021_09_30,
);
const INDEPENDENT_FILED_WITH_COUNTY = cite(
  'R.C. 3513.257',
  ORC_3513_257,
  'shall be filed with the board of elections for such county',
  FROM_2021_09_30,
);
const INDEPENDENT_STATEWIDE = cite(
  'R.C. 3513.257(A)',
  ORC_3513_257,
  'shall be signed by no less than five thousand qualified electors',
  FROM_2021_09_30,
);
const INDEPENDENT_ONE_PERCENT = cite(
  'R.C. 3513.257(C)',
  ORC_3513_257,
  'shall contain a number of signatures equal to at least one per cent of those electors',
  FROM_2021_09_30,
);

// --- nonpartisan petitions and write-ins (the texts in force from 2010-07-02) ---

const FROM_2010_07_02 = '2010-07-02';
const TOWNSHIP_DEADLINE = cite(
  'R.C. 3513.253',
  ORC_3513_253,
  'not later than four p.m. of the ninetieth day before the day of the general election',
  FROM_2010_07_02,
);
const TOWNSHIP_SIGNERS = cite(
  'R.C. 3513.253',
  ORC_3513_253,
  'twenty-five qualified electors of the township',
  FROM_2010_07_02,
);
const SCHOOL_DEADLINE = cite(
  'R.C. 3513.254',
  ORC_3513_254,
  'not later than four p.m. of the ninetieth day before the day of the general election',
  FROM_2010_07_02,
);
const SCHOOL_FILED_WITH = cite(
  'R.C. 3513.254',
  ORC_3513_254,
  'Nominating petitions shall be filed with the board of elections',
  FROM_2010_07_02,
);
const VILLAGE_DEADLINE = cite(
  'R.C. 3513.251',
  ORC_3513_251,
  'not later than four p.m. of the ninetieth day before the day of the general election',
  FROM_2010_07_02,
);
const VILLAGE_SIGNERS = cite(
  'R.C. 3513.251',
  ORC_3513_251,
  'shall be signed by not less than ten qualified electors of the municipal corporation',
  FROM_2010_07_02,
);
const WRITE_IN_DEADLINE = cite(
  'R.C. 3513.041',
  ORC_3513_041,
  'before four p.m. of the seventy-second day preceding the election at which such candidacy is to be considered',
  FROM_2010_07_02,
);
const WRITE_IN_FILED_WITH = cite(
  'R.C. 3513.041',
  ORC_3513_041,
  'such declaration shall be filed with the board of elections of that county',
  FROM_2010_07_02,
);

/** School board signers by the district's population (R.C. 3513.254). */
const SCHOOL_SIGNERS: readonly {
  readonly below: number | null;
  readonly count: number;
  readonly citation: Citation;
}[] = [
  {
    below: 20_000,
    count: 25,
    citation: cite(
      'R.C. 3513.254',
      ORC_3513_254,
      'shall be signed by twenty-five qualified electors of the school district',
      FROM_2010_07_02,
    ),
  },
  {
    below: 50_000,
    count: 75,
    citation: cite(
      'R.C. 3513.254',
      ORC_3513_254,
      'shall be signed by seventy-five qualified electors of the school district',
      FROM_2010_07_02,
    ),
  },
  {
    below: 100_000,
    count: 150,
    citation: cite(
      'R.C. 3513.254',
      ORC_3513_254,
      'shall be signed by one hundred fifty qualified electors of the school district',
      FROM_2010_07_02,
    ),
  },
  {
    below: null,
    count: 300,
    citation: cite(
      'R.C. 3513.254',
      ORC_3513_254,
      'shall be signed by three hundred qualified electors of the school district',
      FROM_2010_07_02,
    ),
  },
];

// --- computation of time and holidays: R.C. 1.14 (the text in force from 2021-09-30) ---

const R1_14_SPANS = [
  ['2001-04-10', '2021-09-29', '/4-10-2001'],
  ['2021-09-30', null, ''],
] as const;
const NEXT_DAY = versions(
  'R.C. 1.14',
  'section-1.14',
  'except that, when the last day falls on Sunday or a legal holiday, the act may be done on the next succeeding day that is not Sunday or a legal holiday.',
  R1_14_SPANS,
);
const SUNDAY_HOLIDAY = cite(
  'R.C. 1.14',
  ORC_1_14,
  'If any day designated in this section as a legal holiday falls on Sunday, the next succeeding day is a legal holiday.',
  FROM_2021_09_30,
);
/** Juneteenth is a legal holiday in the text in force from 2021-09-30; the 2001 text has none. */
const FIRST_JUNETEENTH_YEAR = 2022;

function holidayCite(quote: string): Citation {
  return cite('R.C. 1.14', ORC_1_14, quote, FROM_2021_09_30);
}

function dayOf(year: number, month: number, day: number): IsoDate {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type HolidayRule = {
  readonly name: string;
  readonly date: (year: number) => IsoDate;
  readonly citation: Citation;
  readonly fixed: boolean; // a day of the month, which R.C. 1.14 moves from a Sunday
  readonly from?: number; // the first year the holiday is listed
};

// The governor's or the President's appointed days are proclaimed one at a time and are not listed.
const LEGAL_HOLIDAYS: readonly HolidayRule[] = [
  {
    name: "New Year's day",
    date: (y) => dayOf(y, 1, 1),
    citation: holidayCite("The first day of January, known as New Year's day;"),
    fixed: true,
  },
  {
    name: 'Martin Luther King day',
    date: (y) => nthWeekdayOfMonth(y, 1, MONDAY, 3),
    citation: holidayCite('The third Monday in January, known as Martin Luther King day;'),
    fixed: false,
  },
  {
    name: 'Washington-Lincoln day',
    date: (y) => nthWeekdayOfMonth(y, 2, MONDAY, 3),
    citation: holidayCite('The third Monday in February, known as Washington-Lincoln day;'),
    fixed: false,
  },
  {
    name: 'Memorial day',
    date: (y) => nthWeekdayOfMonth(y, 5, MONDAY, -1),
    citation: holidayCite('for the commemoration of Memorial day;'),
    fixed: false,
  },
  {
    name: 'Juneteenth day',
    date: (y) => dayOf(y, 6, 19),
    citation: holidayCite('The nineteenth day of June, known as Juneteenth day;'),
    fixed: true,
    from: FIRST_JUNETEENTH_YEAR,
  },
  {
    name: 'Independence day',
    date: (y) => dayOf(y, 7, 4),
    citation: holidayCite('The fourth day of July, known as Independence day;'),
    fixed: true,
  },
  {
    name: 'Labor day',
    date: (y) => nthWeekdayOfMonth(y, 9, MONDAY, 1),
    citation: holidayCite('The first Monday in September, known as Labor day;'),
    fixed: false,
  },
  {
    name: 'Columbus day',
    date: (y) => nthWeekdayOfMonth(y, 10, MONDAY, 2),
    citation: holidayCite('The second Monday in October, known as Columbus day;'),
    fixed: false,
  },
  {
    name: "Veterans' day",
    date: (y) => dayOf(y, 11, 11),
    citation: holidayCite("The eleventh day of November, known as Veterans' day;"),
    fixed: true,
  },
  {
    name: 'Thanksgiving day',
    date: (y) => nthWeekdayOfMonth(y, 11, THURSDAY, 4),
    citation: holidayCite('The fourth Thursday in November, known as Thanksgiving day;'),
    fixed: false,
  },
  {
    name: 'Christmas day',
    date: (y) => dayOf(y, 12, 25),
    citation: holidayCite('The twenty-fifth day of December, known as Christmas day;'),
    fixed: true,
  },
];

const FIRST_HOLIDAY_YEAR = 1990;
const LAST_HOLIDAY_YEAR = 2100;

function ohHolidays(year: number): HolidayCalendar {
  if (!Number.isInteger(year) || year < FIRST_HOLIDAY_YEAR || year > LAST_HOLIDAY_YEAR) {
    throw new RangeError(`oh: no holiday calendar for ${String(year)}`);
  }
  const holidays: Holiday[] = [];
  for (const rule of LEGAL_HOLIDAYS) {
    if (rule.from !== undefined && year < rule.from) {
      continue;
    }
    const date = rule.date(year);
    holidays.push({ date, name: rule.name, citation: rule.citation });
    if (rule.fixed && weekdayOf(date) === SUNDAY) {
      holidays.push({
        date: addDays(date, 1),
        name: `${rule.name} (next succeeding day)`,
        citation: SUNDAY_HOLIDAY,
      });
    }
  }
  holidays.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A legal holiday of R.C. 1.14 in the calendars of the date's year and its neighbours. */
function isLegalHoliday(d: IsoDate): boolean {
  const year = yearOf(d);
  return [year - 1, year, year + 1]
    .filter((y) => y >= FIRST_HOLIDAY_YEAR && y <= LAST_HOLIDAY_YEAR)
    .some((y) => ohHolidays(y).holidays.some((h) => h.date === d));
}

/** R.C. 1.14: a last day on a Sunday or a legal holiday moves to the next day that is neither. */
function nextOpenDay(d: IsoDate): IsoDate {
  let date = d;
  while (weekdayOf(date) === SUNDAY || isLegalHoliday(date)) {
    date = addDays(date, 1);
  }
  return date;
}

/** A last day computed by the cited section, moved by R.C. 1.14 (as in force for the contest) when it must be. */
function lastDay(unrolled: IsoDate, citation: Citation, contestDate: IsoDate): Computed<IsoDate> {
  const value = nextOpenDay(unrolled);
  return { value, citation: value === unrolled ? citation : inForce(NEXT_DAY, contestDate) };
}

// --- schedules, track sets, parties ---

const SCHEDULES = [
  'oh_primary',
  'oh_general',
  'oh_municipal_primary',
  'oh_municipal_general',
  'oh_judicial',
  'oh_township',
  'oh_school',
  'oh_swcd',
  'oh_pension_board',
  'oh_committee_presidential',
  'oh_committee_gubernatorial',
  'oh_party_county_chair',
  OH_CITY_CHARTER,
] as const;
const TRACK_SETS = [
  'oh_partisan',
  'oh_nonpartisan',
  'oh_judicial',
  'oh_precinct_committee',
  'oh_party_no_filing',
  'oh_swcd',
  'oh_pension_board',
  OH_CITY_CHARTER,
] as const;

/** The major parties whose primaries the county board publishes (R.C. 3517.01's major parties). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/**
 * The minor parties a county board's published schedule names as holding a primary in the year
 * (R.C. 3513.01, 3513.05). A year the table leaves out has no minor party's primary from a source,
 * so none is generated.
 */
const MINOR_PARTY_PRIMARIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2020, ['green', 'libertarian']],
  [2022, ['green']],
]);

function isMinorParty(party: string | null): boolean {
  return party !== null && !(PRIMARY_PARTIES as readonly string[]).includes(party);
}

/** Each party's primary of the year: the major parties, then the minor parties of the table. */
function primaryParties(year: number): readonly string[] {
  return [...PRIMARY_PARTIES, ...(MINOR_PARTY_PRIMARIES.get(year) ?? [])];
}

/** Presidential primaries are held every fourth year from 1996 (R.C. 3501.01(E)(2), 3513.12). */
function isPresidentialYear(year: number): boolean {
  return year % 4 === 0;
}

function primaryDay(year: number): { date: IsoDate; citation: Citation } {
  if (isPresidentialYear(year)) {
    const firstMondayMarch = nthWeekdayOfMonth(year, 3, MONDAY, 1);
    const date = addDays(firstWeekdayAfter(firstMondayMarch, TUESDAY), 14);
    return { date, citation: inForce(PRESIDENTIAL_PRIMARY_DATE, date) };
  }
  const date = firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
  return { date, citation: inForce(PRIMARY_DATE, date) };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

function general(year: number, table: readonly Versioned<Citation>[]): ContestOut {
  const date = novemberElectionDay(year);
  return contest(date, 'general', null, inForce(table, date));
}

/** Each party's primary, then the general (D-666). */
function partisanCycle(year: number, table: readonly Versioned<Citation>[]): ContestOut[] {
  return [...primaryContests(year), general(year, table)];
}

/** Each party's primary of an even-numbered year, where party committees are elected (R.C. 3517.03). */
function primaryContests(year: number): ContestOut[] {
  const primary = primaryDay(year);
  return primaryParties(year).map((party) =>
    contest(primary.date, 'primary', party, primary.citation),
  );
}

/**
 * Controlling committee members serve two or four years as party rules decide, elected at an
 * even-numbered year's primary (R.C. 3517.03): `oh_primary` every even year (two-year terms),
 * `oh_committee_presidential` in the years of a presidential primary and
 * `oh_committee_gubernatorial` in the other even years (four-year terms).
 */
function committeeContests(schedule: string, year: number): ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  if (schedule === 'oh_committee_presidential' && !isPresidentialYear(year)) {
    return [];
  }
  if (schedule === 'oh_committee_gubernatorial' && isPresidentialYear(year)) {
    return [];
  }
  // The primary elects the committee members outright (D-329): they "shall be elected for terms of
  // either two or four years, as determined by party rules, by direct vote at the primary held in an
  // even-numbered year" (R.C. 3517.03).
  return primaryContests(year).map((primary) => ({ ...primary, electsOutright: true }));
}

/**
 * A charter city council's contests in the years its key's cited text names: the nonpartisan
 * primary on the regular primary day when the charter nominates so, then the general, which cites
 * the text that names the year (D-894). None for any other year or key (D-923).
 */
function charterCityContests(office: OfficeRef, year: number): ContestOut[] {
  if (!CHARTER_KEY_CYCLES.has(office.templateKey)) {
    return derivedCharterCityContests(office, year);
  }
  const cycle = charterCycle(office.templateKey, year);
  if (cycle === null) {
    return [];
  }
  const out: ContestOut[] = [];
  if (cycle.primary) {
    const primary = primaryDay(year);
    out.push(contest(primary.date, 'primary', null, primary.citation));
  }
  out.push(contest(novemberElectionDay(year), 'general', null, cycle.citation));
  return out;
}

/**
 * A charter city council whose key no cited text gives years: the general of its derived cycle's
 * years, citing the day of the general of that year's parity (D-942). The charter's primary is not
 * read, so none is given; with no derived cycle, no contest (D-923).
 */
function derivedCharterCityContests(office: OfficeRef, year: number): ContestOut[] {
  const cycle = cycleOf(office, undefined);
  if (cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  return [general(year, year % 2 === 0 ? STATE_GENERAL : MUNICIPAL_GENERAL)];
}

function ohContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const even = year % 2 === 0;
  const unitKey = office.jurisdictionKey ?? null;
  switch (office.schedule) {
    case 'oh_general':
      return even ? partisanCycle(year, STATE_GENERAL) : [];
    case 'oh_judicial': {
      if (!even) return [];
      if (unitKey !== null && office.templateKey.startsWith('common-pleas-')) {
        const baseKey = office.templateKey.replace(
          /-(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\d+.*$/,
          '',
        );
        const years =
          OH_COMMON_PLEAS_CYCLE_YEARS.get(`${unitKey}|${office.templateKey}`) ??
          OH_COMMON_PLEAS_CYCLE_YEARS.get(`${unitKey}|${baseKey}`);
        if (years !== undefined && !years.some((first) => (year - first) % 6 === 0)) {
          return [];
        }
      }
      return partisanCycle(year, STATE_GENERAL);
    }
    case 'oh_primary':
    case 'oh_committee_presidential':
    case 'oh_committee_gubernatorial':
      return committeeContests(office.schedule, year);
    case 'oh_municipal_primary': {
      // Reynoldsburg Charter §§ 3.01(c)–(d), 3.04(a) and 9.01. The four
      // ward members and the president alternate with the citywide members.
      if (
        office.templateKey === 'reynoldsburg-council-ward' ||
        office.templateKey === 'reynoldsburg-council-president'
      )
        return year % 4 === 3 ? partisanCycle(year, MUNICIPAL_GENERAL) : [];
      if (office.templateKey === 'reynoldsburg-council-at-large')
        return year % 4 === 1 ? partisanCycle(year, MUNICIPAL_GENERAL) : [];
      if (even) return [];
      // Only places confirmed to print party affiliations on municipal ballots hold party
      // primaries; other cities and larger villages are scheduled for the November general only.
      const municipalContests =
        office.jurisdictionKind === 'city' && unitKey !== null && !OHIO_PARTISAN_PLACES.has(unitKey)
          ? [general(year, MUNICIPAL_GENERAL)]
          : partisanCycle(year, MUNICIPAL_GENERAL);
      if (unitKey !== null) {
        if (office.templateKey === 'larger-village-mayor') {
          if (OH_VILLAGE_MAYOR_2025_CYCLE.has(unitKey)) {
            return (year - 2025) % 4 === 0 ? municipalContests : [];
          }
          if (office.countyGeoid !== '39035') {
            return (year - 2023) % 4 === 0 ? municipalContests : [];
          }
        }
        const first = OH_CITY_OFFICER_FIRST_YEAR.get(`${unitKey}|${office.templateKey}`);
        if (first !== undefined && (year - first) % 4 !== 0) {
          return [];
        }
      }
      return municipalContests;
    }
    case 'oh_municipal_general': {
      if (even) return [];
      if (unitKey !== null && office.templateKey === 'village-mayor') {
        if (OH_VILLAGE_MAYOR_2025_CYCLE.has(unitKey)) {
          return (year - 2025) % 4 === 0 ? [general(year, MUNICIPAL_GENERAL)] : [];
        }
        if (office.countyGeoid !== '39035') {
          return (year - 2023) % 4 === 0 ? [general(year, MUNICIPAL_GENERAL)] : [];
        }
      }
      return [general(year, MUNICIPAL_GENERAL)];
    }
    case 'oh_township':
    case 'oh_school':
      return even ? [] : [general(year, MUNICIPAL_GENERAL)];
    case 'oh_swcd':
    case 'oh_pension_board':
    case 'oh_party_county_chair':
      // Chosen by the district, board, or county central committee organization meeting.
      return [];
    case OH_CITY_CHARTER:
      return charterCityContests(office, year);
    default:
      throw new RangeError(`oh: unknown schedule ${office.schedule}`);
  }
}

// --- filing tracks ---

const SIXTEEN = '16:00';

function emptyTrack(
  track: TrackOut['track'],
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The office types whose candidacies are submitted to the electors of the entire state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-appellate-judge',
]);

function isStatewide(office: OfficeRef): boolean {
  return office.jurisdictionKind === 'state' && STATEWIDE_TYPES.has(office.officeTypeId);
}

/** County offices and smaller areas file with the county board (R.C. 3513.05, 3513.257). */
function filesWithCounty(office: OfficeRef): boolean {
  return office.jurisdictionKind !== 'state';
}

// Ohio's statutory ward entries in municipal.yaml. Charter councils use a separate track set.
// A council title, population or fallback district alone cannot establish the filing rule.
const STATUTORY_WARDS = new Set([
  'city-council-4-wards',
  'city-council-6-wards',
  'city-council-7-wards',
  'city-council-8-wards',
  'city-council-9-wards',
  'city-council-10-wards',
  'city-council-11-wards',
  'city-council-12-wards',
  'city-council-13-wards',
  'city-council-14-wards',
]);

// The state guide gives the sum of both parts of R.C. 3513.10 for each office.
// The municipal entries are statutory defaults. Do not extend them to a charter.
function filingFee2027(page: 14 | 15 | 18 | 22 | 24): NonNullable<TrackOut['fee']> {
  return {
    value: { kind: 'fixed', cents: page === 18 ? 4500 : 3000 },
    citation: cite(
      `Ohio Secretary of State, 2027 Candidate Requirement Guide, p. ${String(page)} (R.C. 3513.10)`,
      GUIDE_2027,
      page === 14
        ? 'Filing Fee $30 (R.C. 3513.10).'
        : page === 18
          ? 'Filing Fee $45 (R.C. 3513.10, R.C. 3513.261).'
          : 'Filing Fee $30 (R.C. 3513.10, R.C. 3513.261).',
      '2027-01-01',
      '2027-12-31',
    ),
  };
}

// The guide expressly applies the same fee to write-ins. Only share a checked
// office amount, never petition dates or signatures. Municipal charters and
// local reviews (including write-in-only contests) need separate verification.
function localWriteInFee2027(office: OfficeRef, track: TrackOut): TrackOut['fee'] {
  if (office.jurisdictionKind !== 'township' && office.jurisdictionKind !== 'school_district')
    return null;
  const fee = track.fee;
  if (fee?.citation.sourceUrl !== GUIDE_2027) return null;
  return {
    value: fee.value,
    citation: {
      ...fee.citation,
      citation: `${fee.citation.citation} and PDF p. 26 (write-in candidates)`,
      quote: 'Filing Fee Same fee as any other candidate for that office (R.C. 3513.10).',
    },
  };
}

const CITY_OFFICES = new Map([
  ['city-council-at-large', 'city-council'],
  ['city-council-president', 'city-officer'],
  ['city-auditor', 'city-officer'],
  ['city-treasurer', 'city-officer'],
  ['city-director-of-law', 'city-officer'],
  ['city-mayor', 'mayor'],
]);
const VILLAGE_OFFICES = new Map([
  ['village-mayor', 'mayor'],
  ['village-council', 'city-council'],
  ['village-clerk', 'city-officer'],
  ['village-treasurer', 'city-officer'],
]);

function municipalFee2027(office: OfficeRef, contest: ContestRef): TrackOut['fee'] {
  if (
    office.state !== STATE ||
    office.jurisdictionKind !== 'city' ||
    office.schedule !== 'oh_municipal_primary' ||
    office.trackSet !== 'oh_partisan' ||
    // A default schedule alone does not establish a partisan route under local law.
    office.partisan !== true
  )
    return null;
  const primary =
    contest.kind === 'primary' &&
    contest.date === '2027-05-04' &&
    contest.party !== null &&
    primaryParties(2027).includes(contest.party);
  const independent =
    contest.kind === 'general' && contest.date === '2027-11-02' && contest.party === null;
  if (!primary && !independent) return null;
  const { templateKey, officeTypeId } = office;
  if (
    CITY_OFFICES.get(templateKey) === officeTypeId ||
    (officeTypeId === 'city-council' && STATUTORY_WARDS.has(templateKey))
  ) {
    return filingFee2027(18);
  }
  if (
    templateKey.startsWith('larger-') &&
    VILLAGE_OFFICES.get(templateKey.slice('larger-'.length)) === officeTypeId &&
    office.population !== null &&
    office.population >= 2000 &&
    office.population < 5000
  ) {
    return filingFee2027(15);
  }
  return null;
}

/** The signers a party candidate's petition needs (R.C. 3513.05); a minor party's need half. */
function primarySigners(
  office: OfficeRef,
  primary: IsoDate,
  party: string | null,
): Computed<SignatureRule> | null {
  const minor = isMinorParty(party);
  if (office.officeTypeId === 'city-council') {
    if (
      office.state !== STATE ||
      office.jurisdictionKind !== 'city' ||
      office.schedule !== 'oh_municipal_primary' ||
      office.trackSet !== 'oh_partisan' ||
      office.partisan === false ||
      party === null
    )
      return null;
    if (
      STATUTORY_WARDS.has(office.templateKey) ||
      (office.partisan === true && office.templateKey === 'reynoldsburg-council-ward')
    ) {
      if (!minor)
        return { value: { kind: 'fixed', count: 25 }, citation: inForce(WARD_SIGNERS, primary) };
      return yearOf(primary) === 2027
        ? { value: { kind: 'fixed', count: 13 }, citation: MINOR_WARD_SIGNERS_2027 }
        : null;
    }
    // An unknown or charter template cannot inherit the at-large minimum.
    if (
      office.templateKey !== 'city-council-at-large' &&
      !(
        office.partisan === true &&
        (office.templateKey === 'hilliard-council-at-large' ||
          office.templateKey === 'reynoldsburg-council-at-large')
      ) &&
      office.templateKey !== 'larger-village-council'
    )
      return null;
  }
  if (isStatewide(office)) {
    if (primary < STATEWIDE_SIGNERS.validFrom) {
      return null;
    }
    return minor
      ? { value: { kind: 'fixed', count: 500 }, citation: MINOR_PARTY_STATEWIDE_SIGNERS }
      : { value: { kind: 'fixed', count: 1000 }, citation: STATEWIDE_SIGNERS };
  }
  return minor
    ? { value: { kind: 'fixed', count: 25 }, citation: inForce(MINOR_PARTY_SIGNERS, primary) }
    : { value: { kind: 'fixed', count: 50 }, citation: inForce(DECLARATION_SIGNERS, primary) };
}

const COUNTY_COMMITTEE_FEE = cite(
  'R.C. 3513.10(C) (member of the county central committee of a political party)',
  `${ORC}/section-3513.10`,
  'No fee shall be required of candidates filing for the office of delegate or alternate to the national convention of political parties, member of the state central committee of a political party, or member of the county central committee of a political party.',
  '2025-09-30',
);
const STATE_COMMITTEE_FEE = cite(
  'R.C. 3513.10(C) (member of the state central committee of a political party)',
  `${ORC}/section-3513.10`,
  'No fee shall be required of candidates filing for the office of delegate or alternate to the national convention of political parties, member of the state central committee of a political party, or member of the county central committee of a political party.',
  '2025-09-30',
);

function countyCommitteeFee(office: OfficeRef, contest: ContestRef, due: IsoDate): TrackOut['fee'] {
  if (
    office.state !== STATE ||
    office.jurisdictionKind !== 'party' ||
    office.trackSet !== 'oh_precinct_committee' ||
    office.partisan !== true ||
    due < COUNTY_COMMITTEE_FEE.validFrom ||
    contest.kind !== 'primary' ||
    contest.party === null ||
    !PRIMARY_PARTIES.some((party) => party === contest.party)
  )
    return null;
  const year = yearOf(contest.date);
  if (year % 2 !== 0 || primaryDay(year).date !== contest.date) return null;
  if (
    office.officeTypeId === 'party-committee' &&
    office.templateKey === 'state-central-committee-member' &&
    (office.schedule === 'oh_primary' ||
      (office.schedule === 'oh_committee_presidential' && isPresidentialYear(year)) ||
      (office.schedule === 'oh_committee_gubernatorial' && !isPresidentialYear(year)))
  ) {
    return { value: { kind: 'none' }, citation: STATE_COMMITTEE_FEE };
  }
  if (office.officeTypeId !== 'party-precinct-committee') return null;
  const ordinary =
    office.templateKey === 'county-central-committee-member' && office.schedule === 'oh_primary';
  const franklin =
    office.templateKey === 'franklin-democratic-county-central-committee-member' &&
    office.schedule === 'oh_committee_presidential' &&
    contest.party === 'democratic' &&
    office.countyGeoid === '39049';
  if ((!ordinary && !franklin) || (franklin && !isPresidentialYear(year))) return null;
  return { value: { kind: 'none' }, citation: COUNTY_COMMITTEE_FEE };
}

// R.C. 3513.051(A)–(B): a county party may waive the petition and later reinstate it.
// Never carry a decision to a different county, party or primary. These schedules
// explicitly list Form 2-L for the major parties up that year. The 2020 Libertarian
// Form 2-M row covers a different, countywide office absent from the inventory.
const FRANKLIN_PETITIONS = new Map([
  [
    '2020-03-17',
    {
      url: 'https://vote.franklincountyohio.gov/getmedia/bd32ef13-7216-4e64-9c07-3af86862165f/2020-Election-Schedule',
      page: 4,
      filing: '2019-12-18',
    },
  ],
  [
    '2024-03-19',
    {
      url: 'https://www.vote.franklincountyohio.gov/getmedia/f2033e28-b791-4516-8b39-bc7df5ff4eb2/2024-Election-Schedule',
      page: 5,
      filing: '2023-12-20',
    },
  ],
  [
    '2026-05-05',
    {
      url: 'https://www.vote.franklincountyohio.gov/getmedia/5a24ba93-6eaa-4cfe-ad8c-77c5aed0e496/2026-Election-Schedule-with-Candidate-Requirements-6',
      page: 5,
      filing: '2026-02-04',
    },
  ],
]);

function committeePetition(
  office: OfficeRef,
  contest: ContestRef,
  filing: IsoDate,
): TrackOut['signatures'] {
  if (office.state !== STATE || office.jurisdictionKind !== 'party' || office.partisan !== true)
    return null;
  if (office.officeTypeId === 'party-committee') {
    return contest.date < COMMITTEE_SIGNERS.validFrom ||
      office.templateKey !== 'state-central-committee-member'
      ? null
      : { value: { kind: 'fixed', count: 5 }, citation: COMMITTEE_SIGNERS };
  }
  if (office.officeTypeId !== 'party-precinct-committee' || office.countyGeoid !== '39049')
    return null;
  const schedule = FRANKLIN_PETITIONS.get(contest.date);
  if (schedule === undefined || schedule.filing !== filing) return null;
  const republican =
    contest.party === 'republican' &&
    office.templateKey === 'county-central-committee-member' &&
    office.schedule === 'oh_primary';
  const democratic =
    contest.party === 'democratic' &&
    office.templateKey === 'franklin-democratic-county-central-committee-member' &&
    office.schedule === 'oh_committee_presidential' &&
    isPresidentialYear(yearOf(contest.date));
  if (!republican && !democratic) return null;
  return {
    value: { kind: 'range', min: 5, max: 15 },
    citation: cite(
      `Franklin County Board of Elections, ${contest.date} primary, p. ${String(schedule.page)}, County Central Committee, major party Form 2-L`,
      schedule.url,
      'Min. 5 – Max. 15',
      filing,
      contest.date,
    ),
  };
}

/** The declaration of candidacy and any required petition, due at 4 p.m. on the 90th day before the primary (R.C. 3513.05). */
function partyPrimaryTrack(
  office: OfficeRef,
  contestRef: ContestRef,
  committee: boolean,
): TrackOut {
  const primary = contestRef.date;
  const citation = inForce(DECLARATION_DEADLINE, primary);
  const due = lastDay(daysBefore(primary, 90), citation, primary);
  const signers: Computed<SignatureRule> | null = committee
    ? committeePetition(office, contestRef, due.value)
    : primarySigners(office, primary, contestRef.party);
  return {
    ...emptyTrack('party_primary', due),
    fee: committee
      ? countyCommitteeFee(office, contestRef, due.value)
      : municipalFee2027(office, contestRef),
    closesTime: { value: SIXTEEN, citation },
    // A declaration is still due where the petition has been waived (R.C. 3513.051).
    petitionDue:
      committee && office.officeTypeId === 'party-precinct-committee' && signers === null
        ? null
        : due,
    signatures: signers,
    whereToFile: filesWithCounty(office)
      ? {
          value: 'the board of elections of the county',
          citation: inForce(DECLARATION_FILED_WITH_COUNTY, primary),
        }
      : null,
  };
}

const TRUMBULL_SIG_2027 = 'https://boe.co.trumbull.oh.gov/pdfs/Sig%20Requirements%202027P.pdf';
const NEWTON_FALLS_CHARTER_DEADLINE = cite(
  'Newton Falls Charter; Trumbull County Board of Elections 2027 Primary Signature Requirements',
  TRUMBULL_SIG_2027,
  'Newton Falls charter requires nonpartisan/independent candidates to file 90 days before the May primary (February 3, 2027 at 4:00 p.m.).',
  '2027-01-01',
  '2027-12-31',
);

/** The statement of candidacy and petition, due at 4 p.m. the day before the primary (R.C. 3513.257), or 90 days before the primary by charter in Newton Falls. */
function independentTrack(office: OfficeRef, contestRef: ContestRef): TrackOut {
  const election = contestRef.date;
  const primary = primaryDay(yearOf(election)).date;
  const isNewtonFallsCharter =
    office.jurisdictionKey === OHIO_NEWTON_FALLS_UNIT_KEY &&
    office.schedule === 'oh_municipal_primary' &&
    yearOf(election) === 2027;
  const due = isNewtonFallsCharter
    ? lastDay(daysBefore(primary, 90), NEWTON_FALLS_CHARTER_DEADLINE, election)
    : lastDay(daysBefore(primary, 1), INDEPENDENT_DEADLINE, election);
  const deadlineCite = isNewtonFallsCharter ? NEWTON_FALLS_CHARTER_DEADLINE : INDEPENDENT_DEADLINE;
  // R.C. 3513.257(B) and (C) use the last gubernatorial vote in the
  // electorate (the ward for a ward race). Population cannot select a branch.
  const needsVotes =
    office.jurisdictionKind === 'city' && office.schedule === 'oh_municipal_primary';
  return {
    ...emptyTrack('independent', due),
    fee: municipalFee2027(office, contestRef),
    closesTime: { value: SIXTEEN, citation: deadlineCite },
    petitionDue: due,
    signatures: needsVotes
      ? null
      : isStatewide(office)
        ? { value: { kind: 'fixed', count: 5000 }, citation: INDEPENDENT_STATEWIDE }
        : {
            value: { kind: 'percent_of_votes', percent: 1, base: 'last_governor' },
            citation: INDEPENDENT_ONE_PERCENT,
          },
    whereToFile: filesWithCounty(office)
      ? { value: 'the board of elections of the county', citation: INDEPENDENT_FILED_WITH_COUNTY }
      : null,
  };
}

/** The declaration of intent, due before 4 p.m. on the 72nd day before the election (R.C. 3513.041). */
function writeInTrack(office: OfficeRef, election: IsoDate, fee: TrackOut['fee'] = null): TrackOut {
  const due = lastDay(daysBefore(election, 72), WRITE_IN_DEADLINE, election);
  return {
    ...emptyTrack('write_in', due),
    fee,
    signatures: { value: { kind: 'none' }, citation: WRITE_IN_DEADLINE },
    closesTime: { value: SIXTEEN, citation: WRITE_IN_DEADLINE },
    whereToFile: filesWithCounty(office)
      ? { value: 'the board of elections of that county', citation: WRITE_IN_FILED_WITH }
      : null,
  };
}

function schoolSigners(population: number | null): Computed<SignatureRule> | null {
  if (population === null) {
    return null;
  }
  const row = SCHOOL_SIGNERS.find((r) => r.below === null || population < r.below);
  return row === undefined
    ? null
    : { value: { kind: 'fixed', count: row.count }, citation: row.citation };
}

/** Nominating petitions due at 4 p.m. on the 90th day before the general (R.C. 3513.251, .253, .254). */
function nonpartisanTrack(office: OfficeRef, contest: ContestRef): TrackOut | null {
  const election = contest.date;
  const regular2027 =
    office.state === STATE &&
    election === '2027-11-02' &&
    contest.party === null &&
    office.partisan !== true;
  const unrolled = daysBefore(election, 90);
  if (office.jurisdictionKind === 'township') {
    // A township can instead use primaries. This is only the ordinary
    // nonpartisan nominating petition for the two offices listed on p. 22.
    const township =
      regular2027 &&
      office.partisan === false &&
      office.schedule === 'oh_township' &&
      ((office.templateKey === 'township-trustee' && office.officeTypeId === 'township-board') ||
        (office.templateKey === 'township-fiscal-officer' &&
          office.officeTypeId === 'township-officer'));
    const due = lastDay(unrolled, TOWNSHIP_DEADLINE, election);
    return {
      ...emptyTrack('nonpartisan', due),
      fee: township ? filingFee2027(22) : null,
      closesTime: { value: SIXTEEN, citation: TOWNSHIP_DEADLINE },
      petitionDue: due,
      signatures: { value: { kind: 'fixed', count: 25 }, citation: TOWNSHIP_SIGNERS },
      whereToFile: { value: 'the board of elections', citation: TOWNSHIP_DEADLINE },
    };
  }
  if (office.jurisdictionKind === 'school_district') {
    const due = lastDay(unrolled, SCHOOL_DEADLINE, election);
    // PDF p. 24 gives one total for city, local and exempted village boards.
    // The amount does not select a primary or no-primary nomination process.
    const school =
      regular2027 &&
      office.partisan === false &&
      office.schedule === 'oh_school' &&
      office.officeTypeId === 'school-board' &&
      ['city-board-of-education', 'board-of-education', 'edison-local-board-of-education'].includes(
        office.templateKey,
      );
    return {
      ...emptyTrack('nonpartisan', due),
      fee: school ? filingFee2027(24) : null,
      closesTime: { value: SIXTEEN, citation: SCHOOL_DEADLINE },
      petitionDue: due,
      signatures: schoolSigners(office.population),
      whereToFile: { value: 'the board of elections', citation: SCHOOL_FILED_WITH },
    };
  }
  if (office.jurisdictionKind === 'city') {
    // R.C. 3513.251 reaches a municipal corporation of fewer than two thousand people.
    const due = lastDay(unrolled, VILLAGE_DEADLINE, election);
    const statutoryVillage =
      office.state === STATE &&
      contest.party === null &&
      office.partisan === false &&
      office.schedule === 'oh_municipal_general' &&
      VILLAGE_OFFICES.get(office.templateKey) === office.officeTypeId &&
      office.population !== null &&
      office.population >= 0 &&
      office.population < 2000;
    const village = regular2027 && statutoryVillage;
    return {
      ...emptyTrack('nonpartisan', due),
      fee: village ? filingFee2027(14) : null,
      whereToFile: statutoryVillage
        ? {
            value: 'the board of elections',
            citation: cite(
              'R.C. 3513.251 (filing authority)',
              ORC_3513_251,
              'Any nominating petition filed under this section shall be filed with the board of elections',
              FROM_2010_07_02,
            ),
          }
        : null,
      closesTime: { value: SIXTEEN, citation: VILLAGE_DEADLINE },
      petitionDue: due,
      signatures: { value: { kind: 'fixed', count: 10 }, citation: VILLAGE_SIGNERS },
    };
  }
  return null;
}

function ohFilingTracks(office: OfficeRef, contestRef: ContestRef): readonly TrackOut[] {
  switch (office.trackSet) {
    case 'oh_partisan':
    case 'oh_judicial': {
      if (contestRef.kind !== 'primary' && contestRef.kind !== 'general') return [];
      const tracks = [
        contestRef.kind === 'primary'
          ? partyPrimaryTrack(office, contestRef, false)
          : independentTrack(office, contestRef),
        writeInTrack(office, contestRef.date),
      ];
      if (office.trackSet === 'oh_judicial' && office.schedule === 'oh_judicial') {
        return judicialFilings(office, tracks, contestRef.date);
      }
      const year = yearOf(contestRef.date);
      if (
        year < 2028 ||
        year % 2 !== 0 ||
        office.trackSet !== 'oh_partisan' ||
        office.schedule !== 'oh_general'
      )
        return tracks;
      const regular =
        contestRef.kind === 'primary'
          ? contestRef.date === primaryDay(year).date &&
            contestRef.party !== null &&
            primaryParties(year).includes(contestRef.party)
          : contestRef.date === novemberElectionDay(year) && contestRef.party === null;
      return regular ? regularFilings(office, tracks) : tracks;
    }
    case 'oh_precinct_committee': {
      if (contestRef.kind !== 'primary') return [];
      const primary = partyPrimaryTrack(office, contestRef, true);
      // Ohio Election Official Manual (Dir. 2026-42), p. 15-516 permits only county
      // write-ins. R.C. 3513.10(C) exempts that office regardless of filing method.
      return office.officeTypeId === 'party-precinct-committee'
        ? [primary, writeInTrack(office, contestRef.date, primary.fee)]
        : [primary];
    }
    case 'oh_nonpartisan': {
      if (contestRef.kind !== 'general') {
        return [];
      }
      const track = nonpartisanTrack(office, contestRef);
      if (track === null) {
        const writeIn = writeInTrack(office, contestRef.date);
        const judgeFee =
          office.jurisdictionKind === 'county' && office.officeTypeId === 'trial-judge'
            ? localJudicialFee('write_in', writeIn.closesOn.value)
            : null;
        return [judgeFee === null ? writeIn : { ...writeIn, fee: judgeFee }];
      }
      return [track, writeInTrack(office, contestRef.date, localWriteInFee2027(office, track))];
    }
    case 'oh_swcd':
    case 'oh_pension_board':
    case 'oh_party_no_filing':
    case OH_CITY_CHARTER:
      // A charter city's charter sets its own petition and deadline; none is computed here yet.
      return [];
    default:
      throw new RangeError(`oh: unknown track set ${office.trackSet}`);
  }
}

// --- certification (D-322) ---

const CANVASS_COMPLETE = cite(
  'R.C. 3505.32',
  ORC_3505_32,
  'The board shall complete the canvass not later than the twenty-first day after the day of the election.',
  '2023-10-03',
);

function ohCertification(office: OfficeRef, contestRef: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule === 'oh_swcd' ||
    office.schedule === 'oh_pension_board' ||
    office.schedule === 'oh_party_county_chair'
  ) {
    return null;
  }
  // The text in force before the current version is not read: no date before it (D-322).
  if (contestRef.date < CANVASS_COMPLETE.validFrom) {
    return null;
  }
  return { value: addDays(contestRef.date, 21), citation: CANVASS_COMPLETE };
}

// --- run plans (PIPE-runplan-format) ---

/** The earliest filing deadline the fixtures reproduce under these texts. */
const RUN_PLAN_FROM = '2021-08-04';

/** The campaign committee names a treasurer before it takes a contribution (R.C. 3517.10(D)(1)). */
const TREASURER_DESIGNATION = {
  quote:
    'Prior to receiving a contribution or making an expenditure, every campaign committee, political action committee, legislative campaign fund, political party, or political contributing entity shall appoint a treasurer and shall file, on a form prescribed by the secretary of state, a designation of that appointment,',
  sourceUrl: ORC_3517_10,
  ruleCitation: 'R.C. 3517.10(D)(1)',
};

/**
 * The generic steps in their order, each with its generic anchor and no note, and the treasurer's
 * designation directly after the declaration. It is filed before the committee's first contribution,
 * a date the data does not hold, so it has no anchor.
 */
function steps(): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER_DESIGNATION,
      });
    }
  }
  return out;
}

function template(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(),
    // No notary fee, paid notice or child care use is cited for Ohio yet.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

// These are declaration-of-intent routes, separate from party nominating petitions.
// The county committee can receive write-ins. The state central committee cannot.
const WRITE_IN_TYPES = [
  'us-house',
  'us-senate',
  'governor',
  'attorney-general',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'state-appellate-judge',
  'trial-judge',
  'county-commission',
  'county-clerk',
  'county-row-other',
  'sheriff',
  'county-executive',
  'district-attorney',
  'county-treasurer',
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
  'school-board',
];

function writeInPlan(countyCommittee: boolean): RunPlanTemplate {
  return {
    ...template(),
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const base = { ...step, formKinds: [...step.formKinds] };
      if (step.id === 'prepare_declaration') {
        return {
          ...base,
          note: {
            quote:
              'Any candidate shall file a declaration of intent to be a write-in candidate before four p.m. of the seventy-second day preceding the election',
            sourceUrl: ORC_3513_041,
            ruleCitation: 'R.C. 3513.041',
          },
        };
      }
      if (countyCommittee && step.id === 'check_eligibility') {
        return {
          ...base,
          note: {
            quote:
              'Each member of a controlling committee shall be a resident and qualified elector of the district, ward, or precinct that the member is elected to represent.',
            sourceUrl: `${ORC}/section-3517.02`,
            ruleCitation: 'R.C. 3517.02',
          },
        };
      }
      return base;
    }),
  };
}

// Use the reviewed directive on the plans served from the review day. A ballot line
// alone cannot select 2-L or 2-M. Keep both paths visible on unconditional steps.
const COMMITTEE_REVIEW_FROM = '2026-12-20';
function countyCommitteePlan(): RunPlanTemplate {
  const ordinary = template();
  return {
    ...ordinary,
    validFrom: COMMITTEE_REVIEW_FROM,
    steps: ordinary.steps.map((step) => {
      switch (step.id) {
        case 'check_eligibility':
          return {
            ...step,
            note: {
              quote: 'County central committee may determine no need for petition.',
              sourceUrl: `${ORC}/section-3513.051`,
              ruleCitation:
                'R.C. 3513.051(A)–(B) (county party decision or reversal for this primary)',
            },
          };
        case 'prepare_declaration':
          return {
            ...step,
            note: {
              quote:
                'Use Form 2-L for county central committee candidates who need petitions, and Form 2-M for those who don’t.',
              sourceUrl: 'https://www.ohiosos.gov/assets/dir2026-42-eom-chapter-15.pdf',
              ruleCitation: 'Ohio Secretary of State, Directive 2026-42, ch. 15, p. 15-511',
            },
          };
        case 'file_paperwork':
          return {
            ...step,
            note: {
              quote: COMMITTEE_SIGNERS.quote,
              sourceUrl: COMMITTEE_SIGNERS.sourceUrl,
              ruleCitation: 'R.C. 3513.05 (only when a petition is required)',
            },
          };
        default:
          return step;
      }
    }),
  };
}

const OH_RUN_PLANS: RunPlanTable = [
  {
    officeTypes: ['party-precinct-committee'],
    tracks: ['party_primary'],
    versions: [
      { validFrom: RUN_PLAN_FROM, validTo: '2026-12-19', rule: template() },
      { validFrom: COMMITTEE_REVIEW_FROM, validTo: null, rule: countyCommitteePlan() },
    ],
  },
  {
    officeTypes: WRITE_IN_TYPES,
    tracks: ['write_in'],
    versions: [{ validFrom: RUN_PLAN_FROM, validTo: null, rule: writeInPlan(false) }],
  },
  {
    officeTypes: ['party-precinct-committee'],
    tracks: ['write_in'],
    versions: [{ validFrom: RUN_PLAN_FROM, validTo: null, rule: writeInPlan(true) }],
  },
  {
    officeTypes: 'all',
    tracks: ['party_primary', 'independent', 'nonpartisan'],
    versions: [{ validFrom: RUN_PLAN_FROM, validTo: null, rule: template() }],
  },
];

export const ohBaseRules: StateRules = {
  state: STATE,
  schedules: SCHEDULES,
  trackSets: TRACK_SETS,
  holidays: ohHolidays,
  contests: ({ office, year }) => ohContests(office, year),
  filingTracks: ({ office, contest: contestRef }) => ohFilingTracks(office, contestRef),
  certificationDate: ({ office, contest: contestRef }) => ohCertification(office, contestRef),
  countyPay: ({ office, year, asOf }) => countyPay(office, year, asOf),
  runPlan: (officeTypeId, track, on) =>
    withBallotNameRule(
      selectRunPlan(OH_RUN_PLANS, officeTypeId, track, on),
      STATE,
      officeTypeId,
      track,
      on,
    ),
};

// --- county pay (D-317): R.C. 325.03 to 325.10 and R.C. 325.18 ---

const SALARY_TABLES_FROM = '2018-12-27';

/** The largest population of each class, the same in these six sections; null for the last. */
const CLASS_MAX: readonly (number | null)[] = [55_000, 95_000, 200_000, 400_000, 1_000_000, null];

type SalaryTable = {
  readonly templateKey: string;
  readonly section: string;
  readonly citation: Citation; // the section's calendar year 2020 schedule
  readonly dollars2020: readonly number[]; // by class, in CLASS_MAX's order
};

function salaryTable(
  templateKey: string,
  section: string,
  officer: string,
  dollars2020: readonly number[],
): SalaryTable {
  return {
    templateKey,
    section,
    citation: cite(
      `R.C. ${section}`,
      `${ORC}/section-${section}`,
      `Each county ${officer} shall be classified, for salary purposes, according to the population of the county.`,
      SALARY_TABLES_FROM,
    ),
    dollars2020,
  };
}

/** Calendar year 2020 compensation by population class, as each section's schedule states it. */
const SALARY_TABLES: readonly SalaryTable[] = [
  salaryTable(
    'county-auditor',
    '325.03',
    'auditor',
    [70_660, 83_129, 93_295, 104_666, 110_913, 114_239],
  ),
  salaryTable(
    'county-treasurer',
    '325.04',
    'treasurer',
    [54_919, 64_681, 74_446, 82_988, 89_090, 92_209],
  ),
  salaryTable(
    'county-recorder',
    '325.09',
    'recorder',
    [52_478, 61_022, 69_566, 79_326, 86_650, 90_461],
  ),
  salaryTable(
    'county-commissioner',
    '325.10',
    'commissioner',
    [53_994, 67_490, 79_761, 93_565, 105_840, 112_403],
  ),
];

/** The schedules' year, and the last year R.C. 325.18 increases them. */
const SALARY_BASE_YEAR = 2020;
const LAST_INCREASE_YEAR = 2029;
/** The last year before the two schedules diverge. */
const LAST_SMALL_INCREASE_YEAR = 2025;

const INCREASE_TO_2025 = cite(
  'R.C. 325.18(B)',
  `${ORC}/section-325.18/12-27-2018`,
  'Beginning in calendar year 2021 and in each calendar year thereafter through calendar year 2028, the salary amounts under sections 325.03, 325.04, 325.08, 325.09, 325.10, 325.14, and 325.15 of the Revised Code shall be increased by one and three-quarters per cent.',
  SALARY_TABLES_FROM,
  '2025-09-29',
);
const INCREASE_FROM_2026 = cite(
  'R.C. 325.18(B)(2)',
  `${ORC}/section-325.18`,
  'Beginning in calendar year 2026 and in each calendar year thereafter through calendar year 2029, by five per cent.',
  '2025-09-30',
);

// Ohio Const. art. II, sec. 20 protects salaries during the existing term.
// CCAO County Advisory Bulletin 2025-14 (October 2025), tables i and ii:
// https://www.ccao.org/aws/CCAO/asset_manager/get_file/932740?ver=2
// The regular term determines which schedule applies. An appointee filling
// a vacancy can receive a different amount. No individual earnings are inferred.
type CountySchedule = {
  readonly type: string;
  readonly table: string;
  readonly section: string;
  readonly baseYear: number;
  readonly base: readonly number[];
};

function countySchedule(key: string): CountySchedule | null {
  // Only the county-paid base. R.C. 325.06(B) requires a state appropriation
  // for the supplement. R.C. 2303.03 separately pays Court of Appeals duties.
  if (key === 'sheriff')
    return {
      type: 'sheriff',
      table: '9',
      section: '325.06(A)',
      baseYear: 2019,
      base: [64_327, 74_953, 91_322, 102_309, 108_411, 111_553],
    };
  if (key === 'clerk-of-courts')
    return {
      type: 'county-row-other',
      table: '10',
      section: '325.08',
      baseYear: 2020,
      base: [54_919, 64_681, 74_446, 82_988, 89_090, 92_209],
    };
  const salary = SALARY_TABLES.find((t) => t.templateKey === key);
  if (!salary) return null;
  const terms = { section: salary.section, baseYear: 2020, base: salary.dollars2020 };
  switch (key) {
    case 'county-auditor':
      return { ...terms, type: 'county-clerk', table: '2' };
    case 'county-treasurer':
      return { ...terms, type: 'county-treasurer', table: '5' };
    case 'county-recorder':
      return { ...terms, type: 'county-row-other', table: '4' };
    case 'county-commissioner':
      return { ...terms, type: 'county-commission', table: '1a, 1b' };
    default:
      return null;
  }
}

function compoundedCountyDollars(
  initial: number,
  baseYear: number,
  year: number,
  newTerm: boolean,
): number {
  // The current schedule compounds each 5% increase since 2026 at the
  // next term. For protected terms the former 1.75% schedule continues.
  // Round each year's amount to whole dollars, as in the published tables.
  let dollars = initial;
  for (let y = baseYear + 1; y <= year; y++) {
    const multiplier = y > LAST_SMALL_INCREASE_YEAR && newTerm ? 420 : 407;
    dollars = Math.floor((dollars * multiplier + 200) / 400);
  }
  return dollars;
}

function formatDollars(dollars: number): string {
  return '$' + dollars.toLocaleString('en-US');
}

/** One rate where uniform, or both statutory term schedules where staggered terms differ. */
function regularCountyPay(
  office: OfficeRef,
  year: number,
  asOf?: IsoDate,
): Computed<CountyPayValue> | null {
  const key = office.templateKey;
  const geoid = office.countyGeoid;
  if (
    office.state !== 'OH' ||
    office.jurisdictionKind !== 'county' ||
    geoid === null ||
    geoid === '39035' ||
    geoid === '39153'
  )
    return null;
  const population = OHIO_COUNTY_CENSUS.get(geoid);
  const schedule = countySchedule(key);
  if (population === undefined || schedule === null || schedule.type !== office.officeTypeId)
    return null;
  if (key === 'county-treasurer' && year === 2029) return null;
  const index = CLASS_MAX.findIndex((max) => max === null || population <= max);
  const initial = schedule.base[index];
  if (initial === undefined) return null;
  const yearText = String(year);

  // County commissioners hold staggered four-year terms under R.C. 305.01: two seats began
  // January 2–3, 2025 (prior 1.75% schedule, CCAO table 1a) and one seat began January 1, 2027
  // (current 5% schedule, CCAO table 1b). From January 3, 2029 all three regular seats are on
  // the 5% schedule.
  if (key === 'county-commissioner' && year >= 2027 && year <= 2029) {
    const priorDollars = compoundedCountyDollars(initial, schedule.baseYear, year, false);
    const newTermDollars = compoundedCountyDollars(initial, schedule.baseYear, year, true);
    const mixed2029 = year === 2029 && asOf !== undefined && asOf < '2029-01-03';
    if (year === 2027 || year === 2028 || mixed2029) {
      const validFrom = yearText + '-01-01';
      const validTo = year === 2029 ? '2029-01-02' : yearText + '-12-31';
      if (asOf !== undefined && (asOf < validFrom || asOf > validTo)) return null;
      const priorCitation = cite(
        `Ohio county base ${yearText}, regular terms only, excluding supplements (2025-term seats). R.C. ${schedule.section}, 325.18(B) (2018), Ohio Const. II §20. R.C. 1.59(D), 2020 Census ${geoid}, class ${String(index + 1)}. CCAO 2025-14, table 1a`,
        INCREASE_TO_2025.sourceUrl,
        INCREASE_TO_2025.quote,
        validFrom,
        validTo,
      );
      const newTermCitation = cite(
        `Ohio county base ${yearText}, regular terms only, excluding supplements (2027-term seat). R.C. ${schedule.section}, 325.18(B)(2), Ohio Const. II §20. R.C. 1.59(D), 2020 Census ${geoid}, class ${String(index + 1)}. CCAO 2025-14, table 1b`,
        INCREASE_FROM_2026.sourceUrl,
        INCREASE_FROM_2026.quote,
        validFrom,
        validTo,
      );
      return {
        value: {
          amountCents: priorDollars * 100,
          maxAmountCents: newTermDollars * 100,
          period: 'year',
          schedules: [
            {
              label: 'Terms beginning Jan 2025 (2 seats)',
              amountCents: priorDollars * 100,
              citation: priorCitation,
            },
            {
              label: 'Term beginning Jan 2027 (1 seat)',
              amountCents: newTermDollars * 100,
              citation: newTermCitation,
            },
          ],
        },
        citation: cite(
          `Ohio county base ${yearText}, regular terms only, excluding supplements (${formatDollars(priorDollars)} for 2025-term seats; ${formatDollars(newTermDollars)} for 2027-term seat). R.C. ${schedule.section}, 325.18(B) (2018) & 325.18(B)(2), Ohio Const. II §20. R.C. 1.59(D), 2020 Census ${geoid}, class ${String(index + 1)}. CCAO 2025-14, tables 1a & 1b`,
          INCREASE_FROM_2026.sourceUrl,
          INCREASE_FROM_2026.quote,
          validFrom,
          validTo,
        ),
      };
    }
    const validFrom = '2029-01-03';
    const validTo = '2029-12-31';
    if (asOf !== undefined && (asOf < validFrom || asOf > validTo)) return null;
    return {
      value: { amountCents: newTermDollars * 100, period: 'year' },
      citation: cite(
        `Ohio county base ${yearText}, regular terms only, excluding supplements. R.C. ${schedule.section}, 325.18(B)(2), Ohio Const. II §20. R.C. 1.59(D), 2020 Census ${geoid}, class ${String(index + 1)}. CCAO 2025-14, table 1b`,
        INCREASE_FROM_2026.sourceUrl,
        INCREASE_FROM_2026.quote,
        validFrom,
        validTo,
      ),
    };
  }

  // County auditors continue on the 2027 step of the prior 1.75% schedule until the new term
  // begins on the second Monday in March (R.C. 319.01: 2027-03-08).
  const newTerm = year === 2029 || (key === 'county-auditor' && year === 2028);
  const validFrom = yearText + '-01-01';
  const validTo = key === 'county-auditor' && year === 2027 ? '2027-03-07' : yearText + '-12-31';
  if (asOf !== undefined && (asOf < validFrom || asOf > validTo)) return null;
  const dollars = compoundedCountyDollars(initial, schedule.baseYear, year, newTerm);
  const sheriff = key === 'sheriff';
  const table =
    sheriff || key === 'clerk-of-courts' ? schedule.table + 'abcdef'.charAt(index) : schedule.table;
  const law = newTerm ? INCREASE_FROM_2026 : INCREASE_TO_2025;
  const subsection = sheriff ? 'A' : 'B';
  const quote =
    sheriff && !newTerm
      ? 'Beginning in calendar year 2020 and in each calendar year thereafter through calendar year 2028, the salary amounts under sections 325.06 and 325.11 of the Revised Code shall be increased by one and three-quarters per cent.'
      : law.quote;
  return {
    value: { amountCents: dollars * 100, period: 'year' },
    citation: cite(
      `Ohio county base ${yearText}, regular terms only, excluding supplements. R.C. ${schedule.section}, 325.18(${subsection})${newTerm ? '(2)' : ' (2018)'}, Ohio Const. II §20. R.C. 1.59(D), 2020 Census ${geoid}, class ${String(index + 1)}. CCAO 2025-14, table ${table}`,
      law.sourceUrl,
      quote,
      validFrom,
      validTo,
    ),
  };
}

function countyPay(
  office: OfficeRef,
  year: number,
  asOf?: IsoDate,
): Computed<CountyPayValue> | null {
  if (!Number.isInteger(year) || year < SALARY_BASE_YEAR || year > LAST_INCREASE_YEAR) return null;
  if (year > LAST_SMALL_INCREASE_YEAR) return regularCountyPay(office, year, asOf);
  // Retain the original historical calculations through 2025.
  const table = SALARY_TABLES.find((t) => t.templateKey === office.templateKey);
  const population = office.population;
  if (table === undefined || population === null) return null;
  const index = CLASS_MAX.findIndex((max) => max === null || population <= max);
  const dollars2020 = table.dollars2020[index];
  if (dollars2020 === undefined) return null;
  const steps = BigInt(year - SALARY_BASE_YEAR);
  const numerator = BigInt(dollars2020) * 407n ** steps;
  const denominator = 400n ** steps;
  const dollars = Number((2n * numerator + denominator) / (2n * denominator));
  return {
    value: { amountCents: dollars * 100, period: 'year' },
    citation: year === SALARY_BASE_YEAR ? table.citation : INCREASE_TO_2025,
  };
}
