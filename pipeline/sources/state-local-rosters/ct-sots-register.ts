// Connecticut Secretary of the State Register and Manual, Section VII:
// Municipal officers (169 cities and towns across 14 alphabetical pages),
// borough officers, representative town meetings (7 towns), and regional
// school district boards (17 districts), cross-checked against Connecticut's
// official 2023 (election 83) and 2025 (election 97) municipal election ballots.
//
// Streams every HTML page and EMS JSON payload strictly in memory
// (`transientStream: true`) and immediately discards all home addresses (`AD`),
// phone numbers, street addresses, post office boxes, emails, and office hours
// at parse time. Seats certified November 4, 2025 one-seat town winners first
// so the older Register can never reinstate a 2023 winner who lost in 2025,
// admits Register board names only when the body and person stood on a 2023 or
// 2025 ballot, and tests each body dynamically for age against 2025 top vote-getters.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { ContestTally } from '../state-results/types.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['ct-sots-register'] as const;

export const CT_SOTS_BASE_URL = 'https://portal.ct.gov/sots/register-manual/section-vii/';
export const CT_EMS_BASE_URL = 'https://ctemspublic.tgstg.net/ng-app/data/election/';
export const CT_EMS_ELECTION_2025 = 97;
export const CT_EMS_ELECTION_2023 = 83;
export const CT_MUNICIPAL_2025_DATE = '2025-11-04';
export const CT_MUNICIPAL_2023_DATE = '2023-11-07';

/** Town clerk statutory term-end dates (C.G.S. §§ 9-187a, 9-189a). */
export const CT_REGISTER_TOWN_CLERK_TERM_END = '2028-01-02';
export const CT_REGISTER_UNION_CLERK_TERM_END = '2027-06-30';

export const CT_SOTS_TOWN_SLUGS = [
  'towns---a-b',
  'towns---c',
  'towns---d',
  'towns---e',
  'towns---f-g',
  'towns---h-i-j',
  'towns---k-l',
  'towns---m',
  'towns---n',
  'towns---o',
  'towns---p-r',
  'towns---s',
  'towns---t-u-v',
  'towns---w',
] as const;

export const CT_SOTS_START_URL = `${CT_SOTS_BASE_URL}${CT_SOTS_TOWN_SLUGS[0]}`;
export const CT_SOTS_REGIONAL_URL = `${CT_SOTS_BASE_URL}regional-councils-of-governments`;

export const CT_SOTS_REGISTER: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Connecticut Secretary of the State Register and Manual Section VII',
  publisher: 'Connecticut Secretary of the State',
  url: CT_SOTS_START_URL,
  hosts: ['portal.ct.gov', 'ctemspublic.tgstg.net'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.ct.gov/Policies/Disclaimer',
    sentence:
      'The State of Connecticut is dedicated to the practice of democracy and strongly believes in the free exchange of ideas.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'termYears',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Streams the 14 alphabetical Section VII town pages, regional school district page, and official 2023/2025 EMS election JSONs strictly in memory (`transientStream: true`), immediately dropping candidate home-address (`AD`) and contact columns, seating official Nov 4, 2025 one-seat winners first, and admitting Register board/RTM members only when body and person stood on a 2023 or 2025 ballot and pass per-body age checks.',
};

const MAX_HTML_BYTES = 4_000_000;
const MAX_EMS_JSON_BYTES = 20_000_000;

/** Connecticut's 19 consolidated cities whose Census units are cities. */
const CT_CONSOLIDATED_CITIES: ReadonlySet<string> = new Set([
  'Ansonia',
  'Bridgeport',
  'Bristol',
  'Danbury',
  'Derby',
  'Hartford',
  'Meriden',
  'Middletown',
  'Milford',
  'New Britain',
  'New Haven',
  'New London',
  'Norwalk',
  'Norwich',
  'Shelton',
  'Stamford',
  'Torrington',
  'Waterbury',
  'West Haven',
]);

/** All 169 Connecticut municipalities (towns and consolidated cities). */
export const CT_MUNICIPALITIES: readonly string[] = [
  'Andover',
  'Ansonia',
  'Ashford',
  'Avon',
  'Barkhamsted',
  'Beacon Falls',
  'Berlin',
  'Bethany',
  'Bethel',
  'Bethlehem',
  'Bloomfield',
  'Bolton',
  'Bozrah',
  'Branford',
  'Bridgeport',
  'Bridgewater',
  'Bristol',
  'Brookfield',
  'Brooklyn',
  'Burlington',
  'Canaan',
  'Canterbury',
  'Canton',
  'Chaplin',
  'Cheshire',
  'Chester',
  'Clinton',
  'Colchester',
  'Colebrook',
  'Columbia',
  'Cornwall',
  'Coventry',
  'Cromwell',
  'Danbury',
  'Darien',
  'Deep River',
  'Derby',
  'Durham',
  'East Granby',
  'East Haddam',
  'East Hampton',
  'East Hartford',
  'East Haven',
  'East Lyme',
  'East Windsor',
  'Eastford',
  'Easton',
  'Ellington',
  'Enfield',
  'Essex',
  'Fairfield',
  'Farmington',
  'Franklin',
  'Glastonbury',
  'Goshen',
  'Granby',
  'Greenwich',
  'Griswold',
  'Groton',
  'Guilford',
  'Haddam',
  'Hamden',
  'Hampton',
  'Hartford',
  'Hartland',
  'Harwinton',
  'Hebron',
  'Kent',
  'Killingly',
  'Killingworth',
  'Lebanon',
  'Ledyard',
  'Lisbon',
  'Litchfield',
  'Lyme',
  'Madison',
  'Manchester',
  'Mansfield',
  'Marlborough',
  'Meriden',
  'Middlebury',
  'Middlefield',
  'Middletown',
  'Milford',
  'Monroe',
  'Montville',
  'Morris',
  'Naugatuck',
  'New Britain',
  'New Canaan',
  'New Fairfield',
  'New Hartford',
  'New Haven',
  'New London',
  'New Milford',
  'Newington',
  'Newtown',
  'Norfolk',
  'North Branford',
  'North Canaan',
  'North Haven',
  'North Stonington',
  'Norwalk',
  'Norwich',
  'Old Lyme',
  'Old Saybrook',
  'Orange',
  'Oxford',
  'Plainfield',
  'Plainville',
  'Plymouth',
  'Pomfret',
  'Portland',
  'Preston',
  'Prospect',
  'Putnam',
  'Redding',
  'Ridgefield',
  'Rocky Hill',
  'Roxbury',
  'Salem',
  'Salisbury',
  'Scotland',
  'Seymour',
  'Sharon',
  'Shelton',
  'Sherman',
  'Simsbury',
  'Somers',
  'South Windsor',
  'Southbury',
  'Southington',
  'Sprague',
  'Stafford',
  'Stamford',
  'Sterling',
  'Stonington',
  'Stratford',
  'Suffield',
  'Thomaston',
  'Thompson',
  'Tolland',
  'Torrington',
  'Trumbull',
  'Union',
  'Vernon',
  'Voluntown',
  'Wallingford',
  'Warren',
  'Washington',
  'Waterbury',
  'Waterford',
  'Watertown',
  'West Hartford',
  'West Haven',
  'Westbrook',
  'Weston',
  'Westport',
  'Wethersfield',
  'Willington',
  'Wilton',
  'Winchester',
  'Windham',
  'Windsor',
  'Windsor Locks',
  'Wolcott',
  'Woodbridge',
  'Woodbury',
  'Woodstock',
];

const CT_MUNICIPALITIES_LOWER: ReadonlyMap<string, string> = new Map(
  CT_MUNICIPALITIES.map((name) => [name.toLowerCase(), name]),
);

/** Incorporated Connecticut boroughs listed in Section VII. */
const CT_BOROUGHS_LOWER: ReadonlyMap<string, string> = new Map(
  [
    'Bantam',
    'Danielson',
    'Fenwick',
    'Jewett City',
    'Litchfield',
    'Naugatuck',
    'Newtown',
    'Stonington',
    'Woodmont',
  ].map((name) => [name.toLowerCase(), name]),
);

const CT_COUNTIES_PATTERN =
  '(?:Fairfield|Hartford|Litchfield|Middlesex|New\\s+Haven|New\\s+London|Tolland|Windham)';

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const CT_TOWN_BOUNDARY_NAMES = [
  ...CT_MUNICIPALITIES,
  ...[...CT_BOROUGHS_LOWER.values()].map((b) => `Borough of ${b}`),
  'City of Groton',
]
  .sort((a, b) => b.length - a.length)
  .map((name) => escapeRegex(name).replace(/ /gu, '\\s+'))
  .join('|');

/** Matches a Connecticut municipality heading followed by its county header in flat page text. */
const CT_FLAT_TOWN_HEADING_RE = new RegExp(
  `(?:^|[.\\s])(${CT_TOWN_BOUNDARY_NAMES})\\.\\s*(?:\\([^)]*\\)\\s*)?(${CT_COUNTIES_PATTERN})\\s+County\\b`,
  'giu',
);

/** The seven Connecticut towns with an elected Representative Town Meeting (RTM). */
export const CT_RTM_TOWNS: ReadonlySet<string> = new Set([
  'branford',
  'darien',
  'fairfield',
  'greenwich',
  'groton',
  'waterford',
  'westport',
]);

/**
 * Legacy 10-town fallback hold list used only when no ballot cross-check index is supplied.
 * With a ballot index supplied, per-body age checking dynamically evaluates every body across
 * all 169 towns and cities (covering all 25 stale towns without over-holding fresh bodies).
 */
export const CT_HELD_STALE_TOWNS: ReadonlySet<string> = new Set([
  'haddam',
  'hamden',
  'lyme',
  'newtown',
  'north canaan',
  'south windsor',
  'stratford',
  'voluntown',
  'willington',
  'woodbridge',
]);

/**
 * Reference set of the 25 Connecticut municipalities whose Spring 2026 Register editions missed
 * more than half of 2025 top vote-getters or single-seat winners (superseded per body by dynamic
 * age checking when ballot data is loaded).
 */
export const CT_STALE_2025_TOWNS: ReadonlySet<string> = new Set([
  'griswold',
  'haddam',
  'hamden',
  'lyme',
  'mansfield',
  'middletown',
  'milford',
  'newtown',
  'north canaan',
  'north stonington',
  'norwalk',
  'old saybrook',
  'salem',
  'south windsor',
  'southbury',
  'stafford',
  'stonington',
  'stratford',
  'suffield',
  'thompson',
  'voluntown',
  'warren',
  'watertown',
  'wilton',
  'winchester',
  'windsor locks',
  'woodbridge',
]);

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|vacancies|none|unknown|unfilled|acting|interim|pending|tbd|open|resigned|deceased|former)\b/iu;

/**
 * Excludes appointed staff, department heads, regional school duplicates, non-elected justices of
 * the peace, and probate judges (handled by dedicated probate reader), while allowing elected
 * town clerks (`Clerk and Reg. of Vital Statistics`), elected boards (finance, education,
 * assessment appeals, planning/zoning, library trustees/directors, police/fire commissioners),
 * and the 7 Representative Town Meetings.
 */
export const APPOINTED_OR_SKIPPED_BODY_RE =
  /\b(?:regional\s+(?:board|bd\.?)\s+of\s+education|town\s+manager|city\s+manager|borough\s+manager|chief\s+of\s+police|police\s+chief|fire\s+chief|fire\s+marshal|town\s+attorney|city\s+attorney|borough\s+attorney|corporation\s+counsel|legal\s+counsel|tax\s+assessor|assessor|building\s+(?:official|inspector)|director\s+of|superintendent|town\s+engineer|city\s+engineer|town\s+planner|sanitarian|health\s+director|tree\s+warden|animal\s+control|dog\s+warden|civil\s+preparedness|emergency\s+management|librarian|library\s+director|recreation|social\s+services|human\s+services|purchasing|finance\s+director|comptroller|controller|inland\s+wetlands|conservation\s+commission|economic\s+development|historic\s+district|housing\s+authority|water\s+pollution|sewer\s+authority|parks?\s+(?:and|&)\s+recreation|justices?\s+of\s+the\s+peace|probate\s+judge|judge\s+of\s+probate|public\s+works|highway\s+superintendent|harbor\s+master|shellfish|ethics|charter\s+revision|youth\s+services|aging|veterans|pension|retirement|redevelopment|port\s+authority|transit|parking|golf|cemetery|cable|energy|sustainability|blight|fair\s+rent|human\s+rights|civil\s+service|personnel|zoning\s+enforcement|wetlands|flood)\b|^(?:registrar|reg\.?)\s+of\s+vital/iu;

/** Contests whose elected term starts in a future year (e.g. `Five Year Term Begins 2026`). */
const DEFERRED_TERM_START_RE =
  /\b(?:begins?|commenc(?:es|ing)|starts?)\s+(?:in\s+)?20(?:2[6-9]|3\d)\b/iu;

const ALTERNATE_CONTEST_RE = /\b(?:alternates?|alt\.?)\b/iu;

export type CtCanonicalBodyKey =
  | 'mayor'
  | 'first_selectman'
  | 'board_of_selectmen'
  | 'council'
  | 'representative_town_meeting'
  | 'board_of_burgesses'
  | 'warden'
  | 'board_of_education'
  | 'board_of_finance'
  | 'board_of_assessment_appeals'
  | 'planning_and_zoning'
  | 'zoning_board_of_appeals'
  | 'town_clerk'
  | 'treasurer'
  | 'tax_collector'
  | 'registrars_of_voters'
  | 'constables'
  | 'library_board'
  | 'police_commission'
  | 'fire_commission';

export const CT_ONE_SEAT_BODIES: ReadonlySet<CtCanonicalBodyKey> = new Set([
  'mayor',
  'first_selectman',
  'town_clerk',
  'treasurer',
  'tax_collector',
]);

type CtOfficeRule = {
  readonly pattern: RegExp;
  readonly bodyKey: CtCanonicalBodyKey;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
  readonly rtmOnly?: true;
};

