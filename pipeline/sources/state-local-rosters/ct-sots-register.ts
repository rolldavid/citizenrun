// Connecticut Secretary of the State Register and Manual, Section VII:
// Municipal officers (169 cities and towns across 14 alphabetical pages),
// borough officers, and regional school district boards (17 districts).
//
// Streams every HTML page strictly in memory (`transientStream: true`) and
// discards all phone numbers, street addresses, post office boxes, emails, and
// office hours at parse time. Keeps only elected municipal governing bodies,
// row officers, borough boards, and regional school boards while excluding
// appointed staff/commissions, known stale town editions, and over-capacity
// boards.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ct-sots-register'] as const;

export const CT_SOTS_BASE_URL = 'https://portal.ct.gov/sots/register-manual/section-vii/';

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
  hosts: ['portal.ct.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.ct.gov/Policies/Disclaimer',
    sentence:
      'The State of Connecticut is dedicated to the practice of democracy and strongly believes in the free exchange of ideas.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'party', 'termYears', 'selection', 'asOf'],
  notes:
    'Streams the 14 alphabetical Section VII town pages and the regional school district page strictly in memory (`transientStream: true`), keeping elected town, consolidated-city, borough, and regional school board officers while excluding appointed staff/commissions, known stale town editions, and all contact data.',
};

const MAX_HTML_BYTES = 4_000_000;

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

/** Towns whose Spring 2026 Register entries did not reflect 2025 single-seat winners. */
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

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|none|unknown|unfilled|acting|interim|pending|tbd|open|resigned|deceased|former)\b/iu;

const APPOINTED_OR_SKIPPED_BODY_RE =
  /\b(?:regional\s+board\s+of\s+education|town\s+manager|city\s+manager|chief\s+of\s+police|police\s+chief|fire\s+chief|fire\s+marshal|town\s+attorney|city\s+attorney|borough\s+attorney|corporation\s+counsel|legal\s+counsel|assessor|building\s+(?:official|inspector)|director\s+of|superintendent|town\s+engineer|city\s+engineer|sanitarian|health\s+director|tree\s+warden|animal\s+control|civil\s+preparedness|emergency\s+management|librarian|library\s+director|recreation|social\s+services|human\s+services|purchasing|finance\s+director|comptroller|controller|inland\s+wetlands|conservation\s+commission|economic\s+development|historic\s+district|housing\s+authority|parks?\s+and\s+recreation|justices?\s+of\s+the\s+peace|probate\s+judge|representative\s+town\s+meeting|town\s+meeting|registrar\s+of\s+vital|tax\s+assessor|public\s+works|highway\s+superintendent|harbor\s+master|shellfish|ethics|charter\s+revision|youth\s+services|aging|veterans|pension|retirement|redevelopment|port\s+authority|transit|parking|golf|cemetery|cable|energy|sustainability|blight|fair\s+rent|human\s+rights|civil\s+service|personnel|dog\s+warden|zoning\s+enforcement|wetlands|flood)\b/iu;

type CtOfficeRule = {
  readonly pattern: RegExp;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
};

