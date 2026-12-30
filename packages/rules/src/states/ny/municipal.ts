// New York's municipal family part (D-950): the officers of New York City, of every village and of
// every town. City officers and town officers where a primary applies (§ 6-108) are nominated by designating petition
// (Election Law §§ 6-110, 6-134, 6-158) and elected at the November general election; New York
// City's offices in the years its Charter gives (§§ 4, 25), town offices biennially, in odd years
// until 2025 and in even years from 2026 (Town Law § 80 as L. 2023, ch. 741 amended it, and § 5 of
// that act). Village officers are nominated by party caucus or by independent nominating petition
// and elected at the general village election in March (Election Law §§ 15-104, 15-108). Buffalo,
// Rochester, Syracuse, Albany and Yonkers elect their officers at the general election of the years
// their charters state (an office whose charter states no year has no contest, D-923); any other
// city takes the placeholder offices, whose years its charter sets (D-330): no contest.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { nyGeneralCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  weekdayOf,
} from '../../dates.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { HolidayCalendar, Weekday } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { nyTownOfficeLaw } from './town-laws.ts';
import { NY_VILLAGE_CENSUS } from './village-census.ts';
import {
  FILING_HOURS_1_106,
  OPPORTUNITY_DUE,
  OPPORTUNITY_SIGNING,
  REGULAR_FROM,
  petitionBoard,
  petitionClosingHour,
  PRIMARY_PARTIES,
} from './local-petitions.ts';
import { opportunityPlan } from './opportunity-plan.ts';

/** The Consolidated Laws as the New York State Senate publishes them. */
const LAWS = 'https://www.nysenate.gov/legislation/laws';
const ELN_1_106 = `${LAWS}/ELN/1-106`;
const ELN_6_134 = `${LAWS}/ELN/6-134`;
const ELN_6_138 = `${LAWS}/ELN/6-138`;
const ELN_6_158 = `${LAWS}/ELN/6-158`;
const ELN_6_164 = `${LAWS}/ELN/6-164`;
const ELN_8_100 = `${LAWS}/ELN/8-100`;
const ELN_15_104 = `${LAWS}/ELN/15-104`;
const ELN_15_108 = `${LAWS}/ELN/15-108`;
const TWN_80 = `${LAWS}/TWN/80`;
/** L. 2023, ch. 741 (A.4282-B), as the Legislature publishes the bill. */
const EVEN_YEAR_ACT = 'https://legislation.nysenate.gov/pdf/bills/2023/A4282B';
const EVEN_YEAR_ACT_PAGE = 'https://www.nysenate.gov/legislation/bills/2023/A4282/amendment/B';
/** The charters of Buffalo, Rochester, Albany and Yonkers as General Code publishes them. */
const ECODE = 'https://ecode360.com';
/** The Charter of the City of Syracuse--1960, as amended, on the City's site. */
const SYRACUSE_CHARTER =
  'https://www.syr.gov/files/sharedassets/public/v/2/government/charter-of-the-city-of-syracuse-1960-with-watermark.pdf';
/**
 * The New York City Charter as American Legal Publishing publishes it for the City (current through
 * Local Law 2026/171); read from the owner's saved copy, since the host refuses the pipeline.
 */
const NYC_CHARTER = 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-1';

/**
 * Every sentence cited here stands for the contests the fixtures reproduce, which start with the
 * 2023 calendar; each is cited from the first day of that year.
 */
const IN_FORCE = '2023-01-01';
/** Town Law § 80 as amended takes effect on January 1, 2025 (L. 2023, ch. 741, § 7). */
const EVEN_YEAR_ACT_IN_FORCE = '2025-01-01';
/** Election Law §§ 6-134(4-a) and 6-158(1-a): the year two thousand twenty-six only. */
const ONE_TIME_2026_FROM = '2026-01-01';
const ONE_TIME_2026_TO = '2026-12-31';

/** The town offices' biennial election, the general election of its year. */
export const NY_MUNI_TOWN = 'ny_muni_town';
/** New York City's offices: the general election of the Charter's years. */
export const NY_MUNI_NYC = 'ny_muni_nyc';
/** The general village election in March. */
export const NY_MUNI_VILLAGE = 'ny_muni_village';
/** A city whose charter was not read: its charter sets the years, so no contest is given. */
export const NY_MUNI_CITY = 'ny_muni_city';
/** The officers of a city whose charter was read: the general election of the charter's years. */
export const NY_MUNI_CHARTER = 'ny_muni_charter';
/** City and town offices nominated at the primary: designating, opportunity and independent petitions. */
export const NY_MUNI_PARTISAN = 'ny_muni_partisan';

const SCHEDULES = [
  NY_MUNI_TOWN,
  NY_MUNI_NYC,
  NY_MUNI_VILLAGE,
  NY_MUNI_CITY,
  NY_MUNI_CHARTER,
] as const;
const TRACK_SETS = [NY_MUNI_PARTISAN, NY_MUNI_VILLAGE, NY_MUNI_CITY] as const;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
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

// ---------------------------------------------------------------------------------------------
// Contests.

const JUNE = 6;
const MARCH = 3;

