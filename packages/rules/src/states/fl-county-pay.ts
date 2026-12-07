// Florida's statutory salaries of county officers (Fla. Stat. chapter 145) and elected school
// district officials (ss. 1001.395 and 1001.47): a pure formula over a cited county population and
// the certified annual factors (PIPE-rules-api `countyPay`, D-317, D-942). Florida's state module
// delegates `countyPay` to `flCountyPay`.
import type { Citation, Computed, IsoDate, OfficeRef } from '../types.ts';

/** The chapter 145 page of the Florida Statutes, read 2026-12-06. */
export const FL_CHAPTER_145_URL =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0145/0145.html';
/** Section 1001.47 (district school superintendent; salary), read 2026-12-06. */
export const FL_1001_47_URL =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=1000-1099/1001/Sections/1001.47.html';
/** Section 1001.395 (district school board members; compensation), read 2026-12-06. */
export const FL_1001_395_URL =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=1000-1099/1001/Sections/1001.395.html';
/** The Office of Economic and Demographic Research's salaries report for fiscal year 2026-27. */
export const FL_EDR_2026_URL =
  'https://edr.state.fl.us/Content/local-government/reports/finsal26.pdf';

/** The officers whose salary the chapter, s. 1001.395 or s. 1001.47 sets by county population. */
export type FlOfficer =
  | 'county_commissioner'
  | 'clerk_of_circuit_court'
  | 'sheriff'
  | 'supervisor_of_elections'
  | 'property_appraiser'
  | 'tax_collector'
  | 'school_superintendent'
  | 'school_board_member';

export const FL_OFFICERS: readonly FlOfficer[] = [
  'county_commissioner',
  'clerk_of_circuit_court',
  'sheriff',
  'supervisor_of_elections',
  'property_appraiser',
  'tax_collector',
  'school_superintendent',
  'school_board_member',
];

/**
 * The office type of each officer. Each type holds one officer in a Florida county: the clerk of
 * the circuit court is `county-row-other` ("clerk of court"), the supervisor of elections
 * `county-clerk` ("elections official").
 */
export const FL_OFFICER_BY_TYPE: ReadonlyMap<string, FlOfficer> = new Map([
  ['county-commission', 'county_commissioner'],
  ['county-row-other', 'clerk_of_circuit_court'],
  ['sheriff', 'sheriff'],
  ['county-clerk', 'supervisor_of_elections'],
  ['county-assessor', 'property_appraiser'],
  ['county-treasurer', 'tax_collector'],
  ['school-superintendent', 'school_superintendent'],
  ['school-board', 'school_board_member'],
]);

/** One population group: its minimum population, base salary in dollars and group rate. */
type Group = readonly [minimum: number, baseDollars: number, rate: string];

type Schedule = {
  readonly section: string;
  readonly sourceUrl: string;
  /** The section's text that states the salary and its group table, exactly as the page has it. */
  readonly quote: string;
  readonly groups: readonly Group[];
};

const COMMISSIONERS: Schedule = {
  section: '145.031(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote:
    '(1) Each member of the board of county commissioners shall receive as salary the amount indicated, based on the population of his or her county. In addition, compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the grouping times the group rate.Pop. Group | County Pop. Range | Base Salary | Group Rate | Minimum | Maximum | | I | -0- | 9,999 | $4,500 | $0.150 II | 10,000 | 49,999 | 6,000 | 0.075 III | 50,000 | 99,999 | 9,000 | 0.060 IV | 100,000 | 199,999 | 12,000 | 0.045 V | 200,000 | 399,999 | 16,500 | 0.015 VI | 400,000 | 999,999 | 19,500 | 0.005 VII | 1,000,000 | | 22,500 | 0.000',
  groups: [
    [0, 4_500, '0.150'],
    [10_000, 6_000, '0.075'],
    [50_000, 9_000, '0.060'],
    [100_000, 12_000, '0.045'],
    [200_000, 16_500, '0.015'],
    [400_000, 19_500, '0.005'],
    [1_000_000, 22_500, '0.000'],
  ],
};