const CT_ELECTED_OFFICE_RULES: readonly CtOfficeRule[] = [
  {
    pattern: /^Mayor$/iu,
    officeTitle: 'Mayor',
    bodyName: 'Office of the Mayor',
    maxSeats: 1,
  },
  {
    pattern: /^Warden$/iu,
    officeTitle: 'Warden',
    bodyName: 'Board of Burgesses',
    maxSeats: 1,
  },
  {
    pattern: /^(?:Board\s+of\s+Selectmen(?:\s+1st)?|Selectmen|First\s+Selectman)$/iu,
    officeTitle: 'Selectman',
    bodyName: 'Board of Selectmen',
    maxSeats: 9,
  },
  {
    pattern:
      /^(?:Town\s+Council|City\s+Council(?:\s*:\s*Council\s+Members)?|Common\s+Council|Council\s+Members|Board\s+of\s+Alder(?:men|persons)|Board\s+of\s+Representatives|Legislative\s+Council)$/iu,
    officeTitle: 'Council Member',
    bodyName: 'Town Council',
    maxSeats: 40,
  },
  {
    pattern: /^(?:Board\s+of\s+Burgesses|Burgesses)$/iu,
    officeTitle: 'Burgess',
    bodyName: 'Board of Burgesses',
    maxSeats: 12,
  },
  {
    pattern: /^Board\s+of\s+Education$/iu,
    officeTitle: 'Board of Education Member',
    bodyName: 'Board of Education',
    maxSeats: 12,
  },
  {
    pattern: /^Board\s+of\s+Finance$/iu,
    officeTitle: 'Board of Finance Member',
    bodyName: 'Board of Finance',
    maxSeats: 12,
  },
  {
    pattern: /^Board\s+of\s+Assessment\s+Appeals$/iu,
    officeTitle: 'Board of Assessment Appeals Member',
    bodyName: 'Board of Assessment Appeals',
    maxSeats: 7,
  },
  {
    pattern:
      /^(?:(?:Town\s+)?Plan(?:ning)?\s+(?:and|&)\s+Zoning(?:\s+Commission)?|Zoning\s+Commission|Planning\s+Commission)$/iu,
    officeTitle: 'Planning and Zoning Commission Member',
    bodyName: 'Planning and Zoning Commission',
    maxSeats: 16,
  },
  {
    pattern: /^Zoning\s+Board\s+of\s+Appeals$/iu,
    officeTitle: 'Zoning Board of Appeals Member',
    bodyName: 'Zoning Board of Appeals',
    maxSeats: 12,
  },
  {
    pattern:
      /^(?:(?:Public\s+)?Library\s+(?:Board(?:\s+of\s+(?:Directors|Trustees))?|Trustees|Directors)|Board\s+of\s+(?:Public\s+)?Library\s+(?:Directors|Trustees))$/iu,
    officeTitle: 'Library Board Member',
    bodyName: 'Library Board',
    maxSeats: 15,
  },
  {
    pattern:
      /^(?:(?:Board\s+of\s+)?(?:Police|Fire)(?:\s+(?:and|&)\s+(?:Fire|Police))?\s+Commission(?:ers)?|Public\s+Safety\s+Commission)$/iu,
    officeTitle: 'Police and Fire Commission Member',
    bodyName: 'Police and Fire Commission',
    maxSeats: 12,
  },
  {
    pattern:
      /^(?:Water\s+Pollution\s+Control\s+Authority|(?:Water\s+(?:and|&)\s+)?Sewer\s+(?:Commission|Authority)|Sewer\s+(?:and|&)\s+Water\s+(?:Commission|Authority)|Water\s+Commission)$/iu,
    officeTitle: 'Sewer and Water Commission Member',
    bodyName: 'Sewer and Water Commission',
    maxSeats: 12,
  },
  {
    pattern: /^(?:Town\s+Clerk|City\s+Clerk|Borough\s+Clerk|Clerk)$/iu,
    officeTitle: 'Town Clerk',
    bodyName: 'Office of the Clerk',
    maxSeats: 1,
  },
  {
    pattern: /^(?:Town\s+Treasurer|City\s+Treasurer|Borough\s+Treasurer|Treasurer)$/iu,
    officeTitle: 'Treasurer',
    bodyName: 'Office of the Treasurer',
    maxSeats: 1,
  },
  {
    pattern: /^(?:Tax\s+Collectors?|Collector\s+of\s+Revenue)$/iu,
    officeTitle: 'Tax Collector',
    bodyName: 'Office of the Tax Collector',
    maxSeats: 1,
  },
  {
    pattern: /^Registrars?\s+(?:of\s+)?Voters$/iu,
    officeTitle: 'Registrar of Voters',
    bodyName: 'Registrars of Voters',
    maxSeats: 4,
  },
  {
    pattern: /^Constables?$/iu,
    officeTitle: 'Constable',
    bodyName: 'Constables',
    maxSeats: 14,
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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

  // Strip trailing metadata after county or dash/period.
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

/**
 * Strips phone numbers, emails, street addresses, PO boxes, ZIP codes, and office hours
 * from raw Register text before name extraction.
 */
export function stripCtRegisterContact(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/\b(?:Tel\.?|FAX|Fax|Phone)\s*[:.]?\s*\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/giu, ' ')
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
 * Splits a Register `OFFICERS` body string into normalized `Office Label.--Members` blocks on
 * `.--` (or `.—`), handling both the live CT Register format (`Office, Name 1, Name 2.--Next
 * Office, Name 3`) and the inline delimiter format (`Office.--Name 1; Name 2. Next Office.--Name 3`),
 * while preserving abbreviations and surnames such as `St. Pierre` or `Jr.`.
 */
export function splitCtOfficerBlocks(officersText: string): string[] {
  const normalized = officersText
    .replace(/\u2014|\u2013/gu, '--')
    .replace(/\.--\s*/gu, '\n@@BLOCK@@\n');
  const rawParts = normalized.split('\n@@BLOCK@@\n');
  if (rawParts.length <= 1) {
    const single = words(rawParts[0] ?? '');
    const commaIdx = single.indexOf(',');
    if (commaIdx > 0) {
      const label = words(single.slice(0, commaIdx)).replace(/^[,;.\s-]+/u, '');
      const members = words(single.slice(commaIdx + 1));
      if (label !== '' && members !== '') {
        return [`${label}.--${members}`];
      }
    }
    return [];
  }

  // Live CT Register pages use `.--` between consecutive `Office, Name, Name` entries, so the
  // first part already contains a comma separating the office label from its members.
  const firstPart = words(rawParts[0] ?? '');
  if (firstPart.includes(',')) {
    const blocks: string[] = [];
    for (const part of rawParts) {
      const cleaned = words(part).replace(/^[,;.\s-]+/u, '');
      const commaIdx = cleaned.indexOf(',');
      if (commaIdx <= 0) continue;
      const officeLabel = words(cleaned.slice(0, commaIdx)).replace(/\.$/u, '');
      const memberSegment = words(cleaned.slice(commaIdx + 1));
      if (officeLabel !== '' && memberSegment !== '') {
        blocks.push(`${officeLabel}.--${memberSegment}`);
      }
    }
    return blocks;
  }

  // Inline `Office Title.--Name 1, Name 2. Next Office.--Name 3.` format.
  const blocks: string[] = [];
  for (let i = 0; i < rawParts.length - 1; i += 1) {
    const left = rawParts[i] ?? '';
    const right = rawParts[i + 1] ?? '';

    const labelSegments = left.split(
      /(?<!\b(?:St|Jr|Sr|Dr|Mr|Mrs|Ms|Chm|Pres|Secy|Asst|Supt|Dep|Rev))\.\s+|;\s+/u,
    );
    const officeLabel = words(labelSegments[labelSegments.length - 1] ?? '').replace(
      /^[,;.\s-]+/u,
      '',
    );

    let memberSegment = right;
    if (i + 1 < rawParts.length - 1) {
      const nextParts = right.split(
        /(?<!\b(?:St|Jr|Sr|Dr|Mr|Mrs|Ms|Chm|Pres|Secy|Asst|Supt|Dep|Rev))\.\s+/u,
      );
      if (nextParts.length > 1) {
        memberSegment = nextParts.slice(0, -1).join('. ');
      }
    }
    if (officeLabel !== '' && words(memberSegment) !== '') {
      blocks.push(`${officeLabel}.--${words(memberSegment)}`);
    }
  }
  return blocks;
}

type ParsedPerson = {
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly full: string;
  readonly role: string | null;
  readonly party: string | null;
};

const ROLE_SUFFIX_RE =
  /,?\s*\b(First\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Chm\.?|Chair(?:man|woman|person)?|Pres\.?|President|Vice\s+Pres\.?|Vice\s+Chair(?:man|woman|person)?|Secy\.?|Secretary|Deputy\s+Mayor|Moderator|Clerk|Treas\.?|Treasurer|Alt\.?|Alternate)\b\.?$/iu;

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
  if (/^1st(?:\s+Select(?:man|woman|person))?$/iu.test(cleaned)) return 'First Selectman';
  if (/^Chm$/iu.test(cleaned)) return 'Chair';
  if (/^Pres$/iu.test(cleaned)) return 'President';
  if (/^Vice\s+Pres$/iu.test(cleaned)) return 'Vice President';
  if (/^Secy$/iu.test(cleaned)) return 'Secretary';
  if (/^Treas$/iu.test(cleaned)) return 'Treasurer';
  return cleaned;
}

/**
 * Parses comma- or semicolon-separated official names with optional `[D]`/`[R]`/`[U]` party
 * tags and role abbreviations from one CT Register office entry.
 */
export function parseCtOfficerNames(rawMembers: string): ParsedPerson[] {
  const sanitized = stripCtRegisterContact(rawMembers)
    .replace(/(?:[;,]\s*)?\bAlternates?\s*[:,].*$/iu, '')
    .replace(/(?:[;,]\s*)?\bEx\s+Officio\s*[:,].*$/iu, '')
    .replace(/\bVacanc(?:y|ies)\b.*$/iu, '')
    .replace(/\.\s*$/u, '');

  if (sanitized === '') return [];

  // Preserve leading role labels (`First Selectman, Jane Doe`, `1st, Jane Doe`, `Chm., Jane Doe`)
  // as colon-delimited before comma splitting.
  const withRoleColons = sanitized.replace(
    /(^|;\s*)\b(1st|First\s+Select(?:man|woman|person)|Mayor|Warden|Deputy\s+Mayor|Chm\.?|Chair(?:man|woman|person)?|President|Vice\s+President)\s*,\s*/giu,
    '$1$2: ',
  );

  // Split first on semicolons, then on commas NOT followed by a generational suffix or elected board role,
  // tracking semicolon boundaries so a staff title after a comma drops both the title and the staff
  // person immediately preceding it within the same comma-delimited group.
  const commaSplitRe =
    /,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV|V|VI|Chm\.?|Chair(?:man|woman|person)?|Pres\.?|President|Vice\s+Pres\.?|Vice\s+Chair(?:man|woman|person)?|Secy\.?|Secretary|First\s+Select(?:man|woman|person)|Mayor\s+Pro\s+Tem|Deputy\s+Mayor|Clerk|Treas\.?|Treasurer)\b)/iu;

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
        // Drop the staff person listed right before this staff title (unless that prior entry
        // already carried an elected board role such as Chair or Vice Chair).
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
    // Handle `1st Selectman, Jane Doe (D)` or `Name (R), Chm.` or `Name [D]`.
    let working = seg;
    let role: string | null = null;
    let party: string | null = null;

    // Skip explicit alternates.
    if (/\b(?:Alt\.?|Alternate)\b/iu.test(working)) continue;

    // Extract party code in brackets or parens: `[D]`, `(R)`, `(U)`.
    const partyMatch = /[[(]\s*([DRUIWGL])\s*[\])]/u.exec(working);
    if (partyMatch?.[1]) {
      party = PARTY_CODES[partyMatch[1]] ?? null;
      working = words(working.replace(partyMatch[0], ' '));
    }

    // Extract leading role label if followed by a colon or comma (e.g. `First Selectman, Alice Smith`).
    const leadingRole =
      /^(1st|First\s+Select(?:man|woman|person)|Mayor|Warden|Deputy\s+Mayor|Chm\.?|Chair(?:man|woman|person)?|President|Vice\s+President)\s*[:,]\s*(.+)$/iu.exec(
        working,
      );
    if (leadingRole?.[1] && leadingRole[2]) {
      role = normalizeRole(leadingRole[1]);
      working = words(leadingRole[2]);
    }

    // Extract trailing role label (e.g. `Alice Smith, Chm.`).
    const trailingRole = ROLE_SUFFIX_RE.exec(working);
    if (trailingRole?.[1]) {
      if (/\b(?:Alt\.?|Alternate)\b/iu.test(trailingRole[1])) continue;
      if (role === null) role = normalizeRole(trailingRole[1]);
      working = words(working.slice(0, trailingRole.index));
    }

    // Strip trailing date notes like `2027` or `(term ends 2027)`.
    working = words(working.replace(/\([^)]*\)/gu, ' ').replace(/\b20\d{2}\b/gu, ' '));
    working = working.replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
    if (
      working === '' ||
      VACANT_OR_PLACEHOLDER_RE.test(working) ||
      isCtStaffTitleSegment(working)
    ) {
      continue;
    }

    const holder = holderName(working);
    if (holder === null || hasUnsafeComma(working, holder)) continue;
    out.push({ holder, full: holder.full, role, party });
  }
  return out;
}