const PRIMARY_DATE = cite(
  'N.Y. Election Law § 8-100(1)(a)',
  ELN_8_100,
  'A primary election shall be held on the fourth Tuesday in June before every general election unless otherwise changed by an act of the legislature.',
);
const TOWN_ODD_YEARS = cite(
  'N.Y. Town Law § 80 (before L. 2023, ch. 741, § 1)',
  EVEN_YEAR_ACT_PAGE,
  'of every [odd-numbered] EVEN-NUMBERED year.',
  IN_FORCE,
  '2024-12-31',
);
const TOWN_EVEN_YEARS = cite(
  'N.Y. Town Law § 80',
  TWN_80,
  'shall be held on the Tuesday next succeeding the first Monday in November of every even-numbered year.',
  EVEN_YEAR_ACT_IN_FORCE,
);
const TOWN_TRANSITION = cite(
  'L. 2023, ch. 741, § 5',
  EVEN_YEAR_ACT,
  'Provided, however, that if the completion of such full term results in the need for an election in an odd-numbered year after January 1, 2025, the county or town official elected at such election shall have their term expire as if such official were elected at the previous general election held in an even-numbered year.',
  EVEN_YEAR_ACT_IN_FORCE,
);
const NYC_MAYOR_YEARS = cite(
  'New York City Charter § 4',
  NYC_CHARTER,
  'The mayor shall be elected at the general election in the year 1965 and every fourth year thereafter.',
);
const NYC_COUNCIL_YEARS = cite(
  'New York City Charter § 25(a)',
  NYC_CHARTER,
  'The council members shall be elected at the general election in the year nineteen hundred seventy-seven and every fourth year thereafter',
);
const NYC_COUNCIL_ADDITIONAL = cite(
  'New York City Charter § 25(a)',
  NYC_CHARTER,
  'an additional election of Council Members shall be held at the general election in the year two thousand three and at the general election every twentieth year thereafter',
);
const VILLAGE_DATE = cite(
  'N.Y. Election Law § 15-104(1)(a)',
  ELN_15_104,
  'The general village election shall be held on the third Tuesday in March except in any village which presently elects, or hereafter adopts a proposition to elect, its officers on a date other than the third Tuesday in March.',
);
const VILLAGE_MARCH_18 = cite(
  'N.Y. Election Law § 15-104(1)(b)',
  ELN_15_104,
  'for any year in which the seventeenth day of March shall fall on such Tuesday, the board of trustees of such village shall provide, by the resolution prescribed by paragraph b of subdivision three of this section, that such election shall be held on the eighteenth day of March.',
);

/** The fourth Tuesday in June: the primary (Election Law § 8-100(1)(a)). */
export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, JUNE, TUESDAY, 4);
}

/** The third Tuesday in March, from which a village election's calendar is computed. */
export function thirdTuesdayOfMarch(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 3);
}

/** The general village election: the third Tuesday in March, or March 18 when that is the 17th. */
export function villageElectionDate(year: number): IsoDate {
  const third = thirdTuesdayOfMarch(year);
  return third.endsWith('-03-17') ? addDays(third, 1) : third;
}

/** The town offices whose two-year terms the even-year act's § 5 carried into a 2025 election. */
const TWO_YEAR_TOWN_OFFICES = new Set([
  'town-supervisor',
  'town-clerk',
  'town-highway-superintendent',
]);
const FIRST_EVEN_TOWN_YEAR = 2026;
const TRANSITION_YEAR = 2025;
const TOWN_COUNCIL_TRANSITION_YEAR = 2027;
const TOWN_COUNCIL_FIRST_EVEN_YEAR = 2028;

/**
 * Election years for a two-year town office converted to four-year terms by a filed local law
 * whose first four-year election year is known, following N.Y. Town Law § 80 and the transitional
 * terms of L. 2023, ch. 741, § 5.
 */
function fourYearTownCitation(year: number, first: number): Citation | null {
  if (year < first) {
    if (year >= FIRST_EVEN_TOWN_YEAR) return year % 2 === 0 ? TOWN_EVEN_YEARS : null;
    if (year === TRANSITION_YEAR) return TOWN_TRANSITION;
    return year % 2 === 1 ? TOWN_ODD_YEARS : null;
  }
  if (first <= TRANSITION_YEAR) {
    if (first % 4 === 3) {
      if (year < TRANSITION_YEAR) return (year - first) % 4 === 0 ? TOWN_ODD_YEARS : null;
      if (year === TOWN_COUNCIL_TRANSITION_YEAR) return TOWN_TRANSITION;
      return year >= 2030 && (year - 2030) % 4 === 0 ? TOWN_EVEN_YEARS : null;
    }
    if (year < TRANSITION_YEAR) return (year - first) % 4 === 0 ? TOWN_ODD_YEARS : null;
    if (year === TRANSITION_YEAR) return TOWN_TRANSITION;
    return year >= TOWN_COUNCIL_FIRST_EVEN_YEAR && (year - TOWN_COUNCIL_FIRST_EVEN_YEAR) % 4 === 0
      ? TOWN_EVEN_YEARS
      : null;
  }
  if (first === TOWN_COUNCIL_TRANSITION_YEAR) {
    if (year === TOWN_COUNCIL_TRANSITION_YEAR) return TOWN_TRANSITION;
    return year >= 2030 && (year - 2030) % 4 === 0 ? TOWN_EVEN_YEARS : null;
  }
  return year >= first && (year - first) % 4 === 0 ? TOWN_EVEN_YEARS : null;
}

/**
 * The years a town office is elected and the text that dates them:
 * - Town councils (four-year staggered terms under Town Law § 24): odd years before 2025; no
 *   regular election in 2026 (seats won in 2023 vote in 2027 for a transitional three-year term
 *   ending in 2030 under L. 2023, ch. 741, § 5, and seats won in 2025 vote in 2028); even years
 *   from 2028.
 * - Offices converted to appointive by filed local law: no election for any term beginning on or
 *   after the local law's effective date.
 * - Supervisor, clerk, and highway superintendent offices extended to four-year terms by filed
 *   local law: follow the local law's first four-year election year (or derived cycle when the
 *   odd-year parity is not stated), never emitting a false 2026 two-year election.
 * - Standard two-year town offices: odd years before 2025, 2025 (§ 5), and even years from 2026.
 */
function townYearCitation(year: number, office: OfficeRef): Citation | null {
  const { templateKey } = office;
  if (templateKey === 'town-council') {
    if (year === TOWN_COUNCIL_TRANSITION_YEAR) return TOWN_TRANSITION;
    if (year >= TOWN_COUNCIL_FIRST_EVEN_YEAR) return year % 2 === 0 ? TOWN_EVEN_YEARS : null;
    if (year >= TRANSITION_YEAR) return null;
    return year % 2 === 1 ? TOWN_ODD_YEARS : null;
  }
  const law = nyTownOfficeLaw(office.jurisdictionKey, templateKey);
  if (law !== null) {
    if (law.kind === 'appointed') {
      const termStart: IsoDate = `${String(year + 1)}-01-01`;
      if (termStart >= law.effectiveOn) return null;
    } else if (law.firstFourYearElection !== null) {
      return fourYearTownCitation(year, law.firstFourYearElection);
    } else {
      const derived = cycleOf(office, undefined);
      return derived !== undefined && inCycle(derived, year) ? derived.citation : null;
    }
  }
  if (year >= FIRST_EVEN_TOWN_YEAR) {
    return year % 2 === 0 ? TOWN_EVEN_YEARS : null;
  }
  if (year === TRANSITION_YEAR) {
    return TWO_YEAR_TOWN_OFFICES.has(templateKey) ? TOWN_TRANSITION : null;
  }
  return year % 2 === 1 ? TOWN_ODD_YEARS : null;
}