const CT_ELECTED_OFFICE_RULES: readonly CtOfficeRule[] = [
  {
    pattern: /^Mayor$/iu,
    bodyKey: 'mayor',
    officeTitle: 'Mayor',
    bodyName: 'Office of the Mayor',
    maxSeats: 1,
  },
  {
    pattern: /^Warden$/iu,
    bodyKey: 'warden',
    officeTitle: 'Warden',
    bodyName: 'Board of Burgesses',
    maxSeats: 1,
  },
  {
    pattern: /^(?:First|1st)\s+Select(?:man|woman|person)$/iu,
    bodyKey: 'first_selectman',
    officeTitle: 'First Selectman',
    bodyName: 'Board of Selectmen',
    maxSeats: 1,
  },
  {
    pattern: /^(?:(?:Board|Bd\.?)\s+of\s+Selectmen(?:\s+1st)?|Selectmen|Select\s+Board)$/iu,
    bodyKey: 'board_of_selectmen',
    officeTitle: 'Selectman',
    bodyName: 'Board of Selectmen',
    maxSeats: 9,
  },
  {
    pattern:
      /^(?:Town\s+Council|City\s+Council(?:\s*:\s*Council\s+Members)?|City\/Town\s+Council|Common\s+Council|Council\s+Members|Court\s+of\s+Common\s+Council|(?:Board|Bd\.?)\s+of\s+Alder(?:men|women|men\/women|persons)|(?:Board|Bd\.?)\s+of\s+(?:Representatives|Reps\.?)|Legislative\s+Council|(?:Board|Bd\.?)\s+of\s+(?:Directors|Dirs\.?))$/iu,
    bodyKey: 'council',
    officeTitle: 'Council Member',
    bodyName: 'Town Council',
    maxSeats: 40,
  },
  {
    pattern: /^(?:Representative\s+Town\s+Meeting|RTM)$/iu,
    bodyKey: 'representative_town_meeting',
    officeTitle: 'Representative Town Meeting Member',
    bodyName: 'Representative Town Meeting',
    maxSeats: 250,
    rtmOnly: true,
  },
  {
    pattern: /^(?:(?:Board|Bd\.?)\s+of\s+Burgesses|Burgesses)$/iu,
    bodyKey: 'board_of_burgesses',
    officeTitle: 'Burgess',
    bodyName: 'Board of Burgesses',
    maxSeats: 12,
  },
  {
    pattern: /^(?:Board|Bd\.?)\s+of\s+Education$/iu,
    bodyKey: 'board_of_education',
    officeTitle: 'Board of Education Member',
    bodyName: 'Board of Education',
    maxSeats: 12,
  },
  {
    pattern: /^(?:Board|Bd\.?)\s+of\s+Finance$/iu,
    bodyKey: 'board_of_finance',
    officeTitle: 'Board of Finance Member',
    bodyName: 'Board of Finance',
    maxSeats: 12,
  },
  {
    pattern: /^(?:Board|Bd\.?)\s+of\s+Assessment\s+Appeals$/iu,
    bodyKey: 'board_of_assessment_appeals',
    officeTitle: 'Board of Assessment Appeals Member',
    bodyName: 'Board of Assessment Appeals',
    maxSeats: 7,
  },
  {
    pattern:
      /^(?:Planning\s+(?:and|&)\s+Zoning\s+(?:Commission|Comm\.?)|Zoning\s+(?:Commission|Comm\.?)|Planning\s+(?:Commission|Comm\.?))$/iu,
    bodyKey: 'planning_and_zoning',
    officeTitle: 'Planning and Zoning Commission Member',
    bodyName: 'Planning and Zoning Commission',
    maxSeats: 12,
  },
  {
    pattern: /^Zoning\s+(?:Board|Bd\.?)\s+of\s+Appeals$/iu,
    bodyKey: 'zoning_board_of_appeals',
    officeTitle: 'Zoning Board of Appeals Member',
    bodyName: 'Zoning Board of Appeals',
    maxSeats: 10,
  },
  {
    pattern:
      /^(?:(?:Town|City|Borough|City\/Town)\s+)?Clerk(?:\s+(?:and|&)\s+Reg(?:istrar)?\.?\s+of\s+Vital\s+Statistics)?$/iu,
    bodyKey: 'town_clerk',
    officeTitle: 'Town Clerk',
    bodyName: 'Office of the Clerk',
    maxSeats: 1,
  },
  {
    pattern: /^(?:(?:Town|City|Borough|City\/Town)\s+)?Treasurer$/iu,
    bodyKey: 'treasurer',
    officeTitle: 'Treasurer',
    bodyName: 'Office of the Treasurer',
    maxSeats: 1,
  },
  {
    pattern: /^(?:Tax\s+Collector|Collector\s+of\s+(?:Taxes|Revenue))$/iu,
    bodyKey: 'tax_collector',
    officeTitle: 'Tax Collector',
    bodyName: 'Office of the Tax Collector',
    maxSeats: 1,
  },
  {
    pattern: /^Registrars?\s+of\s+Voters$/iu,
    bodyKey: 'registrars_of_voters',
    officeTitle: 'Registrar of Voters',
    bodyName: 'Registrars of Voters',
    maxSeats: 4,
  },
  {
    pattern: /^Constables?$/iu,
    bodyKey: 'constables',
    officeTitle: 'Constable',
    bodyName: 'Constables',
    maxSeats: 14,
  },
  {
    pattern:
      /^(?:(?:Board|Bd\.?)\s+of\s+)?Library\s+(?:Trustees|Directors|Dirs\.?|Board(?:\s+of\s+(?:Directors|Trustees))?)$/iu,
    bodyKey: 'library_board',
    officeTitle: 'Library Trustee',
    bodyName: 'Library Board',
    maxSeats: 15,
  },
  {
    pattern: /^(?:(?:Board|Bd\.?)\s+of\s+)?Police\s+(?:Commission(?:ers?)?|Comrs?\.?)$/iu,
    bodyKey: 'police_commission',
    officeTitle: 'Police Commissioner',
    bodyName: 'Board of Police Commissioners',
    maxSeats: 9,
  },
  {
    pattern: /^(?:(?:Board|Bd\.?)\s+of\s+)?Fire\s+(?:Commission(?:ers?)?|Comrs?\.?)$/iu,
    bodyKey: 'fire_commission',
    officeTitle: 'Fire Commissioner',
    bodyName: 'Board of Fire Commissioners',
    maxSeats: 9,
  },
];

const PARTY_CODES: Readonly<Record<string, string>> = {
  D: 'Democratic',
  R: 'Republican',
  U: 'Unaffiliated',
  I: 'Independent',
  W: 'Working Families',
  G: 'Green',
  L: 'Libertarian',
};

const CARDINAL_DISTRICT_WORDS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
};

/** Well-known English first-name nickname equivalences for unambiguous ballot cross-checking. */
const NICKNAME_GROUPS: readonly (readonly string[])[] = [
  ['william', 'bill', 'billy', 'will', 'willy', 'liam'],
  ['robert', 'bob', 'bobby', 'rob', 'robbie', 'bert'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['john', 'jack', 'johnny', 'jon'],
  ['richard', 'dick', 'rick', 'ricky', 'rich', 'richie'],
  ['charles', 'chuck', 'charlie', 'chas'],
  ['edward', 'ed', 'eddie', 'ted', 'teddy', 'ned'],
  ['theodore', 'ted', 'teddy', 'theo'],
  ['elizabeth', 'liz', 'beth', 'betty', 'betsy', 'lizzy', 'eliza'],
  ['katherine', 'catherine', 'kate', 'kathy', 'katie', 'cathy', 'kathryn'],
  ['margaret', 'peggy', 'meg', 'maggie', 'marge', 'margie'],
  ['susan', 'sue', 'suzie', 'suzanne'],
  ['deborah', 'debra', 'deb', 'debbie', 'debby'],
  ['anthony', 'tony'],
  ['albert', 'al', 'bert'],
  ['alan', 'allan', 'allen', 'al'],
  ['lawrence', 'laurence', 'larry'],
  ['gerald', 'jerry', 'gerry'],
  ['thomas', 'tom', 'tommy'],
  ['christopher', 'chris'],
  ['michael', 'mike', 'mikey'],
  ['david', 'dave'],
  ['daniel', 'dan', 'danny'],
  ['matthew', 'matt'],
  ['stephen', 'steven', 'steve'],
  ['joseph', 'joe', 'joey'],
  ['patrick', 'pat', 'paddy'],
  ['patricia', 'pat', 'patty', 'trish', 'tricia'],
  ['gregory', 'greg'],
  ['jeffrey', 'geoffrey', 'jeff', 'geoff'],
  ['timothy', 'tim', 'timmy'],
  ['kenneth', 'ken', 'kenny'],
  ['nicholas', 'nick', 'nicky'],
  ['andrew', 'andy', 'drew'],
  ['samuel', 'sam', 'sammy'],
  ['benjamin', 'ben', 'benny'],
  ['alexander', 'alex'],
  ['alexandra', 'alex'],
  ['donald', 'don', 'donny'],
  ['ronald', 'ron', 'ronny'],
  ['raymond', 'ray'],
  ['philip', 'phillip', 'phil'],
  ['arthur', 'art', 'artie'],
  ['henry', 'hank', 'harry'],
  ['martin', 'marty'],
  ['walter', 'wally', 'walt'],
  ['sandra', 'sandy'],
  ['theresa', 'teresa', 'terry', 'teri'],
  ['terence', 'terrence', 'terry'],
  ['frederick', 'fred', 'freddy'],
  ['peter', 'pete'],
  ['raymond', 'ray'],
  ['douglas', 'doug'],
  ['jonathan', 'jon'],
  ['nathaniel', 'nate', 'nathan'],
  ['rebecca', 'becky', 'becca'],
  ['jennifer', 'jen', 'jenny'],
  ['stephanie', 'steph'],
  ['victoria', 'vicki', 'vicky'],
  ['judith', 'judy'],
  ['barbara', 'barb', 'barbie'],
  ['cynthia', 'cindy'],
  ['kimberly', 'kim'],
  ['pamela', 'pam'],
  ['virginia', 'ginny'],
];

const NICKNAME_EQUIV = new Map<string, ReadonlySet<string>>();
for (const group of NICKNAME_GROUPS) {
  for (const name of group) {
    const existing = NICKNAME_EQUIV.get(name);
    const merged = new Set(existing ?? []);
    for (const peer of group) merged.add(peer);
    NICKNAME_EQUIV.set(name, merged);
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeTownKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/^(?:town|city|borough)\s+of\s+/u, '')
    .replace(/\s+(?:town|city|borough)$/u, '')
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function titleCaseMunicipality(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
    .replace(/\bOf\b/gu, 'of')
    .replace(/\bAnd\b/gu, 'and');
}

function resolveUnit(rawHeading: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: string | null;
} | null {
  let cleaned = words(rawHeading).replace(/\.\s*$/u, '');
  if (cleaned === '') return null;

  let county: string | null = null;
  const countyMatch = /\.\s*([A-Za-z ]+?)\s+County\b/iu.exec(cleaned);
  if (countyMatch?.[1]) {
    county = titleCaseMunicipality(countyMatch[1]);
  }

  // Strip trailing metadata after county or parenthetical note.
  cleaned = cleaned.replace(/\.\s*[A-Za-z ]+\s+County.*$/iu, '').trim();
  cleaned = cleaned.replace(/\s*\([^)]*\)\s*$/u, '').trim();

  const boroughMatch = /^Borough\s+of\s+(.+)$/iu.exec(cleaned);
  if (boroughMatch?.[1]) {
    const canonical = CT_BOROUGHS_LOWER.get(words(boroughMatch[1]).toLowerCase());
    return canonical === undefined ? null : { name: canonical, kind: 'borough', county };
  }

  const cityOfMatch = /^City\s+of\s+(.+)$/iu.exec(cleaned);
  if (cityOfMatch?.[1]) {
    const rawCity = words(cityOfMatch[1]).toLowerCase();
    const canonical = CT_MUNICIPALITIES_LOWER.get(rawCity);
    if (canonical === undefined) return null;
    return { name: canonical, kind: 'city', county };
  }

  const canonical = CT_MUNICIPALITIES_LOWER.get(words(cleaned).toLowerCase());
  if (canonical === undefined) return null;
  if (canonical === 'Naugatuck') {
    return { name: 'Naugatuck', kind: 'borough', county };
  }
  if (CT_CONSOLIDATED_CITIES.has(canonical)) {
    return { name: canonical, kind: 'city', county };
  }
  return { name: canonical, kind: 'town', county };
}

/** Normalizes an RTM district heading (`District One`, `Dist. 1`, `1st Dist.`) to `District <n>`. */
export function normalizeCtRtmDistrict(raw: string): string | null {
  const cleaned = words(raw).replace(/[.:,;]+$/u, '');
  const numeric =
    /^(?:District|Dist\.?|Ward)\s*(?:No\.?\s*|#\s*)?0*(\d{1,2})\b/iu.exec(cleaned) ??
    /^0*(\d{1,2})(?:st|nd|rd|th)\s+(?:District|Dist\.?|Ward)\b/iu.exec(cleaned);
  if (numeric?.[1]) return `District ${String(Number(numeric[1]))}`;

  const wordAfter = /^(?:District|Dist\.?|Ward)\s+([A-Za-z]+)\b/iu.exec(cleaned);
  if (wordAfter?.[1]) {
    const mapped = CARDINAL_DISTRICT_WORDS[wordAfter[1].toLowerCase()];
    if (mapped !== undefined) return `District ${mapped}`;
  }
  const wordBefore = /^([A-Za-z]+)\s+(?:District|Dist\.?|Ward)\b/iu.exec(cleaned);
  if (wordBefore?.[1]) {
    const mapped = CARDINAL_DISTRICT_WORDS[wordBefore[1].toLowerCase()];
    if (mapped !== undefined) return `District ${mapped}`;
  }
  return null;
}

/**
 * Strips phone numbers, emails, street addresses, PO boxes, ZIP codes, and office hours
 * from raw Register text before name extraction.
 */
export function stripCtRegisterContact(raw: string): string {
  return words(
    raw
      .replace(
        /;\s*(?:Address|Office\s+Hours|Hours|Tel\.?|Telephone|FAX|Fax|Phone|Website|Web|E-?mail)\b[^;]*/giu,
        '',
      )
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(
        /\b(?:Tel\.?|FAX|Fax|Phone)\s*[:.,]?\s*\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/giu,
        ' ',
      )
      .replace(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/gu, ' ')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' ')
      .replace(
        /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:St|Ave|Rd|Dr|Ln|Blvd|Way|Pkwy|Hwy|Tpke|Rt|Route|Pl|Ct|Cir|Ter|Sq)\.?\b/giu,
        ' ',
      )
      .replace(/\b06\d{3}(?:-\d{4})?\b/gu, ' '),
  );
}

