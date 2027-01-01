// Missouri's municipal family part (D-950): the officers of cities, towns, villages and townships,
// elected on the general municipal election day, the first Tuesday after the first Monday in April
// of every year (RSMo 115.121); townships elect theirs in the odd-numbered years. A candidate files
// a declaration of candidacy with the political subdivision from 8:00 a.m. on the seventeenth to
// 5:00 p.m. on the fourteenth Tuesday before the election under RSMo 115.127.5 as in force from
// 28 August 2021, and from 8:00 a.m. on the sixteenth to 5:00 p.m. on the thirteenth Tuesday under
// the section as in force from 28 August 2026, whose closing day moves to the next day that is not
// a state or federal holiday. A write-in candidate declares by 5:00 p.m. on the second Friday
// before the election (RSMo 115.453). The City of St. Louis elects its mayor, comptroller and
// president of the board of aldermen, and an alderperson for each of its fourteen wards (the odd
// wards with the mayor, the even wards with the president), in the odd-numbered years after a
// nonpartisan March primary. Its Board of Election Commissioners publishes the filing days for
// those offices (100 and 60 days before the primary) without naming a section; the track is written
// from that page and left undeclared (D-997 item 6).
import { localDeclarationPlan, LOCAL_FILING_FROM, localWriteInPlan } from './local-filing.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle as inDerivedCycle } from '../../cycles.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  DerivedCycle,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

function revisor(section: string): string {
  return `https://revisor.mo.gov/main/OneSection.aspx?section=${section}`;
}
/** RSMo 115.127 as in force from 28 August 2021 to 27 August 2026 (the Revisor's prior version). */
const SECTION_115_127_OF_2021 =
  'https://revisor.mo.gov/main/OneSection.aspx?section=115.127&bid=50036';
const TEXAS_COUNTY_TOWNSHIPS = 'https://www.texascountymissouri.gov/government/townships/';
const ST_LOUIS_CHARTER =
  'https://www.stlouis-mo.gov/government/city-laws/charter/upload/city-charter-stlouis-print.pdf';
const ST_LOUIS_ELECTION_DATES =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/dates.cfm';
// The Board of Election Commissioners' "File to Run for Office" page (the owner's saved copy of
// 2026-12-08, D-990).
const ST_LOUIS_HOW_TO_FILE =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/how-to-file.cfm';
const RAYMORE_ELECTION_INFO =
  'https://www.raymore.com/government/city_departments/city_clerk/municipal_election_information.php';
const KANSAS_CITY_ELECTION_BOARD =
  'https://kceb.org/candidate-filing-for-mayor-and-city-council-opens-tuesday-december-8/';
const SPRINGFIELD_NEWSFLASH = 'https://www.springfieldmo.gov/m/newsflash/home/detail/13361';

/** Census jurisdiction keys for charter cities with custom filing calendars or election tracks. */
export const MO_CITY_RAYMORE = 'census:168838';
export const MO_CITY_KANSAS_CITY = 'census:186236';
export const MO_CITY_SPRINGFIELD = 'census:168896';

/** Census jurisdiction keys for Missouri cities with verified April 6, 2027 mayoral notices. */
export const MO_CITY_BLACK_JACK = 'census:169158';
export const MO_CITY_JACKSON = 'census:168822';
export const MO_CITY_CHILLICOTHE = 'census:194587';
export const MO_CITY_ELLISVILLE = 'census:208644';
export const MO_CITY_FERGUSON = 'census:204835';

/**
 * Election years in which a city's official election notice proves the single-seat mayor is on the
 * April general municipal ballot. Cities absent from this map require a verified `derivedCycle`
 * (from a city notice or certified prior April result) before an April mayoral contest is emitted.
 */
const VERIFIED_MAYOR_ELECTION_YEARS: Readonly<Record<string, readonly number[]>> = {
  [MO_CITY_BLACK_JACK]: [2027],
  [MO_CITY_JACKSON]: [2027],
  [MO_CITY_CHILLICOTHE]: [2027],
};

/** Quadrennial municipal election cycle for Kansas City (primary in April, general 11 weeks later). */
const KC_CYCLE = { first: 2023, every: 4 } as const;
const KC_GENERAL_OFFSET_DAYS = 11 * 7;
const CHARTER_PAGES_READ: IsoDate = '2026-12-08';