/** The groups of the clerk, the supervisor of elections and the property appraiser. */
const CLERK_GROUPS: readonly Group[] = [
  [0, 21_250, '0.07875'],
  [50_000, 24_400, '0.06300'],
  [100_000, 27_550, '0.02625'],
  [200_000, 30_175, '0.01575'],
  [400_000, 33_325, '0.00525'],
  [1_000_000, 36_475, '0.00400'],
];

const CLERK_TABLE =
  'Pop. Group | County Pop. Range | Base Salary | Group Rate | Minimum | Maximum | | I | -0- | 49,999 | $21,250 | $0.07875 II | 50,000 | 99,999 | 24,400 | 0.06300 III | 100,000 | 199,999 | 27,550 | 0.02625 IV | 200,000 | 399,999 | 30,175 | 0.01575 V | 400,000 | 999,999 | 33,325 | 0.00525 VI | 1,000,000 | | 36,475 | 0.00400';

const CLERKS: Schedule = {
  section: '145.051(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote: `(1) Each clerk of the circuit court and each county comptroller shall receive as salary the amount indicated, based on the population of his or her county. In addition, a compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate.${CLERK_TABLE}`,
  groups: CLERK_GROUPS,
};

const SHERIFFS: Schedule = {
  section: '145.071(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote:
    '(1) Each sheriff shall receive as salary the amount indicated, based on the population of his or her county. In addition, a compensation shall be made for population increments over the minimum for each group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate.Pop. Group | County Pop. Range | Base Salary | Group Rate | Minimum | Maximum | | I | -0- | 49,999 | $33,350 | $0.07875 II | 50,000 | 99,999 | 36,500 | 0.06300 III | 100,000 | 199,999 | 39,650 | 0.02625 IV | 200,000 | 399,999 | 42,275 | 0.01575 V | 400,000 | 999,999 | 45,425 | 0.00525 VI | 1,000,000 | | 48,575 | 0.00400',
  groups: [
    [0, 33_350, '0.07875'],
    [50_000, 36_500, '0.06300'],
    [100_000, 39_650, '0.02625'],
    [200_000, 42_275, '0.01575'],
    [400_000, 45_425, '0.00525'],
    [1_000_000, 48_575, '0.00400'],
  ],
};

const SUPERVISORS: Schedule = {
  section: '145.09(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote: `(1) Each supervisor of elections shall receive as salary the amount indicated, based on the population of his or her county. In addition, a compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate.${CLERK_TABLE}`,
  groups: CLERK_GROUPS,
};

const APPRAISERS: Schedule = {
  section: '145.10(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote: `(1) Each property appraiser shall receive as salary the amount indicated, based on the population of his or her county. In addition, a compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate.${CLERK_TABLE}`,
  groups: CLERK_GROUPS,
};

/** The groups of the tax collector and the elected school superintendent. */
const COLLECTOR_GROUPS: readonly Group[] = [
  [0, 26_250, '0.07875'],
  [50_000, 29_400, '0.06300'],
  [100_000, 32_550, '0.02625'],
  [200_000, 35_175, '0.01575'],
  [400_000, 38_325, '0.00525'],
  [1_000_000, 41_475, '0.00400'],
];

const COLLECTOR_TABLE =
  'Pop. Group | County Pop. Range | Base Salary | Group Rate | Minimum | Maximum | | I | -0- | 49,999 | $26,250 | $0.07875 II | 50,000 | 99,999 | 29,400 | 0.06300 III | 100,000 | 199,999 | 32,550 | 0.02625 IV | 200,000 | 399,999 | 35,175 | 0.01575 V | 400,000 | 999,999 | 38,325 | 0.00525 VI | 1,000,000 | | 41,475 | 0.00400';

const COLLECTORS: Schedule = {
  section: '145.11(1)',
  sourceUrl: FL_CHAPTER_145_URL,
  quote: `(1) Each tax collector shall receive as salary the amount indicated, based on the population of his or her county. In addition, a compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate.${COLLECTOR_TABLE}`,
  groups: COLLECTOR_GROUPS,
};