/**
 * Cuts a Register `OFFICERS` text into individual office blocks on `.--` (or `.—` / `.–`).
 *
 * Live Connecticut Register Section VII pages print `Office, Name, Name.--Next Office, Name, Name`
 * (not `Office.--Name`). Each `.--`-delimited segment is returned as `"Office, Name, Name"` with
 * trailing Alternates/Ex Officio/contact clauses removed while preserving abbreviations and
 * surnames such as `St. Pierre`, `Jr.`, and `Chm.`. Also remains compatible with legacy synthetic
 * `Office.--Name; Name. Next Office.--Name` input.
 */
export function splitCtOfficerBlocks(officersText: string): string[] {
  const normalized = officersText
    .replace(/\u2014|\u2013/gu, '--')
    .replace(/^(?:(?:CITY\s+AND\s+TOWN|TOWN|CITY|BOROUGH)\s+)?OFFICERS\.?\s*(?:--\s*)?/iu, '');

  const rawSegments = normalized
    .split(/\.--\s*/u)
    .map((s) => words(s))
    .filter(
      (s) => s !== '' && !/^(?:(?:CITY\s+AND\s+TOWN|TOWN|CITY|BOROUGH)\s+)?OFFICERS\.?$/iu.test(s),
    );

  if (rawSegments.length === 0) return [];

  // Detect legacy synthetic `Office.--Name; Name. Next Office.--Name` format where the first
  // segment has no comma/colon/party tag (it is a bare office title preceding `.--`).
  const firstSeg = rawSegments[0] ?? '';
  const isLegacyOfficeDashName =
    rawSegments.length >= 2 &&
    !firstSeg.includes(',') &&
    !firstSeg.includes(':') &&
    !/[[(]\s*[DRUIWGL]\s*[\])]/u.test(firstSeg);

  if (isLegacyOfficeDashName) {
    const blocks: string[] = [];
    for (let i = 0; i < rawSegments.length - 1; i += 1) {
      const left = rawSegments[i] ?? '';
      const right = rawSegments[i + 1] ?? '';

      const labelSegments = left.split(
        /(?<!\b(?:St|Jr|Sr|Dr|Mr|Mrs|Ms|Chm|Pres|Secy|Asst|Supt|Dep|Rev|Reg|Bd|Comm|Comrs|Dirs|Reps|Dist))\.\s+|;\s+/u,
      );
      const officeLabel = words(labelSegments[labelSegments.length - 1] ?? '').replace(
        /^[,;.\s-]+/u,
        '',
      );

      let memberSegment = right;
      if (i + 1 < rawSegments.length - 1) {
        const nextParts = right.split(
          /(?<!\b(?:St|Jr|Sr|Dr|Mr|Mrs|Ms|Chm|Pres|Secy|Asst|Supt|Dep|Rev|Reg|Bd|Comm|Comrs|Dirs|Reps|Dist))\.\s+/u,
        );
        if (nextParts.length > 1) {
          memberSegment = nextParts.slice(0, -1).join('. ');
        }
      }
      const cleanedMembers = trimBlockTail(memberSegment);
      if (officeLabel !== '' && cleanedMembers !== '') {
        blocks.push(`${officeLabel}, ${cleanedMembers}`);
      }
    }
    return blocks;
  }

  // Standard live CT Register format: each `.--`-separated piece is `Office, Name, Name`.
  const blocks: string[] = [];
  for (const seg of rawSegments) {
    const cleaned = trimBlockTail(seg);
    if (cleaned !== '') blocks.push(cleaned);
  }
  return blocks;
}

/** Drops `; Alternates`, `; Ex Officio`, and trailing contact metadata from one officer block. */
function trimBlockTail(segment: string): string {
  const cut = segment
    .replace(/(?:;|,)\s*Alternates?\b.*$/iu, '')
    .replace(/\bAlternates?\s*:.*$/iu, '')
    .replace(/(?:;|,)\s*Ex[\s-]+Officio\b.*$/iu, '')
    .replace(/\bEx[\s-]+Officio\s*:.*$/iu, '')
    .replace(
      /;\s*(?:Address|Office\s+Hours|Hours|Tel\.?|Telephone|FAX|Fax|Phone|Website|Web|E-?mail)\b.*$/iu,
      '',
    )
    .replace(/\.\s*$/u, '');
  return words(cut);
}

/** Splits one block (`Office, Name, Name` or `Office: Name, Name`) into `(officeLabel, rawMembers)`. */
function splitLabelAndMembers(block: string): {
  readonly label: string;
  readonly members: string;
} | null {
  const legacyIdx = block.indexOf('.--');
  if (legacyIdx >= 0) {
    const label = words(block.slice(0, legacyIdx));
    const members = words(block.slice(legacyIdx + 3));
    return label !== '' && members !== '' ? { label, members } : null;
  }
  const commaIdx = block.indexOf(',');
  const colonIdx = block.indexOf(':');
  let splitIdx = -1;
  if (commaIdx >= 0 && colonIdx >= 0) splitIdx = Math.min(commaIdx, colonIdx);
  else if (commaIdx >= 0) splitIdx = commaIdx;
  else if (colonIdx >= 0) splitIdx = colonIdx;
  if (splitIdx <= 0) return null;

  const label = words(block.slice(0, splitIdx)).replace(/\.$/u, '');
  const members = words(block.slice(splitIdx + 1));
  return label !== '' && members !== '' ? { label, members } : null;
}

type ParsedPerson = {
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly full: string;
  readonly role: string | null;
  readonly party: string | null;
  readonly seat: string | null;
};

const ROLE_SUFFIX_RE =
  /,?\s*\b((?:First|1st)\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Vice\s+Chm\.?|Co-?Chm\.?|Chm\.?|Chair(?:man|woman|person)?|Pres\.?|President|Vice\s+Pres\.?|Vice\s+Chair(?:man|woman|person)?|Secy\.?|Secretary|Deputy\s+Mayor|Moderator|Clerk|Treas\.?|Treasurer|Alt\.?|Alternate)\b\.?$/iu;

/**
 * Staff/administrative job titles printed behind a comma on CT Register board entries
 * (e.g. `Business Mgr.`, `Chief Operator`, `Head Librarian`, `Financial Dir.`, `Exec. Dir.`,
 * `Town Engineer`, `Supt.`). Neither the job title nor the staff person preceding it is an
 * elected board member.
 */
const CT_STAFF_TITLE_QUALIFIER =
  "(?:Acting|Admin(?:istrative)?|Assistant|Asst\\.?|Associate|Assoc\\.?|Board|Building|Business|Chief|Children'?s|City|Deputy|Dep\\.?|District|Division|Exec(?:utive)?|Facilities|Finance|Financial|Fire|General|Head|Health|Human\\s+Resources|Interim|Library|Managing|Municipal|Office|Operations?|Plant|Police|Program|Project|Public\\s+Works|Recording|Reference|Senior|Sewer|Staff|Technical|Town|Utilities?|Utility|Wastewater|Water|WPCA|Zoning)";
const CT_STAFF_TITLE_NOUN =
  '(?:Accountant|Admin(?:istrator)?|Advisor|Agent|Analyst|Attorney|Bookkeeper|Chief|Comptroller|Consultant|Controller|Coord(?:inator)?|Counsel|Dir(?:ector)?|Enforcement\\s+Officer|Engineer|Foreman|Inspector|Liaison|Librarian|Manager|Mgr\\.?|Marshal|Officer|Operator|Planner|Recording\\s+(?:Clerk|Secy\\.?|Secretary)|Specialist|Staff|Superintendent|Supt\\.?|Supervisor|Technician)';

const CT_STAFF_TITLE_ONLY_RE = new RegExp(
  `^(?:(?:${CT_STAFF_TITLE_QUALIFIER}\\s+){0,3}${CT_STAFF_TITLE_NOUN}(?:\\s+(?:of|to|for)\\s+[A-Za-z&.' -]+)?|(?:${CT_STAFF_TITLE_QUALIFIER}\\s+){1,2}(?:Secy\\.?|Secretary|Clerk))$`,
  'iu',
);

const CT_LEADING_STAFF_COLON_RE = new RegExp(
  `^(?:${CT_STAFF_TITLE_QUALIFIER}\\s+){0,3}${CT_STAFF_TITLE_NOUN}\\s*:`,
  'iu',
);

function isCtStaffTitleSegment(raw: string): boolean {
  const cleaned = words(
    raw
      .replace(/[[(]\s*[DRUIWGL]\s*[\])]/gu, ' ')
      .replace(/\([^)]*\)/gu, ' ')
      .replace(/\b20\d{2}\b/gu, ' '),
  )
    .replace(/^[,;.\s-]+|[,;.\s-]+$/gu, '')
    .trim();
  if (cleaned === '') return false;
  return CT_STAFF_TITLE_ONLY_RE.test(cleaned);
}

function normalizeRole(raw: string): string {
  const cleaned = words(raw).replace(/\.$/u, '');
  if (
    /^(?:1st(?:\s+Select(?:man|woman|person))?|First\s+Select(?:man|woman|person))$/iu.test(cleaned)
  ) {
    return 'First Selectman';
  }
  if (/^Chm$/iu.test(cleaned)) return 'Chair';
  if (/^Vice\s+Chm$/iu.test(cleaned)) return 'Vice Chair';
  if (/^Co-?Chm$/iu.test(cleaned)) return 'Co-Chair';
  if (/^Pres$/iu.test(cleaned)) return 'President';
  if (/^Vice\s+Pres$/iu.test(cleaned)) return 'Vice President';
  if (/^Secy$/iu.test(cleaned)) return 'Secretary';
  if (/^Treas$/iu.test(cleaned)) return 'Treasurer';
  return cleaned;
}

function parseSinglePersonSegment(seg: string, seat: string | null): ParsedPerson | null {
  let working = words(seg);
  let role: string | null = null;
  let party: string | null = null;

  // Skip explicit alternates and ex officio members.
  if (/\b(?:Alt\.?|Alternate|Ex[\s-]+Officio)\b/iu.test(working)) return null;

  // Strip petitioning / write-in markers without assigning a party.
  working = words(working.replace(/[[(]\s*(?:PC|WI|Petitioning|Write-?In)\s*[\])]/giu, ' '));

  // Extract party code in brackets or parens: `[D]`, `(R)`, `(U)`.
  const partyMatch = /[[(]\s*([DRUIWGL])\s*[\])]/u.exec(working);
  if (partyMatch?.[1]) {
    party = PARTY_CODES[partyMatch[1]] ?? null;
    working = words(working.replace(partyMatch[0], ' '));
  }

  // Extract leading role label if followed by a colon or comma (e.g. `First Selectman: Alice Smith`).
  const leadingRole =
    /^(1st|(?:First|1st)\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Deputy\s+Mayor|Mayor|Warden|Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Vice\s+President|President)\s*[:,]\s*(.+)$/iu.exec(
      working,
    );
  if (leadingRole?.[1] && leadingRole[2]) {
    role = normalizeRole(leadingRole[1]);
    working = words(leadingRole[2]);
  }

  // Extract trailing role label (e.g. `Alice Smith, Chm.`).
  const trailingRole = ROLE_SUFFIX_RE.exec(working);
  if (trailingRole?.[1]) {
    if (/\b(?:Alt\.?|Alternate)\b/iu.test(trailingRole[1])) return null;
    if (role === null) role = normalizeRole(trailingRole[1]);
    working = words(working.slice(0, trailingRole.index));
  }

  // Strip trailing date notes like `2027` or `(term ends 2027)`.
  working = words(working.replace(/\([^)]*\)/gu, ' ').replace(/\b20\d{2}\b/gu, ' '));
  working = working.replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (working === '' || VACANT_OR_PLACEHOLDER_RE.test(working) || isCtStaffTitleSegment(working)) {
    return null;
  }

  const holder = holderName(working);
  if (holder === null || hasUnsafeComma(working, holder)) return null;
  return { holder, full: holder.full, role, party, seat };
}

/**
 * Parses comma- or semicolon-separated official names with optional `[D]`/`(D)` party tags
 * and role abbreviations from one CT Register office entry.
 */
