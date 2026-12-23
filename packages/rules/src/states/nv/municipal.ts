// Nevada's municipal family part (D-950, D-951). City elections are held with the state's: the
// primary city election on the second Tuesday in June and the general city election on the first
// Tuesday after the first Monday in November of each even-numbered year (NRS 293C.140, 293C.145,
// 293C.175, from 1 July 2021; the special charters as amended for 2022 on). Every city office is
// nonpartisan (NRS 293.195). A candidate files one declaration of candidacy with the city clerk from
// the first Monday in March to 5 p.m. on the second Friday after it (NRS 293C.145(3), 293C.175(2)),
// for the primary where the city holds one and otherwise for the general. No write-in vote is
// counted (NRS 293.270(2)), so there is no write-in track. Election years come from the charters'
// cycles by template key; an office no cited source dates is elected only in its derived cycle
// (D-923, D-942), and a body elected in part each election in every even year (D-993 item 1).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  addDays,
  isBusinessDay,
  MONDAY,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  TUESDAY,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const LEG = 'https://www.leg.state.nv.us';
const NRS_293 = `${LEG}/NRS/NRS-293.html`;
const NRS_293C = `${LEG}/NRS/NRS-293C.html`;
const NOTICE_2026 = 'https://www.bcnv.org/DocumentCenter/View/16052/Notice-of-2026-Election';
const NOTICE_2026_TITLE =
  'Clark County Registrar of Voters, offices for the 9 June 2026 Primary Election (City of Boulder City, Notice of 2026 Election)';

/** A general-law city election in every even year, at large: the placeholder council (D-993). */
export const NV_MUNI_GENERAL_LAW = 'nv_muni_general_law';
/** A general-law city office whose election years no cited source gives (D-923). */
export const NV_MUNI_UNANCHORED = 'nv_muni_unanchored';
/** A chartered city's office: its city's election form and its key's cycle. */
export const NV_MUNI_CHARTER = 'nv_muni_charter';
/** The declaration of candidacy for city office. */
export const NV_MUNI_NONPARTISAN = 'nv_muni_nonpartisan';

/** 2019 Statutes of Nevada (Assembly Bill 50), sections 5, 6.4 and 7.4, in force from 1 July 2021. */
export const AB_50_FROM = '2021-07-01';
/** The same act's charter sections (20 to 53), in force from 1 July 2019, set the 2022 cycles. */
export const CHARTERS_FROM = '2019-07-01';
/** The first even-numbered year in which every city elects with the state. */
export const FIRST_YEAR = 2022;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function charter(code: string): string {
  return `${LEG}/CityCharters/Cty${code}.html`;
}

// ---------------------------------------------------------------------------------------------
// The general law (NRS chapters 266 and 293C).

const GENERAL_LAW_CATEGORIES_ONE_TWO = cite(
  'NRS 293C.140(1)',
  NRS_293C,
  'A general city election must be held in each city of population categories one and two on the first Tuesday after the first Monday in November of the first even-numbered year after incorporation, and at each successive interval of 2 years, at which time there must be elected the elective city officers, the offices of which are required next to be filled by election.',
  AB_50_FROM,
);
const GENERAL_LAW_CATEGORY_THREE = cite(
  'NRS 293C.145(1)',
  NRS_293C,
  'A general city election must be held in each city of population category three on the first Tuesday after the first Monday in November of the first even-numbered year after incorporation, and at each successive interval of 2 years.',
  AB_50_FROM,
);
/** The declaration window of the primary or general city election (categories one and two, and the charters). */
export const WINDOW = cite(
  'NRS 293C.175(2)(b)',
  NRS_293C,
  'For any other office, the first Monday in March of the year in which the applicable election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
  AB_50_FROM,
);
const WHERE = cite(
  'NRS 293C.175(2)',
  NRS_293C,
  'A candidate for an office to be voted for at the primary or general city election must file a declaration of candidacy with the city clerk not earlier than:',
  AB_50_FROM,
);
/** The same window for a city of population category three, which holds no primary. */
export const WINDOW_CATEGORY_THREE = cite(
  'NRS 293C.145(3)(b)',
  NRS_293C,
  'For any other office, the first Monday in March of the year in which the applicable election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
  AB_50_FROM,
);
const WHERE_CATEGORY_THREE = cite(
  'NRS 293C.145(3)',
  NRS_293C,
  'A candidate for an office to be voted for at the general city election must file a declaration of candidacy with the city clerk not earlier than:',
  AB_50_FROM,
);
const WITHDRAWAL = cite(
  'NRS 293C.195',
  NRS_293C,
  'A withdrawal of candidacy for a city office must be in writing and presented to the city clerk by the candidate in person within 2 days, excluding Saturdays, Sundays and holidays, after the last day for filing a declaration of candidacy.',
  AB_50_FROM,
);
const CANVASS = cite(
  'NRS 293C.387(2)',
  NRS_293C,
  'After the governing body of a city receives the returns from all the precincts and districts in the city, it shall meet with the mayor to canvass the returns. The canvass must be completed on or before the 10th day following the election.',
  AB_50_FROM,
);
/** NRS 293.270(2): no write-in vote is counted, so no write-in track exists. */
export const NO_WRITE_IN = cite(
  'NRS 293.270(2)',
  NRS_293,
  'Except as otherwise provided in chapter 293D of NRS, voting must be only upon candidates whose names appear upon the ballot prepared by the election officers, and no person may write in the name of an additional candidate for any office.',
  AB_50_FROM,
);
const STATE_PRIMARY = cite(
  'NRS 293.175(1)',
  NRS_293,
  'The primary election must be held on the second Tuesday in June of each even-numbered year.',
  AB_50_FROM,
);
const POPULATION_CATEGORY_THREE_MAX = 4999;

