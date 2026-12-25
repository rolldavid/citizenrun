// TEST-search: the questions, the fixture map of powers to office types and the starting synonym
// terms of the search fixtures. Fixture data, not production data.

export type SearchQuestion = {
  n: number;
  query: string;
  /** null: not asserted (no question word). */
  first: 'power' | 'name' | null;
  /** The expected top kept power; null for the name rows (49 to 53). */
  power: string | null;
  /** Office types that must be among the hits. */
  officeTypes: readonly string[];
  /** The row whose every office of the fixture county must come back. */
  everyOfficeOfFixtureCounty: boolean;
};

function power(n: number, query: string, expected: string, officeTypes: readonly string[]): SearchQuestion {
  return { n, query, first: 'power', power: expected, officeTypes, everyOfficeOfFixtureCounty: false };
}

function name(n: number, query: string, officeTypes: readonly string[]): SearchQuestion {
  return { n, query, first: 'name', power: null, officeTypes, everyOfficeOfFixtureCounty: false };
}

/** The questions of the search fixtures, in order. */
export const SEARCH_QUESTIONS: readonly SearchQuestion[] = [
  power(1, 'Who sets my electric rates?', 'utility-rates', [
    'utility-commission',
    'public-power-board',
    'coop-board',
  ]),
  power(2, 'Who decides my electric rates?', 'utility-rates', ['utility-commission']),
  power(3, 'who controls how much electricity costs', 'utility-rates', ['utility-commission']),
  power(4, 'why is my light bill so expensive', 'utility-rates', ['utility-commission']),
  {
    n: 5,
    query: 'electrc rates',
    first: null,
    power: 'utility-rates',
    officeTypes: ['utility-commission'],
    everyOfficeOfFixtureCounty: false,
  },
  power(6, 'who sets my electirc rates', 'utility-rates', ['utility-commission']),
  power(7, 'who decides my power bill', 'utility-rates', ['public-power-board', 'coop-board']),
  power(8, 'who approves a data center', 'zoning-land-use', ['city-council', 'county-commission']),
  power(9, 'who pays for grid upgrades for data centers', 'large-load-contracts', [
    'utility-commission',
    'public-power-board',
  ]),
  power(10, 'who decides what gets built in my neighborhood', 'zoning-land-use', ['city-council']),
  power(11, 'who can stop rent increases', 'rent-tenant-rules', ['city-council']),
  power(12, 'who handles evictions', 'housing-court', ['trial-judge']),
  power(13, 'who decides whether to prosecute', 'charging-decisions', ['district-attorney']),
  power(14, 'who can fire the police chief', 'police-jail-budget', ['city-council', 'mayor']),
  power(15, 'who controls the cops', 'police-jail-budget', ['city-council']),
  power(16, 'who runs the county jail', 'jail-and-patrol', ['sheriff']),
  power(17, 'who sets bail', 'bail-and-sentencing', ['trial-judge']),
  power(18, 'who gives tax breaks to corporations', 'tax-abatements', [
    'city-council',
    'county-commission',
  ]),
  power(19, 'who approves tax breaks that cut school funding', 'school-tax-abatements', [
    'school-board',
  ]),
  power(20, 'who decides my property value', 'property-assessment', ['county-assessor']),
  power(21, 'how do I appeal my property assessment', 'assessment-appeals', ['board-of-review']),
  power(22, 'who sets the property tax rate', 'property-tax-levy', [
    'county-commission',
    'school-board',
  ]),
  power(23, 'who can raise the minimum wage in my city', 'local-wage-labor-standards', [
    'city-council',
  ]),
  power(24, 'who enforces wage theft laws', 'labor-law-enforcement', ['labor-commissioner']),
  power(25, 'who negotiates pay for city workers', 'public-employee-bargaining', ['city-council']),
  power(26, 'who runs the public hospital', 'public-hospital-governance', [
    'hospital-district-board',
  ]),
  power(27, 'who approves health insurance rate hikes', 'insurance-rate-review', [
    'insurance-commissioner',
  ]),
  power(28, 'who can pass medicare for all in my state', 'state-health-law', [
    'state-house',
    'state-senate',
  ]),
  power(29, 'who votes on military aid', 'federal-legislation', ['us-house', 'us-senate']),
  power(30, 'who hires the school superintendent', 'school-governance', ['school-board']),
  power(31, 'who sets statewide school standards', 'state-education-policy', [
    'state-education-board',
  ]),
  power(32, 'who decides water rates for big users', 'water-supply-rates', [
    'water-district-board',
  ]),
  power(33, 'who sets bus fares', 'transit-service-fares', ['transit-board']),
  power(34, 'who funds bike lanes', 'local-transport-funding', ['city-council']),
  power(35, 'who runs elections in my county', 'election-administration', ['county-clerk']),
  power(36, 'who enforces campaign finance law in my state', 'election-rules-enforcement', [
    'secretary-of-state',
  ]),
  power(37, 'who sets campaign contribution limits in my city', 'local-campaign-finance', [
    'city-council',
  ]),
  power(38, "who chooses the party's candidates", 'party-nominations', [
    'party-precinct-committee',
    'party-committee',
  ]),
  power(39, 'who picks poll workers', 'poll-worker-appointments', [
    'party-committee',
    'county-clerk',
  ]),
  power(40, "who invests the state's money", 'public-fund-investment', ['state-treasurer']),
  power(41, 'who decides if pensions divest from weapons makers', 'pension-investment', [
    'pension-board',
  ]),
  power(42, 'who approves oil pipelines', 'oil-gas-permits', ['oil-gas-land-commission']),
  power(43, 'who leases public land for drilling', 'state-land-leasing', [
    'oil-gas-land-commission',
  ]),
  power(44, 'who adopts building energy codes', 'building-energy-codes', ['city-council']),
  power(45, 'who approves new power plants', 'utility-resource-plans', ['utility-commission']),
  power(46, 'who runs soil conservation programs', 'soil-water-conservation', [
    'soil-water-conservation-board',
  ]),
  power(47, "who can override my city's rent rules", 'state-legislation', [
    'state-house',
    'state-senate',
  ]),
  // D-926: row 48 answers power first.
  power(48, 'Fixture County Sheriff', 'jail-and-patrol', ['sheriff']),
  name(49, 'Fixture County Treasurer', ['county-treasurer']),
  name(50, 'Fixture City Council', ['city-council']),
  { ...name(51, 'Fixture County', []), everyOfficeOfFixtureCounty: true },
  name(52, 'Fixture Water District', ['water-district-board']),
  name(53, 'sherif fixture county', ['sheriff']),
];