const NYC_MAYOR_FIRST = 1965;
const NYC_COUNCIL_FIRST = 1977;
const NYC_COUNCIL_ADDITIONAL_FIRST = 2003;
const EVERY_SECOND = 2;
const EVERY_FOURTH = 4;
const EVERY_TWENTIETH = 20;
/** The Charter's offices elected with the mayor (§§ 4, 24, 91). */
const NYC_CITYWIDE = new Set(['nyc-mayor', 'nyc-public-advocate', 'nyc-comptroller']);

function nycYearCitation(year: number, templateKey: string): Citation | null {
  if (NYC_CITYWIDE.has(templateKey)) {
    return year >= NYC_MAYOR_FIRST && (year - NYC_MAYOR_FIRST) % EVERY_FOURTH === 0
      ? NYC_MAYOR_YEARS
      : null;
  }
  if (templateKey === 'nyc-council') {
    if (year >= NYC_COUNCIL_FIRST && (year - NYC_COUNCIL_FIRST) % EVERY_FOURTH === 0) {
      return NYC_COUNCIL_YEARS;
    }
    if (
      year >= NYC_COUNCIL_ADDITIONAL_FIRST &&
      (year - NYC_COUNCIL_ADDITIONAL_FIRST) % EVERY_TWENTIETH === 0
    ) {
      return NYC_COUNCIL_ADDITIONAL;
    }
  }
  return null;
}

/** A charter's election years: the general election of `first` and every `every`th year after. */
type CharterCycle = {
  readonly first: number;
  readonly every: number;
  readonly citation: Citation;
};

function cycle(first: number, every: number, citation: Citation): CharterCycle {
  return { first, every, citation };
}

const BUFFALO_MAYOR = cycle(
  2001,
  EVERY_FOURTH,
  cite(
    'Buffalo City Charter § 4-6',
    `${ECODE}/13551107`,
    'At the general election in the year 2001 and each fourth year thereafter a mayor shall be elected by the electors of the city for a term of four years.',
  ),
);
const BUFFALO_COMPTROLLER = cycle(
  2003,
  EVERY_FOURTH,
  cite(
    'Buffalo City Charter § 7-2',
    `${ECODE}/13551216`,
    'At the general election held in the year 2003 and every fourth year thereafter a comptroller shall be elected by the electors of the entire city for a term of four years.',
  ),
);
const BUFFALO_COUNCIL = cycle(
  2003,
  EVERY_FOURTH,
  cite(
    'Buffalo City Charter § 3-5',
    `${ECODE}/13551020`,
    'At the general election held in the year 2003 and every fourth year thereafter, one district council member shall be elected by the electors of each council district for a term of four years.',
  ),
);
const ROCHESTER_MAYOR = cycle(
  1985,
  EVERY_FOURTH,
  cite(
    'Rochester City Charter § 3-1',
    `${ECODE}/28971266`,
    'The Mayor shall be elected at the general election held in 1985 and every fourth year thereafter.',
  ),
);
const SYRACUSE_MAYOR = cycle(
  1961,
  EVERY_FOURTH,
  cite(
    'Syracuse City Charter § 5-201',
    SYRACUSE_CHARTER,
    'At the city election in the year 1961 and each fourth year thereafter, a mayor shall be elected by the electors of the city for a term of four (4) years',
  ),
);
const SYRACUSE_AUDITOR = cycle(
  1963,
  EVERY_FOURTH,
  cite(
    'Syracuse City Charter § 5-504(1)',
    SYRACUSE_CHARTER,
    'The city auditor shall be elected by the qualified electors of the city at the general election to be held on the first Tuesday following the first Monday in November in 1963 and each four (4) years thereafter.',
  ),
);
/**
 * The president and two councilors-at-large were first elected in 1961, two more councilors-at-large
 * in 1963, a councilor from each district in both years (§ 3-103(1)(a), (b)); terms are four years
 * at large and two by district (§ 3-101(2)), and each odd year's election fills the terms that end
 * on the next first of January (§ 3-103(1)(b)).
 */
const SYRACUSE_COUNCIL_ODD_YEARS = cite(
  'Syracuse City Charter § 3-103(1)(b)',
  SYRACUSE_CHARTER,
  'Thereafter on the first Tuesday following the first Monday of November of each odd-numbered year, election of members of council to fill vacancies which shall occur by expiration of terms of councilors on the first day of January next shall be held.',
);
const SYRACUSE_PRESIDENT = cycle(1961, EVERY_FOURTH, SYRACUSE_COUNCIL_ODD_YEARS);
const SYRACUSE_COUNCIL = cycle(1963, EVERY_SECOND, SYRACUSE_COUNCIL_ODD_YEARS);
const ALBANY_AUDITOR = cycle(
  2009,
  EVERY_FOURTH,
  cite(
    'Albany City Charter § 201',
    `${ECODE}/13986660`,
    'The first election of Chief City Auditor shall be at the general election held in November, 2009.',
  ),
);
const YONKERS_ODD_HALF = cycle(
  2003,
  EVERY_FOURTH,
  cite(
    'Yonkers City Charter § C2-2(B)(1)',
    `${ECODE}/15120364`,
    'At the November 2003 general election: (a) the mayor and city councilors from city council districts one, three and five shall be elected for four year terms;',
  ),
);
const YONKERS_EVEN_HALF = cycle(
  2005,
  EVERY_FOURTH,
  cite(
    'Yonkers City Charter § C2-2(B)(2)',
    `${ECODE}/15120364`,
    'At the November 2005 general election, the city council president and city councilors from city council districts two, four and six shall be elected for four year terms.',
  ),
);

/** Buffalo's nine council districts as § 1-4 of its charter names them. */
const BUFFALO_DISTRICTS = [
  'south',
  'niagara',
  'north',
  'delaware',
  'university',
  'ellicott',
  'masten',
  'lovejoy',
  'fillmore',
] as const;
/** Rochester's four council districts (§ 5-3). */
const ROCHESTER_DISTRICTS = ['northeast', 'east', 'south', 'northwest'] as const;

/**
 * The charter cities' entries and their years. `null`: the charter elects the office every four
 * years (Albany § 202) or at the odd years' city election (Rochester § 2-22) but states no year it
 * is elected in, so no contest is given (D-923).
 */