/** Cities and villages: the general municipal election, every April. */
export const MO_MUNI_APRIL = 'mo_muni_april';
/** Townships: the general municipal election of the odd-numbered years. */
export const MO_MUNI_TOWNSHIP = 'mo_muni_township';
/** The City of St. Louis's mayor and comptroller: 2025, 2029, and every fourth year. */
export const MO_MUNI_STL_MAYOR = 'mo_muni_stl_mayor';
/** The City of St. Louis's president of the board of aldermen: 2027, 2031, and every fourth year. */
export const MO_MUNI_STL_PRESIDENT = 'mo_muni_stl_president';
/** A declaration of candidacy with the political subdivision, and a write-in declaration. */
export const MO_MUNI_NONPARTISAN = 'mo_muni_nonpartisan';
/**
 * The City of St. Louis's municipal offices: a declaration of candidacy for the March primary,
 * written from the Board of Election Commissioners' pages (no section read), undeclared.
 */
export const MO_MUNI_STL = 'mo_muni_stl';
/** The template keys of the City of St. Louis's alderpersons: `st-louis-alderperson-ward-<n>`. */
export const STL_ALDERPERSON_KEY = /^st-louis-alderperson-ward-(\d+)$/;

/** The earliest text this part reads: RSMo 115.127 as in force from 28 August 2021. */
export const MO_MUNI_IN_FORCE = '2021-08-28';
/** RSMo 115.127 as amended, in force from 28 August 2026. */
export const MO_MUNI_2026_AMENDMENT = '2026-08-28';
const BEFORE_2026_AMENDMENT = '2026-08-27';