export function parseCtOfficerNames(
  rawMembers: string,
  seat: string | null = null,
): ParsedPerson[] {
  const sanitized = stripCtRegisterContact(rawMembers)
    .replace(/(?:;|,)\s*Alternates?\b.*$/iu, '')
    .replace(/\bAlternates?\s*:.*$/iu, '')
    .replace(/(?:;|,)\s*Ex[\s-]+Officio\b.*$/iu, '')
    .replace(/\bEx[\s-]+Officio\s*:.*$/iu, '')
    .replace(/\.\s*$/u, '');

  if (sanitized === '') return [];

  // Preserve leading role labels (`First Selectman, Jane Doe`, `1st, Jane Doe`, `Deputy Mayor, Bob Roe`) as
  // colon-delimited before comma splitting.
  const withRoleColons = sanitized.replace(
    /(^|[;,]\s*)\b(1st|(?:First|1st)\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Deputy\s+Mayor|Mayor|Warden|Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Vice\s+President|President)\s*,\s*/giu,
    '$1$2: ',
  );

  // Split first on semicolons, then on commas NOT followed by a generational suffix or elected board role,
  // tracking semicolon boundaries so a staff title after a comma drops both the title and the staff
  // person immediately preceding it within the same comma-delimited group.
  const commaSplitRe =
    /,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV|V|VI|Vice\s+Chm\.?|Co-?Chm\.?|Chm\.?|Chair(?:man|woman|person)?|Pres\.?|President|Vice\s+Pres\.?|Vice\s+Chair(?:man|woman|person)?|Secy\.?|Secretary|(?:First|1st)\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Deputy\s+Mayor|Clerk|Treas\.?|Treasurer|20\d{2})\b)/iu;

  const segments: string[] = [];
  for (const semiGroup of withRoleColons.split(/;\s*/u)) {
    const parts = semiGroup
      .split(commaSplitRe)
      .map((s) => words(s))
      .filter((s) => s !== '');
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] ?? '';
      if (CT_LEADING_STAFF_COLON_RE.test(part)) continue;
      if (isCtStaffTitleSegment(part)) {
        const prev = segments[segments.length - 1];
        if (i > 0 && prev !== undefined && !ROLE_SUFFIX_RE.test(prev) && !prev.includes(':')) {
          segments.pop();
        }
        continue;
      }
      segments.push(part);
    }
  }

  const out: ParsedPerson[] = [];
  for (const seg of segments) {
    const parsed = parseSinglePersonSegment(seg, seat);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

/**
 * Parses a Representative Town Meeting member block, preserving explicit district markers
 * (`District 1`, `Dist. 2`, `District One`, `1st Dist.`) when present and leaving `seat: null`
 * when the Register lists members without districts (e.g. Fairfield and Groton).
 */
export function parseCtRtmMembers(rawMembers: string): ParsedPerson[] {
  const sanitized = stripCtRegisterContact(rawMembers)
    .replace(/(?:;|,)\s*Ex[\s-]+Officio\b.*$/iu, '')
    .replace(/\bEx[\s-]+Officio\s*:.*$/iu, '')
    .replace(/\.\s*$/u, '');
  if (sanitized === '') return [];

  const districtMarkerRe =
    /(?:^|[;.]\s*|\b)((?:District|Dist\.?|Ward)\s*(?:(?:No\.?\s*|#\s*)?\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|\d{1,2}(?:st|nd|rd|th)\s+(?:District|Dist\.?|Ward)|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:District|Dist\.?|Ward))\s*[:,]?\s*/giu;

  const matches = [...sanitized.matchAll(districtMarkerRe)];
  if (matches.length === 0) {
    return parseCtOfficerNames(sanitized, null);
  }

  const out: ParsedPerson[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined) continue;
    const rawDistrict = match[1] ?? '';
    const seat = normalizeCtRtmDistrict(rawDistrict);
    const bodyStart = match.index + match[0].length;
    const bodyEnd = matches[i + 1]?.index ?? sanitized.length;
    const chunk = sanitized.slice(bodyStart, bodyEnd).replace(/^[;.,:\s]+|[;.,:\s]+$/gu, '');
    if (chunk === '') continue;
    out.push(...parseCtOfficerNames(chunk, seat));
  }
  return out;
}

function classifyCtBody(
  rawLabel: string,
  unitName: string,
  unitKind: DirectoryUnitKind,
): CtOfficeRule | null {
  const label = words(rawLabel).replace(/\.$/u, '');
  if (label === '' || APPOINTED_OR_SKIPPED_BODY_RE.test(label)) return null;
  const townKey = normalizeTownKey(unitName);
  for (const rule of CT_ELECTED_OFFICE_RULES) {
    if (!rule.pattern.test(label)) continue;
    if (rule.rtmOnly && !CT_RTM_TOWNS.has(townKey)) return null;
    if (rule.bodyKey === 'council') {
      const bodyName =
        unitKind === 'city' && /^City\s+Council$/iu.test(label) ? 'City Council' : label;
      return { ...rule, bodyName };
    }
    if (rule.bodyKey === 'town_clerk') {
      const officeTitle =
        unitKind === 'city'
          ? 'City Clerk'
          : unitKind === 'borough'
            ? 'Borough Clerk'
            : 'Town Clerk';
      return { ...rule, officeTitle };
    }
    if (rule.bodyKey === 'treasurer') {
      const officeTitle =
        unitKind === 'city'
          ? 'City Treasurer'
          : unitKind === 'borough'
            ? 'Borough Treasurer'
            : 'Town Treasurer';
      return { ...rule, officeTitle };
    }
    return rule;
  }
  return null;
}

/** Maps a raw ballot or Register office title to its shared canonical CT body key, or null. */
export function canonicalCtBodyKey(rawOffice: string): CtCanonicalBodyKey | null {
  const cleaned = words(rawOffice)
    .replace(/\.\s*$/u, '')
    .replace(
      /\s+(?:Full\s+Term|(?:Two|Three|Four|Five|Six)\s+Year\s+Term(?:\s+Begins?\s+20\d{2})?|Term\s+Begins?\s+20\d{2}|To\s+Fill\s+Vacancy.*|Unexpired\s+Term.*|For\s+(?:Two|Four|Six)\s+Years.*)$/iu,
      '',
    )
    .replace(
      /\s+(?:District|Dist\.?|Ward)\s*(?:(?:No\.?\s*|#\s*)?\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/iu,
      '',
    )
    .trim();

  if (cleaned === '' || ALTERNATE_CONTEST_RE.test(cleaned)) return null;
  if (APPOINTED_OR_SKIPPED_BODY_RE.test(cleaned)) return null;

  if (/^Mayor$/iu.test(cleaned)) return 'mayor';
  if (/^Warden$/iu.test(cleaned)) return 'warden';
  if (/^(?:First|1st)\s+Select(?:man|woman|person)$/iu.test(cleaned)) return 'first_selectman';
  if (
    /^(?:(?:Board|Bd\.?)\s+of\s+Selectmen|Select(?:m[ae]n|wom[ae]n|persons?)|Select\s+Board)$/iu.test(
      cleaned,
    )
  ) {
    return 'board_of_selectmen';
  }
  if (
    /^(?:Town\s+Council|City\s+Council|City\/Town\s+Council|Common\s+Council|Court\s+of\s+Common\s+Council|(?:Board|Bd\.?)\s+of\s+Alder(?:men|women|men\/women|persons)|Alder(?:man|woman|person)|(?:Board|Bd\.?)\s+of\s+(?:Representatives|Reps\.?)|Legislative\s+Council|(?:Board|Bd\.?)\s+of\s+(?:Directors|Dirs\.?))$/iu.test(
      cleaned,
    )
  ) {
    return 'council';
  }
  if (/^(?:Representative\s+Town\s+Meeting(?:\s+Member)?|RTM)$/iu.test(cleaned)) {
    return 'representative_town_meeting';
  }
  if (/^(?:(?:Board|Bd\.?)\s+of\s+Burgesses|Burgess(?:es)?)$/iu.test(cleaned)) {
    return 'board_of_burgesses';
  }
  if (/^(?:Board|Bd\.?)\s+of\s+Education$/iu.test(cleaned)) return 'board_of_education';
  if (/^(?:Board|Bd\.?)\s+of\s+Finance$/iu.test(cleaned)) return 'board_of_finance';
  if (/^(?:Board|Bd\.?)\s+of\s+Assessment\s+Appeals$/iu.test(cleaned)) {
    return 'board_of_assessment_appeals';
  }
  if (
    /^(?:Planning\s+(?:and|&)\s+Zoning\s+(?:Commission|Comm\.?)|Zoning\s+(?:Commission|Comm\.?)|Planning\s+(?:Commission|Comm\.?))$/iu.test(
      cleaned,
    )
  ) {
    return 'planning_and_zoning';
  }
  if (/^Zoning\s+(?:Board|Bd\.?)\s+of\s+Appeals$/iu.test(cleaned)) {
    return 'zoning_board_of_appeals';
  }
  if (
    /^(?:(?:Town|City|Borough|City\/Town)\s+)?Clerk(?:\s+(?:and|&)\s+Reg(?:istrar)?\.?\s+of\s+Vital\s+Statistics)?$/iu.test(
      cleaned,
    )
  ) {
    return 'town_clerk';
  }
  if (/^(?:(?:Town|City|Borough|City\/Town)\s+)?Treasurer$/iu.test(cleaned)) return 'treasurer';
  if (/^(?:Tax\s+Collector|Collector\s+of\s+(?:Taxes|Revenue))$/iu.test(cleaned)) {
    return 'tax_collector';
  }
  if (/^Registrars?\s+of\s+Voters$/iu.test(cleaned)) return 'registrars_of_voters';
  if (/^Constables?$/iu.test(cleaned)) return 'constables';
  if (
    /^(?:(?:Board|Bd\.?)\s+of\s+)?Library\s+(?:Trustees|Directors|Dirs\.?|Board)$/iu.test(cleaned)
  ) {
    return 'library_board';
  }
  if (/^(?:(?:Board|Bd\.?)\s+of\s+)?Police\s+(?:Commission(?:ers?)?|Comrs?\.?)$/iu.test(cleaned)) {
    return 'police_commission';
  }
  if (/^(?:(?:Board|Bd\.?)\s+of\s+)?Fire\s+(?:Commission(?:ers?)?|Comrs?\.?)$/iu.test(cleaned)) {
    return 'fire_commission';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Zero-PII CT EMS 2023/2025 ballot & official results parsing (ST-CT-02 & ST-CT-01)

/** Keys holding home addresses or personal contact data that MUST be dropped immediately on read. */
const CT_CANDIDATE_PII_KEY_RE =
  /^(?:ad|addr|address|home_?address|street_?address|mailing_?address|residence|residence_?address|street|city|state|zip|zip_?code|postal|phone|tel|telephone|fax|email|e_?mail|email_?address|dob|birth)$/iu;

export type SanitizedCtCandidate = {
  readonly id: string;
  readonly name: string;
  readonly party: string | null;
  readonly officeId: string | null;
  readonly townId: string | null;
  readonly district: string | null;
};

function readStringField(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return words(val);
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return null;
}

/**
 * Strips home-address (`AD`, `Address`, `HomeAddress`, `StreetAddress`, `Residence`, etc.) and
 * contact columns immediately from any CT EMS candidate record and rejects any candidate name
 * carrying personal contact data (`looksPersonal`).
 */
export function stripCtCandidatePii(
  raw: Readonly<Record<string, unknown>>,
  fallbackId?: string,
): SanitizedCtCandidate | null {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (CT_CANDIDATE_PII_KEY_RE.test(key)) continue;
    safe[key] = value;
  }

  const id = readStringField(safe, ['ID', 'id', 'CID', 'cid', 'candidateId']) ?? fallbackId ?? '';
  const name = readStringField(safe, ['NM', 'nm', 'N', 'name', 'Name', 'candidateName', 'CN']);
  if (id === '' || name === null || looksPersonal(name)) return null;

  const rawParty = readStringField(safe, ['P', 'p', 'PN', 'party', 'Party', 'partyName']);
  const party = normalizeCtBallotParty(rawParty);
  const officeId = readStringField(safe, ['OID', 'oid', 'O', 'officeId', 'OfficeId']);
  const townId = readStringField(safe, ['TID', 'tid', 'T', 'townId', 'TownId']);
  const district = readStringField(safe, ['D', 'd', 'DN', 'district', 'District']);

  return { id, name, party, officeId, townId, district };
}

function normalizeCtBallotParty(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = words(raw);
  if (cleaned === '' || /^(?:PC|WI|Petitioning|Write-?In|Unknown|None)$/iu.test(cleaned)) {
    return null;
  }
  const byCode = PARTY_CODES[cleaned.toUpperCase()];
  if (byCode !== undefined) return byCode;
  if (/^Dem/iu.test(cleaned)) return 'Democratic';
  if (/^Rep/iu.test(cleaned)) return 'Republican';
  if (/^Working\s+Families/iu.test(cleaned) || /^WF$/iu.test(cleaned)) return 'Working Families';
  if (/^Ind/iu.test(cleaned)) return 'Independent';
  if (/^Unaffiliated$/iu.test(cleaned)) return 'Unaffiliated';
  if (/^Green/iu.test(cleaned)) return 'Green';
  if (/^Libertarian/iu.test(cleaned)) return 'Libertarian';
  return cleaned;
}

export type CtBallotCandidate = {
  readonly name: string;
  readonly holder: HolderName;
  readonly exactKey: string;
  readonly votes: number;
  readonly partyLines: readonly string[];
  readonly district: string | null;
};

export type CtBallotContest = {
  readonly electionYear: 2023 | 2025;
  readonly electionDate: string;
  readonly town: string;
  readonly townKey: string;
  readonly officeName: string;
  readonly bodyKey: CtCanonicalBodyKey;
  readonly district: string | null;
  readonly isOfficial: boolean;
  readonly deferredTermStart: boolean;
  readonly sourceUrl: string;
  readonly candidates: readonly CtBallotCandidate[];
};

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function collectMapEntries(
  container: unknown,
): readonly (readonly [string, Readonly<Record<string, unknown>>])[] {
  if (Array.isArray(container)) {
    const out: [string, Readonly<Record<string, unknown>>][] = [];
    for (let i = 0; i < container.length; i += 1) {
      const rec = asRecord(container[i]);
      if (rec === null) continue;
      const id = readStringField(rec, ['ID', 'id', 'TID', 'OID', 'CID', 'PID']) ?? String(i);
      out.push([id, rec]);
    }
    return out;
  }
  const obj = asRecord(container);
  if (obj === null) return [];
  const out: [string, Readonly<Record<string, unknown>>][] = [];
  for (const [k, v] of Object.entries(obj)) {
    const rec = asRecord(v);
    if (rec !== null) out.push([k, rec]);
  }
  return out;
}

function extractVotesNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const stripped = value.replace(/,/gu, '').trim();
    if (/^\d+$/u.test(stripped)) return Number(stripped);
  }
  return 0;
}

/**
 * Parses one Connecticut EMS public election (`Lookupdata.json` + `Electiondata.json` /
 * `townVotes_Electiondata.json`), immediately stripping all candidate home-address (`AD`) columns,
 * summing fusion cross-endorsement votes per person across party lines, detecting `Official` town
 * status, and flagging deferred-start titles (`Five Year Term Begins 2026`).
 */
export function parseCtEmsElection(input: {
  readonly electionYear: 2023 | 2025;
  readonly electionDate: string;
  readonly lookupJson: unknown;
  readonly electionJson: unknown;
  readonly sourceUrl: string;
}): CtBallotContest[] {
  const lookup = asRecord(input.lookupJson);
  const election = asRecord(input.electionJson);
  if (lookup === null || election === null) return [];

  const townsById = new Map<string, string>();
  for (const [id, rec] of collectMapEntries(
    lookup['townData'] ?? lookup['towns'] ?? lookup['Towns'],
  )) {
    const name = readStringField(rec, ['NM', 'nm', 'N', 'TN', 'name', 'Name', 'townName']);
    if (name !== null && !looksPersonal(name)) townsById.set(id, titleCaseMunicipality(name));
  }

  const partiesById = new Map<string, string | null>();
  for (const [id, rec] of collectMapEntries(
    lookup['partyData'] ?? lookup['parties'] ?? lookup['Parties'],
  )) {
    const name = readStringField(rec, ['NM', 'nm', 'N', 'PN', 'name', 'Name', 'partyName', 'CD']);
    partiesById.set(id, normalizeCtBallotParty(name));
  }

  type OfficeMeta = { readonly name: string; readonly district: string | null };
  const officesById = new Map<string, OfficeMeta>();
  for (const [id, rec] of collectMapEntries(
    lookup['officeData'] ?? lookup['offices'] ?? lookup['Offices'],
  )) {
    const name = readStringField(rec, ['NM', 'nm', 'N', 'ON', 'name', 'Name', 'officeName']);
    if (name === null || looksPersonal(name)) continue;
    const rawDistrict = readStringField(rec, ['DN', 'D', 'district', 'District']);
    const district =
      rawDistrict !== null
        ? (normalizeCtRtmDistrict(rawDistrict) ?? words(rawDistrict))
        : normalizeCtRtmDistrict(name);
    officesById.set(id, { name, district });
  }

  // Immediately strip home-address (`AD`) and all PII columns from every candidate record.
  const candidatesById = new Map<string, SanitizedCtCandidate>();
  for (const [id, rec] of collectMapEntries(
    lookup['candidateData'] ?? lookup['candidates'] ?? lookup['Candidates'],
  )) {
    const sanitized = stripCtCandidatePii(rec, id);
    if (sanitized !== null) candidatesById.set(id, sanitized);
  }

  // Collect town reporting statuses (`Official` vs `Unofficial` / `Partial`).
  const townOfficialById = new Map<string, boolean>();
  const statusContainer =
    election['townStatus'] ??
    election['TownStatus'] ??
    election['reportingStatus'] ??
    lookup['townStatus'];
  if (asRecord(statusContainer) !== null) {
    for (const [townId, val] of Object.entries(statusContainer as Record<string, unknown>)) {
      if (typeof val === 'string') {
        townOfficialById.set(townId, /^official$/iu.test(val.trim()));
      } else {
        const rec = asRecord(val);
        const st = rec === null ? null : readStringField(rec, ['status', 'Status', 'S', 's']);
        if (st !== null) townOfficialById.set(townId, /^official$/iu.test(st));
      }
    }
  }

  type CandidateAccum = {
    name: string;
    holder: HolderName;
    exactKey: string;
    votes: number;
    partyLines: Set<string>;
    district: string | null;
  };
  type ContestAccum = {
    readonly town: string;
    readonly townKey: string;
    readonly officeName: string;
    readonly bodyKey: CtCanonicalBodyKey;
    readonly district: string | null;
    readonly isOfficial: boolean;
    readonly deferredTermStart: boolean;
    readonly byCandidate: Map<string, CandidateAccum>;
  };

  const contests = new Map<string, ContestAccum>();

  const recordVote = (params: {
    readonly townId: string;
    readonly townNameOverride?: string | null;
    readonly officeId: string;
    readonly officeNameOverride?: string | null;
    readonly districtOverride?: string | null;
    readonly candidateId: string;
    readonly candidateNameOverride?: string | null;
    readonly partyId?: string | null;
    readonly partyNameOverride?: string | null;
    readonly votes: number;
    readonly officialFlag?: boolean | null;
  }): void => {
    const town = params.townNameOverride
      ? titleCaseMunicipality(params.townNameOverride)
      : townsById.get(params.townId);
    const officeMeta = officesById.get(params.officeId);
    const officeName = params.officeNameOverride ?? officeMeta?.name ?? null;
    if (!town || !officeName) return;

    const bodyKey = canonicalCtBodyKey(officeName);
    if (bodyKey === null) return;

    const cand = candidatesById.get(params.candidateId);
    const rawName = params.candidateNameOverride ?? cand?.name ?? null;
    if (rawName === null || looksPersonal(rawName)) return;

    const parsedHolder = holderName(rawName);
    if (parsedHolder === null || hasUnsafeComma(rawName, parsedHolder)) return;
    const exactKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();

    const townKey = normalizeTownKey(town);
    const rawDistrict = params.districtOverride ?? officeMeta?.district ?? cand?.district ?? null;
    const district =
      rawDistrict === null ? null : (normalizeCtRtmDistrict(rawDistrict) ?? words(rawDistrict));
    const isOfficial = params.officialFlag ?? townOfficialById.get(params.townId) ?? true;
    const deferredTermStart = DEFERRED_TERM_START_RE.test(officeName);

    const contestKey = `${townKey}|${bodyKey}|${officeName.toLowerCase()}|${district ?? ''}`;
    let accum = contests.get(contestKey);
    if (accum === undefined) {
      accum = {
        town,
        townKey,
        officeName,
        bodyKey,
        district,
        isOfficial,
        deferredTermStart,
        byCandidate: new Map(),
      };
      contests.set(contestKey, accum);
    }

    let party: string | null = normalizeCtBallotParty(params.partyNameOverride ?? null);
    if (
      party === null &&
      params.partyId !== undefined &&
      params.partyId !== null &&
      params.partyId !== ''
    ) {
      party = partiesById.get(params.partyId) ?? null;
    }
    if (party === null && cand !== undefined) {
      party = cand.party;
    }

    // Sum fusion cross-endorsement votes under one candidate identity per contest.
    const existing = accum.byCandidate.get(exactKey);
    if (existing === undefined) {
      const partyLines = new Set<string>();
      if (party !== null) partyLines.add(party);
      accum.byCandidate.set(exactKey, {
        name: parsedHolder.full,
        holder: parsedHolder,
        exactKey,
        votes: params.votes,
        partyLines,
        district,
      });
    } else {
      existing.votes += params.votes;
      if (party !== null) existing.partyLines.add(party);
    }
  };

  // Shape A: `townVotes` / `towns` nested map (`townVotes[townId][officeId]` -> candidate rows)
  const nestedTowns = asRecord(election['townVotes'] ?? election['townData'] ?? election['towns']);
  if (nestedTowns !== null) {
    for (const [townId, townPayload] of Object.entries(nestedTowns)) {
      const townRec = asRecord(townPayload);
      if (townRec === null) continue;
      const townStatusStr = readStringField(townRec, ['status', 'Status', 'S', 'townStatus']);
      const townOfficial =
        townStatusStr !== null
          ? /^official$/iu.test(townStatusStr)
          : (townOfficialById.get(townId) ?? true);
      const townNameOverride = readStringField(townRec, ['NM', 'name', 'townName']);
      const officeContainer = asRecord(townRec['offices'] ?? townRec['contests'] ?? townRec);
      if (officeContainer === null) continue;

      for (const [officeId, officeVal] of Object.entries(officeContainer)) {
        if (
          officeId === 'status' ||
          officeId === 'Status' ||
          officeId === 'S' ||
          officeId === 'townStatus' ||
          officeId === 'NM' ||
          officeId === 'name' ||
          officeId === 'townName'
        ) {
          continue;
        }
        if (Array.isArray(officeVal)) {
          for (const entry of officeVal) {
            const row = asRecord(entry);
            if (row === null) continue;
            const cid = readStringField(row, ['CID', 'cid', 'ID', 'id', 'candidateId']) ?? '';
            const pid = readStringField(row, ['PID', 'pid', 'P', 'partyId']);
            const cname = readStringField(row, ['NM', 'name', 'candidateName']);
            const pname = readStringField(row, ['PN', 'party', 'partyName']);
            const votes = extractVotesNumber(row['V'] ?? row['v'] ?? row['votes'] ?? row['Votes']);
            recordVote({
              townId,
              townNameOverride,
              officeId,
              candidateId: cid,
              candidateNameOverride: cname,
              partyId: pid,
              partyNameOverride: pname,
              votes,
              officialFlag: townOfficial,
            });
          }
        } else {
          const officeRec = asRecord(officeVal);
          if (officeRec === null) continue;
          const officeNameOverride = readStringField(officeRec, ['NM', 'name', 'officeName']);
          const districtOverride = readStringField(officeRec, ['DN', 'district', 'District']);
          const candList = officeRec['candidates'] ?? officeRec['C'] ?? officeRec;
          if (Array.isArray(candList)) {
            for (const entry of candList) {
              const row = asRecord(entry);
              if (row === null) continue;
              const cid = readStringField(row, ['CID', 'cid', 'ID', 'id', 'candidateId']) ?? '';
              const pid = readStringField(row, ['PID', 'pid', 'P', 'partyId']);
              const cname = readStringField(row, ['NM', 'name', 'candidateName']);
              const pname = readStringField(row, ['PN', 'party', 'partyName']);
              const votes = extractVotesNumber(
                row['V'] ?? row['v'] ?? row['votes'] ?? row['Votes'],
              );
              recordVote({
                townId,
                townNameOverride,
                officeId,
                officeNameOverride,
                districtOverride,
                candidateId: cid,
                candidateNameOverride: cname,
                partyId: pid,
                partyNameOverride: pname,
                votes,
                officialFlag: townOfficial,
              });
            }
          } else {
            const candMap = asRecord(candList);
            if (candMap === null) continue;
            for (const [cid, cval] of Object.entries(candMap)) {
              if (
                cid === 'NM' ||
                cid === 'name' ||
                cid === 'officeName' ||
                cid === 'DN' ||
                cid === 'district' ||
                cid === 'District'
              ) {
                continue;
              }
              if (typeof cval === 'number' || typeof cval === 'string') {
                recordVote({
                  townId,
                  townNameOverride,
                  officeId,
                  officeNameOverride,
                  districtOverride,
                  candidateId: cid,
                  votes: extractVotesNumber(cval),
                  officialFlag: townOfficial,
                });
              } else {
                const crow = asRecord(cval);
                if (crow === null) continue;
                const pid = readStringField(crow, ['PID', 'pid', 'P', 'partyId']);
                const cname = readStringField(crow, ['NM', 'name', 'candidateName']);
                const pname = readStringField(crow, ['PN', 'party', 'partyName']);
                const votes = extractVotesNumber(
                  crow['V'] ?? crow['v'] ?? crow['votes'] ?? crow['Votes'],
                );
                recordVote({
                  townId,
                  townNameOverride,
                  officeId,
                  officeNameOverride,
                  districtOverride,
                  candidateId: cid,
                  candidateNameOverride: cname,
                  partyId: pid,
                  partyNameOverride: pname,
                  votes,
                  officialFlag: townOfficial,
                });
              }
            }
          }
        }
      }
    }
  }

  // Shape B: flat `results` / `rows` / `data` array of vote records.
  const flatRows = election['results'] ?? election['rows'] ?? election['data'];
  if (Array.isArray(flatRows)) {
    for (const item of flatRows) {
      const row = asRecord(item);
      if (row === null) continue;
      const townId = readStringField(row, ['TID', 'tid', 'T', 'townId']) ?? '';
      const officeId = readStringField(row, ['OID', 'oid', 'O', 'officeId']) ?? '';
      const candidateId = readStringField(row, ['CID', 'cid', 'C', 'candidateId']) ?? '';
      const statusStr = readStringField(row, ['status', 'Status', 'S', 'townStatus']);
      recordVote({
        townId,
        townNameOverride: readStringField(row, ['TN', 'town', 'townName']),
        officeId,
        officeNameOverride: readStringField(row, ['ON', 'office', 'officeName']),
        districtOverride: readStringField(row, ['DN', 'district', 'District']),
        candidateId,
        candidateNameOverride: readStringField(row, ['CN', 'candidateName', 'name']),
        partyId: readStringField(row, ['PID', 'pid', 'P', 'partyId']),
        partyNameOverride: readStringField(row, ['PN', 'party', 'partyName']),
        votes: extractVotesNumber(row['V'] ?? row['v'] ?? row['votes'] ?? row['Votes']),
        officialFlag: statusStr !== null ? /^official$/iu.test(statusStr) : null,
      });
    }
  }

  const out: CtBallotContest[] = [];
  for (const accum of contests.values()) {
    const candidates: CtBallotCandidate[] = [...accum.byCandidate.values()]
      .map((c) => ({
        name: c.name,
        holder: c.holder,
        exactKey: c.exactKey,
        votes: c.votes,
        partyLines: [...c.partyLines].sort(byteOrder),
        district: c.district,
      }))
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
    if (candidates.length === 0) continue;
    out.push({
      electionYear: input.electionYear,
      electionDate: input.electionDate,
      town: accum.town,
      townKey: accum.townKey,
      officeName: accum.officeName,
      bodyKey: accum.bodyKey,
      district: accum.district,
      isOfficial: accum.isOfficial,
      deferredTermStart: accum.deferredTermStart,
      sourceUrl: input.sourceUrl,
      candidates,
    });
  }
  return out.sort(
    (a, b) =>
      byteOrder(a.townKey, b.townKey) ||
      byteOrder(a.bodyKey, b.bodyKey) ||
      byteOrder(a.officeName, b.officeName),
  );
}

/** Converts `ct-sots-results` `ContestTally[]` rows into `CtBallotContest[]` for cross-checking. */
export function ctBallotContestsFromTallies(
  tallies: readonly ContestTally[],
  electionDate: string,
  sourceUrl: string,
): CtBallotContest[] {
  const year = Number(electionDate.slice(0, 4));
  if (year !== 2023 && year !== 2025) return [];
  const out: CtBallotContest[] = [];
  for (const tally of tallies) {
    if (!tally.jurisdictionText) continue;
    const bodyKey = canonicalCtBodyKey(tally.contestName);
    if (bodyKey === null) continue;

    const byKey = new Map<
      string,
      { holder: HolderName; exactKey: string; votes: number; partyLines: Set<string> }
    >();
    const district =
      tally.districtText && tally.districtText !== tally.jurisdictionText
        ? (normalizeCtRtmDistrict(tally.districtText) ?? words(tally.districtText))
        : normalizeCtRtmDistrict(tally.contestName);

    for (const cand of tally.candidates) {
      if (cand.writeIn || looksPersonal(cand.name)) continue;
      const parsed = holderName(cand.name);
      if (parsed === null || hasUnsafeComma(cand.name, parsed)) continue;
      const exactKey = nameKey(parsed.first, parsed.last) ?? parsed.full.toLowerCase();
      const party = normalizeCtBallotParty(cand.partyText);
      const existing = byKey.get(exactKey);
      if (existing === undefined) {
        const partyLines = new Set<string>();
        if (party !== null) partyLines.add(party);
        byKey.set(exactKey, { holder: parsed, exactKey, votes: cand.votes, partyLines });
      } else {
        existing.votes += cand.votes;
        if (party !== null) existing.partyLines.add(party);
      }
    }
    if (byKey.size === 0) continue;
    const town = titleCaseMunicipality(tally.jurisdictionText);
    const candidates: CtBallotCandidate[] = [...byKey.values()]
      .map((c) => ({
        name: c.holder.full,
        holder: c.holder,
        exactKey: c.exactKey,
        votes: c.votes,
        partyLines: [...c.partyLines].sort(byteOrder),
        district,
      }))
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
    out.push({
      electionYear: year,
      electionDate,
      town,
      townKey: normalizeTownKey(town),
      officeName: tally.contestName,
      bodyKey,
      district,
      isOfficial: true,
      deferredTermStart: DEFERRED_TERM_START_RE.test(tally.contestName),
      sourceUrl,
      candidates,
    });
  }
  return out;
}

export type CtOneSeatOfficialWinner = {
  readonly town: string;
  readonly townKey: string;
  readonly bodyKey: CtCanonicalBodyKey;
  readonly officeName: string;
  readonly winner: CtBallotCandidate;
  readonly electionDate: string;
  readonly sourceUrl: string;
  /** Candidates who won this seat in 2023 or lost in 2025 and must never be reinstated by Register. */
  readonly supersededKeys: ReadonlySet<string>;
};

export type CtBodyBallotRecord = {
  readonly town: string;
  readonly townKey: string;
  readonly bodyKey: CtCanonicalBodyKey;
  /** All candidates who stood for this body in 2023 or 2025. */
  readonly stoodCandidates: readonly CtBallotCandidate[];
  /**
   * Top vote-getter(s) of non-deferred Official 2025 contests on this body.
   * Each non-deferred 2025 contest's top vote-getter must appear in the Register for this body
   * to pass the per-body age test.
   */
  readonly top2025Leaders: readonly CtBallotCandidate[];
  /** Unique district by candidate exactKey for RTM contests (e.g. Fairfield & Groton). */
  readonly rtmDistrictByCandidate: ReadonlyMap<string, string>;
};

export type CtBallotIndex = {
  readonly bodies: ReadonlyMap<string, CtBodyBallotRecord>;
  readonly oneSeat2025Winners: ReadonlyMap<string, CtOneSeatOfficialWinner>;
  readonly has2025Data: boolean;
  readonly has2023Data: boolean;
};

function bodyIndexKey(townKey: string, bodyKey: CtCanonicalBodyKey): string {
  return `${townKey}|${bodyKey}`;
}

function firstNameMatches(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const normA = a.toLowerCase().replace(/[^a-z]/gu, '');
  const normB = b.toLowerCase().replace(/[^a-z]/gu, '');
  if (normA === '' || normB === '') return false;
  if (normA === normB) return true;
  if (
    normA.length >= 3 &&
    normB.length >= 3 &&
    (normA.startsWith(normB) || normB.startsWith(normA))
  ) {
    return true;
  }
  const peers = NICKNAME_EQUIV.get(normA);
  return peers !== undefined && peers.has(normB);
}

/**
 * Matches a Register person against ballot candidates for the same `(town, body)`:
 * exact `nameKey(first, last)` first, then unambiguous same-surname + unique first-name prefix
 * or well-known nickname match (handling short forms such as `Chris` <-> `Christopher`).
 */
export function matchBallotCandidate(
  holder: HolderName,
  candidates: readonly CtBallotCandidate[],
): CtBallotCandidate | null {
  const targetKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
  const exact = candidates.find((c) => c.exactKey === targetKey);
  if (exact !== undefined) return exact;

  const targetLast = (holder.last ?? '').toLowerCase().replace(/[^a-z]/gu, '');
  if (targetLast === '') return null;

  const fuzzy = candidates.filter((c) => {
    const candLast = (c.holder.last ?? '').toLowerCase().replace(/[^a-z]/gu, '');
    if (candLast !== targetLast) return false;
    if (holder.suffix !== null && c.holder.suffix !== null && holder.suffix !== c.holder.suffix) {
      return false;
    }
    return firstNameMatches(holder.first, c.holder.first);
  });
  return fuzzy.length === 1 ? (fuzzy[0] ?? null) : null;
}

/** Builds the normalized 2023/2025 ballot cross-check, per-body age check, and one-seat winner index. */
export function buildCtBallotIndex(contests: readonly CtBallotContest[]): CtBallotIndex {
  type MutableBody = {
    readonly town: string;
    readonly townKey: string;
    readonly bodyKey: CtCanonicalBodyKey;
    readonly stoodByKey: Map<string, CtBallotCandidate>;
    readonly top2025ByKey: Map<string, CtBallotCandidate>;
    readonly rtmDistricts2025: Map<string, Set<string>>;
    readonly rtmDistricts2023: Map<string, Set<string>>;
  };

  const bodies = new Map<string, MutableBody>();
  const ensureBody = (town: string, townKey: string, bodyKey: CtCanonicalBodyKey): MutableBody => {
    const key = bodyIndexKey(townKey, bodyKey);
    let entry = bodies.get(key);
    if (entry === undefined) {
      entry = {
        town,
        townKey,
        bodyKey,
        stoodByKey: new Map(),
        top2025ByKey: new Map(),
        rtmDistricts2025: new Map(),
        rtmDistricts2023: new Map(),
      };
      bodies.set(key, entry);
    }
    return entry;
  };

  const oneSeat2025Raw = new Map<
    string,
    {
      readonly contest: CtBallotContest;
      readonly winner: CtBallotCandidate;
      readonly losers: Set<string>;
    }
  >();
  const oneSeat2023WinnerKeys = new Map<string, Set<string>>();

  let has2025Data = false;
  let has2023Data = false;

  for (const contest of contests) {
    if (contest.electionYear === 2025) has2025Data = true;
    if (contest.electionYear === 2023) has2023Data = true;

    const record = ensureBody(contest.town, contest.townKey, contest.bodyKey);
    for (const cand of contest.candidates) {
      const existing = record.stoodByKey.get(cand.exactKey);
      if (existing === undefined || contest.electionYear === 2025) {
        record.stoodByKey.set(cand.exactKey, cand);
      }
      if (contest.bodyKey === 'representative_town_meeting' && cand.district !== null) {
        const distMap =
          contest.electionYear === 2025 ? record.rtmDistricts2025 : record.rtmDistricts2023;
        let set = distMap.get(cand.exactKey);
        if (set === undefined) {
          set = new Set();
          distMap.set(cand.exactKey, set);
        }
        set.add(cand.district);
      }
    }

    // Under C.G.S. § 9-188, a candidate for First Selectman can sit on the Board of Selectmen.
    if (contest.bodyKey === 'first_selectman') {
      const selRecord = ensureBody(contest.town, contest.townKey, 'board_of_selectmen');
      for (const cand of contest.candidates) {
        if (!selRecord.stoodByKey.has(cand.exactKey) || contest.electionYear === 2025) {
          selRecord.stoodByKey.set(cand.exactKey, cand);
        }
      }
    }

    // Per-body age check anchor: top vote-getter of each non-deferred Official 2025 contest.
    const sorted = [...contest.candidates].sort(
      (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
    );
    const top = sorted[0];
    const second = sorted[1];
    const hasUniqueWinner =
      top !== undefined && top.votes > 0 && (second === undefined || top.votes > second.votes);

    if (
      contest.electionYear === 2025 &&
      contest.isOfficial &&
      !contest.deferredTermStart &&
      hasUniqueWinner
    ) {
      record.top2025ByKey.set(top.exactKey, top);
    }

    // Track single-seat official winners (2025) and prior winners (2023) for ST-CT-02.
    if (CT_ONE_SEAT_BODIES.has(contest.bodyKey) && contest.isOfficial && hasUniqueWinner) {
      const oneSeatKey = bodyIndexKey(contest.townKey, contest.bodyKey);
      if (contest.electionYear === 2025 && !contest.deferredTermStart) {
        const losers = new Set<string>();
        for (const cand of sorted.slice(1)) losers.add(cand.exactKey);
        oneSeat2025Raw.set(oneSeatKey, { contest, winner: top, losers });
      } else if (contest.electionYear === 2023) {
        let winners23 = oneSeat2023WinnerKeys.get(oneSeatKey);
        if (winners23 === undefined) {
          winners23 = new Set();
          oneSeat2023WinnerKeys.set(oneSeatKey, winners23);
        }
        winners23.add(top.exactKey);
      }
    }
  }

  const frozenBodies = new Map<string, CtBodyBallotRecord>();
  for (const [key, entry] of bodies) {
    const rtmDistrictByCandidate = new Map<string, string>();
    for (const [candKey, districts] of entry.rtmDistricts2025) {
      if (districts.size === 1) {
        const [only] = districts;
        if (only !== undefined) rtmDistrictByCandidate.set(candKey, only);
      }
    }
    for (const [candKey, districts] of entry.rtmDistricts2023) {
      if (!rtmDistrictByCandidate.has(candKey) && districts.size === 1) {
        const [only] = districts;
        if (only !== undefined) rtmDistrictByCandidate.set(candKey, only);
      }
    }
    frozenBodies.set(key, {
      town: entry.town,
      townKey: entry.townKey,
      bodyKey: entry.bodyKey,
      stoodCandidates: [...entry.stoodByKey.values()],
      top2025Leaders: [...entry.top2025ByKey.values()],
      rtmDistrictByCandidate,
    });
  }

  const oneSeat2025Winners = new Map<string, CtOneSeatOfficialWinner>();
  for (const [key, entry] of oneSeat2025Raw) {
    const supersededKeys = new Set<string>(entry.losers);
    for (const priorKey of oneSeat2023WinnerKeys.get(key) ?? []) {
      if (priorKey !== entry.winner.exactKey) supersededKeys.add(priorKey);
    }
    oneSeat2025Winners.set(key, {
      town: entry.contest.town,
      townKey: entry.contest.townKey,
      bodyKey: entry.contest.bodyKey,
      officeName: entry.contest.officeName,
      winner: entry.winner,
      electionDate: entry.contest.electionDate,
      sourceUrl: entry.contest.sourceUrl,
      supersededKeys,
    });
  }

  return { bodies: frozenBodies, oneSeat2025Winners, has2025Data, has2023Data };
}

function unitForTownName(town: string): {
  readonly state: string;
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: null;
} {
  const titled = titleCaseMunicipality(town);
  if (titled.toLowerCase() === 'naugatuck') {
    return { state: 'CT', name: 'Naugatuck', kind: 'borough', county: null };
  }
  if (CT_CONSOLIDATED_CITIES.has(titled)) {
    return { state: 'CT', name: titled, kind: 'city', county: null };
  }
  return { state: 'CT', name: titled, kind: 'town', county: null };
}

function oneSeatTitlesFor(
  bodyKey: CtCanonicalBodyKey,
  unitKind: DirectoryUnitKind,
): { readonly officeTitle: string; readonly bodyName: string } | null {
  if (bodyKey === 'mayor') return { officeTitle: 'Mayor', bodyName: 'Office of the Mayor' };
  if (bodyKey === 'first_selectman') {
    return { officeTitle: 'First Selectman', bodyName: 'Board of Selectmen' };
  }
  if (bodyKey === 'town_clerk') {
    return {
      officeTitle:
        unitKind === 'city'
          ? 'City Clerk'
          : unitKind === 'borough'
            ? 'Borough Clerk'
            : 'Town Clerk',
      bodyName: 'Office of the Clerk',
    };
  }
  if (bodyKey === 'treasurer') {
    return {
      officeTitle:
        unitKind === 'city'
          ? 'City Treasurer'
          : unitKind === 'borough'
            ? 'Borough Treasurer'
            : 'Town Treasurer',
      bodyName: 'Office of the Treasurer',
    };
  }
  if (bodyKey === 'tax_collector') {
    return { officeTitle: 'Tax Collector', bodyName: 'Office of the Tax Collector' };
  }
  return null;
}

/**
 * Extracts authoritative DirectoryRows for all Official November 4, 2025 one-seat CT town/city
 * offices (`ST-CT-02`). Town Clerks receive statutory term end `2028-01-02` (Union `2027-06-30`)
 * under C.G.S. §§ 9-187a and 9-189a.
 */
export function extractCtOneSeatOfficialWinners(
  ballotIndex: CtBallotIndex,
  opts: { readonly readOn: string },
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const entries = [...ballotIndex.oneSeat2025Winners.values()].sort(
    (a, b) => byteOrder(a.townKey, b.townKey) || byteOrder(a.bodyKey, b.bodyKey),
  );
  for (const entry of entries) {
    const unit = unitForTownName(entry.town);
    const titles = oneSeatTitlesFor(entry.bodyKey, unit.kind);
    if (titles === null) continue;
    const termEnd =
      entry.bodyKey === 'town_clerk'
        ? entry.townKey === 'union'
          ? CT_REGISTER_UNION_CLERK_TERM_END
          : CT_REGISTER_TOWN_CLERK_TERM_END
        : null;
    const party =
      entry.winner.partyLines.length === 1 ? (entry.winner.partyLines[0] ?? null) : null;
    rows.push(
      directoryRow({
        directory: CT_SOTS_REGISTER.key,
        unit,
        officeTitle: titles.officeTitle,
        bodyName: titles.bodyName,
        holder: entry.winner.holder,
        role: entry.bodyKey === 'first_selectman' ? 'First Selectman' : null,
        party,
        termEnd,
        selection: 'elected',
        sourceUrl: entry.sourceUrl,
        quote: `${unit.name} | ${titles.officeTitle} | ${entry.winner.holder.full} (Official ${entry.electionDate})`,
        readOn: opts.readOn,
        asOf: entry.electionDate,
      }),
    );
  }
  return rows;
}

export type ParseCtPageOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionAsOf?: string | null | undefined;
  readonly heldStaleTowns?: ReadonlySet<string> | undefined;
  /**
   * When supplied, enforces `ST-CT-01` (body and person stood on a 2023 or 2025 official ballot,
   * plus per-body age checking against 2025 top vote-getters) and `ST-CT-02` (never let an older
   * Register reinstate a 2023 winner or contradict an official Nov 4, 2025 one-seat winner).
   */
  readonly ballotIndex?: CtBallotIndex | undefined;
};

export type ParsedCtPage = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses one Connecticut Secretary of the State Section VII alphabetical town page,
 * handling standard headings, Winchester's alternate heading markup, separate
 * borough/City of Groton entries, and the seven Representative Town Meetings.
 */
export function parseCtRegisterTownPage(html: string, opts: ParseCtPageOptions): ParsedCtPage {
  const $ = load(html);
  const heldStale = opts.heldStaleTowns ?? CT_HELD_STALE_TOWNS;
  const ballotIndex = opts.ballotIndex;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  // Extract edition year/date if present on the page (e.g. `Spring 2026` or `2026 Edition`).
  const pageText = words($('body').text());
  let asOf: string | null = opts.editionAsOf ?? null;
  if (asOf === null) {
    const yearMatch = /\b(?:Spring|Edition|Register\s+and\s+Manual)\s+(20\d{2})\b/iu.exec(pageText);
    if (yearMatch?.[1]) asOf = `${yearMatch[1]}-04-01`;
  }

  // Collect ordered heading + text blocks from the main content area.
  const root = $('main, #content, .content, article').first();
  const container = root.length > 0 ? root : $('body');

  type Section = { readonly heading: string; readonly paragraphs: string[] };
  const sections: Section[] = [];
  let current: Section | null = null;

  container.find('h2, h3, h4, p, div').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    // Skip wrapper divs that contain child headings or paragraphs.
    if (tag === 'div' && $(el).find('h2, h3, h4, p').length > 0) return;
    const text = words($(el).text());
    if (text === '') return;

    const isHeadingTag = tag === 'h2' || tag === 'h3' || tag === 'h4';
    const strongRaw = words(
      $(el)
        .find('strong, b')
        .filter((_i, s2) => words($(s2).text()) !== '')
        .first()
        .text(),
    );
    const strongFirst =
      strongRaw !== '' && text.startsWith(strongRaw)
        ? strongRaw
        : words($(el).children('strong, b').first().text());
    const inlineTownMatch =
      !isHeadingTag && strongFirst === ''
        ? /^([A-Z][A-Z .'-]{2,40}|Borough\s+of\s+[A-Za-z .'-]+|City\s+of\s+Groton)\.\s*(?=(?:\([^)]*\)\s*)?[A-Z][A-Za-z ]+\s+County\b)/u.exec(
            text,
          )
        : null;
    const inlineHeading = inlineTownMatch?.[1] ?? '';
    const looksLikeTownHeading =
      isHeadingTag ||
      (/^(?:[A-Z][A-Z .'-]{2,40}|Borough\s+of\s+[A-Za-z .'-]+|City\s+of\s+Groton)\.?$/u.test(
        strongFirst,
      ) &&
        (/\bCounty\b/iu.test(text) || strongFirst === text)) ||
      inlineHeading !== '';

    if (looksLikeTownHeading) {
      const headingText = isHeadingTag ? text : strongFirst !== '' ? strongFirst : inlineHeading;
      if (
        !/^(?:OFFICERS|TOWN\s+OFFICERS|CITY\s+OFFICERS|BOROUGH\s+OFFICERS|Section\s+VII|Municipalities|Towns\s+[A-Z])/iu.test(
          headingText,
        ) &&
        resolveUnit(headingText) !== null
      ) {
        current = { heading: headingText, paragraphs: [] };
        sections.push(current);
        if (!isHeadingTag && text.length > headingText.length) {
          current.paragraphs.push(
            text
              .slice(headingText.length)
              .replace(/^\.\s*/u, '')
              .trim(),
          );
        }
        return;
      }
    }

    if (current !== null) {
      current.paragraphs.push(text);
    }
  });

  // Fallback for loose-text towns (e.g. Darien, Eastford, Killingworth, Preston, Winchester)
  // and `<br>`-preceded headings (e.g. Plymouth) that do not start a DOM block element.
  const domUnitKeys = new Set<string>();
  for (const section of sections) {
    const unit = resolveUnit(section.heading);
    if (unit !== null) domUnitKeys.add(`${unit.kind}|${unit.name.toLowerCase()}`);
  }
  const flatText = words(container.text());
  const flatMatches = [...flatText.matchAll(CT_FLAT_TOWN_HEADING_RE)];
  for (let i = 0; i < flatMatches.length; i += 1) {
    const match = flatMatches[i];
    const headingName = match?.[1];
    const countyName = match?.[2];
    if (match === undefined || headingName === undefined || countyName === undefined) continue;
    const heading = `${headingName}. ${countyName} County.`;
    const unit = resolveUnit(heading);
    if (unit === null) continue;
    const unitKey = `${unit.kind}|${unit.name.toLowerCase()}`;
    if (domUnitKeys.has(unitKey)) continue;
    const start = match.index + match[0].length;
    const end = flatMatches[i + 1]?.index ?? flatText.length;
    const body = flatText.slice(start, end).trim();
    if (body === '') continue;
    domUnitKeys.add(unitKey);
    sections.push({ heading, paragraphs: [body] });
  }

  for (const section of sections) {
    const unit = resolveUnit(section.heading);
    if (unit === null) continue;
    const townKey = normalizeTownKey(unit.name);

    // Without a ballot index, fall back to the legacy held-town list.
    if (ballotIndex === undefined && unit.kind === 'town' && heldStale.has(townKey)) {
      unread.push(`CT Register ${unit.name}: held stale town edition pending post-election update`);
      continue;
    }

    let combined = section.paragraphs.join(' ');
    // Trim any subsequent town entry that followed a `<br>` inside the same DOM container.
    const nextTownMatch = new RegExp(
      `\\b(?:${CT_TOWN_BOUNDARY_NAMES})\\.\\s*(?:\\([^)]*\\)\\s*)?${CT_COUNTIES_PATTERN}\\s+County\\b`,
      'iu',
    ).exec(combined);
    if (nextTownMatch !== null && nextTownMatch.index > 0) {
      combined = combined.slice(0, nextTownMatch.index);
    }
    const officersIdx = combined.search(
      /\b(?:TOWN|CITY|BOROUGH)?\s*OFFICERS\.?(?:\s*(?:--|—|–)|(?=\s+[A-Z]))/iu,
    );
    if (officersIdx < 0) continue;

    let officersBody = combined.slice(officersIdx);
    officersBody = officersBody.replace(
      /^(?:TOWN|CITY|BOROUGH)?\s*OFFICERS\.?\s*(?:(?:--|—|–)\s*)?/iu,
      '',
    );

    // Stop before any trailing non-officer narrative sections (keep boards listed after
    // Representative Town Meeting so towns with RTMs do not lose subsequent elected boards).
    const stopIdx = officersBody.search(
      /\b(?:JUSTICES\s+OF\s+THE\s+PEACE|STATE\s+SENATORS|STATE\s+REPRESENTATIVES)\b/iu,
    );
    if (stopIdx >= 0) {
      officersBody = officersBody.slice(0, stopIdx);
    }

    const blocks = splitCtOfficerBlocks(officersBody);
    for (const block of blocks) {
      const split = splitLabelAndMembers(block);
      if (split === null) continue;

      const rule = classifyCtBody(split.label, unit.name, unit.kind);
      if (rule === null) continue;

      const people =
        rule.bodyKey === 'representative_town_meeting'
          ? parseCtRtmMembers(split.members)
          : parseCtOfficerNames(split.members);
      if (people.length === 0) continue;

      const byPerson = new Map<string, ParsedPerson>();
      for (const person of people) {
        const key = nameKey(person.holder.first, person.holder.last) ?? person.full.toLowerCase();
        if (!byPerson.has(key)) {
          byPerson.set(key, person);
        }
      }

      if (byPerson.size > rule.maxSeats) {
        unread.push(
          `CT Register ${unit.name} ${rule.bodyName}: held oversized board (${String(byPerson.size)} > ${String(rule.maxSeats)})`,
        );
        continue;
      }

      const dedupedPeople = [...byPerson.values()];
      let acceptedPeople: ParsedPerson[] = dedupedPeople;

      // Apply ST-CT-01 ballot cross-check + per-body age check + ST-CT-02 one-seat precedence
      // for town and consolidated-city bodies (boroughs vote in May outside odd-Nov EMS ballots).
      if (ballotIndex !== undefined && unit.kind !== 'borough') {
        const bodyBallot = ballotIndex.bodies.get(bodyIndexKey(townKey, rule.bodyKey));
        const firstSelBallot =
          rule.bodyKey === 'board_of_selectmen'
            ? ballotIndex.bodies.get(bodyIndexKey(townKey, 'first_selectman'))
            : undefined;

        const isVerifiedRtm =
          rule.bodyKey === 'representative_town_meeting' && CT_RTM_TOWNS.has(townKey);

        if (bodyBallot === undefined && firstSelBallot === undefined) {
          if (!isVerifiedRtm) {
            unread.push(
              `CT Register ${unit.name} ${rule.bodyName}: skipped body absent from 2023/2025 ballots`,
            );
            continue;
          }
        }

        // Per-body age check: every non-deferred 2025 top vote-getter for this body must stand on
        // the Register list, else hold the entire body as stale.
        if (bodyBallot !== undefined && bodyBallot.top2025Leaders.length > 0) {
          const allLeadersPresent = bodyBallot.top2025Leaders.every((leader) =>
            dedupedPeople.some((p) => matchBallotCandidate(p.holder, [leader]) !== null),
          );
          if (!allLeadersPresent) {
            unread.push(
              `CT Register ${unit.name} ${rule.bodyName}: held stale body missing 2025 top vote-getter`,
            );
            continue;
          }
        }

        const stoodPool: CtBallotCandidate[] = [
          ...(bodyBallot?.stoodCandidates ?? []),
          ...(firstSelBallot?.stoodCandidates ?? []),
        ];

        const filtered: ParsedPerson[] = [];
        for (const person of dedupedPeople) {
          const effectiveBodyKey: CtCanonicalBodyKey =
            rule.bodyKey === 'board_of_selectmen' && person.role === 'First Selectman'
              ? 'first_selectman'
              : rule.bodyKey;

          // ST-CT-02: never let an older Register contradict or reinstate a defeated 2023 winner
          // on a single-seat office with an Official November 4, 2025 result.
          if (CT_ONE_SEAT_BODIES.has(effectiveBodyKey)) {
            const official2025 = ballotIndex.oneSeat2025Winners.get(
              bodyIndexKey(townKey, effectiveBodyKey),
            );
            if (official2025 !== undefined) {
              const agreesWith2025Winner =
                matchBallotCandidate(person.holder, [official2025.winner]) !== null;
              if (!agreesWith2025Winner) {
                unread.push(
                  `CT Register ${unit.name} ${rule.bodyName}: held stale one-seat entry superseded by 2025 official winner`,
                );
                continue;
              }
            }
          }

          if (stoodPool.length > 0) {
            const matched = matchBallotCandidate(person.holder, stoodPool);
            if (matched === null) {
              unread.push(
                `CT Register ${unit.name} ${rule.bodyName}: held person absent from 2023/2025 ballots`,
              );
              continue;
            }
            // Enrich undistricted RTM members (Fairfield, Groton) from unique 2025/2023 ballot district.
            let seat = person.seat;
            if (
              rule.bodyKey === 'representative_town_meeting' &&
              seat === null &&
              bodyBallot !== undefined
            ) {
              seat = bodyBallot.rtmDistrictByCandidate.get(matched.exactKey) ?? null;
            }
            const party =
              person.party ??
              (matched.partyLines.length === 1 ? (matched.partyLines[0] ?? null) : null);
            filtered.push({ ...person, seat, party });
          } else if (isVerifiedRtm) {
            filtered.push(person);
          }
        }
        acceptedPeople = filtered;
        if (acceptedPeople.length === 0) continue;
      }

      const rowUnit =
        rule.bodyKey === 'board_of_education'
          ? {
              state: 'CT',
              name: `${unit.name} School District`,
              kind: 'school_district' as const,
              county: unit.county,
            }
          : {
              state: 'CT',
              name: unit.name,
              kind: unit.kind,
              county: unit.county,
            };

      const sorted = [...acceptedPeople].sort(
        (a, b) => byteOrder(a.seat ?? '', b.seat ?? '') || byteOrder(a.full, b.full),
      );
      for (const person of sorted) {
        const parsedHolder = holderName(person.full);
        if (parsedHolder === null) continue;
        const officeTitle =
          rule.bodyKey === 'board_of_selectmen' && person.role === 'First Selectman'
            ? 'First Selectman'
            : rule.officeTitle;
        const termEnd =
          rule.bodyKey === 'town_clerk'
            ? townKey === 'union'
              ? CT_REGISTER_UNION_CLERK_TERM_END
              : CT_REGISTER_TOWN_CLERK_TERM_END
            : null;
        rows.push(
          directoryRow({
            directory: CT_SOTS_REGISTER.key,
            unit: rowUnit,
            officeTitle,
            bodyName: rule.bodyName,
            seat: person.seat,
            holder: parsedHolder,
            role: person.role,
            party: person.party,
            termEnd,
            selection: 'elected',
            sourceUrl: opts.sourceUrl,
            quote: `${unit.name} | ${rule.bodyName}${person.seat ? ` (${person.seat})` : ''} | ${parsedHolder.full}`,
            readOn: opts.readOn,
            asOf,
          }),
        );
      }
    }
  }

  return { rows, unread };
}

/**
 * Parses the Connecticut Register Section VII regional school boards page
 * (`regional-councils-of-governments`), splitting on `Region <n>` headings
 * and reading `Bd. Members` / `Board Members` entries (statutory minimum 5 seats,
 * 4-year terms under C.G.S. § 10-46).
 */
export function parseCtRegionalSchoolBoards(html: string, opts: ParseCtPageOptions): ParsedCtPage {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const text = words($('main, #content, .content, article').first().text() || $('body').text());
  let asOf: string | null = opts.editionAsOf ?? null;
  if (asOf === null) {
    const yearMatch = /\b(?:Spring|Edition|Register\s+and\s+Manual)\s+(20\d{2})\b/iu.exec(text);
    if (yearMatch?.[1]) asOf = `${yearMatch[1]}-04-01`;
  }

  const regionMatches = [
    ...text.matchAll(/\bRegion(?:al\s+School\s+District(?:\s+No\.?)?)?\s+(\d{1,2})\b/giu),
  ];
  for (let i = 0; i < regionMatches.length; i += 1) {
    const match = regionMatches[i];
    if (match === undefined) continue;
    const regionNum = match[1];
    if (!regionNum) continue;
    const start = match.index;
    const end = regionMatches[i + 1]?.index ?? text.length;
    const chunk = text.slice(start, end);

    const membersMatch =
      /\b(?:Bd\.?\s*Members|Board\s+Members)\s*(?:\.--|:|,)\s*([^]+?)(?=\b(?:Supt\.?|Superintendent|Address|Tel\.?|Website|Office|Region\s+\d)\b|$)/iu.exec(
        chunk,
      );
    if (!membersMatch?.[1]) continue;

    const people = parseCtOfficerNames(membersMatch[1]);
    const byPerson = new Map<string, ParsedPerson>();
    for (const person of people) {
      const key = nameKey(person.holder.first, person.holder.last) ?? person.full.toLowerCase();
      if (!byPerson.has(key)) byPerson.set(key, person);
    }

    const districtName = `Regional School District ${regionNum}`;
    if (byPerson.size < 5 || byPerson.size > 15) {
      unread.push(
        `CT Register ${districtName}: held board with unexpected size (${String(byPerson.size)})`,
      );
      continue;
    }

    const sorted = [...byPerson.values()].sort((a, b) => byteOrder(a.full, b.full));
    for (const person of sorted) {
      const parsedHolder = holderName(person.full);
      if (parsedHolder === null) continue;
      rows.push(
        directoryRow({
          directory: CT_SOTS_REGISTER.key,
          unit: {
            state: 'CT',
            name: districtName,
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'Board of Education Member',
          bodyName: 'Regional Board of Education',
          holder: parsedHolder,
          role: person.role,
          party: person.party,
          termYears: 4,
          bodySize: sorted.length,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `${districtName} | Regional Board of Education | ${parsedHolder.full}`,
          readOn: opts.readOn,
          asOf,
        }),
      );
    }
  }

  return { rows, unread };
}

type StreamTextOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly text: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamText(
  ctx: RunContext,
  url: string,
  maxBytes: number = MAX_HTML_BYTES,
): Promise<StreamTextOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CT',
      maxBytes,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, text: Buffer.concat(chunks).toString('utf8') };
}

