// Missouri public school board rosters from EdCounsel Guide Service (EGS) yearly
// Student/Parent Handbooks (`https://egs.edcounsel.law/<district>-policies`, Section `G-100-S`).
//
// Under RSMo § 162.459, Missouri seven-director and urban school districts are governed by a
// seven-member Board of Education elected at April municipal elections for staggered three-year
// terms. Under RSMo § 162.301, the board secretary and treasurer need not be board members;
// districts frequently print 8 or 9 names under Section G-100-S (the 7 voting board members plus
// an appointed non-member board secretary and/or board treasurer).
//
// Guardrails:
// - Rejects stale handbooks headed for prior school years (e.g., 2024-25 or 2025-26) or adopted
//   before the active school year's adoption window.
// - Skips districts that print no member roster in Section G-100-S.
// - Skips `TBD` / `Vacant` seat placeholders and rejects members whose printed term has expired.
// - Excludes appointed non-member Board Secretary / Board Treasurer staff lines; when an 8-name
//   list has both plain Secretary and plain Treasurer without disambiguation, drops both so only
//   the 6 unambiguous voting members are emitted.
// - Strips all honorifics and any contact details; validates every row through `cleanRows`.
import { IsoDateSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['mo-edcounsel-school-boards'] as const;

export const MO_EDCOUNSEL_BASE_URL = 'https://egs.edcounsel.law';

export const MO_EDCOUNSEL_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'EdCounsel Guide Service — Missouri School District Handbooks (Section G-100-S)',
  publisher: 'EdCounsel, LLC',
  url: `${MO_EDCOUNSEL_BASE_URL}/`,
  hosts: ['egs.edcounsel.law', 'irp.cdn-website.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: `${MO_EDCOUNSEL_BASE_URL}/robots.txt`,
    sentence:
      'Public Missouri school district policy portals and annual board-adopted handbooks published via EdCounsel Guide Service; robots.txt permits User-agent * with no disallow rules.',
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Reads Section G-100-S (School Board Members) from annual board-adopted Missouri school district Student/Parent Handbooks hosted via EdCounsel Guide Service. Rejects stale school years, expired terms, vacant/TBD placeholders, non-member secretary/treasurer staff lines, and all personal contact details.',
};

export type MoEdcounselDistrict = {
  readonly slug: string;
  readonly districtName: string;
  readonly county: string;
  readonly seats: number;
};

/**
 * Known Missouri public school districts publishing annual board-adopted Student/Parent Handbooks
 * with Section G-100-S on `egs.edcounsel.law`. Includes exact verified slug variations (such as
 * `jackson-r-2-school-district-policies`, `cole-co-r-1-school-district-policies`,
 * `clinton-county-r-3-school-district-policies`, and `osborn-r-o-school-district-policies`).
 */
export const MO_EDCOUNSEL_DISTRICTS: readonly MoEdcounselDistrict[] = [
  {
    slug: 'blair-oaks-r-ii-school-district-policies',
    districtName: 'Blair Oaks R-II School District',
    county: 'Cole County',
    seats: 7,
  },
  {
    slug: 'blue-eye-r-v-school-district-policies',
    districtName: 'Blue Eye R-V School District',
    county: 'Stone County',
    seats: 7,
  },
  {
    slug: 'brunswick-r-ii-school-district-policies',
    districtName: 'Brunswick R-II School District',
    county: 'Chariton County',
    seats: 7,
  },
  {
    slug: 'cameron-r-i-school-district-policies',
    districtName: 'Cameron R-I School District',
    county: 'Clinton County',
    seats: 7,
  },
  {
    slug: 'clinton-school-district-policies',
    districtName: 'Clinton School District',
    county: 'Henry County',
    seats: 7,
  },
  {
    slug: 'clinton-county-r-3-school-district-policies',
    districtName: 'Clinton County R-III School District',
    county: 'Clinton County',
    seats: 7,
  },
  {
    slug: 'cole-co-r-1-school-district-policies',
    districtName: 'Cole County R-I School District',
    county: 'Cole County',
    seats: 7,
  },
  {
    slug: 'community-r-vi-school-district-policies',
    districtName: 'Community R-VI School District',
    county: 'Audrain County',
    seats: 7,
  },
  {
    slug: 'dallas-county-r-i-school-district-policies',
    districtName: 'Dallas County R-I School District',
    county: 'Dallas County',
    seats: 7,
  },
  {
    slug: 'fort-osage-r-i-school-district-policies',
    districtName: 'Fort Osage R-I School District',
    county: 'Jackson County',
    seats: 7,
  },
  {
    slug: 'green-ridge-r-viii-school-district-policies',
    districtName: 'Green Ridge R-VIII School District',
    county: 'Pettis County',
    seats: 7,
  },
  {
    slug: 'independence-school-district-policies',
    districtName: 'Independence 30 School District',
    county: 'Jackson County',
    seats: 7,
  },
  {
    slug: 'jackson-r-2-school-district-policies',
    districtName: 'Jackson R-II School District',
    county: 'Cape Girardeau County',
    seats: 7,
  },
  {
    slug: 'jefferson-c-123-school-district-policies',
    districtName: 'Jefferson C-123 School District',
    county: 'Nodaway County',
    seats: 7,
  },
  {
    slug: 'lafayette-county-c-1-school-district-policies',
    districtName: 'Lafayette County C-1 School District',
    county: 'Lafayette County',
    seats: 7,
  },
  {
    slug: 'lathrop-r-ii-school-district-policies',
    districtName: 'Lathrop R-II School District',
    county: 'Clinton County',
    seats: 7,
  },
  {
    slug: 'marion-co-r-ii-school-district-policies',
    districtName: 'Marion County R-II School District',
    county: 'Marion County',
    seats: 7,
  },
  {
    slug: 'marshfield-r-i-school-district-policies',
    districtName: 'Marshfield R-I School District',
    county: 'Webster County',
    seats: 7,
  },
  {
    slug: 'northeast-randolph-county-r-iv-school-district-policies',
    districtName: 'Northeast Randolph County R-IV School District',
    county: 'Randolph County',
    seats: 7,
  },
  {
    slug: 'odessa-r-vii-school-district-policies',
    districtName: 'Odessa R-VII School District',
    county: 'Lafayette County',
    seats: 7,
  },
  {
    slug: 'osborn-r-o-school-district-policies',
    districtName: 'Osborn R-O School District',
    county: 'DeKalb County',
    seats: 7,
  },
  {
    slug: 'otterville-r-vi-school-district-policies',
    districtName: 'Otterville R-VI School District',
    county: 'Cooper County',
    seats: 7,
  },
  {
    slug: 'pierce-city-r-vi-school-district-policies',
    districtName: 'Pierce City R-VI School District',
    county: 'Lawrence County',
    seats: 7,
  },
  {
    slug: 'pleasant-hope-r-vi-school-district-policies',
    districtName: 'Pleasant Hope R-VI School District',
    county: 'Polk County',
    seats: 7,
  },
  {
    slug: 'roscoe-c-1-school-district-policies',
    districtName: 'Roscoe C-1 School District',
    county: 'St. Clair County',
    seats: 7,
  },
  {
    slug: 'sherwood-cass-r-viii-school-district-policies',
    districtName: 'Sherwood Cass R-VIII School District',
    county: 'Cass County',
    seats: 7,
  },
  {
    slug: 'stoutland-r-ii-school-district-policies',
    districtName: 'Stoutland R-II School District',
    county: 'Camden County',
    seats: 7,
  },
  {
    slug: 'sturgeon-r-v-school-district-policies',
    districtName: 'Sturgeon R-V School District',
    county: 'Boone County',
    seats: 7,
  },
  {
    slug: 'warsaw-r-ix-school-district-policies',
    districtName: 'Warsaw R-IX School District',
    county: 'Benton County',
    seats: 7,
  },
  {
    slug: 'wellington-napoleon-r-ix-school-district-policies',
    districtName: 'Wellington-Napoleon R-IX School District',
    county: 'Lafayette County',
    seats: 7,
  },
  {
    slug: 'west-platte-school-district-policies',
    districtName: 'West Platte R-II School District',
    county: 'Platte County',
    seats: 7,
  },
];

const HTML_MAX_BYTES = 1_500_000;
const PDF_MAX_BYTES = 12_000_000;

const ROMAN_TO_ARABIC: Readonly<Record<string, string>> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
};