const SUPERINTENDENTS: Schedule = {
  section: '1001.47(1)-(2)',
  sourceUrl: FL_1001_47_URL,
  quote: `(1) Each elected district school superintendent shall receive as salary the amount indicated pursuant to this section. However, a district school board, by majority vote, may approve a salary in excess of the amount specified in this section. (2) Each elected district school superintendent shall receive a base salary, the amounts indicated in this subsection, based on the population of the county the elected superintendent serves. In addition, compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate. The product of such calculation shall be added to the base salary to determine the adjusted base salary. Laws that increase the base salary provided in this subsection shall contain provisions on no other subject.${COLLECTOR_TABLE}`,
  groups: COLLECTOR_GROUPS,
};

const SCHOOL_BOARD: Schedule = {
  section: '1001.395(1)',
  sourceUrl: FL_1001_395_URL,
  quote:
    '(1) Each member of the district school board shall receive a base salary, the amounts indicated in this section, based on the population of the county the district school board member serves. In addition, compensation shall be made for population increments over the minimum for each population group, which shall be determined by multiplying the population in excess of the minimum for the group times the group rate. The product of such calculation shall be added to the base salary to determine the adjusted base salary. The adjusted base salaries of district school board members shall be increased annually as provided for in s. 145.19.Pop. Group | County Pop. Range | Base Salary | Group Rate | Minimum | Maximum I | -0- | 9,999 | $5,000 | $0.08330 II | 10,000 | 49,999 | 5,833 | 0.020830 III | 50,000 | 99,999 | 6,666 | 0.016680 IV | 100,000 | 199,999 | 7,500 | 0.008330 V | 200,000 | 399,999 | 8,333 | 0.004165 VI | 400,000 | 999,999 | 9,166 | 0.001390 VII | 1,000,000 | | 10,000 | 0.000000',
  groups: [
    [0, 5_000, '0.08330'],
    [10_000, 5_833, '0.020830'],
    [50_000, 6_666, '0.016680'],
    [100_000, 7_500, '0.008330'],
    [200_000, 8_333, '0.004165'],
    [400_000, 9_166, '0.001390'],
    [1_000_000, 10_000, '0.000000'],
  ],
};

const SCHEDULES: Readonly<Record<FlOfficer, Schedule>> = {
  county_commissioner: COMMISSIONERS,
  clerk_of_circuit_court: CLERKS,
  sheriff: SHERIFFS,
  supervisor_of_elections: SUPERVISORS,
  property_appraiser: APPRAISERS,
  tax_collector: COLLECTORS,
  school_superintendent: SUPERINTENDENTS,
  school_board_member: SCHOOL_BOARD,
};

/**
 * s. 145.19(1)(c) and (2): the initial factor, and the order and rounding of the adjustment.
 * "(c) “Initial factor” means a factor of 1.292, ..." and "(2) Each fiscal year, the salaries of
 * all officials listed in this chapter, s. 1001.395, and s. 1001.47 shall be adjusted. The adjusted
 * salary rate shall be the product, rounded to the nearest dollar, of the salary rate granted by the
 * appropriate section of this chapter, s. 1001.395, or s. 1001.47 multiplied first by the initial
 * factor, then by the cumulative annual factor, and finally by the annual factor. The Department of
 * Management Services shall certify the annual factor and the cumulative annual factors."
 */
const INITIAL_FACTOR = '1.292';
export const FL_ADJUSTMENT_SECTION = '145.19(2)';

/**
 * s. 145.021(1): "“Population” means the population according to the latest annual determination
 * of population of local governments produced by the Executive Office of the Governor in accordance
 * with s. 186.901." That is not the decennial count `OfficeRef.population` carries, so the
 * population is the cited table of the fiscal year below, by county GEOID.
 */
export type FlCounty = {
  readonly county: string;
  readonly population: number;
  /** Marked "c" in the report's Table 3 (one of the 20 charter counties). */
  readonly charter: boolean;
};

export type FlFiscalYear = {
  /** The fiscal year that begins in this year (October 1 for counties, July 1 for school districts). */
  readonly startYear: number;
  readonly annualFactor: string;
  readonly cumulativeAnnualFactor: string;
  readonly county: { readonly validFrom: IsoDate; readonly validTo: IsoDate };
  readonly school: { readonly validFrom: IsoDate; readonly validTo: IsoDate };
  readonly counties: ReadonlyMap<string, FlCounty>;
  readonly source: { readonly url: string; readonly quotes: readonly string[] };
};