/** The day the Board of Election Commissioners' filing pages were read: their rule serves on from it. */
const STL_FILING_FROM: IsoDate = '2026-12-08';
const OPENING_HOUR: LocalTime = '08:00';
const CLOSING_HOUR: LocalTime = '17:00';
const MARCH = 3;
const APRIL = 4;
const WEEK = 7;
const TWO_WEEKS = 14;
/** Every fourth year from these (St. Louis City Charter, art. II, §§ 2 and 3). */
const STL_MAYOR_CYCLE = { first: 2025, every: 4 } as const;
const STL_PRESIDENT_CYCLE = { first: 2027, every: 4 } as const;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = MO_MUNI_IN_FORCE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function inCycle(year: number, cycle: { readonly first: number; readonly every: number }): boolean {
  return Number.isInteger(year) && year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

// ---------------------------------------------------------------------------------------------
// Contests.

const GENERAL_MUNICIPAL = cite(
  'RSMo 115.121',
  revisor('115.121'),
  'The election day for the election of political subdivision and special district officers shall be the first Tuesday after the first Monday in April each year, and shall be known as the general municipal election day.',
);
/** Statutory two- or four-year term basis for Missouri city mayors (RSMo 77.040, 79.050). */
export const MO_MAYOR_TERM_STATUTE = cite(
  'RSMo 77.040; RSMo 79.050',
  revisor('79.050'),
  'A mayor and two aldermen from each ward shall be elected for a term of two years, or four years where authorized by ordinance or charter.',
);

/**
 * Clerk-check note for a single-seat Missouri city mayor whose election year is not yet proven by
 * an official city notice or certified prior April result.
 */
export function moMayorUnknownYearNote(year?: number): string {
  return year === undefined
    ? 'The mayor is up every two or four years; ask the city clerk which April is the election year.'
    : `The mayor is up every two or four years; ask the city clerk whether ${String(year)} is the year.`;
}

/**
 * Builds a `DerivedCycle` for a single-seat Missouri city mayor from a certified April municipal
 * election result or official city election notice proving the election year and 2- or 4-year term.
 */
export function moMayorCycleFromCertifiedVote(input: {
  readonly electionDate: IsoDate;
  readonly termYears: 2 | 4;
  readonly sourceUrl: string;
  readonly citation?: string;
  readonly quote?: string;
}): DerivedCycle | null {
  let parsed: URL;
  try {
    parsed = new URL(input.sourceUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const year = yearOf(input.electionDate);
  if (!Number.isInteger(year) || year < 2021 || year > 2100) return null;
  if (input.electionDate !== generalMunicipalElectionDay(year)) return null;
  return {
    first: year,
    every: input.termYears,
    citation: cite(
      input.citation ?? `Certified April ${String(year)} municipal election result; RSMo 115.121`,
      input.sourceUrl,
      input.quote ??
        `Mayor elected on ${input.electionDate} for a ${String(input.termYears)}-year term.`,
      input.electionDate,
    ),
  };
}
const TOWNSHIP_YEARS = cite(
  'RSMo 65.110; RSMo 115.121',
  TEXAS_COUNTY_TOWNSHIPS,
  'Township officials are elected in the odd-number year during the April Municipal Elections.',
);
const STL_MAYOR_ELECTION = cite(
  'St. Louis City Charter, art. II, §§ 1 and 2',
  ST_LOUIS_CHARTER,
  'At the general city election in 1917, and every four years thereafter, a mayor and comptroller shall be elected each for a term of four years and until his successor qualifies.',
);
const STL_PRESIDENT_ELECTION = cite(
  'St. Louis City Charter, art. II, §§ 1 and 3',
  ST_LOUIS_CHARTER,
  'one alderman from each even-numbered ward, and a president of the board of aldermen, shall be elected, each for a term of four years.',
);
const STL_ODD_WARDS = cite(
  'City of St. Louis Board of Election Commissioners, Election Years',
  ST_LOUIS_ELECTION_DATES,
  'The Mayor, Comptroller, and all Aldermen/women serving odd-numbered wards stand for reelection every four years: in 2025, 2029, 2033, etc.',
);
const STL_EVEN_WARDS = cite(
  'City of St. Louis Board of Election Commissioners, Election Years',
  ST_LOUIS_ELECTION_DATES,
  'The President of the Board of Aldermen and all Aldermen/women serving even-numbered wards stand for reelection every four years: in 2027, 2031, 2035, etc.',
);
const STL_PRIMARY = cite(
  'RSMo 115.123',
  ST_LOUIS_ELECTION_DATES,
  'The Primary Municipal Election in the City of St. Louis is held on the first Tuesday after the first Monday in March in each odd-numbered year.',
);
const KC_PRIMARY = cite(
  'Kansas City Charter; Kansas City Board of Election Commissioners, 2027 Municipal Election',
  KANSAS_CITY_ELECTION_BOARD,
  'Candidate filing for Kansas City Mayor and City Council opens Tuesday, December 8, 2026, and closes Tuesday, January 12, 2027, for the April 6, 2027 primary election and June 22, 2027 general election.',
);
const KC_GENERAL = cite(
  'Kansas City Charter; Kansas City Board of Election Commissioners, 2027 Municipal Election',
  KANSAS_CITY_ELECTION_BOARD,
  'Kansas City holds its nonpartisan municipal primary on the first Tuesday in April (April 6, 2027) and its municipal general election eleven weeks later (June 22, 2027).',
);
const KC_FILING = cite(
  'Kansas City Board of Election Commissioners, Candidate Filing for Mayor and City Council',
  KANSAS_CITY_ELECTION_BOARD,
  'Candidate filing for Mayor and City Council opens Tuesday, December 8, 2026, and closes Tuesday, January 12, 2027, at 5:00 p.m.',
  CHARTER_PAGES_READ,
);
const KC_SIGNATURES = cite(
  'Kansas City Charter; Kansas City Board of Election Commissioners, Candidate Filing for Mayor and City Council',
  KANSAS_CITY_ELECTION_BOARD,
  'Nominating petitions require 1,000 to 2,500 signatures for Mayor, 500 to 1,500 for at-large City Council, and 300 to 750 for district City Council.',
  CHARTER_PAGES_READ,
);
const RAYMORE_FILING = cite(
  'City of Raymore City Clerk, Municipal Election Information (2027)',
  RAYMORE_ELECTION_INFO,
  'Candidate filing for Raymore City Council for the April 6, 2027 general municipal election opens December 8, 2026, and closes December 29, 2026, at 5:00 p.m., with a $20 filing fee at Raymore City Hall.',
  CHARTER_PAGES_READ,
);
const SPRINGFIELD_FILING = cite(
  'City of Springfield City Clerk, April 6, 2027 City Council Candidate Filing',
  SPRINGFIELD_NEWSFLASH,
  'Nominating petitions for the April 6, 2027 Springfield City Council election must be obtained from and filed with the Office of the City Clerk by 5:00 p.m. on Tuesday, January 19, 2027.',
  CHARTER_PAGES_READ,
);

/** The first Tuesday after the first Monday of a month. */
function tuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, month, MONDAY, 1), TUESDAY);
}

/** The general municipal election day (RSMo 115.121). */
export function generalMunicipalElectionDay(year: number): IsoDate {
  return tuesdayAfterFirstMonday(year, APRIL);
}

function general(date: IsoDate, citation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation: citation, electsOutright: false };
}

/** St. Louis's nonpartisan March primary and its April general election in a cycle year. */
function stLouisContests(year: number, generalCitation: Citation): readonly ContestOut[] {
  return [
    {
      date: tuesdayAfterFirstMonday(year, MARCH),
      kind: 'primary',
      party: null,
      dateCitation: STL_PRIMARY,
      electsOutright: false,
    },
    general(generalMunicipalElectionDay(year), generalCitation),
  ];
}