const ARABIC_TO_ROMAN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(ROMAN_TO_ARABIC).map(([roman, arabic]) => [arabic, roman]),
);

const KNOWN_SLUG_OVERRIDES: Readonly<Record<string, string>> = Object.fromEntries(
  MO_EDCOUNSEL_DISTRICTS.map((d) => [d.districtName.toLowerCase(), d.slug]),
);

/** Builds the full `egs.edcounsel.law` policy portal URL for a district slug. */
export function edcounselPolicyUrl(slug: string): string {
  return `${MO_EDCOUNSEL_BASE_URL}/${slug.replace(/^\/+/u, '')}`;
}

/**
 * Generates ordered candidate EdCounsel policy slugs for a Missouri school district name,
 * handling Roman/Arabic numerals (`r-ii` <-> `r-2`), `county`/`co` abbreviations, and known
 * verified overrides (such as Jackson `r-2`, Cole Co. `cole-co-r-1`, and Osborn `r-o`).
 */
export function edcounselSlugCandidates(districtName: string): readonly string[] {
  const out: string[] = [];
  const push = (slug: string) => {
    const clean = slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/-+/gu, '-')
      .replace(/^-|-$/gu, '');
    if (clean !== '' && !out.includes(clean)) out.push(clean);
  };

  const override = KNOWN_SLUG_OVERRIDES[words(districtName).toLowerCase()];
  if (override !== undefined) push(override);

  const base = words(districtName)
    .toLowerCase()
    .replace(/\bschool district\b/gu, '')
    .replace(/\./gu, '')
    .trim();

  const withPolicies = (stem: string) => `${stem}-school-district-policies`;
  push(withPolicies(base));

  const romanToArabic = base.replace(
    /\br[\s-]+(xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gu,
    (_m, r: string) => `r-${ROMAN_TO_ARABIC[r] ?? r}`,
  );
  push(withPolicies(romanToArabic));

  const arabicToRoman = base.replace(
    /\br[\s-]+(12|11|10|[1-9])\b/gu,
    (_m, n: string) => `r-${ARABIC_TO_ROMAN[n] ?? n}`,
  );
  push(withPolicies(arabicToRoman));

  for (const variant of [base, romanToArabic, arabicToRoman]) {
    if (/\bcounty\b/u.test(variant)) {
      push(withPolicies(variant.replace(/\bcounty\b/gu, 'co')));
    }
    if (/\br[\s-]+0\b/u.test(variant)) {
      push(withPolicies(variant.replace(/\br[\s-]+0\b/gu, 'r-o')));
    }
    const strippedCode = variant.replace(/\s+[rc][\s-]+(?:[0-9]+|[ivx]+|o)\b/gu, '').trim();
    if (strippedCode !== '' && strippedCode !== variant) {
      push(withPolicies(strippedCode));
    }
  }
  return out;
}