/**
 * Fiscal year 2026-27, from the Office of Economic and Demographic Research's report of September
 * 2026, read through the fetcher on 2026-12-06 (sha256
 * 8985c122916326f9cd4d40ad178f85bda630e1c1b173aa94837807a8ff8cfaf7). Its Table 1 is the 2025
 * county estimate the report names the s. 186.901 determination; its Table 3 marks the charter
 * counties; its note 11 states the certified factors; the effective dates are the Attorney
 * General's opinion the report cites.
 */
const FY_2026: FlFiscalYear = {
  startYear: 2026,
  annualFactor: '1.0036',
  cumulativeAnnualFactor: '4.3798',
  county: { validFrom: '2026-10-01', validTo: '2027-09-30' },
  school: { validFrom: '2026-07-01', validTo: '2027-06-30' },
  source: {
    url: FL_EDR_2026_URL,
    quotes: [
      'For the 2026-27 fiscal year, the certified annual factor is 1.0036 and the certified cumulative annual factor is 4.3798.',
      'Table 1 lists the official 2025 county population estimates used to compute the 2026-27 salaries. These estimates were used because they reflect the latest annual determination of population of local governments produced by EDR and provided to the Governor’s Office in accordance with s. 186.901, F.S.',
      'A "c" denotes each of Florida\'s 20 charter counties, according to the Florida Association of Counties (FAC).',
      'Florida’s Attorney General opined that salary increases are effective October 1st for the elected county officers and July 1st for the elected school district officials.',
    ],
  },
  counties: new Map<string, FlCounty>([
    ['12001', { county: 'Alachua', population: 298_485, charter: true }],
    ['12003', { county: 'Baker', population: 29_139, charter: false }],
    ['12005', { county: 'Bay', population: 199_950, charter: false }],
    ['12007', { county: 'Bradford', population: 27_668, charter: false }],
    ['12009', { county: 'Brevard', population: 667_900, charter: true }],
    ['12011', { county: 'Broward', population: 1_993_535, charter: true }],
    ['12013', { county: 'Calhoun', population: 13_655, charter: false }],
    ['12015', { county: 'Charlotte', population: 223_430, charter: true }],
    ['12017', { county: 'Citrus', population: 166_500, charter: false }],
    ['12019', { county: 'Clay', population: 238_605, charter: true }],
    ['12021', { county: 'Collier', population: 413_314, charter: false }],
    ['12023', { county: 'Columbia', population: 72_388, charter: true }],
    ['12027', { county: 'DeSoto', population: 35_947, charter: false }],
    ['12029', { county: 'Dixie', population: 17_217, charter: false }],
    ['12031', { county: 'Duval', population: 1_079_044, charter: true }],
    ['12033', { county: 'Escambia', population: 337_728, charter: false }],
    ['12035', { county: 'Flagler', population: 140_714, charter: false }],
    ['12037', { county: 'Franklin', population: 13_383, charter: false }],
    ['12039', { county: 'Gadsden', population: 44_790, charter: false }],
    ['12041', { county: 'Gilchrist', population: 19_716, charter: false }],
    ['12043', { county: 'Glades', population: 13_055, charter: false }],
    ['12045', { county: 'Gulf', population: 16_621, charter: false }],
    ['12047', { county: 'Hamilton', population: 14_155, charter: false }],
    ['12049', { county: 'Hardee', population: 26_042, charter: false }],
    ['12051', { county: 'Hendry', population: 47_085, charter: false }],
    ['12053', { county: 'Hernando', population: 212_849, charter: false }],
    ['12055', { county: 'Highlands', population: 107_976, charter: false }],
    ['12057', { county: 'Hillsborough', population: 1_575_637, charter: true }],
    ['12059', { county: 'Holmes', population: 20_042, charter: false }],
    ['12061', { county: 'Indian River', population: 173_013, charter: false }],
    ['12063', { county: 'Jackson', population: 49_728, charter: false }],
    ['12065', { county: 'Jefferson', population: 15_761, charter: false }],
    ['12067', { county: 'Lafayette', population: 8_601, charter: false }],
    ['12069', { county: 'Lake', population: 445_881, charter: false }],
    ['12071', { county: 'Lee', population: 839_223, charter: true }],
    ['12073', { county: 'Leon', population: 305_866, charter: true }],
    ['12075', { county: 'Levy', population: 46_270, charter: false }],
    ['12077', { county: 'Liberty', population: 8_140, charter: false }],
    ['12079', { county: 'Madison', population: 18_859, charter: false }],
    ['12081', { county: 'Manatee', population: 466_845, charter: false }],
    ['12083', { county: 'Marion', population: 433_765, charter: false }],
    ['12085', { county: 'Martin', population: 166_281, charter: false }],
    ['12086', { county: 'Miami-Dade', population: 2_814_927, charter: true }],
    ['12087', { county: 'Monroe', population: 84_707, charter: false }],
    ['12089', { county: 'Nassau', population: 107_053, charter: false }],
    ['12091', { county: 'Okaloosa', population: 226_193, charter: false }],
    ['12093', { county: 'Okeechobee', population: 40_314, charter: false }],
    ['12095', { county: 'Orange', population: 1_536_045, charter: true }],
    ['12097', { county: 'Osceola', population: 484_915, charter: true }],
    ['12099', { county: 'Palm Beach', population: 1_556_161, charter: true }],
    ['12101', { county: 'Pasco', population: 648_369, charter: false }],
    ['12103', { county: 'Pinellas', population: 966_933, charter: true }],
    ['12105', { county: 'Polk', population: 846_896, charter: true }],
    ['12107', { county: 'Putnam', population: 76_600, charter: false }],
    ['12109', { county: 'St. Johns', population: 348_336, charter: false }],
    ['12111', { county: 'St. Lucie', population: 394_074, charter: false }],
    ['12113', { county: 'Santa Rosa', population: 211_445, charter: false }],
    ['12115', { county: 'Sarasota', population: 487_640, charter: true }],
    ['12117', { county: 'Seminole', population: 495_106, charter: true }],
    ['12119', { county: 'Sumter', population: 162_493, charter: false }],
    ['12121', { county: 'Suwannee', population: 47_274, charter: false }],
    ['12123', { county: 'Taylor', population: 22_011, charter: false }],
    ['12125', { county: 'Union', population: 16_821, charter: false }],
    ['12127', { county: 'Volusia', population: 604_533, charter: true }],
    ['12129', { county: 'Wakulla', population: 38_189, charter: true }],
    ['12131', { county: 'Walton', population: 90_547, charter: false }],
    ['12133', { county: 'Washington', population: 26_876, charter: false }],
  ]),
};