// ---------------------------------------------------------------------------------------------
// The chartered cities: each one's election form, by the prefix of its template keys.

type CityForm = {
  /** The primary city election's date rule, or null where the charter holds none. */
  readonly primary: Citation | null;
  /** Whether a majority at the primary elects outright (D-329). */
  readonly majorityElects: boolean;
  readonly general: Citation;
  /** Whether the candidate files with the city clerk (NRS 293C.175(2)). */
  readonly cityClerk: boolean;
};

const LV = charter('LasVegasCC');
const HE = charter('HCC');
const NL = charter('NLVCC');
const RE = charter('RCC');
const SP = charter('SCC');
const BC = charter('BCC');
const CA = charter('CCCC');
const CARSON_CITY_WHERE = cite(
  'Carson City Charter § 5.030(2)',
  CA,
  'The conduct of all municipal elections is under the control of the Clerk.',
  CHARTERS_FROM,
);
const EL = charter('ECC');
const ME = charter('MCC');
const CL = charter('CalCC');
const CR = charter('CarCC');
const WE = charter('WCC');
const YE = charter('YCC');

const LV_ODD = cite(
  'Las Vegas City Charter § 5.020(4)',
  LV,
  'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 4 years, there must be elected, at a general municipal election held for that purpose, the Mayor and Council Members from odd-numbered wards who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const LV_EVEN = cite(
  'Las Vegas City Charter § 5.020(2)',
  LV,
  'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 4 years, there must be elected, at a general municipal election held for that purpose, the Council Members from even-numbered wards who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const HE_2022 = cite(
  'Henderson City Charter § 5.020(2)',
  HE,
  'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 4 years, there must be elected, at a general municipal election to be held for that purpose, a Mayor and one Council Member who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const HE_2024 = cite(
  'Henderson City Charter § 5.020(4)',
  HE,
  'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 4 years, there must be elected, at a general municipal election to be held for that purpose, three Council Members who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const HE_WARD_3_2026 = cite(
  NOTICE_2026_TITLE,
  NOTICE_2026,
  'HENDERSON CITY OFFICES (NONPARTISAN) City of Henderson Mayor, 4-year term City of Henderson Council Ward III, 4-year term',
  '2025-12-09',
);
const NL_2022 = cite(
  'North Las Vegas City Charter § 5.010(2)',
  NL,
  'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 4 years thereafter, there must be elected, at a general municipal election to be held for that purpose, a Mayor and two Council Members, who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const NL_2024 = cite(
  'North Las Vegas City Charter § 5.010(4)',
  NL,
  'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 4 years thereafter, there must be elected, at a general municipal election to be held for that purpose, two Council Members who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const NL_WARDS_2026 = cite(
  NOTICE_2026_TITLE,
  NOTICE_2026,
  'City of North Las Vegas Mayor, 4-year term City of North Las Vegas Council Member Ward 1, 4-year term City of North Las Vegas Council Member Ward 3, 4-year term',
  '2025-12-09',
);
const RE_2002 = cite(
  'Reno City Charter § 5.010(2)',
  RE,
  'On the date fixed by the election laws of the State for the statewide general election in November 2002, and at each successive interval of 4 years, there must be elected at the general election, a Mayor, Council Members from the second and fourth wards, and a City Attorney, all of whom hold office for a term of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const RE_2004 = cite(
  'Reno City Charter § 5.010(4)',
  RE,
  'On the date fixed by the election laws of the State for the statewide general election in November 2004, and at each successive interval of 4 years, there must be elected at the general election Council Members from the first, third and fifth wards, all of whom hold office for a term of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const RE_WARD_6 = cite(
  'Reno City Charter § 5.010(5)',
  RE,
  'On the date fixed by the election laws of the State for the statewide general election in November 2024, and at each successive interval of 4 years, there must be elected at the general election a Council Member from the sixth ward, who holds office for a term of 4 years and until his or her successor has been elected and qualified.',
  CHARTERS_FROM,
);
const SP_2004 = cite(
  'Sparks City Charter § 5.010(1)',
  SP,
  'On the Tuesday after the first Monday in November 2004, and at each successive interval of 4 years, there must be elected, at the general election, Council Members to represent the first, third and fifth wards and a City Attorney, all of whom hold office for a term of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const SP_2006 = cite(
  'Sparks City Charter § 5.010(2)',
  SP,
  'On the Tuesday after the first Monday in November 2006, and at each successive interval of 4 years, there must be elected, at the general election, Council Members to represent the second and fourth wards and a Mayor, all of whom hold office for a term of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const BC_2022 = cite(
  'Boulder City Charter § 96(2)',
  BC,
  'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 4 years, there must be elected by the qualified voters of the City, at a general municipal election to be held for that purpose, a Mayor and two Council Members who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const EL_2014 = cite(
  'Elko City Charter § 5.010(4)',
  EL,
  'On the first Tuesday after the first Monday in November 2014, and at each successive interval of 4 years thereafter, there must be elected by the qualified voters of the City, at a general election to be held for that purpose, a Mayor and two members of the City Council, all of whom hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const ME_SEATS_2026 = cite(
  NOTICE_2026_TITLE,
  NOTICE_2026,
  'MESQUITE CITY OFFICES (NONPARTISAN) City of Mesquite Councilmember Seat 1, 4-year term City of Mesquite Councilmember Seat 3, 4-year term City of Mesquite Councilmember Seat 4, 4-year term',
  '2025-12-09',
);
const CL_2022 = cite(
  'Caliente City Charter § 5.010(2)',
  CL,
  'On the first Tuesday after the first Monday in November 2022, and at each successive interval of 4 years, there must be elected by the qualified voters of the City, at a general municipal election to be held for that purpose, a Mayor and two Council Members, who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const CR_2010 = cite(
  'Carlin City Charter § 5.010(4)',
  CR,
  'On the Tuesday after the first Monday in November 2010, and at each successive interval of 4 years thereafter, there must be elected by the qualified voters of the City, at a general election to be held for that purpose, a Mayor and two Council Members, all of whom hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const WE_2010 = cite(
  'Wells City Charter § 5.010(3)',
  WE,
  'On the Tuesday after the first Monday in November 2010, and at each successive interval of 4 years thereafter, there must be elected by the qualified voters of the City, at a general election to be held for that purpose, a Mayor and one Council Member, both of whom hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);
const YE_2024 = cite(
  'Yerington City Charter § 5.010(3)',
  YE,
  'On the first Tuesday after the first Monday in November 2024, and at each successive interval of 4 years, there must be elected by the qualified voters of the City, at a general municipal election to be held for that purpose, a Mayor and two Council Members who shall hold office for a period of 4 years and until their successors have been elected and qualified.',
  CHARTERS_FROM,
);

const CITY_FORMS: readonly (readonly [string, CityForm])[] = [
  [
    'las-vegas-',
    {
      primary: cite(
        'Las Vegas City Charter § 5.010(1)(b)',
        LV,
        'Beginning in 2022, on the second Tuesday in June of each even-numbered year.',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: LV_EVEN,
      cityClerk: true,
    },
  ],
  [
    'henderson-',
    {
      primary: cite(
        'Henderson City Charter § 5.010(1)(b)',
        HE,
        'Beginning in 2022, on the second Tuesday in June of each even-numbered year,',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: HE_2022,
      cityClerk: true,
    },
  ],
  [
    'north-las-vegas-',
    {
      primary: cite(
        'North Las Vegas City Charter § 5.020(2)(b)',
        NL,
        'Beginning in 2022, on the second Tuesday in June of each even-numbered year.',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: NL_2022,
      cityClerk: true,
    },
  ],
  [
    'reno-',
    {
      // A primary is held for an office with three or more candidates, and the two highest go on.
      primary: cite(
        'Reno City Charter § 5.020(2)',
        RE,
        'If for any general election, there are three or more candidates for any office to be filled at that election, a primary election for any such office must be held on the date fixed by the election laws of the State for statewide elections, at which time there must be nominated candidates for the office to be voted for at the next general election.',
        CHARTERS_FROM,
      ),
      majorityElects: false,
      general: cite(
        'Reno City Charter § 5.020(2)',
        RE,
        'The general election must be held on the date fixed by the election laws of the State for the statewide general election.',
        CHARTERS_FROM,
      ),
      cityClerk: true,
    },
  ],
  ['sparks-', { primary: STATE_PRIMARY, majorityElects: true, general: SP_2004, cityClerk: true }],
  [
    'boulder-city-',
    {
      primary: cite(
        'Boulder City Charter § 96(6)(b)',
        BC,
        'Beginning in 2022, on the second Tuesday in June of each even-numbered year.',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: BC_2022,
      cityClerk: true,
    },
  ],
  [
    'carson-city-',
    {
      primary: cite(
        'Carson City Charter § 5.010(1)',
        CA,
        'A primary election must be held on the date fixed by the election laws of this state for statewide elections, at which time there must be nominated candidates for offices to be voted for at the next general election.',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: cite(
        'Carson City Charter § 5.020(1)',
        CA,
        'A general election must be held in Carson City on the first Tuesday after the first Monday in November 1970, and on the same day every 2 years thereafter, at which time there must be elected such officers, the offices of which are required next to be filled by election.',
        CHARTERS_FROM,
      ),
      // Its candidates file "as provided by the election laws of this state" (§ 5.010(2)).
      cityClerk: false,
    },
  ],
  ['elko-', { primary: null, majorityElects: false, general: EL_2014, cityClerk: true }],
  [
    'mesquite-',
    {
      primary: cite(
        'Mesquite City Charter § 5.020(1)',
        ME,
        'A primary municipal election must be held on the second Tuesday in June in each even-numbered year pursuant to NRS 293.175, as amended from time to time.',
        CHARTERS_FROM,
      ),
      majorityElects: true,
      general: cite(
        'Mesquite City Charter § 5.030',
        ME,
        'A general municipal election must be held in the City on the first Tuesday after the first Monday of November in each even-numbered year pursuant to NRS 293.12755, as amended from time to time.',
        CHARTERS_FROM,
      ),
      cityClerk: true,
    },
  ],
  ['caliente-', { primary: null, majorityElects: false, general: CL_2022, cityClerk: true }],
  ['carlin-', { primary: null, majorityElects: false, general: CR_2010, cityClerk: true }],
  ['wells-', { primary: null, majorityElects: false, general: WE_2010, cityClerk: true }],
  ['yerington-', { primary: null, majorityElects: false, general: YE_2024, cityClerk: true }],
];

/** The charter-dated years of each key (a four-year term from the cycle's first year). */
const KEY_CYCLES: ReadonlyMap<string, KeyCycleLike> = new Map<string, KeyCycleLike>([
  ['las-vegas-mayor', { first: 2024, every: 4, citation: LV_ODD }],
  ['las-vegas-council-ward-1', { first: 2024, every: 4, citation: LV_ODD }],
  ['las-vegas-council-ward-2', { first: 2022, every: 4, citation: LV_EVEN }],
  ['las-vegas-council-ward-3', { first: 2024, every: 4, citation: LV_ODD }],
  ['las-vegas-council-ward-4', { first: 2022, every: 4, citation: LV_EVEN }],
  ['las-vegas-council-ward-5', { first: 2024, every: 4, citation: LV_ODD }],
  ['las-vegas-council-ward-6', { first: 2022, every: 4, citation: LV_EVEN }],
  ['henderson-mayor', { first: 2022, every: 4, citation: HE_2022 }],
  ['henderson-council-ward-1', { first: 2024, every: 4, citation: HE_2024 }],
  ['henderson-council-ward-2', { first: 2024, every: 4, citation: HE_2024 }],
  ['henderson-council-ward-3', { first: 2026, every: 4, citation: HE_WARD_3_2026 }],
  ['henderson-council-ward-4', { first: 2024, every: 4, citation: HE_2024 }],
  ['north-las-vegas-mayor', { first: 2022, every: 4, citation: NL_2022 }],
  ['north-las-vegas-council-ward-1', { first: 2026, every: 4, citation: NL_WARDS_2026 }],
  ['north-las-vegas-council-ward-2', { first: 2024, every: 4, citation: NL_2024 }],
  ['north-las-vegas-council-ward-3', { first: 2026, every: 4, citation: NL_WARDS_2026 }],
  ['north-las-vegas-council-ward-4', { first: 2024, every: 4, citation: NL_2024 }],
  ['reno-mayor', { first: 2002, every: 4, citation: RE_2002 }],
  ['reno-council-ward-1', { first: 2004, every: 4, citation: RE_2004 }],
  ['reno-council-ward-2', { first: 2002, every: 4, citation: RE_2002 }],
  ['reno-council-ward-3', { first: 2004, every: 4, citation: RE_2004 }],
  ['reno-council-ward-4', { first: 2002, every: 4, citation: RE_2002 }],
  ['reno-council-ward-5', { first: 2004, every: 4, citation: RE_2004 }],
  ['reno-council-ward-6', { first: 2024, every: 4, citation: RE_WARD_6 }],
  ['reno-city-attorney', { first: 2002, every: 4, citation: RE_2002 }],
  ['sparks-mayor', { first: 2006, every: 4, citation: SP_2006 }],
  ['sparks-council-ward-1', { first: 2004, every: 4, citation: SP_2004 }],
  ['sparks-council-ward-2', { first: 2006, every: 4, citation: SP_2006 }],
  ['sparks-council-ward-3', { first: 2004, every: 4, citation: SP_2004 }],
  ['sparks-council-ward-4', { first: 2006, every: 4, citation: SP_2006 }],
  ['sparks-council-ward-5', { first: 2004, every: 4, citation: SP_2004 }],
  ['sparks-city-attorney', { first: 2004, every: 4, citation: SP_2004 }],
  ['boulder-city-mayor', { first: 2022, every: 4, citation: BC_2022 }],
  ['elko-mayor', { first: 2014, every: 4, citation: EL_2014 }],
  ['mesquite-council-seat-1', { first: 2026, every: 4, citation: ME_SEATS_2026 }],
  ['mesquite-council-seat-3', { first: 2026, every: 4, citation: ME_SEATS_2026 }],
  ['mesquite-council-seat-4', { first: 2026, every: 4, citation: ME_SEATS_2026 }],
  ['caliente-mayor', { first: 2022, every: 4, citation: CL_2022 }],
  ['carlin-mayor', { first: 2010, every: 4, citation: CR_2010 }],
  ['wells-mayor', { first: 2010, every: 4, citation: WE_2010 }],
  ['yerington-mayor', { first: 2024, every: 4, citation: YE_2024 }],
]);

/** Bodies whose members are elected in part at each election (D-993 item 1): every even year. */
const ELECTED_IN_PART: ReadonlySet<string> = new Set([
  'boulder-city-council',
  'carson-city-board-of-supervisors',
  'elko-city-council',
  'caliente-city-council',
  'carlin-city-council',
  'wells-city-council',
  'yerington-city-council',
]);

/** The template keys whose years the charters or an election notice cite. */
export const CITED_KEYS: readonly string[] = [...KEY_CYCLES.keys()];
/** The keys of the bodies elected in part at each even-year election. */
export const IN_PART_KEYS: readonly string[] = [...ELECTED_IN_PART];

function cityForm(office: OfficeRef): CityForm {
  const found = CITY_FORMS.find(([prefix]) => office.templateKey.startsWith(prefix));
  if (found === undefined) {
    throw new RangeError(`nv municipal: no chartered city for key ${office.templateKey}`);
  }
  return found[1];
}

function isGeneralLaw(office: OfficeRef): boolean {
  return office.schedule === NV_MUNI_GENERAL_LAW || office.schedule === NV_MUNI_UNANCHORED;
}

function isCategoryThree(office: OfficeRef): boolean {
  return (
    isGeneralLaw(office) &&
    office.population !== null &&
    office.population <= POPULATION_CATEGORY_THREE_MAX
  );
}

// ---------------------------------------------------------------------------------------------
// Contests.

function servedYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_YEAR && year % 2 === 0;
}

function generalContest(year: number, citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

function primaryContest(year: number, citation: Citation, majorityElects: boolean): ContestOut {
  return {
    date: nthWeekdayOfMonth(year, 6, TUESDAY, 2),
    kind: 'primary',
    party: null,
    dateCitation: citation,
    electsOutright: majorityElects,
  };
}

function generalLawCitation(office: OfficeRef): Citation {
  return isCategoryThree(office) ? GENERAL_LAW_CATEGORY_THREE : GENERAL_LAW_CATEGORIES_ONE_TWO;
}

/** A chartered city's office is elected in its key's cycle, as part of its body, or in its derived cycle. */
function charterElects(office: OfficeRef, year: number): boolean {
  if (ELECTED_IN_PART.has(office.templateKey)) {
    return true;
  }
  const cycle = cycleOf(office, KEY_CYCLES.get(office.templateKey));
  return cycle !== undefined && inCycle(cycle, year);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case NV_MUNI_GENERAL_LAW:
      return servedYear(year) ? [generalContest(year, generalLawCitation(office))] : [];
    case NV_MUNI_UNANCHORED: {
      const cycle = cycleOf(office, undefined);
      return servedYear(year) && cycle !== undefined && inCycle(cycle, year)
        ? [generalContest(year, generalLawCitation(office))]
        : [];
    }
    case NV_MUNI_CHARTER: {
      const form = cityForm(office);
      if (!servedYear(year) || !charterElects(office, year)) {
        return [];
      }
      const general = generalContest(year, form.general);
      return form.primary === null
        ? [general]
        : [primaryContest(year, form.primary, form.majorityElects), general];
    }
    default:
      throw new RangeError(`nv municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy.

/** The first business day after `date`, `count` times: Saturdays, Sundays and holidays excluded. */
function businessDaysAfter(date: IsoDate, count: number, holidays: StateHolidays): IsoDate {
  let day = date;
  for (let left = count; left > 0;) {
    day = addDays(day, 1);
    if (isBusinessDay(day, holidays(Number(day.slice(0, 4))))) {
      left -= 1;
    }
  }
  return day;
}

function hasPrimary(office: OfficeRef): boolean {
  return office.schedule === NV_MUNI_CHARTER && cityForm(office).primary !== null;
}

/**
 * From the first Monday in March to 5 p.m. on the second Friday after it (eleven days later). A
 * last day that falls on a Saturday, Sunday or legal holiday moves to the next business day
 * (NRS 293.1275(2)); no holiday of the state's list falls on that Friday.
 */
function declarationTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const three = isCategoryThree(office);
  const window = three ? WINDOW_CATEGORY_THREE : WINDOW;
  const opens = nthWeekdayOfMonth(year, 3, MONDAY, 1);
  const closes = roll(addDays(opens, 11), 'next_business_day', holidays(year));
  const cityClerk = office.schedule !== NV_MUNI_CHARTER || cityForm(office).cityClerk;
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, window),
    closesOn: computed(closes, window),
    closesTime: computed('17:00', window),
    petitionOpens: null,
    petitionDue: null,
    // The governing body fixes the fee by ordinance or resolution (NRS 293C.175(3)): not known yet.
    fee: null,
    signatures: computed({ kind: 'none' }, three ? WHERE_CATEGORY_THREE : WHERE),
    alternatives: [],
    whereToFile: cityClerk
      ? computed('the city clerk', three ? WHERE_CATEGORY_THREE : WHERE)
      : computed('the Carson City Clerk', CARSON_CITY_WHERE),
    withdrawalDeadline: computed(businessDaysAfter(closes, 2, holidays), WITHDRAWAL),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet !== NV_MUNI_NONPARTISAN) {
    throw new RangeError(`nv municipal: unknown track set ${office.trackSet}`);
  }
  if (contest.date < AB_50_FROM) {
    return [];
  }
  switch (contest.kind) {
    case 'primary':
      return [declarationTrack(office, contest, holidays)];
    case 'general':
      // Filed once: for the primary where the city holds one, else for the general.
      return hasPrimary(office) ? [] : [declarationTrack(office, contest, holidays)];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the governing body's canvass, on or before the 10th day. Carson City's
// elections are under its Clerk's control (Charter § 5.030), and its canvass section was not read.

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { office, contest } = input;
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  if (contest.date < AB_50_FROM || office.templateKey.startsWith('carson-city-')) {
    return null;
  }
  return computed(addDays(contest.date, 10), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the declaration is filed with the city clerk.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council', 'city-officer'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'NV',
  validFrom: AB_50_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: WHERE.quote,
      sourceUrl: WHERE.sourceUrl,
      ruleCitation: WHERE.citation,
    }),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Nevada's municipal family: the even-year city elections and their declarations. */
export const nvMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [NV_MUNI_GENERAL_LAW, NV_MUNI_UNANCHORED, NV_MUNI_CHARTER],
  trackSets: [NV_MUNI_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