type FixtureLink = { officeTypeId: string; relevance: 1 | 2 | 3 };

function links(...pairs: readonly [string, 1 | 2 | 3][]): readonly FixtureLink[] {
  return pairs.map(([officeTypeId, relevance]) => ({ officeTypeId, relevance }));
}

/** The fixture map: each power to the office types that hold it (3 decides, 2 shares, 1 indirect). */
export const SEARCH_FIXTURE_POWER_MAP: Readonly<Record<string, readonly FixtureLink[]>> = {
  'utility-rates': links(
    ['utility-commission', 3],
    ['public-power-board', 3],
    ['coop-board', 3],
    ['city-council', 2],
  ),
  'utility-resource-plans': links(
    ['utility-commission', 3],
    ['public-power-board', 2],
    ['coop-board', 2],
  ),
  'large-load-contracts': links(
    ['utility-commission', 3],
    ['public-power-board', 3],
    ['coop-board', 3],
  ),
  'zoning-land-use': links(['city-council', 3], ['county-commission', 3], ['mayor', 2]),
  'rent-tenant-rules': links(
    ['city-council', 3],
    ['mayor', 2],
    ['state-house', 1],
    ['state-senate', 1],
  ),
  'housing-court': links(['trial-judge', 3]),
  'building-energy-codes': links(['city-council', 3], ['county-commission', 3]),
  'tax-abatements': links(['city-council', 3], ['county-commission', 3], ['school-board', 2]),
  'school-tax-abatements': links(['school-board', 3]),
  'property-assessment': links(['county-assessor', 3]),
  'assessment-appeals': links(['board-of-review', 3]),
  'property-tax-levy': links(['county-commission', 3], ['city-council', 3], ['school-board', 3]),
  'local-wage-labor-standards': links(['city-council', 3], ['county-commission', 3]),
  'labor-law-enforcement': links(['labor-commissioner', 3], ['attorney-general', 2]),
  'public-employee-bargaining': links(
    ['city-council', 2],
    ['county-commission', 2],
    ['school-board', 2],
  ),
  'charging-decisions': links(['district-attorney', 3]),
  'jail-and-patrol': links(['sheriff', 3]),
  'police-jail-budget': links(['city-council', 3], ['county-commission', 3], ['mayor', 2]),
  'bail-and-sentencing': links(['trial-judge', 3]),
  'public-hospital-governance': links(['hospital-district-board', 3], ['county-commission', 2]),
  'public-health-programs': links(['county-commission', 3], ['city-council', 1]),
  'insurance-rate-review': links(['insurance-commissioner', 3]),
  'state-health-law': links(['state-house', 2], ['state-senate', 2]),
  'federal-legislation': links(['us-house', 2], ['us-senate', 2]),
  'school-governance': links(['school-board', 3]),
  'state-education-policy': links(['state-education-board', 3]),
  'water-supply-rates': links(['water-district-board', 3]),
  'soil-water-conservation': links(['soil-water-conservation-board', 3]),
  'transit-service-fares': links(['transit-board', 3]),
  'local-transport-funding': links(['city-council', 3], ['county-commission', 2]),
  'election-administration': links(['county-clerk', 3], ['secretary-of-state', 2]),
  'election-rules-enforcement': links(['secretary-of-state', 3]),
  'local-campaign-finance': links(['city-council', 3]),
  'party-nominations': links(['party-precinct-committee', 3], ['party-committee', 3]),
  'poll-worker-appointments': links(['party-committee', 2], ['county-clerk', 2]),
  'public-fund-investment': links(
    ['state-treasurer', 3],
    ['county-treasurer', 2],
    ['city-officer', 2],
  ),
  'pension-investment': links(['pension-board', 3], ['state-treasurer', 2]),
  'oil-gas-permits': links(['oil-gas-land-commission', 3]),
  'state-land-leasing': links(['oil-gas-land-commission', 3]),
  'state-legislation': links(['state-house', 2], ['state-senate', 2]),
  'public-power-governance': links(['public-power-board', 3], ['coop-board', 3]),
};

/** The 49 terms of the starting synonym list (L-search-synonyms). */
export const STARTING_SYNONYM_TERMS: readonly string[] = [
  'light',
  'power',
  'energy',
  'electricity',
  'cops',
  'cop',
  'da',
  'prosecutor',
  'landlord',
  'landlords',
  'eviction',
  'evictions',
  'taxes',
  'tax break',
  'tax breaks',
  'subsidies',
  'bus',
  'buses',
  'train',
  'subway',
  'teacher',
  'teachers',
  'water bill',
  'minimum wage',
  'ballot',
  'polling place',
  'hospitals',
  'insurance',
  'weapons',
  'war',
  'fracking',
  'pipeline',
  'data center',
  'datacenter',
  'bike lanes',
  'potholes',
  'marijuana',
  'weed',
  'cannabis',
  'guns',
  'gun control',
  'firearms',
  'abortion',
  'reproductive rights',
  'birth control',
  'ice',
  'border',
  'deportation',
  'immigrants',
];