export const NY_CHARTER_CYCLES: Readonly<Record<string, CharterCycle | null>> = {
  'buffalo-mayor': BUFFALO_MAYOR,
  'buffalo-comptroller': BUFFALO_COMPTROLLER,
  ...Object.fromEntries(BUFFALO_DISTRICTS.map((d) => [`buffalo-council-${d}`, BUFFALO_COUNCIL])),
  'rochester-mayor': ROCHESTER_MAYOR,
  'rochester-council-at-large': null,
  ...Object.fromEntries(ROCHESTER_DISTRICTS.map((d) => [`rochester-council-${d}`, null])),
  'syracuse-mayor': SYRACUSE_MAYOR,
  'syracuse-auditor': SYRACUSE_AUDITOR,
  'syracuse-council-president': SYRACUSE_PRESIDENT,
  'syracuse-councilors-at-large': SYRACUSE_COUNCIL,
  'syracuse-council': SYRACUSE_COUNCIL,
  'albany-mayor': null,
  'albany-treasurer': null,
  'albany-chief-city-auditor': ALBANY_AUDITOR,
  'albany-council-president': null,
  'yonkers-mayor': YONKERS_ODD_HALF,
  'yonkers-council-president': YONKERS_EVEN_HALF,
  'yonkers-council-district-1': YONKERS_ODD_HALF,
  'yonkers-council-district-2': YONKERS_EVEN_HALF,
  'yonkers-council-district-3': YONKERS_ODD_HALF,
  'yonkers-council-district-4': YONKERS_EVEN_HALF,
  'yonkers-council-district-5': YONKERS_ODD_HALF,
  'yonkers-council-district-6': YONKERS_EVEN_HALF,
};

/** The citation of a charter year, or null when the office is not elected that year. */
function charterYearCitation(year: number, office: OfficeRef): Citation | null {
  const found = NY_CHARTER_CYCLES[office.templateKey];
  if (found === undefined) {
    throw new RangeError(`ny municipal: no charter years for ${office.templateKey}`);
  }
  if (found === null) {
    const derived = cycleOf(office, undefined);
    return derived !== undefined && inCycle(derived, year) ? derived.citation : null;
  }
  if (year < found.first || (year - found.first) % found.every !== 0) {
    return null;
  }
  return found.citation;
}