/** An alderperson of the City of St. Louis: elected by ward, on the mayor's or the president's years. */
function isAlderperson(office: OfficeRef): boolean {
  return STL_ALDERPERSON_KEY.test(office.templateKey);
}

/** Kansas City's nonpartisan April primary and June general election (11 weeks later). */
function kansasCityContests(year: number): readonly ContestOut[] {
  const primary = generalMunicipalElectionDay(year);
  return [
    {
      date: primary,
      kind: 'primary',
      party: null,
      dateCitation: KC_PRIMARY,
      electsOutright: false,
    },
    general(addDays(primary, KC_GENERAL_OFFSET_DAYS), KC_GENERAL),
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case MO_MUNI_APRIL:
      if (office.jurisdictionKey === MO_CITY_KANSAS_CITY) {
        return inCycle(year, KC_CYCLE) ? kansasCityContests(year) : [];
      }
      if (office.officeTypeId === 'mayor') {
        // Raymore's 2027 municipal ballot elects City Council only (the mayor's term runs to 2028).
        if (office.jurisdictionKey === MO_CITY_RAYMORE && year === 2027) {
          return [];
        }
        // Springfield voters approved a charter amendment in April 2024 extending the mayor's term
        // to four years beginning with the April 2025 election (next election April 2029); the
        // April 6, 2027 municipal ballot elects four City Council seats only.
        if (office.jurisdictionKey === MO_CITY_SPRINGFIELD) {
          return year >= 2025 && (year - 2025) % 4 === 0
            ? [general(generalMunicipalElectionDay(year), GENERAL_MUNICIPAL)]
            : [];
        }
        // A single-seat city mayor serves a two- or four-year term (RSMo 77.040, 79.050, or
        // charter), unlike staggered multi-seat councils that elect some seats each April. Emit an
        // April contest only when a verified prior result/notice cycle (`derivedCycle`) or an
        // official city election notice proves that `year` is an election year.
        const cycle = cycleOf(office, undefined);
        if (cycle !== undefined) {
          return inDerivedCycle(cycle, year)
            ? [general(generalMunicipalElectionDay(year), GENERAL_MUNICIPAL)]
            : [];
        }
        const verifiedYears =
          office.jurisdictionKey != null
            ? VERIFIED_MAYOR_ELECTION_YEARS[office.jurisdictionKey]
            : undefined;
        if (verifiedYears !== undefined && verifiedYears.includes(year)) {
          return [general(generalMunicipalElectionDay(year), GENERAL_MUNICIPAL)];
        }
        return [];
      }
      return [general(generalMunicipalElectionDay(year), GENERAL_MUNICIPAL)];
    case MO_MUNI_TOWNSHIP:
      return year % 2 === 1 ? [general(generalMunicipalElectionDay(year), TOWNSHIP_YEARS)] : [];
    case MO_MUNI_STL_MAYOR:
      return inCycle(year, STL_MAYOR_CYCLE)
        ? stLouisContests(year, isAlderperson(office) ? STL_ODD_WARDS : STL_MAYOR_ELECTION)
        : [];
    case MO_MUNI_STL_PRESIDENT:
      return inCycle(year, STL_PRESIDENT_CYCLE)
        ? stLouisContests(year, isAlderperson(office) ? STL_EVEN_WARDS : STL_PRESIDENT_ELECTION)
        : [];
    default:
      throw new RangeError(`mo municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

type FilingWindow = {
  /** The Tuesday before the election the filing opens on, at 8:00 a.m. */
  readonly opensTuesday: number;
  /** The Tuesday before the election the filing closes on, at 5:00 p.m. */
  readonly closesTuesday: number;
  /** The closing day moves to the next day that is not a state or federal holiday. */
  readonly closingRolls: boolean;
  readonly citation: Citation;
};

const WINDOWS: readonly Versioned<FilingWindow>[] = [
  {
    validFrom: MO_MUNI_IN_FORCE,
    validTo: BEFORE_2026_AMENDMENT,
    rule: {
      opensTuesday: 17,
      closesTuesday: 14,
      closingRolls: false,
      citation: cite(
        'RSMo 115.127.5',
        SECTION_115_127_OF_2021,
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the seventeenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the fourteenth Tuesday prior to the election.',
        MO_MUNI_IN_FORCE,
        BEFORE_2026_AMENDMENT,
      ),
    },
  },
  {
    validFrom: MO_MUNI_2026_AMENDMENT,
    validTo: null,
    rule: {
      opensTuesday: 16,
      closesTuesday: 13,
      closingRolls: true,
      citation: cite(
        'RSMo 115.127.5',
        revisor('115.127'),
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the thirteenth Tuesday prior to the election, or if the thirteenth Tuesday prior to the election is a state or federal holiday, the closing filing date shall be 5:00 p.m. on the next day that is not a state or federal holiday.',
        MO_MUNI_2026_AMENDMENT,
      ),
    },
  },
];

const WITHDRAWAL = cite(
  'RSMo 115.127.6',
  revisor('115.127'),
  'a candidate who has filed for an office or who has been duly nominated for an office may, at any time after the certification of the notice of election required in subsection 1 of section 115.125 but no later than 5:00 p.m. on the eighth Tuesday before the election, withdraw as a candidate pursuant to a court order',
);
const WRITE_IN = cite(
  'RSMo 115.453(4)',
  revisor('115.453'),
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day',
);
const WITHDRAWAL_TUESDAY = 8;

/** The election's k-th Tuesday before it: the election is a Tuesday, so k whole weeks before. */
export function tuesdayBefore(election: IsoDate, k: number): IsoDate {
  if (weekdayOf(election) !== TUESDAY) {
    throw new RangeError(`mo municipal: ${election} is not a Tuesday`);
  }
  return daysBefore(election, WEEK * k);
}

/** The second Friday immediately preceding a Tuesday election. */
export function secondFridayBefore(election: IsoDate): IsoDate {
  const firstFriday = daysBefore(election, (weekdayOf(election) - FRIDAY + WEEK) % WEEK || WEEK);
  return daysBefore(firstFriday, WEEK);
}

type CityLocalRule = {
  readonly feeFor: (office: OfficeRef) => Computed<FeeRule> | null;
  readonly signaturesFor?: (office: OfficeRef) => Computed<SignatureRule> | null;
};

function flatCityFee(cents: number, citation: Citation): CityLocalRule {
  const fee = computed<FeeRule>({ kind: 'fixed', cents }, citation);
  return {
    feeFor: (office) =>
      office.officeTypeId === 'mayor' || office.officeTypeId === 'city-council' ? fee : null,
  };
}

/**
 * Verified municipal filing fees and petition signature counts from official Missouri city election
 * pages. Cities outside this map leave fee and signatures null because RSMo 115.127.5 sets filing
 * dates only and does not establish whether a city charges a fee or requires signatures.
 */
const VERIFIED_CITY_RULES: Readonly<Record<string, CityLocalRule>> = {
  // Ballwin: $30 alderman, $50 mayor.
  'census:194586': {
    feeFor: (office) => {
      const citation = cite(
        'City of Ballwin, Candidate Filing Information',
        'https://www.ballwin.mo.us/m/newsflash/home/detail/24',
        'City of Ballwin filing fee: $30 for Alderman and $50 for Mayor.',
        CHARTER_PAGES_READ,
      );
      if (office.officeTypeId === 'mayor')
        return computed({ kind: 'fixed', cents: 5_000 }, citation);
      if (office.officeTypeId === 'city-council')
        return computed({ kind: 'fixed', cents: 3_000 }, citation);
      return null;
    },
  },
  // Sedalia: $50 councilman (25 signatures), $100 mayor (100 signatures).
  'census:129566': {
    feeFor: (office) => {
      const citation = cite(
        'City of Sedalia, Elections',
        'https://www.sedalia.com/assistance/resources/elections/',
        'City of Sedalia filing fee: $50 for Councilman and $100 for Mayor.',
        CHARTER_PAGES_READ,
      );
      if (office.officeTypeId === 'mayor')
        return computed({ kind: 'fixed', cents: 10_000 }, citation);
      if (office.officeTypeId === 'city-council')
        return computed({ kind: 'fixed', cents: 5_000 }, citation);
      return null;
    },
    signaturesFor: (office) => {
      const citation = cite(
        'City of Sedalia, Elections',
        'https://www.sedalia.com/assistance/resources/elections/',
        'City of Sedalia nominating petition: 25 signatures for ward councilman and 100 signatures for Mayor.',
        CHARTER_PAGES_READ,
      );
      if (office.officeTypeId === 'mayor') return computed({ kind: 'fixed', count: 100 }, citation);
      if (office.officeTypeId === 'city-council')
        return computed({ kind: 'fixed', count: 25 }, citation);
      return null;
    },
  },
  // Ferguson: $10 filing fee (refundable if candidate receives at least 5% of votes).
  'census:204835': flatCityFee(
    1_000,
    cite(
      'City of Ferguson, Candidate Filing Information',
      'https://www.fergusoncity.com/m/newsflash/home/detail/896',
      'City of Ferguson filing fee: $10, returned if the candidate receives at least 5% of the vote.',
      CHARTER_PAGES_READ,
    ),
  ),
  // Manchester: $25 filing fee.
  'census:169137': flatCityFee(
    2_500,
    cite(
      'City of Manchester, Candidate Filing',
      'https://www.manchestermo.gov/536/Candidate-Filing',
      'City of Manchester filing fee: $25.',
      CHARTER_PAGES_READ,
    ),
  ),
  // Grain Valley: $5 filing fee.
  'census:168924': flatCityFee(
    500,
    cite(
      'City of Grain Valley, Elections',
      'https://www.cityofgrainvalley.org/officials/elections/',
      'City of Grain Valley filing fee: $5.',
      CHARTER_PAGES_READ,
    ),
  ),
  // Chillicothe: $20 filing fee.
  'census:194587': flatCityFee(
    2_000,
    cite(
      'City of Chillicothe, Candidate Filing Information',
      'https://www.chillicothecity.org/m/newsflash/home/detail/58',
      'City of Chillicothe filing fee: $20.',
      CHARTER_PAGES_READ,
    ),
  ),
  // Sunset Hills: $5 filing fee.
  'census:208651': flatCityFee(
    500,
    cite(
      'City of Sunset Hills, Candidate Filing Information',
      'https://www.sunset-hills.com/m/newsflash/home/detail/280',
      'City of Sunset Hills filing fee: $5.',
      CHARTER_PAGES_READ,
    ),
  ),
  // Raymore: $20 filing fee.
  [MO_CITY_RAYMORE]: flatCityFee(2_000, RAYMORE_FILING),
  // Brentwood: $5 filing fee.
  'census:186255': flatCityFee(
    500,
    cite(
      'City of Brentwood, Candidate Requirements',
      'https://brentwoodmo.org/187/Candidate-Requirements',
      'City of Brentwood filing fee: $5.',
      CHARTER_PAGES_READ,
    ),
  ),
};

function kansasCitySignatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.officeTypeId === 'mayor') {
    return computed({ kind: 'range', min: 1_000, max: 2_500 }, KC_SIGNATURES);
  }
  if (office.officeTypeId === 'city-council') {
    if (/at[-_]large/i.test(office.templateKey)) {
      return computed({ kind: 'range', min: 500, max: 1_500 }, KC_SIGNATURES);
    }
    if (
      /(?:district|ward)/i.test(office.templateKey) ||
      (office.districtKey != null && /(?:district|ward)/i.test(office.districtKey))
    ) {
      return computed({ kind: 'range', min: 300, max: 750 }, KC_SIGNATURES);
    }
  }
  return null;
}

/** Kansas City's 2027 nonpartisan primary filing track (December 8, 2026 to January 12, 2027). */
function kansasCityTrack(office: OfficeRef, primary: IsoDate): TrackOut | null {
  if (primary !== '2027-04-06') return null;
  const opens = computed('2026-12-08', KC_FILING);
  const closes = computed('2027-01-12', KC_FILING);
  return {
    track: 'nonpartisan',
    opensOn: opens,
    closesOn: closes,
    closesTime: computed(CLOSING_HOUR, KC_FILING),
    petitionOpens: opens,
    petitionDue: closes,
    fee: null,
    signatures: kansasCitySignatures(office),
    alternatives: [],
    whereToFile: computed(
      'the Kansas City Board of Election Commissioners or the Kansas City Clerk',
      KC_FILING,
    ),
    withdrawalDeadline: null,
  };
}

/** Raymore's 2027 City Council filing track (December 8 to December 29, 2026, 5:00 p.m., $20 fee). */
function raymoreTrack(election: IsoDate): TrackOut {
  return {
    track: 'nonpartisan',
    opensOn: computed('2026-12-08', RAYMORE_FILING),
    closesOn: computed('2026-12-29', RAYMORE_FILING),
    closesTime: computed(CLOSING_HOUR, RAYMORE_FILING),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 2_000 }, RAYMORE_FILING),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the Raymore City Clerk at Raymore City Hall', RAYMORE_FILING),
    withdrawalDeadline: computed(tuesdayBefore(election, WITHDRAWAL_TUESDAY), WITHDRAWAL),
  };
}

/** Springfield's 2027 City Council filing track (nominating petition due January 19, 2027, 5:00 p.m.). */
function springfieldTrack(election: IsoDate): TrackOut {
  const closes = computed('2027-01-19', SPRINGFIELD_FILING);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: closes,
    closesTime: computed(CLOSING_HOUR, SPRINGFIELD_FILING),
    petitionOpens: null,
    petitionDue: closes,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: computed(
      'the Office of the Springfield City Clerk (nominating petition must be obtained from the City Clerk)',
      SPRINGFIELD_FILING,
    ),
    withdrawalDeadline: computed(tuesdayBefore(election, WITHDRAWAL_TUESDAY), WITHDRAWAL),
  };
}

function declarationTrack(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const window = selectVersion(WINDOWS, election);
  const unrolled = tuesdayBefore(election, window.closesTuesday);
  const closes = window.closingRolls
    ? roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)))
    : unrolled;
  const cityRule =
    office.jurisdictionKey != null && election >= CHARTER_PAGES_READ
      ? VERIFIED_CITY_RULES[office.jurisdictionKey]
      : undefined;
  const fee = cityRule?.feeFor(office) ?? null;
  const signatures = cityRule?.signaturesFor?.(office) ?? null;
  const whereText =
    office.jurisdictionKind === 'city'
      ? fee === null && signatures === null
        ? 'the city clerk (the city may ask for a fee or signatures; ask the city clerk)'
        : signatures === null
          ? 'the city clerk (ask the city clerk whether signatures are required)'
          : 'the city clerk'
      : 'the election authority or political subdivision conducting the election';
  return {
    track: 'nonpartisan',
    opensOn: computed(tuesdayBefore(election, window.opensTuesday), window.citation),
    closesOn: computed(closes, window.citation),
    closesTime: computed(CLOSING_HOUR, window.citation),
    petitionOpens: null,
    petitionDue: signatures === null ? null : computed(closes, window.citation),
    // RSMo 115.127.5 sets filing dates only; fee and signature requirements are set by each city.
    fee,
    signatures,
    alternatives: [],
    whereToFile: computed(whereText, window.citation),
    withdrawalDeadline: computed(tuesdayBefore(election, WITHDRAWAL_TUESDAY), WITHDRAWAL),
  };
}

function writeInTrack(election: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(secondFridayBefore(election), WRITE_IN),
    closesTime: computed(CLOSING_HOUR, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the proper election authority', WRITE_IN),
    withdrawalDeadline: null,
  };
}

// The City of St. Louis's municipal offices (D-997 item 6: written from the cited source, no
// section read, undeclared). The Board of Election Commissioners' dates page gives every municipal
// office the same window, "8:00am, 100 Days before the primary election" to "5:00pm, 60 days before
// the primary election", and a withdrawal "by 5:00pm 50 days prior to the date of the election".
// Its "Upcoming Elections" box for the March 2, 2027 primary shows "Filing begins : 11/23/26" and
// "Filing ends : 01/04/27": the hundredth day before (Sunday, November 22) and the sixtieth (New
// Year's Day) both moved to the next business day, so both days roll. No published year shows a
// withdrawal day, so it is not moved: it is always a Monday, and can be Martin Luther King Jr. Day
// (January 15, 2029).
const STL_FILING = cite(
  'City of St. Louis Board of Election Commissioners, Filing Dates for Municipal Offices',
  ST_LOUIS_ELECTION_DATES,
  'Filing dates for municipal offices Filing opens Filing closes Alderperson, even-numbered wards 8:00am, 100 Days before the primary election 5:00pm, 60 days before the primary election',
  STL_FILING_FROM,
);
const STL_WITHDRAWAL = cite(
  'City of St. Louis Board of Election Commissioners, Filing Dates for Municipal Offices',
  ST_LOUIS_ELECTION_DATES,
  'A person who files a Declaration of Candidacy for a Primary Municipal Election may withdraw as a candidate by 5:00pm 50 days prior to the date of the election.',
  STL_FILING_FROM,
);
const STL_FEE_CITYWIDE = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  '$250 for Mayor, President of the Board of Aldermen, and Comptroller',
  STL_FILING_FROM,
);
const STL_FEE_ALDERPERSON = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  '$100 for Alderperson',
  STL_FILING_FROM,
);
const STL_WHERE = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  'Bring the above documents to: Board of Election Commissioners',
  STL_FILING_FROM,
);
const STL_OPENS_DAYS = 100;
const STL_CLOSES_DAYS = 60;
const STL_WITHDRAWAL_DAYS = 50;

/** The declaration of candidacy for the City of St. Louis's March primary. */
function stLouisTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const next = (d: IsoDate) => roll(d, 'next_business_day', holidays(yearOf(d)));
  const alderperson = isAlderperson(office);
  return {
    track: 'nonpartisan',
    opensOn: computed(next(daysBefore(primary, STL_OPENS_DAYS)), STL_FILING),
    closesOn: computed(next(daysBefore(primary, STL_CLOSES_DAYS)), STL_FILING),
    closesTime: computed(CLOSING_HOUR, STL_FILING),
    petitionOpens: null,
    petitionDue: null,
    fee: computed(
      { kind: 'fixed', cents: alderperson ? 10_000 : 25_000 } as const,
      alderperson ? STL_FEE_ALDERPERSON : STL_FEE_CITYWIDE,
    ),
    // The certificate of nomination's number of signatures is not on the pages read.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the Board of Election Commissioners', STL_WHERE),
    withdrawalDeadline: computed(daysBefore(primary, STL_WITHDRAWAL_DAYS), STL_WITHDRAWAL),
  };
}

/**
 * The April election takes the declaration of candidacy and the write-in declaration. The City of
 * St. Louis's offices take their declaration at the March primary, from the primaries the
 * Board's pages were read for on.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet === MO_MUNI_STL) {
    return contest.kind === 'primary' && contest.date >= STL_FILING_FROM
      ? [stLouisTrack(office, contest.date, holidays)]
      : [];
  }
  if (office.trackSet !== MO_MUNI_NONPARTISAN) {
    throw new RangeError(`mo municipal: unknown track set ${office.trackSet}`);
  }
  if (office.jurisdictionKey === MO_CITY_KANSAS_CITY) {
    if (contest.kind !== 'primary') return [];
    const track = kansasCityTrack(office, contest.date);
    return track === null ? [] : [track];
  }
  if (contest.kind !== 'general' || contest.date < MO_MUNI_IN_FORCE) {
    return [];
  }
  if (office.jurisdictionKey === MO_CITY_RAYMORE && contest.date === '2027-04-06') {
    return [raymoreTrack(contest.date), writeInTrack(contest.date)];
  }
  if (office.jurisdictionKey === MO_CITY_SPRINGFIELD && contest.date === '2027-04-06') {
    return [springfieldTrack(contest.date), writeInTrack(contest.date)];
  }
  return [declarationTrack(office, contest.date, holidays), writeInTrack(contest.date)];
}

/** The hour filing opens, which a track has no field for (RSMo 115.127.5). */
export const MO_MUNI_OPENING_HOUR = OPENING_HOUR;

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the verification board certifies the returns to each political
// subdivision not later than the second Tuesday after the election.

const CERTIFICATION = cite(
  'RSMo 115.507.1',
  revisor('115.507'),
  'Not later than the second Tuesday after the election, the verification board shall issue a statement announcing the results of each election held within its jurisdiction and shall certify the returns to each political subdivision and special district submitting a candidate or question at the election.',
);

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { kind, date } = input.contest;
  if ((kind !== 'primary' && kind !== 'general') || date < MO_MUNI_IN_FORCE) {
    return null;
  }
  if (weekdayOf(date) !== TUESDAY) {
    return null;
  }
  return computed(addDays(date, TWO_WEEKS), CERTIFICATION);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

export const MO_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan', 'write_in'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'MO',
  validFrom: MO_MUNI_IN_FORCE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const CITY_OFFICE_TYPES: ReadonlySet<string> = new Set(['mayor', 'city-council', 'city-officer']);

const CITY_CLERK_FEE_SIGNATURES_NOTE: NonNullable<Step['note']> = {
  quote:
    'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election.',
  sourceUrl: revisor('115.127'),
  ruleCitation: 'RSMo 115.127.5 (The city may ask for a fee or signatures. Ask the city clerk.)',
};

function withCityClerkFeeSignaturesNote(plan: RunPlanTemplate): RunPlanTemplate {
  return {
    ...plan,
    steps: plan.steps.map((s) =>
      s.id === 'pay_filing_fee' || s.id === 'collect_signatures'
        ? { ...s, note: CITY_CLERK_FEE_SIGNATURES_NOTE }
        : s,
    ),
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(MO_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN.validFrom
  ) {
    return null;
  }
  if (kind === 'write_in') return on >= LOCAL_FILING_FROM ? localWriteInPlan(WRITE_IN) : RUN_PLAN;
  const plan = localDeclarationPlan(RUN_PLAN, on);
  return CITY_OFFICE_TYPES.has(officeTypeId) ? withCityClerkFeeSignaturesNote(plan) : plan;
}

/** Missouri's municipal family: cities, towns, villages and townships. */
export const moMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MO_MUNI_APRIL, MO_MUNI_TOWNSHIP, MO_MUNI_STL_MAYOR, MO_MUNI_STL_PRESIDENT],
  trackSets: [MO_MUNI_NONPARTISAN, MO_MUNI_STL],
  runPlanOfficeTypes: [...MO_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