/**
 * Flags Connecticut towns whose Register entries match fewer than `minMatchRatio` (default 60%)
 * of the certified winners from the most recent municipal election, replacing static stale-town
 * lists whenever ballot winners are available.
 */
export function ctStaleTownsByWinnerMatch(
  registerRows: readonly Pick<DirectoryRow, 'unit' | 'holder'>[],
  ballotWinnersByTown: ReadonlyMap<string, readonly string[]>,
  minMatchRatio = 0.6,
): ReadonlySet<string> {
  const registerKeysByTown = new Map<string, Set<string>>();
  for (const row of registerRows) {
    const townKey = row.unit.name
      .replace(/\s+School\s+District$/iu, '')
      .trim()
      .toLowerCase();
    if (row.holder === null) continue;
    const personKey = nameKey(row.holder.first, row.holder.last);
    if (personKey === null) continue;
    let set = registerKeysByTown.get(townKey);
    if (set === undefined) {
      set = new Set();
      registerKeysByTown.set(townKey, set);
    }
    set.add(personKey);
  }
  const stale = new Set<string>();
  for (const [rawTown, winners] of ballotWinnersByTown) {
    const townKey = rawTown.trim().toLowerCase();
    const winnerKeys = new Set<string>();
    for (const winner of winners) {
      const parsed = holderName(winner);
      if (parsed === null) continue;
      const key = nameKey(parsed.first, parsed.last);
      if (key !== null) winnerKeys.add(key);
    }
    if (winnerKeys.size === 0) continue;
    const listed = registerKeysByTown.get(townKey);
    if (listed === undefined || listed.size === 0) continue;
    let matched = 0;
    for (const key of winnerKeys) {
      if (listed.has(key)) matched += 1;
    }
    if (matched / winnerKeys.size < minMatchRatio) {
      stale.add(townKey);
    }
  }
  return stale;
}