export const FL_FISCAL_YEARS: readonly FlFiscalYear[] = [FY_2026];

/**
 * s. 145.012: "This chapter applies to all officials herein designated in all counties of the
 * state, except those officials whose salaries are not subject to being set by the Legislature
 * because of the provisions of a county home rule charter ...". Which officers a charter takes out
 * is not in this module, so the chapter's officers of a charter county listed here answer null
 * ("not known yet"). A charter county's commissioners answer null whatever it says:
 * s. 145.031(2) "No member of a governing body of a chartered county or a county with a
 * consolidated form of government shall be deemed to be the equivalent of a county commissioner for
 * the purposes of determining the compensation of such member under his or her respective charter."
 * School district officials are not officers of a county charter.
 */
export const FL_CHARTER_COUNTY_UNPRICED: ReadonlySet<FlOfficer> = new Set([
  'county_commissioner',
  'clerk_of_circuit_court',
  'sheriff',
  'supervisor_of_elections',
  'property_appraiser',
  'tax_collector',
]);

/** A decimal written as digits as a fraction of two integers. */
function fraction(decimal: string): { readonly n: bigint; readonly d: bigint } {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (match === null) {
    throw new Error(`not a decimal: ${decimal}`);
  }
  const places = match[2] ?? '';
  return { n: BigInt(`${match[1] ?? '0'}${places}`), d: 10n ** BigInt(places.length) };
}