/** Each party's primary on the fourth Tuesday in June, then the November general election. */
function partisanContests(year: number, yearCitation: Citation): readonly ContestOut[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DATE,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: yearCitation,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case NY_MUNI_TOWN: {
      const yearCitation = townYearCitation(year, office);
      return yearCitation === null ? [] : partisanContests(year, yearCitation);
    }
    case NY_MUNI_NYC: {
      const yearCitation = nycYearCitation(year, office.templateKey);
      return yearCitation === null ? [] : partisanContests(year, yearCitation);
    }
    case NY_MUNI_VILLAGE: {
      const date = villageElectionDate(year);
      return [
        {
          date,
          kind: 'general',
          party: null,
          dateCitation: date === thirdTuesdayOfMarch(year) ? VILLAGE_DATE : VILLAGE_MARCH_18,
          electsOutright: false,
        },
      ];
    }
    case NY_MUNI_CHARTER: {
      const yearCitation = charterYearCitation(year, office);
      return yearCitation === null ? [] : partisanContests(year, yearCitation);
    }
    case NY_MUNI_CITY: {
      // Cities are not shifted to even years by L. 2023, ch. 741; follow only the office's cycle.
      const derived = cycleOf(office, undefined);
      return derived !== undefined && inCycle(derived, year)
        ? partisanContests(year, derived.citation)
        : [];
    }
    default:
      throw new RangeError(`ny municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Petitions for the primary and the general election (city and town offices).

const DESIGNATING_WINDOW = cite(
  'N.Y. Election Law § 6-158(1)',
  ELN_6_158,
  'A designating petition shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Thursday preceding the primary election.',
);
const DESIGNATING_WINDOW_2026 = cite(
  'N.Y. Election Law § 6-158(1-a)',
  ELN_6_158,
  '1-a. Notwithstanding the time fixed in subdivision one of this section, for the year two thousand twenty-six, such designating petition required to be filed by such subdivision shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Monday preceding the primary election.',
  ONE_TIME_2026_FROM,
  ONE_TIME_2026_TO,
);
const DESIGNATING_SIGNING = cite(
  'N.Y. Election Law § 6-134(4)',
  ELN_6_134,
  'A signature made earlier than thirty-seven days before the last day to file designating petitions for the primary election shall not be counted.',
);
const DESIGNATING_SIGNING_2026 = cite(
  'N.Y. Election Law § 6-134(4-a)',
  ELN_6_134,
  '4-a. Notwithstanding the time fixed in subdivision four of this section, for the year two thousand twenty-six, a signature made earlier than forty-one days before the last day to file designating petitions for the primary election, or a signature made later than the twelfth Thursday preceding the primary election, shall not be counted.',
  ONE_TIME_2026_FROM,
  ONE_TIME_2026_TO,
);
const OTB_DUE = cite(
  'N.Y. Election Law § 6-158(4)',
  ELN_6_158,
  'shall be filed not later than the eleventh Thursday preceding the primary election.',
);
const OTB_SIGNING = cite(
  'N.Y. Election Law § 6-164',
  ELN_6_164,
  'A signature to a petition for an opportunity to ballot in primary elections made earlier than sixteen days before the last day to file designating petitions for the primary election shall not be counted.',
);
const INDEPENDENT_WINDOW = cite(
  'N.Y. Election Law § 6-158(9)',
  ELN_6_158,
  '9. A petition for an independent nomination for an office to be filled at the time of a general election shall be filed not earlier than twenty-four weeks and not later than twenty-three weeks preceding such election.',
);
const INDEPENDENT_SIGNING = cite(
  'N.Y. Election Law § 6-138(4)',
  ELN_6_138,
  '4. A signature made earlier than six weeks prior to the last day to file independent petitions shall not be counted.',
);
const DESIGNATING_DECLINE = cite(
  'N.Y. Election Law § 6-158(2)',
  ELN_6_158,
  '2. A certificate of acceptance or declination of a designation shall be filed not later than the fourth day after the last day to file such designation.',
);
const INDEPENDENT_DECLINE = cite(
  'N.Y. Election Law § 6-158(11)',
  ELN_6_158,
  '11. A certificate of acceptance or declination of an independent nomination for an office to be filled at the time of a general election shall be filed not later than the third day after the twenty-third Tuesday preceding such election',
);
const LAST_DAY_ROLL = cite(
  'N.Y. Election Law § 1-106(1)',
  ELN_1_106,
  'If the last day for filing shall fall on a Saturday, Sunday or legal holiday, the next business day shall become the last day for filing.',
);

const ELN_6_136 = 'https://legislation.nysenate.gov/pdf/laws/ELN6-136/';
const ELN_6_142 = 'https://legislation.nysenate.gov/pdf/laws/ELN6-142/';
const DESIGNATING_SIGNERS_OPENING =
  '2. All other petitions must be signed by not less than five per centum, as determined by the preceding enrollment, of the then enrolled voters of the party residing within the political unit in which the office or position is to be voted for (excluding voters in inactive status), provided, however, that for the following public offices the number of signatures need not exceed the following limits:';
const DESIGNATING_LARGE_CITY = cite(
  'N.Y. Election Law § 6-136(2)(d)',
  ELN_6_136,
  `${DESIGNATING_SIGNERS_OPENING} … (d) For any office to be filled by all the voters of cities or counties, except the city of New York and counties therein, containing more than two hundred fifty thousand inhabitants according to the last preceding federal enumeration, two thousand signatures;`,
);
const DESIGNATING_MIDDLE_CITY = cite(
  'N.Y. Election Law § 6-136(2)(e)',
  ELN_6_136,
  `${DESIGNATING_SIGNERS_OPENING} … (e) For any office to be filled by all the voters of cities or counties containing more than twenty-five thousand and not more than two hundred fifty thousand inhabitants, according to the last preceding federal enumeration, one thousand signatures;`,
);
const DESIGNATING_SMALL_CITY_OR_COUNCIL = cite(
  'N.Y. Election Law § 6-136(2)(f)',
  ELN_6_136,
  `${DESIGNATING_SIGNERS_OPENING} … (f) For any office to be filled by all the voters of any other city or county, or of a councilmanic district in any city other than the city of New York, five hundred signatures;`,
);
const INDEPENDENT_SIGNERS_OPENING =
  '2. An independent nominating petition for the nomination of candidates for an office to be filled by the voters of any other political unit must be signed by voters numbering five per centum of the total number of votes cast for governor at the last gubernatorial election in such unit, excluding blank and void votes, except that not more than three thousand five hundred signatures shall be required upon any such petition for any office to be filled in any political subdivision of the state wholly outside the city of New York, and not more than the following numbers of signatures shall be required upon any such petition for the following public offices respectively:';
const INDEPENDENT_OUTSIDE_NYC = cite(
  'N.Y. Election Law § 6-142(2)(a)',
  ELN_6_142,
  `${INDEPENDENT_SIGNERS_OPENING} (a) for any office to be filled in any county or portion thereof outside the city of New York, one thousand five hundred;`,
);

/** Charter § 1057-b(a): the most signatures any petition for a city office may require. */
const NYC_CITYWIDE_SIGNERS = cite(
  'New York City Charter § 1057-b(a)(1)',
  NYC_CHARTER,
  '(1) for the offices of mayor, comptroller, or public advocate, three thousand seven hundred fifty signatures;',
);
const NYC_COUNCIL_SIGNERS = cite(
  'New York City Charter § 1057-b(a)(3)',
  NYC_CHARTER,
  '(3) for the office of member of the city council, four hundred fifty signatures.',
);

const DAYS_PER_WEEK = 7;
/** Thirteen Mondays, twelve Thursdays, twelve Mondays and eleven Thursdays before a Tuesday primary. */
const THIRTEENTH_MONDAY_DAYS = 85;
const TWELFTH_THURSDAY_DAYS = 82;
const TWELFTH_MONDAY_DAYS = 78;
const ELEVENTH_THURSDAY_DAYS = 75;
/** Days before the designating petitions' last day that signing opens (§§ 6-134(4), (4-a), 6-164). */
const DESIGNATING_SIGNING_DAYS = 37;
const DESIGNATING_SIGNING_DAYS_2026 = 41;
const OTB_SIGNING_DAYS = 16;
/** Twenty-four and twenty-three weeks before the general election; six weeks of signing (§§ 6-158(9), 6-138(4)). */
const INDEPENDENT_OPEN_DAYS = 24 * DAYS_PER_WEEK;
const INDEPENDENT_DUE_DAYS = 23 * DAYS_PER_WEEK;
const SIX_WEEKS_DAYS = 6 * DAYS_PER_WEEK;
const DESIGNATING_DECLINE_DAYS = 4;
const INDEPENDENT_DECLINE_DAYS = 3;
const ONE_TIME_YEAR = 2026;

/** The calendar of `year` with the holidays of the year after it. */
function rollCalendar(holidays: StateHolidays, year: number): HolidayCalendar {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/** A last day on a Saturday, Sunday or legal holiday moves to the next business day (§ 1-106(1)). */
function lastDay(
  d: IsoDate,
  rule: Citation,
  holidays: StateHolidays,
): { readonly date: IsoDate; readonly citation: Citation } {
  const rolled = roll(d, 'next_business_day', rollCalendar(holidays, yearOf(d)));
  return { date: rolled, citation: rolled === d ? rule : LAST_DAY_ROLL };
}

function checkWeekday(d: IsoDate, weekday: Weekday, what: string): IsoDate {
  if (weekdayOf(d) !== weekday) {
    throw new RangeError(`ny municipal: ${what} ${d} is off its weekday`);
  }
  return d;
}

type Signers = {
  readonly designating: Computed<SignatureRule> | null;
  readonly independent: Computed<SignatureRule> | null;
};

/** City-wide offices in non-NYC charter cities (excluding district council seats). */
function isNonNycDistrictCouncil(templateKey: string): boolean {
  return (
    templateKey.includes('-council-') &&
    !templateKey.endsWith('-council-at-large') &&
    !templateKey.endsWith('-council-president')
  );
}

/**
 * New York City's offices: the limits of Charter § 1057-b(a), which displaces the city's numbers in
 * Election Law §§ 6-136(2)(a), (c-1) and 6-142(2)(b), (d-1) (§ 1057-b(b)(1)) for designating and
 * independent petitions alike ("in no event ... exceed": the lesser of the Election Law's own count
 * and the limit, written as the limit). Outside New York City, Election Law § 6-136(2)(d)–(f) caps
 * city-wide and councilmanic-district designating petitions, and § 6-142(2)(a) caps independent
 * nominating petitions for any county or portion thereof at 1,500. A town office's designating
 * petition needs five per centum capped by the number for the larger political subdivision
 * (§ 6-136(2)(j)), which turns on county population and enrollment: null.
 */
function signersOf(office: OfficeRef): Signers {
  const { templateKey } = office;
  if (NYC_CITYWIDE.has(templateKey)) {
    return {
      designating: computed({ kind: 'fixed', count: 3750 }, NYC_CITYWIDE_SIGNERS),
      independent: computed({ kind: 'fixed', count: 3750 }, NYC_CITYWIDE_SIGNERS),
    };
  }
  if (templateKey === 'nyc-council') {
    return {
      designating: computed({ kind: 'fixed', count: 450 }, NYC_COUNCIL_SIGNERS),
      independent: computed({ kind: 'fixed', count: 450 }, NYC_COUNCIL_SIGNERS),
    };
  }
  if (office.schedule === NY_MUNI_TOWN) {
    return {
      designating: null,
      independent: computed({ kind: 'fixed', count: 1500 }, INDEPENDENT_OUTSIDE_NYC),
    };
  }
  if (office.schedule === NY_MUNI_CHARTER) {
    let designating: Computed<SignatureRule> | null = null;
    if (isNonNycDistrictCouncil(templateKey)) {
      designating = computed({ kind: 'fixed', count: 500 }, DESIGNATING_SMALL_CITY_OR_COUNCIL);
    } else if (office.population !== null) {
      if (office.population > 250_000) {
        designating = computed({ kind: 'fixed', count: 2000 }, DESIGNATING_LARGE_CITY);
      } else if (office.population > 25_000) {
        designating = computed({ kind: 'fixed', count: 1000 }, DESIGNATING_MIDDLE_CITY);
      } else {
        designating = computed({ kind: 'fixed', count: 500 }, DESIGNATING_SMALL_CITY_OR_COUNCIL);
      }
    }
    return {
      designating,
      independent: computed({ kind: 'fixed', count: 1500 }, INDEPENDENT_OUTSIDE_NYC),
    };
  }
  return { designating: null, independent: null };
}

const TOWN_TYPES = new Map([
  ['town-supervisor', 'township-board'],
  ['town-clerk', 'township-officer'],
  ['town-highway-superintendent', 'township-officer'],
  ['town-receiver-of-taxes', 'township-officer'],
  ['town-council', 'city-council'],
]);

// Only the reviewed single-county charter cities. Other cities can cross county lines.
const CHARTER_COUNTIES = new Map([
  ['albany', '36001'],
  ['buffalo', '36029'],
  ['rochester', '36055'],
  ['syracuse', '36067'],
  ['yonkers', '36119'],
]);

function municipalBoard(office: OfficeRef, contest: ContestRef): TrackOut['whereToFile'] {
  const key = office.templateKey;
  if (
    office.jurisdictionKind === 'township' &&
    office.schedule === NY_MUNI_TOWN &&
    TOWN_TYPES.get(key) === office.officeTypeId
  )
    return petitionBoard(office, contest, 'town');
  if (office.jurisdictionKind !== 'city') return null;
  const type = key.endsWith('-mayor')
    ? 'mayor'
    : key.includes('-council')
      ? 'city-council'
      : 'city-officer';
  if (office.officeTypeId !== type) return null;
  if (office.schedule === NY_MUNI_NYC && (NYC_CITYWIDE.has(key) || key === 'nyc-council'))
    return petitionBoard(office, contest, 'nyc');
  if (
    office.schedule === NY_MUNI_CHARTER &&
    Object.hasOwn(NY_CHARTER_CYCLES, key) &&
    CHARTER_COUNTIES.get(key.slice(0, key.indexOf('-'))) === office.countyGeoid
  )
    return petitionBoard(office, contest, 'county');
  return null;
}

/** The designating petition: the filing window and the first day to sign (§§ 6-158(1), 6-134(4)). */
function designatingTrack(
  office: OfficeRef,
  contest: ContestRef,
  signers: Signers,
  holidays: StateHolidays,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const year = yearOf(contest.date);
  const oneTime = year === ONE_TIME_YEAR;
  const window = oneTime ? DESIGNATING_WINDOW_2026 : DESIGNATING_WINDOW;
  const opens = checkWeekday(daysBefore(contest.date, THIRTEENTH_MONDAY_DAYS), MONDAY, 'opening');
  const unrolled = oneTime
    ? checkWeekday(daysBefore(contest.date, TWELFTH_MONDAY_DAYS), MONDAY, 'last day')
    : checkWeekday(daysBefore(contest.date, TWELFTH_THURSDAY_DAYS), THURSDAY, 'last day');
  const due = lastDay(unrolled, window, holidays);
  const signing = oneTime
    ? computed(daysBefore(due.date, DESIGNATING_SIGNING_DAYS_2026), DESIGNATING_SIGNING_2026)
    : computed(daysBefore(due.date, DESIGNATING_SIGNING_DAYS), DESIGNATING_SIGNING);
  const decline = lastDay(
    addDays(due.date, DESIGNATING_DECLINE_DAYS),
    DESIGNATING_DECLINE,
    holidays,
  );
  return {
    track: 'party_primary',
    opensOn: computed(opens, window),
    closesOn: computed(due.date, due.citation),
    closesTime: petitionClosingHour(office, 'party_primary', contest.date),
    petitionOpens: signing,
    // The designating petition is itself the filing (P6 item 4).
    petitionDue: computed(due.date, due.citation),
    fee: computed({ kind: 'none' }, window),
    signatures: signers.designating,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: computed(decline.date, decline.citation),
  };
}

const OTB_SIGNERS = cite(
  'N.Y. Election Law § 6-164',
  ELN_6_164,
  'Enrolled members of a party entitled to vote in the nomination of a candidate for public office or the election of a candidate for party position in a primary election of such party, and equal in number to at least the number of signers required to designate a candidate for such office or position may file with the officer or board with whom or which are filed designating petitions for such office or position a petition requesting an opportunity to write in the name of a candidate or candidates enrolled in such party, who need not be specified, for such office or position.',
);

/** The opportunity to ballot petition: a write-in line at the primary (§§ 6-158(4), 6-164). */
function opportunityTrack(
  office: OfficeRef,
  contest: ContestRef,
  signers: Signers,
  holidays: StateHolidays,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const year = yearOf(contest.date);
  const designatingUnrolled =
    year === ONE_TIME_YEAR
      ? daysBefore(contest.date, TWELFTH_MONDAY_DAYS)
      : daysBefore(contest.date, TWELFTH_THURSDAY_DAYS);
  const designatingDue = lastDay(designatingUnrolled, DESIGNATING_WINDOW, holidays).date;
  const unrolled = checkWeekday(
    daysBefore(contest.date, ELEVENTH_THURSDAY_DAYS),
    THURSDAY,
    'opportunity last day',
  );
  const reviewed = whereToFile !== null && contest.date >= REGULAR_FROM;
  const due = lastDay(unrolled, reviewed ? OPPORTUNITY_DUE : OTB_DUE, holidays);
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(due.date, due.citation),
    closesTime: petitionClosingHour(office, 'write_in', contest.date),
    petitionOpens: computed(
      daysBefore(designatingDue, OTB_SIGNING_DAYS),
      reviewed ? OPPORTUNITY_SIGNING : OTB_SIGNING,
    ),
    petitionDue: computed(due.date, due.citation),
    fee: computed({ kind: 'none' }, due.citation),
    signatures:
      signers.designating === null
        ? null
        : computed(signers.designating.value, {
            ...signers.designating.citation,
            citation: `${OTB_SIGNERS.citation}; ${signers.designating.citation.citation}`,
            quote: `${OTB_SIGNERS.quote} … ${signers.designating.citation.quote}`,
          }),
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

/** The independent nominating petition: twenty-four to twenty-three weeks before the election. */
function independentTrack(
  office: OfficeRef,
  contest: ContestRef,
  signers: Signers,
  holidays: StateHolidays,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const opens = checkWeekday(daysBefore(contest.date, INDEPENDENT_OPEN_DAYS), TUESDAY, 'opening');
  const unrolled = checkWeekday(
    daysBefore(contest.date, INDEPENDENT_DUE_DAYS),
    TUESDAY,
    'independent last day',
  );
  const due = lastDay(unrolled, INDEPENDENT_WINDOW, holidays);
  const decline = lastDay(
    addDays(unrolled, INDEPENDENT_DECLINE_DAYS),
    INDEPENDENT_DECLINE,
    holidays,
  );
  return {
    track: 'independent',
    opensOn: computed(opens, INDEPENDENT_WINDOW),
    closesOn: computed(due.date, due.citation),
    closesTime: petitionClosingHour(office, 'independent', contest.date),
    petitionOpens: computed(daysBefore(due.date, SIX_WEEKS_DAYS), INDEPENDENT_SIGNING),
    petitionDue: computed(due.date, due.citation),
    fee: computed({ kind: 'none' }, INDEPENDENT_WINDOW),
    signatures: signers.independent,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: computed(decline.date, decline.citation),
  };
}

// ---------------------------------------------------------------------------------------------
// Village elections: independent nominating petitions (§ 15-108).

const VILLAGE_INDEPENDENT_WINDOW = cite(
  'N.Y. Election Law § 15-108(8)',
  ELN_15_108,
  'An independent nominating petition for an office to be filled at the time of a general or special village election shall be filed not earlier than forty-two days nor later than thirty-five days preceding the election.',
);
const VILLAGE_INDEPENDENT_SIGNING = cite(
  'N.Y. Election Law § 15-108',
  ELN_15_108,
  'such signature was not made more than six weeks prior to the last day to file such petition',
);
const VILLAGE_INDEPENDENT_DECLINE = cite(
  'N.Y. Election Law § 15-108(8)(b)',
  ELN_15_108,
  'A certificate of acceptance or declination of an independent nomination for an office to be filled at the time of a general or special village election shall be filed not later than three days after the last day to file the petition which made such independent nomination.',
);
const VILLAGE_CALENDAR_FROM_THIRD_TUESDAY = cite(
  'N.Y. Election Law § 15-104(1)(b)',
  ELN_15_104,
  'Any provision of a resolution adopted pursuant to this subdivision shall not otherwise alter the political calendar for any such election, which shall continue to be computed from the third Tuesday of March.',
);
const VILLAGE_WHERE_TO_FILE = cite(
  'N.Y. Election Law § 15-108(10)',
  'https://legislation.nysenate.gov/pdf/laws/ELN15-108/',
  'A written objection to an independent nominating petition, designating petition or certificate of nomination shall be filed in the office of the village clerk no later than one day following the last date upon which such petition or certificate may be filed or within one day after such petition or certificate is received by the village clerk, if such petition or certificate is mailed as provided by law, whichever is later.',
);
const VILLAGE_SIGNERS = cite(
  'N.Y. Election Law § 15-108(6)',
  'https://legislation.nysenate.gov/pdf/laws/ELN15-108/',
  'An independent nominating petition for a village office must be signed by at least one hundred voters in villages containing a population of five thousand or more; by at least seventy-five voters in villages containing a population of three thousand and less than five thousand; and by at least fifty voters in villages containing a population of one thousand and less than three thousand; and in villages containing a population of less than one thousand by voters numbering at least five per centum of the number of voters at the last regular village election. For the purposes of this section, the population of a village shall be determined by the last federal decennial or local special population census federally supervised pursuant to section twenty of the general municipal law.',
  IN_FORCE,
  '2028-12-31',
);
const VILLAGE_OPEN_DAYS = 42;
const VILLAGE_DUE_DAYS = 35;
const VILLAGE_TIERS = [
  { from: 5000, count: 100 },
  { from: 3000, count: 75 },
  { from: 1000, count: 50 },
] as const;

/** § 15-108(6)'s count for the village's population; a village under 1,000 needs a share of its last vote: null. */
function villageSigners(office: OfficeRef, contest: ContestRef): Computed<SignatureRule> | null {
  // An annual GUS listing or ACS estimate is not the statutory census. The
  // full village is the electoral unit on these two at-large entries only.
  if (
    office.state !== 'NY' ||
    office.jurisdictionKind !== 'city' ||
    office.schedule !== NY_MUNI_VILLAGE ||
    office.trackSet !== NY_MUNI_VILLAGE ||
    !(
      (office.templateKey === 'village-mayor' && office.officeTypeId === 'mayor') ||
      (office.templateKey === 'village-trustees' && office.officeTypeId === 'city-council')
    ) ||
    contest.party !== null ||
    contest.date < VILLAGE_SIGNERS.validFrom ||
    (VILLAGE_SIGNERS.validTo !== null && contest.date > VILLAGE_SIGNERS.validTo) ||
    contest.date !== villageElectionDate(yearOf(contest.date))
  )
    return null;
  const geoid = /^tiger:place:(36\d{5})$/.exec(office.districtKey ?? '')?.[1];
  if (!geoid) return null;
  const population = NY_VILLAGE_CENSUS.get(geoid);
  if (population === undefined) return null;
  const tier = VILLAGE_TIERS.find((t) => population >= t.from);
  if (tier === undefined) return null;
  return computed(
    { kind: 'fixed', count: tier.count },
    {
      ...VILLAGE_SIGNERS,
      citation:
        VILLAGE_SIGNERS.citation +
        ', 2020 Census P1, village GEOID ' +
        geoid +
        ', population ' +
        String(population),
    },
  );
}

function villageTrack(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  // The calendar is computed from the third Tuesday of March even when the election is on the 18th.
  const anchor = thirdTuesdayOfMarch(yearOf(contest.date));
  const window =
    anchor === contest.date ? VILLAGE_INDEPENDENT_WINDOW : VILLAGE_CALENDAR_FROM_THIRD_TUESDAY;
  const due = lastDay(daysBefore(anchor, VILLAGE_DUE_DAYS), VILLAGE_INDEPENDENT_WINDOW, holidays);
  const dueCitation = due.citation === VILLAGE_INDEPENDENT_WINDOW ? window : due.citation;
  const decline = lastDay(
    addDays(due.date, INDEPENDENT_DECLINE_DAYS),
    VILLAGE_INDEPENDENT_DECLINE,
    holidays,
  );
  return {
    track: 'independent',
    opensOn: computed(daysBefore(anchor, VILLAGE_OPEN_DAYS), window),
    closesOn: computed(due.date, dueCitation),
    closesTime: contest.date >= REGULAR_FROM ? computed('17:00', FILING_HOURS_1_106) : null,
    petitionOpens: computed(daysBefore(due.date, SIX_WEEKS_DAYS), VILLAGE_INDEPENDENT_SIGNING),
    petitionDue: computed(due.date, dueCitation),
    fee: computed({ kind: 'none' }, window),
    signatures: villageSigners(office, contest),
    alternatives: [],
    whereToFile: computed('the office of the village clerk', VILLAGE_WHERE_TO_FILE),
    withdrawalDeadline: computed(decline.date, decline.citation),
  };
}

/**
 * City and town offices: the designating petition and the opportunity to ballot petition for the
 * primary, the independent petition for the general election. Village offices: the independent
 * petition; a party's candidate is nominated at its caucus with no paper of the candidate's own.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case NY_MUNI_PARTISAN: {
      const signers = signersOf(office);
      const board = municipalBoard(office, contest);
      if (contest.kind === 'primary') {
        return [
          designatingTrack(office, contest, signers, holidays, board),
          opportunityTrack(office, contest, signers, holidays, board),
        ];
      }
      return contest.kind === 'general'
        ? [independentTrack(office, contest, signers, holidays, board)]
        : [];
    }
    case NY_MUNI_VILLAGE:
      return contest.kind === 'general' ? [villageTrack(office, contest, holidays)] : [];
    case NY_MUNI_CITY:
      return [];
    default:
      throw new RangeError(`ny municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479).

/** The office types whose run plan this part answers. */
export const NY_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'township-board',
  'city-officer',
  'township-officer',
] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent'];