function currentSchoolStartYear(today: string): number {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month >= 7 ? year : year - 1;
}

const SCHOOL_YEAR_RE = /\b(20\d{2})\s*[-–—/]\s*(?:(20\d{2})|(\d{2}))\b/gu;

function extractSchoolYearStarts(text: string): number[] {
  const starts: number[] = [];
  for (const match of text.matchAll(SCHOOL_YEAR_RE)) {
    const start = Number(match[1]);
    const endYear = match[2] ? Number(match[2]) : Math.floor(start / 100) * 100 + Number(match[3]);
    if (endYear === start + 1) starts.push(start);
  }
  return starts;
}

const ALLOWED_HANDBOOK_HOST_RE = /^(?:egs\.edcounsel\.law|irp\.cdn-website\.com)$/iu;
const EXCLUDED_HANDBOOK_NAME_RE =
  /\b(?:district[\s+_.-]+policies|board[\s+_.-]+operating|administrative[\s+_.-]+procedures?|employee|staff|faculty|athletic|activities|co-?curricular|transportation|bus|title[\s+_.-]+ix|grievance|code[\s+_.-]+of[\s+_.-]+conduct)\b/iu;
const LOW_PRIORITY_HANDBOOK_RE =
  /\b(?:preschool|pre-?k|early[\s+_.-]+childhood|child[\s+_.-]+lab|ec[\s+_.-]+pat)\b/iu;

/**
 * Extracts and ranks current-year Student/Parent Handbook PDF links from an EdCounsel district
 * policy portal HTML page. Rejects policy-only PDFs, staff/athletic handbooks, and stale
 * prior-year uploads.
 */
export function extractEdcounselHandbookUrls(
  html: string,
  pageUrl: string,
  today?: string,
): readonly string[] {
  const activeStart =
    today !== undefined && IsoDateSchema.safeParse(today).success
      ? currentSchoolStartYear(today)
      : null;

  const seen = new Set<string>();
  const scored: { readonly url: string; readonly dateKey: string; readonly priority: number }[] =
    [];

  for (const match of html.matchAll(/href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/giu)) {
    const rawHref = match[1];
    if (!rawHref) continue;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || !ALLOWED_HANDBOOK_HOST_RE.test(resolved.hostname)) {
      continue;
    }
    const url = resolved.href;
    if (seen.has(url)) continue;
    seen.add(url);

    let decodedName: string;
    try {
      decodedName = decodeURIComponent(resolved.pathname.replaceAll('+', ' '));
    } catch {
      decodedName = resolved.pathname.replaceAll('+', ' ');
    }
    if (!/\bhandbook\b/iu.test(decodedName)) continue;
    if (EXCLUDED_HANDBOOK_NAME_RE.test(decodedName)) continue;

    const dateMatch = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(decodedName);
    const dateKey = dateMatch?.[1] ?? '';
    const yearStarts = extractSchoolYearStarts(decodedName);

    if (activeStart !== null) {
      if (yearStarts.length > 0 && !yearStarts.includes(activeStart)) continue;
      if (dateKey !== '' && dateKey < `${String(activeStart)}-05-01`) continue;
    }

    let priority = 0;
    if (/\bstudent[\s/-]*parent\b/iu.test(decodedName)) priority += 20;
    else if (/\bstudent\b/iu.test(decodedName)) priority += 15;
    if (/\b(?:high[\s_-]*school|hs|ms-hs|elementary)\b/iu.test(decodedName)) priority += 5;
    if (LOW_PRIORITY_HANDBOOK_RE.test(decodedName)) priority -= 10;

    scored.push({ url, dateKey, priority });
  }

  scored.sort(
    (a, b) =>
      b.priority - a.priority ||
      (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0) ||
      (a.url < b.url ? -1 : a.url > b.url ? 1 : 0),
  );
  return scored.map((entry) => entry.url);
}

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