function classifyCtBody(rawLabel: string, unitKind: DirectoryUnitKind): CtOfficeRule | null {
  const label = words(rawLabel).replace(/\.$/u, '');
  if (label === '' || APPOINTED_OR_SKIPPED_BODY_RE.test(label)) return null;
  for (const rule of CT_ELECTED_OFFICE_RULES) {
    if (rule.pattern.test(label)) {
      if (rule.officeTitle === 'Council Member') {
        const bodyName = unitKind === 'city' ? 'City Council' : label;
        return { ...rule, bodyName };
      }
      if (rule.officeTitle === 'Town Clerk') {
        const officeTitle =
          unitKind === 'city'
            ? 'City Clerk'
            : unitKind === 'borough'
              ? 'Borough Clerk'
              : 'Town Clerk';
        return { ...rule, officeTitle };
      }
      return rule;
    }
  }
  return null;
}

export type ParseCtPageOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionAsOf?: string | null | undefined;
  readonly heldStaleTowns?: ReadonlySet<string> | undefined;
};

export type ParsedCtPage = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses one Connecticut Secretary of the State Section VII alphabetical town page,
 * handling standard headings, Winchester's alternate heading markup, and separate
 * borough/City of Groton entries.
 */
export function parseCtRegisterTownPage(html: string, opts: ParseCtPageOptions): ParsedCtPage {
  const $ = load(html);
  const heldStale = opts.heldStaleTowns ?? CT_HELD_STALE_TOWNS;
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

    if (unit.kind === 'town' && heldStale.has(unit.name.toLowerCase())) {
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
      /\b(?:(?:CITY\s+AND\s+TOWN|TOWN|CITY|BOROUGH)\s+)?OFFICERS\.?(?:\s*--|(?=\s+[A-Z]))/iu,
    );
    if (officersIdx < 0) continue;

    let officersBody = combined.slice(officersIdx);
    officersBody = officersBody.replace(
      /^(?:(?:CITY\s+AND\s+TOWN|TOWN|CITY|BOROUGH)\s+)?OFFICERS\.?\s*(?:--\s*)?/iu,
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
      const delimIdx = block.indexOf('.--');
      if (delimIdx < 0) continue;
      const rawLabel = words(block.slice(0, delimIdx));
      const rawMembers = words(block.slice(delimIdx + 3));

      const rule = classifyCtBody(rawLabel, unit.kind);
      if (rule === null) continue;

      const people = parseCtOfficerNames(rawMembers);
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

      const rowUnit =
        rule.bodyName === 'Board of Education'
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

      const sorted = [...byPerson.values()].sort((a, b) => byteOrder(a.full, b.full));
      for (const person of sorted) {
        const parsedHolder = holderName(person.full);
        if (parsedHolder === null) continue;
        const officeTitle =
          rule.officeTitle === 'Selectman' && person.role === 'First Selectman'
            ? 'First Selectman'
            : rule.officeTitle;
        rows.push(
          directoryRow({
            directory: CT_SOTS_REGISTER.key,
            unit: rowUnit,
            officeTitle,
            bodyName: rule.bodyName,
            holder: parsedHolder,
            role: person.role,
            party: person.party,
            selection: 'elected',
            sourceUrl: opts.sourceUrl,
            quote: `${unit.name} | ${rule.bodyName} | ${parsedHolder.full}`,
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

async function streamHtml(ctx: RunContext, url: string): Promise<StreamTextOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CT',
      maxBytes: MAX_HTML_BYTES,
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

export type CtSotsRegisterOptions = {
  readonly slugs?: readonly string[];
  readonly includeRegional?: boolean;
  readonly editionAsOf?: string | null;
  readonly heldStaleTowns?: ReadonlySet<string>;
};

/**
 * Streams the Connecticut Secretary of the State Register and Manual Section VII
 * town and regional school district pages strictly in memory.
 */
export async function readCtSotsRegister(
  ctx: RunContext,
  options: CtSotsRegisterOptions = {},
): Promise<DirectoryRead> {
  const directory = CT_SOTS_REGISTER.key;
  const slugs = options.slugs ?? CT_SOTS_TOWN_SLUGS;
  const includeRegional = options.includeRegional ?? true;

  let documents = 0;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const slug of slugs) {
    const url = `${CT_SOTS_BASE_URL}${slug}`;
    const res = await streamHtml(ctx, url);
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
    });
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  if (includeRegional && refused.length === 0) {
    const regionalRes = await streamHtml(ctx, CT_SOTS_REGIONAL_URL);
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
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? CT_SOTS_START_URL, status: 403 }
      : { kind: 'format', directory, url: CT_SOTS_START_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