/**
 * A village party nomination is made at a caucus, with no paper of the candidate's own: the note
 * of the ballot-line step quotes the section.
 */
export const CAUCUS_NOTE = {
  quote:
    'Party nominations of candidates for village offices in any county shall be made at a party caucus',
  sourceUrl: ELN_15_108,
  ruleCitation: 'N.Y. Election Law § 15-108(2)(a)',
} as const;

// Towns in counties over the statutory population threshold have primary
// nominations. Elsewhere the party rules determine the method (§ 6-108).
const TOWN_METHOD = {
  quote:
    'In any town in a county having a population of over seven hundred fifty thousand inhabitants, as shown by the latest federal decennial or special population census, party nominations of candidates for town offices shall be made at the primary preceding the election. In any other town, nominations of candidates for town offices shall be made by caucus or primary election as the rules of the county committee shall provide, except that the members of the county committee from a town may adopt by a two-thirds vote, a rule providing that the party candidates for town offices shall be nominated at the primary election.',
  sourceUrl: 'https://legislation.nysenate.gov/pdf/laws/ELN6-108/',
  ruleCitation: 'N.Y. Election Law § 6-108(1) (town offices only, check the current party rule)',
};
const METHOD_REVIEW = '2026-12-20';

function runPlanTemplate(method: typeof TOWN_METHOD | null): RunPlanTemplate {
  return {
    state: 'NY',
    validFrom: method === TOWN_METHOD ? METHOD_REVIEW : IN_FORCE,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: step.id === 'choose_ballot_line' && method ? { ...method } : null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The generic steps for a designating-petition or independent-petition filer; with no track, the
 * template of a village caucus nominee (the contract-gap default of a type that mixes caucus and
 * primary nominations).
 */
function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(NY_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < IN_FORCE) {
    return null;
  }
  // Villages never emit write_in. The mixed council type keeps the
  // town-primary qualification on the individual track's filing board.
  const town = officeTypeId === 'township-board' || officeTypeId === 'township-officer';
  if (kind === 'write_in') return opportunityPlan(on, town ? TOWN_METHOD : undefined);
  if (on >= METHOD_REVIEW && (kind === 'party_primary' || kind === null) && town)
    return runPlanTemplate(TOWN_METHOD);
  if (kind === null) {
    return runPlanTemplate(CAUCUS_NOTE);
  }
  return RUN_PLAN_TRACKS.includes(kind) ? runPlanTemplate(null) : null;
}

/** New York's municipal family: city, town and village elections and their petitions. */
export const nyMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [...SCHEDULES],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...NY_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => nyGeneralCertification(contest),
  runPlan,
};