function parseVersionString(rawText: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (typeof parsed === 'string' && /^[A-Za-z0-9._-]+$/u.test(parsed.trim())) {
      return parsed.trim();
    }
    if (typeof parsed === 'number' && Number.isFinite(parsed)) {
      return String(Math.trunc(parsed));
    }
    const obj = asRecord(parsed);
    if (obj !== null) {
      const v = readStringField(obj, ['version', 'Version', 'V', 'v', 'versionNumber']);
      if (v !== null && /^[A-Za-z0-9._-]+$/u.test(v)) return v;
    }
  } catch {
    const trimmed = rawText.trim();
    if (/^[A-Za-z0-9._-]+$/u.test(trimmed)) return trimmed;
  }
  return null;
}

async function fetchCtEmsElectionContests(
  ctx: RunContext,
  electionId: number,
  electionYear: 2023 | 2025,
  electionDate: string,
  emsBaseUrl: string,
): Promise<CtBallotContest[] | null> {
  const versionUrl = `${emsBaseUrl}${String(electionId)}/Version.json`;
  const versionRes = await streamText(ctx, versionUrl, 64_000);
  if (versionRes.kind !== 'ok') return null;

  const version = parseVersionString(versionRes.text);
  if (version === null) return null;

  const folderUrl = `${emsBaseUrl}${String(electionId)}/${version}/`;
  const lookupRes = await streamText(ctx, `${folderUrl}Lookupdata.json`, MAX_EMS_JSON_BYTES);
  if (lookupRes.kind !== 'ok') return null;

  let electionRes = await streamText(ctx, `${folderUrl}Electiondata.json`, MAX_EMS_JSON_BYTES);
  if (electionRes.kind !== 'ok') {
    electionRes = await streamText(
      ctx,
      `${folderUrl}townVotes_Electiondata.json`,
      MAX_EMS_JSON_BYTES,
    );
  }
  if (electionRes.kind !== 'ok') return null;

  try {
    const lookupJson: unknown = JSON.parse(lookupRes.text);
    const electionJson: unknown = JSON.parse(electionRes.text);
    return parseCtEmsElection({
      electionYear,
      electionDate,
      lookupJson,
      electionJson,
      sourceUrl: electionRes.url,
    });
  } catch {
    return null;
  }
}