/** The group a population falls in: the last whose minimum it reaches. */
function groupOf(groups: readonly Group[], population: number): Group | null {
  let found: Group | null = null;
  for (const group of groups) {
    if (population >= group[0]) {
      found = group;
    }
  }
  return found;
}

/**
 * The formula salary in dollars of an officer for a county population and fiscal year: the group's
 * base salary plus the population above the group minimum times the group rate, multiplied by the
 * initial, cumulative annual and annual factors and rounded to the nearest dollar (s. 145.19(2)).
 * Exact arithmetic; no charter or school board rule is applied. Null for a negative or fractional
 * population.
 */
export function flFormulaSalary(
  officer: FlOfficer,
  population: number,
  fiscal: Pick<FlFiscalYear, 'annualFactor' | 'cumulativeAnnualFactor'>,
): number | null {
  if (!Number.isInteger(population) || population < 0) {
    return null;
  }
  const group = groupOf(SCHEDULES[officer].groups, population);
  if (group === null) {
    return null;
  }
  const [minimum, base, rateText] = group;
  const rate = fraction(rateText);
  const initial = fraction(INITIAL_FACTOR);
  const cumulative = fraction(fiscal.cumulativeAnnualFactor);
  const annual = fraction(fiscal.annualFactor);
  const numerator =
    (BigInt(base) * rate.d + BigInt(population - minimum) * rate.n) *
    initial.n *
    cumulative.n *
    annual.n;
  const denominator = rate.d * initial.d * cumulative.d * annual.d;
  // Rounded half up: every term is positive.
  return Number((2n * numerator + denominator) / (2n * denominator));
}

function officerOf(office: OfficeRef): FlOfficer | null {
  const officer = FL_OFFICER_BY_TYPE.get(office.officeTypeId) ?? null;
  if (officer === null) {
    return null;
  }
  if (officer === 'school_superintendent' || officer === 'school_board_member') {
    return office.jurisdictionKind === 'school_district' || office.jurisdictionKind === 'county'
      ? officer
      : null;
  }
  return office.jurisdictionKind === 'county' ? officer : null;
}

/** The schedule's section and the adjustment section, as the citation names them. */
function citation(schedule: Schedule, fiscal: FlFiscalYear, school: boolean): Citation {
  const valid = school ? fiscal.school : fiscal.county;
  return {
    citation: `Fla. Stat. § ${schedule.section}; § ${FL_ADJUSTMENT_SECTION}`,
    sourceUrl: schedule.sourceUrl,
    quote: schedule.quote,
    validFrom: valid.validFrom,
    validTo: valid.validTo,
  };
}

/**
 * The statutory yearly salary of a Florida county officer or elected school superintendent for the
 * fiscal year that begins in `year`, cited to the officer's section. Null when an input is missing:
 * an office type the chapter does not price, a county the fiscal year's population table lacks, a
 * fiscal year whose factors are not in this module, or a chapter 145 officer of a charter county
 * (s. 145.012). A school board member answers null: s. 1001.395(3) makes the salary the formula
 * amount or the district's beginning teacher salary, whichever is less, and the latter is not an
 * input (a maximum is not pay, D-317); `flFormulaSalary` gives the formula amount.
 */
export function flCountyPay(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): Computed<{ amountCents: number; period: 'year' }> | null {
  const { office, year } = input;
  if (office.state !== 'FL') {
    return null;
  }
  const officer = officerOf(office);
  if (officer === null || officer === 'school_board_member') {
    return null;
  }
  const fiscal = FL_FISCAL_YEARS.find((entry) => entry.startYear === year) ?? null;
  const county = office.countyGeoid === null ? null : fiscal?.counties.get(office.countyGeoid);
  if (fiscal === null || county === undefined || county === null) {
    return null;
  }
  if (
    county.charter &&
    (officer === 'county_commissioner' || FL_CHARTER_COUNTY_UNPRICED.has(officer))
  ) {
    return null;
  }
  const dollars = flFormulaSalary(officer, county.population, fiscal);
  if (dollars === null) {
    return null;
  }
  const schedule = SCHEDULES[officer];
  return {
    value: { amountCents: dollars * 100, period: 'year' },
    citation: citation(schedule, fiscal, officer === 'school_superintendent'),
  };
}