/** Parses `Adopted by the Board of Education: <date>` from the handbook cover pages. */
export function parseAdoptionDate(coverText: string): string | null {
  const lineMatch =
    /Adopted(?:\s+by\s+the\s+Board(?:\s+of\s+Education)?)?\s*:\s*([^\n\f]{4,40})/iu.exec(coverText);
  if (!lineMatch?.[1]) return null;
  const raw = words(lineMatch[1]);
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u.exec(raw);
  if (slash?.[1] && slash[2] && slash[3]) {
    const month = slash[1].padStart(2, '0');
    const day = slash[2].padStart(2, '0');
    const year = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    const iso = `${year}-${month}-${day}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const written = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(raw);
  if (written?.[1] && written[2] && written[3]) {
    const month = MONTHS[written[1].toLowerCase()];
    if (!month) return null;
    const day = written[2].padStart(2, '0');
    const iso = `${written[3]}-${month}-${day}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

export type EdcounselMember = {
  readonly name: string;
  readonly holder: HolderName;
  readonly role: string;
  readonly termStart: string | null;
  readonly termEnd: string | null;
};

export type EdcounselParseStatus = 'ok' | 'stale' | 'no_list' | 'ambiguous';

export type EdcounselParseResult = {
  readonly status: EdcounselParseStatus;
  readonly adoptionDate: string | null;
  readonly members: readonly EdcounselMember[];
  readonly skippedExpired: number;
  readonly skippedVacant: number;
  readonly skippedNonMemberStaff: number;
};

const HONORIFIC_PREFIX_RE = /^(?:(?:Mr|Mrs|Ms|Miss|Dr|Rev|Hon|Prof)\.?\s+)+/iu;
const COPYRIGHT_FOOTER_RE = /^©?\s*Copyright\s+\d{4}\s+EdCounsel.*$/iu;
const PAGE_NUM_ONLY_RE = /^\d{1,3}$/u;
const SECTION_END_RE =
  /^(?:District\s+Administrative\s+Offices?|Administrative\s+Offices?|Administrative\s+Officers?|Administrative\s+Staff|Administrative\s+Team|Building\s+Administrative|Superintendent(?:\s+Information)?|School\s+Building\s+Information|Building\s+Information|Helpful\s+Contact\s+Information|Communication\s+With\s+School|School\s+Song|Welcome(?:\s+Letter)?|Faculty|Staff\s+Directory|Teaching\s+Personnel|Mission\s+C-110-S|Academic\s+Calendar|.*?\b[A-Z]-\d{3}-[A-Z]\b)\s*$/iu;
const BOILERPLATE_START_RE =
  /^(?:The\s+role\s+of\s+the\s+District['’]s\s+Board|For\s+more\s+information\s+about\s+how\s+to\s+contact|The\s+list\s+of\s+Board\s+Members\s+is\s+included)/iu;
const BOILERPLATE_SENTENCE_RE =
  /^(?:The\s+role\s+of\s+the\s+District|the\s+major\s+decisions|decisions\s+and\s+individual|Board\.\s+The\s+Board|serve\s+the\s+District|Accordingly,|appropriate\s+District|The\s+citizens\s+of\s+the|Your\s+Board\s+of\s+Education|Directors\s+meet\s+regularly|For\s+more\s+information|visit\s+the\s+District|The\s+list\s+of\s+Board\s+Members|approve\s+policies|the\s+monumental|building\s+and\s+maintaining|efficiency\s+at\s+minimum|All\s+meetings|will\s+govern\s+the|complaints\s+or\s+concerns|and\s+individual\s+Board|major\s+decisions|that\s+will\s+best|working\s+with\s+the|Board\s+as\s+a\s+whole|to\s+make\s+decisions|point\s+of\s+contact|do\s+not\s+have\s+the\s+power|power\s+to\s+speak|community['’]s\s+public|public\s+schools|students,\s+will\s+govern|referred\s+to\s+the)/iu;
const TABLE_HEADER_RE =
  /^(?:Name\s+Office(?:\s+Term)?|Board\s+Members?\s+Position|Member\s+Office(?:\s+Term)?)$/iu;
const APPOINTED_STAFF_HEADER_RE =
  /^(?:Appointed\s+(?:Board\s+)?(?:Treasurer|Secretary|Clerk)(?:[\s/-]+(?:Treasurer|Secretary|Clerk))?|Non[- ]?Member\s+(?:Board\s+)?(?:Secretary|Treasurer)|Board\s+Secretary\s*\(Non[- ]?Member\))\s*:?$/iu;
const VACANT_OR_TBD_RE =
  /^(?:tbd|tba|vacant|vacancy|open(?:\s+seat)?|unfilled|to\s+be\s+determined|none)$/iu;
const NON_PERSON_TOKEN_RE =
  /\b(?:school|schools|elementary|middle|high|superintendent|administrative|administration|information|communication|helpful|contact|staff|district|kindergarten|registration|library|assistant|principal|counselor|office|offices|building|welcome|board|members?|position|faculty|personnel|secretary|treasurer|president|director|trustee|handbook|policies|mission|calendar|attendance|supervision|athletic|transportation|handbook|curriculum)\b/iu;

const BOARD_ROLE_PATTERN =
  '(?:Board\\s+)?(?:Vice[- ]?President|President|Treasurer|Secretary|Director|Member|Trustee|Clerk)';
const ROLE_ONLY_RE = new RegExp(`^${BOARD_ROLE_PATTERN}$`, 'iu');
const ROLE_AFTER_SEP_RE = new RegExp(
  `^(.+?)\\s*(?:,\\s*|(?<!\\bVice)\\s*[-–—]\\s*|:\\s*)(${BOARD_ROLE_PATTERN})[-–—\\s]*$`,
  'iu',
);
const ROLE_BEFORE_COLON_RE = new RegExp(`^(${BOARD_ROLE_PATTERN})\\s*:\\s*(.+)$`, 'iu');
const ROLE_BEFORE_SPACE_RE = new RegExp(`^(${BOARD_ROLE_PATTERN})\\s+(.+)$`, 'iu');
const ROLE_AFTER_SPACE_RE = new RegExp(`^(.+?)\\s+(${BOARD_ROLE_PATTERN})$`, 'iu');
const TERM_ROW_RE = new RegExp(
  `^(.+?)\\s*(?:\\((\\d{4})\\))?\\s+(${BOARD_ROLE_PATTERN})(?:\\s+(20\\d{2}))?$`,
  'iu',
);

const EXPLICIT_BOARD_STAFF_RE = /^Board\s+(?:Secretary|Treasurer|Clerk)$/iu;
const SECRETARY_OR_TREASURER_RE = /^(?:Board\s+)?(?:Secretary|Treasurer|Clerk)$/iu;

const SURNAME_PREFIXES = new Set(['mc', 'mac', 'de', 'la', 'le', 'di', 'du', 'van', 'von']);

function splitConcatenatedNames(line: string): string[] {
  // Split PDF-concatenated bare names such as "Andrew LockhartMelissa Register" while
  // preserving Scottish/Irish/compound names ("McAllister", "LaKesha", "DeMint").
  const match =
    /^([A-Z][a-z]+(?:\s+[A-Z][a-z'’-]+)?\s+[A-Z][a-z]+)([A-Z][a-z]+\s+[A-Z][a-z'’-]+)$/u.exec(line);
  if (!match?.[1] || !match[2]) return [line];
  const lastWordOfFirst = match[1].split(/\s+/u).at(-1)?.toLowerCase() ?? '';
  if (SURNAME_PREFIXES.has(lastWordOfFirst)) return [line];
  return [match[1], match[2]];
}

function splitTwoColumnHonorificRow(line: string): string[] {
  // Splits two-column PDF lines such as:
  // "Mr. Shane Bartee President Mr. Tyler French Member"
  const re = new RegExp(
    `^((?:Mr|Mrs|Ms|Miss|Dr|Rev|Hon)\\.?\\s+.+?\\s+${BOARD_ROLE_PATTERN})\\s+((?:Mr|Mrs|Ms|Miss|Dr|Rev|Hon)\\.?\\s+.+?\\s+${BOARD_ROLE_PATTERN})$`,
    'iu',
  );
  const match = re.exec(line);
  if (match?.[1] && match[2]) return [match[1], match[2]];
  return [line];
}

function titleCaseWord(word: string): string {
  if (/^(?:II|III|IV|V|VI)$/u.test(word)) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function normalizeCandidateName(raw: string): string {
  let cleaned = words(raw)
    .replace(/^[●•·▪*–—\s-]+|[–—\s-]+$/gu, '')
    .replace(HONORIFIC_PREFIX_RE, '')
    .trim();
  const lastFirst = /^([A-Z][A-Z'’-]+),\s*([A-Z][A-Z.'’-]+(?:\s+[A-Z]\.?)?)$/u.exec(cleaned);
  if (lastFirst?.[1] && lastFirst[2]) {
    cleaned = `${lastFirst[2]} ${lastFirst[1]}`;
  }
  if (/^[A-Z][A-Z .',’-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(/\s+/u)
      .map((part) => part.split('-').map(titleCaseWord).join('-'))
      .join(' ');
  }
  return cleaned;
}

function normalizeRole(raw: string): string {
  const cleaned = words(raw).replace(/^[-–—,\s]+|[-–—,\s]+$/gu, '');
  if (/^vice[- ]?president$/iu.test(cleaned)) return 'Vice President';
  if (/^board\s+vice[- ]?president$/iu.test(cleaned)) return 'Vice President';
  if (/^(?:board\s+)?president$/iu.test(cleaned)) return 'President';
  if (/^board\s+secretary$/iu.test(cleaned)) return 'Board Secretary';
  if (/^board\s+treasurer$/iu.test(cleaned)) return 'Board Treasurer';
  if (/^secretary$/iu.test(cleaned)) return 'Secretary';
  if (/^treasurer$/iu.test(cleaned)) return 'Treasurer';
  if (/^clerk$/iu.test(cleaned)) return 'Clerk';
  if (/^(?:board\s+)?director$/iu.test(cleaned)) return 'Director';
  return 'Member';
}

function isTermExpired(termEndYear: number, today: string): boolean {
  const todayYear = Number(today.slice(0, 4));
  const todayMonth = Number(today.slice(5, 7));
  if (termEndYear < todayYear) return true;
  // Missouri school board elections occur on the first Tuesday in April and new members take
  // office within 14 days (RSMo § 162.301), so a term ending in `todayYear` is expired by May.
  return termEndYear === todayYear && todayMonth >= 5;
}

function extractG100SSectionText(pdfText: string): string | null {
  // Search from the last occurrence backward so Table of Contents lines (even when a TOC page
  // number wraps onto the next line) are skipped in favor of the actual body section.
  const matches = [...pdfText.matchAll(/G-100-S/giu)];
  if (matches.length === 0) return null;

  let sectionStart = -1;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i];
    if (!m) continue;
    const lineEnd = pdfText.indexOf('\n', m.index);
    const restOfLine = pdfText
      .slice(m.index + 'G-100-S'.length, lineEnd === -1 ? m.index + 80 : lineEnd)
      .trim();
    if (/^(?:\.{2,}\s*)?\d{1,3}$/u.test(restOfLine)) continue;
    sectionStart = lineEnd === -1 ? pdfText.length : lineEnd + 1;
    break;
  }
  if (sectionStart < 0) return null;

  const tail = pdfText.slice(sectionStart, sectionStart + 4500);
  const rawLines = tail.split(/\r?\n/u);
  const collected: string[] = [];

  for (const rawLine of rawLines) {
    // Handle inline form-feeds ("Member\f© Copyright 2020 EdCounsel, LLC6").
    const parts = rawLine.split('\f');
    for (const part of parts) {
      const cleaned = words(part).replace(/^[●•·▪*\s]+/gu, '');
      if (cleaned === '') continue;
      if (COPYRIGHT_FOOTER_RE.test(cleaned) || PAGE_NUM_ONLY_RE.test(cleaned)) continue;
      if (SECTION_END_RE.test(cleaned)) {
        return collected.join('\n');
      }
      collected.push(cleaned);
    }
  }
  return collected.join('\n');
}

type RawEntry = {
  readonly rawName: string;
  readonly role: string;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly isExplicitBoardStaff: boolean;
};

function mergeWrappedAllCapsLines(lines: readonly string[]): string[] {
  const merged: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i] ?? '';
    const next = lines[i + 1] ?? '';
    const next2 = lines[i + 2] ?? '';
    // Rejoin wrapped ALL-CAPS "LAST," + "FIRST" (+ optional "VICE" + "PRESIDENT").
    if (/^[A-Z][A-Z'’-]+,$/u.test(cur) && /^[A-Z][A-Z.'’-]+$/u.test(next)) {
      let combined = `${cur} ${next}`;
      i += 1;
      if (/^VICE$/u.test(next2) && /^PRESIDENT$/u.test(lines[i + 2] ?? '')) {
        combined += ' VICE PRESIDENT';
        i += 2;
      } else if (ROLE_ONLY_RE.test(next2)) {
        combined += ` ${next2}`;
        i += 1;
      }
      merged.push(combined);
      continue;
    }
    if (/^VICE$/u.test(cur) && /^PRESIDENT$/u.test(next) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1] ?? ''} VICE PRESIDENT`;
      i += 1;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

/**
 * Parses Section `G-100-S` from an EdCounsel Missouri school district Student/Parent Handbook PDF
 * text. Enforces current school-year freshness, skips `TBD`/vacant seats and expired terms,
 * excludes non-member appointed secretary/treasurer staff lines, and rejects all contact data.
 */
export function parseEdcounselHandbookG100S(
  pdfText: string,
  opts: { readonly today: string; readonly seats?: number; readonly handbookUrl?: string },
): EdcounselParseResult {
  const seats = opts.seats ?? 7;
  const activeStart = currentSchoolStartYear(opts.today);
  const cover = pdfText.slice(0, 2200);
  const adoptionDate = parseAdoptionDate(cover);

  // Check cover text (and optional handbook URL) for stale school-year markers (2024-25, 2025-26).
  const coverYears = extractSchoolYearStarts(cover);
  const urlYears = opts.handbookUrl ? extractSchoolYearStarts(opts.handbookUrl) : [];
  const allYears = coverYears.length > 0 ? coverYears : urlYears;
  if (allYears.length > 0 && !allYears.includes(activeStart)) {
    return {
      status: 'stale',
      adoptionDate,
      members: [],
      skippedExpired: 0,
      skippedVacant: 0,
      skippedNonMemberStaff: 0,
    };
  }
  if (
    allYears.length === 0 &&
    adoptionDate !== null &&
    adoptionDate < `${String(activeStart)}-05-01`
  ) {
    return {
      status: 'stale',
      adoptionDate,
      members: [],
      skippedExpired: 0,
      skippedVacant: 0,
      skippedNonMemberStaff: 0,
    };
  }

  const section = extractG100SSectionText(pdfText);
  if (section === null || section.trim() === '') {
    return {
      status: 'no_list',
      adoptionDate,
      members: [],
      skippedExpired: 0,
      skippedVacant: 0,
      skippedNonMemberStaff: 0,
    };
  }

  const expandedLines: string[] = [];
  let skipNextAppointedStaff = false;
  let skippedNonMemberStaff = 0;

  for (const raw of section.split('\n')) {
    const line = words(raw);
    if (line === '' || TABLE_HEADER_RE.test(line)) continue;
    // Once we have already collected the board list, hitting the standard EdCounsel governance
    // boilerplate ends Section G-100-S cleanly before any subsequent building/staff directory.
    if (BOILERPLATE_START_RE.test(line)) {
      if (expandedLines.length >= 3) break;
      skipNextAppointedStaff = false;
      continue;
    }
    if (BOILERPLATE_SENTENCE_RE.test(line)) {
      skipNextAppointedStaff = false;
      continue;
    }
    if (APPOINTED_STAFF_HEADER_RE.test(line)) {
      skipNextAppointedStaff = true;
      continue;
    }
    if (skipNextAppointedStaff) {
      skipNextAppointedStaff = false;
      skippedNonMemberStaff += 1;
      continue;
    }
    if (looksPersonal(line)) continue;
    // Skip prose sentences (long lines ending with sentence punctuation or containing URLs).
    if (
      line.length > 90 ||
      /https?:\/\//iu.test(line) ||
      /\b(?:elect\s+a\s+board|board\s+members\s+is\s+included)\b/iu.test(line)
    ) {
      continue;
    }
    for (const col of splitTwoColumnHonorificRow(line)) {
      for (const piece of splitConcatenatedNames(col)) {
        expandedLines.push(piece);
      }
    }
  }

  const candidateLines = mergeWrappedAllCapsLines(expandedLines);
  const rawEntries: RawEntry[] = [];
  let skippedVacant = 0;

  for (const line of candidateLines) {
    if (looksPersonal(line)) continue;

    let rawName: string | null = null;
    let rawRole = 'Member';
    let termStart: string | null = null;
    let termEnd: string | null = null;

    // 1. Table row with optional "(YYYY)" start year and trailing "YYYY" term end (Blue Eye).
    const termMatch = TERM_ROW_RE.exec(line);
    if (
      termMatch?.[1] &&
      termMatch[3] &&
      (termMatch[2] !== undefined || termMatch[4] !== undefined)
    ) {
      rawName = termMatch[1];
      rawRole = termMatch[3];
      termStart = termMatch[2] ?? null;
      termEnd = termMatch[4] ?? null;
    } else {
      // 2. Role: Name
      const beforeColon = ROLE_BEFORE_COLON_RE.exec(line);
      // 3. Name, Role / Name - Role / Name—Role
      const afterSep = ROLE_AFTER_SEP_RE.exec(line);
      // 4. Role Name (Blair Oaks)
      const beforeSpace = ROLE_BEFORE_SPACE_RE.exec(line);
      // 5. Name Role (Roscoe, NE Randolph, Otterville)
      const afterSpace = ROLE_AFTER_SPACE_RE.exec(line);

      if (beforeColon?.[1] && beforeColon[2]) {
        rawRole = beforeColon[1];
        rawName = beforeColon[2];
      } else if (afterSep?.[1] && afterSep[2]) {
        rawName = afterSep[1];
        rawRole = afterSep[2];
      } else if (beforeSpace?.[1] && beforeSpace[2]) {
        rawRole = beforeSpace[1];
        rawName = beforeSpace[2];
      } else if (afterSpace?.[1] && afterSpace[2]) {
        rawName = afterSpace[1];
        rawRole = afterSpace[2];
      } else if (!ROLE_ONLY_RE.test(line)) {
        rawName = line;
        rawRole = 'Member';
      }
    }

    if (rawName === null) continue;
    const cleanedName = normalizeCandidateName(rawName);
    if (cleanedName === '') continue;
    if (VACANT_OR_TBD_RE.test(cleanedName)) {
      skippedVacant += 1;
      continue;
    }

    const normalizedRole = normalizeRole(rawRole);
    const isExplicitBoardStaff = EXPLICIT_BOARD_STAFF_RE.test(words(rawRole));
    rawEntries.push({
      rawName: cleanedName,
      role: normalizedRole,
      termStart,
      termEnd,
      isExplicitBoardStaff,
    });
  }

  // Validate names and deduplicate by canonical name key.
  const validated: (RawEntry & { readonly holder: HolderName })[] = [];
  const seenKeys = new Set<string>();
  for (const entry of rawEntries) {
    if (looksPersonal(entry.rawName) || NON_PERSON_TOKEN_RE.test(entry.rawName)) continue;
    const holder = holderName(entry.rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(entry.rawName, holder)
    ) {
      continue;
    }
    const nk = nameKey(holder.first, holder.last);
    if (nk === null || seenKeys.has(nk)) continue;
    seenKeys.add(nk);
    validated.push({ ...entry, holder });
  }

  if (validated.length === 0) {
    return {
      status: 'no_list',
      adoptionDate,
      members: [],
      skippedExpired: 0,
      skippedVacant,
      skippedNonMemberStaff,
    };
  }

  // Handle 8- or 9-name lists on a 7-seat board (RSMo § 162.301 allows non-member secretary
  // and/or treasurer). Never emit a non-member staff officer.
  let boardEntries = validated;
  if (boardEntries.length + skippedVacant > seats) {
    // Pass 1: drop entries explicitly titled "Board Secretary" / "Board Treasurer".
    const explicitStaff = boardEntries.filter((e) => e.isExplicitBoardStaff);
    if (explicitStaff.length > 0) {
      skippedNonMemberStaff += explicitStaff.length;
      boardEntries = boardEntries.filter((e) => !e.isExplicitBoardStaff);
    }
  }
  if (boardEntries.length + skippedVacant > seats) {
    // Pass 2: if other members carry term end dates and a Secretary/Treasurer/Clerk lacks one,
    // that termless officer is the non-member staff officer (e.g., Blue Eye R-V).
    const hasTerms = boardEntries.filter((e) => e.termEnd !== null).length >= seats;
    if (hasTerms) {
      const termlessStaff = boardEntries.filter(
        (e) => e.termEnd === null && SECRETARY_OR_TREASURER_RE.test(e.role),
      );
      if (termlessStaff.length > 0) {
        skippedNonMemberStaff += termlessStaff.length;
        boardEntries = boardEntries.filter(
          (e) => !(e.termEnd === null && SECRETARY_OR_TREASURER_RE.test(e.role)),
        );
      }
    }
  }
  if (boardEntries.length + skippedVacant > seats) {
    // Pass 3: drop remaining Secretary / Treasurer / Clerk entries so we never guess which of
    // two officers is the outsider under RSMo § 162.301 (e.g., 9 -> 7 or 8 -> 6 sure members).
    const officers = boardEntries.filter((e) => SECRETARY_OR_TREASURER_RE.test(e.role));
    if (officers.length > 0) {
      skippedNonMemberStaff += officers.length;
      boardEntries = boardEntries.filter((e) => !SECRETARY_OR_TREASURER_RE.test(e.role));
    }
  }

  if (boardEntries.length > seats || boardEntries.length < 3) {
    return {
      status: boardEntries.length > seats ? 'ambiguous' : 'no_list',
      adoptionDate,
      members: [],
      skippedExpired: 0,
      skippedVacant,
      skippedNonMemberStaff,
    };
  }

  // Reject any individual member whose printed term has already expired.
  const currentMembers: EdcounselMember[] = [];
  let skippedExpired = 0;
  for (const entry of boardEntries) {
    if (entry.termEnd !== null && /^\d{4}$/u.test(entry.termEnd)) {
      if (isTermExpired(Number(entry.termEnd), opts.today)) {
        skippedExpired += 1;
        continue;
      }
    }
    currentMembers.push({
      name: entry.holder.full,
      holder: entry.holder,
      role: entry.role,
      termStart: entry.termStart,
      termEnd: entry.termEnd,
    });
  }

  if (currentMembers.length === 0) {
    return {
      status: 'stale',
      adoptionDate,
      members: [],
      skippedExpired,
      skippedVacant,
      skippedNonMemberStaff,
    };
  }

  return {
    status: 'ok',
    adoptionDate,
    members: currentMembers,
    skippedExpired,
    skippedVacant,
    skippedNonMemberStaff,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Fetches and parses Section `G-100-S` school board rosters across known Missouri EdCounsel
 * districts through the pipeline fetcher.
 */
export async function readMoEdcounselSchoolBoards(
  ctx: RunContext,
  opts: {
    readonly districts?: readonly MoEdcounselDistrict[];
    readonly extractPdf?: (bytes: Uint8Array, url?: string) => Promise<{ readonly text: string }>;
  } = {},
): Promise<DirectoryRead> {
  const directory = MO_EDCOUNSEL_SCHOOL_BOARDS.key;
  const districts = opts.districts ?? MO_EDCOUNSEL_DISTRICTS;
  const pdfReader = opts.extractPdf ?? extractPdfText;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documentsRead = 0;

  for (const district of districts) {
    const portalUrl = edcounselPolicyUrl(district.slug);
    const portal = await fetchBody(ctx, portalUrl, {
      class: 'adapter',
      maxBytes: HTML_MAX_BYTES,
      state: 'MO',
    });
    if (portal.kind !== 'ok') {
      if (portal.kind === 'refused') refused.push(portalUrl);
      else failed.push(portalUrl);
      unread.push(`${district.districtName} | portal_${portal.kind}`);
      continue;
    }

    const html = new TextDecoder('utf-8').decode(portal.bytes);
    const handbookUrls = extractEdcounselHandbookUrls(html, portal.finalUrl, ctx.today);
    if (handbookUrls.length === 0) {
      unread.push(`${district.districtName} | no_current_handbook`);
      continue;
    }

    let resolved = false;
    for (const handbookUrl of handbookUrls.slice(0, 3)) {
      const pdfFile = await fetchBody(ctx, handbookUrl, {
        class: 'adapter',
        maxBytes: PDF_MAX_BYTES,
        state: 'MO',
      });
      if (pdfFile.kind !== 'ok') {
        unread.push(`${district.districtName} | pdf_${pdfFile.kind}`);
        continue;
      }

      let extracted: { readonly text: string };
      try {
        extracted = await pdfReader(pdfFile.bytes, pdfFile.finalUrl);
      } catch {
        unread.push(`${district.districtName} | pdf_extract_error`);
        continue;
      }

      const parsed = parseEdcounselHandbookG100S(extracted.text, {
        today: ctx.today,
        seats: district.seats,
        handbookUrl: pdfFile.finalUrl,
      });

      if (parsed.status === 'no_list') {
        continue;
      }
      if (parsed.status === 'stale') {
        unread.push(`${district.districtName} | stale_handbook`);
        resolved = true;
        break;
      }
      if (parsed.status !== 'ok') {
        unread.push(`${district.districtName} | ${parsed.status}`);
        resolved = true;
        break;
      }

      documentsRead += 1;

      for (const member of parsed.members) {
        rawRows.push(
          directoryRow({
            directory,
            unit: {
              state: 'MO',
              name: district.districtName,
              kind: 'school_district',
              county: district.county,
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            holder: member.holder,
            role: member.role,
            termStart: member.termStart,
            termEnd: member.termEnd,
            selection: 'elected',
            sourceUrl: pdfFile.finalUrl,
            quote: words(`${district.districtName} | G-100-S | ${member.name} | ${member.role}`),
            readOn: ctx.today,
            asOf: parsed.adoptionDate,
          }),
        );
      }
      resolved = true;
      break;
    }

    if (!resolved) {
      unread.push(`${district.districtName} | no_g100s_list`);
    }
  }

  if (rawRows.length === 0) {
    if (refused.length === districts.length && districts.length > 0) {
      return readFailure(directory, {
        kind: 'refused',
        url: MO_EDCOUNSEL_SCHOOL_BOARDS.url,
        status: null,
      });
    }
    return { kind: 'format', directory, url: MO_EDCOUNSEL_SCHOOL_BOARDS.url };
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );

  const cleaned = cleanRows(rawRows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documentsRead, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