export type CtSotsRegisterOptions = {
  readonly slugs?: readonly string[];
  readonly includeRegional?: boolean;
  readonly editionAsOf?: string | null;
  readonly heldStaleTowns?: ReadonlySet<string>;
  readonly ballotIndex?: CtBallotIndex;
  readonly emsBaseUrl?: string;
  /** Set true only in unit tests exercising raw HTML parsing without EMS ballots. */
  readonly skipBallotFetch?: boolean;
  /** Defaults to true when ballot fetch is enabled so unverified Register names never leak. */
  readonly requireBallotCrossCheck?: boolean;
};

/**
 * Streams the Connecticut Secretary of the State Register and Manual Section VII
 * town and regional school district pages alongside official 2023/2025 EMS ballots
 * strictly in memory (`transientStream: true`).
 */
export async function readCtSotsRegister(
  ctx: RunContext,
  options: CtSotsRegisterOptions = {},
): Promise<DirectoryRead> {
  const directory = CT_SOTS_REGISTER.key;
  const slugs = options.slugs ?? CT_SOTS_TOWN_SLUGS;
  const includeRegional = options.includeRegional ?? true;
  const emsBaseUrl = options.emsBaseUrl ?? CT_EMS_BASE_URL;

  let documents = 0;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  // Load 2025 (election 97) and 2023 (election 83) official ballots first (ST-CT-02 & ST-CT-01).
  let ballotIndex: CtBallotIndex | undefined = options.ballotIndex;
  if (ballotIndex === undefined && options.skipBallotFetch !== true) {
    const contests2025 = await fetchCtEmsElectionContests(
      ctx,
      CT_EMS_ELECTION_2025,
      2025,
      CT_MUNICIPAL_2025_DATE,
      emsBaseUrl,
    );
    const contests2023 = await fetchCtEmsElectionContests(
      ctx,
      CT_EMS_ELECTION_2023,
      2023,
      CT_MUNICIPAL_2023_DATE,
      emsBaseUrl,
    );
    if (contests2025 !== null) documents += 1;
    if (contests2023 !== null) documents += 1;

    const combinedContests = [...(contests2025 ?? []), ...(contests2023 ?? [])];
    if (combinedContests.length > 0) {
      ballotIndex = buildCtBallotIndex(combinedContests);
    } else if (options.requireBallotCrossCheck !== false) {
      return {
        kind: 'fetch_error',
        directory,
        url: `${emsBaseUrl}${String(CT_EMS_ELECTION_2025)}/Version.json`,
      };
    }
  }

  // ST-CT-02: seat official Nov 4, 2025 one-seat town winners FIRST so older Register cannot
  // replace or reinstate defeated 2023 winners.
  const seededOneSeatKeys = new Set<string>();
  if (ballotIndex !== undefined) {
    const officialWinners = extractCtOneSeatOfficialWinners(ballotIndex, { readOn: ctx.today });
    for (const winnerRow of officialWinners) {
      rawRows.push(winnerRow);
      const bk = canonicalCtBodyKey(winnerRow.officeTitle ?? '');
      if (bk !== null) {
        seededOneSeatKeys.add(bodyIndexKey(normalizeTownKey(winnerRow.unit.name), bk));
      }
    }
  }

  for (const slug of slugs) {
    const url = `${CT_SOTS_BASE_URL}${slug}`;
    const res = await streamText(ctx, url);
    if (res.kind === 'refused') {
      refused.push(url);
      if (documents === 0) return readFailure(directory, res);
      break;
    }
    if (res.kind === 'deferred') {
      if (documents === 0) return readFailure(directory, res);
      break;
    }
    if (res.kind === 'fetch_error') {
      failed.push(url);
      continue;
    }
    documents += 1;
    const parsed = parseCtRegisterTownPage(res.text, {
      sourceUrl: res.url,
      readOn: ctx.today,
      editionAsOf: options.editionAsOf,
      heldStaleTowns: options.heldStaleTowns,
      ballotIndex,
    });
    for (const row of parsed.rows) {
      const bk = canonicalCtBodyKey(row.officeTitle ?? '');
      if (
        bk !== null &&
        CT_ONE_SEAT_BODIES.has(bk) &&
        seededOneSeatKeys.has(bodyIndexKey(normalizeTownKey(row.unit.name), bk))
      ) {
        // Already seated from Official Nov 4, 2025 results — never duplicate or overwrite.
        continue;
      }
      rawRows.push(row);
    }
    unreadLines.push(...parsed.unread);
  }

  if (includeRegional && refused.length === 0) {
    const regionalRes = await streamText(ctx, CT_SOTS_REGIONAL_URL);
    if (regionalRes.kind === 'ok') {
      documents += 1;
      const parsed = parseCtRegionalSchoolBoards(regionalRes.text, {
        sourceUrl: regionalRes.url,
        readOn: ctx.today,
        editionAsOf: options.editionAsOf,
      });
      rawRows.push(...parsed.rows);
      unreadLines.push(...parsed.unread);
    } else if (regionalRes.kind === 'refused') {
      refused.push(CT_SOTS_REGIONAL_URL);
    } else if (regionalRes.kind === 'fetch_error') {
      failed.push(CT_SOTS_REGIONAL_URL);
    }
  }

  const cleaned = cleanRows(rawRows);
  const safeUnread = withoutContact(unreadLines);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? CT_SOTS_START_URL, status: 403 }
      : { kind: 'format', directory, url: CT_SOTS_START_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
