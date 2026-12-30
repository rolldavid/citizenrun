// Minnesota `.gov` township board-page discovery and parser (`mn-dotgov-town-pages`).
//
// Selects Minnesota local `.gov` town/township domains from CISA's dotgov registry that are not
// already covered by `MN_CHECKED_TOWN_PAGES`, fetches each town's home page plus at most one
// discovered board/officials page, enforces county disambiguation for multi-county Minnesota
// township namesakes, accepts only elected board/officer roles (Supervisor, Chair, Vice Chair,
// Clerk, Treasurer), rejects staff/advisory roles and expired terms, and strips all inline PII.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { DOTGOV_URL, readDotgov } from '../dotgov.ts';
import type { DotgovRow } from '../dotgov.ts';
import { MN_CHECKED_TOWN_PAGES } from './mn-town-board-pages.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-dotgov-town-pages'] as const;

export const MN_DOTGOV_TOWN_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota .gov Township Official Board Pages',
  publisher: 'Minnesota townships (discovered via CISA .gov registry)',
  url: DOTGOV_URL,
  hosts: ['raw.githubusercontent.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: DOTGOV_URL,
    sentence:
      'Official Minnesota township .gov websites enumerated from the public CISA dotgov-data registry; fetches home page and at most one board/officials page per town.',
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termEnd',
    'selection',
    'unitSite',
    'bodyPage',
  ],
  notes:
    'Discovers uncovered Minnesota township .gov domains from CISA dotgov-data, enforces county disambiguation for ambiguous multi-county town names, accepts only Supervisor/Chair/Vice Chair/Clerk/Treasurer, rejects planning/zoning/road/staff roles and expired terms, and strips all contact data.',
};

/** All 87 Minnesota counties for strict page-level county confirmation. */
const MN_COUNTIES: ReadonlySet<string> = new Set([
  'Aitkin',
  'Anoka',
  'Becker',
  'Beltrami',
  'Benton',
  'Big Stone',
  'Blue Earth',
  'Brown',
  'Carlton',
  'Carver',
  'Cass',
  'Chippewa',
  'Chisago',
  'Clay',
  'Clearwater',
  'Cook',
  'Cottonwood',
  'Crow Wing',
  'Dakota',
  'Dodge',
  'Douglas',
  'Faribault',
  'Fillmore',
  'Freeborn',
  'Goodhue',
  'Grant',
  'Hennepin',
  'Houston',
  'Hubbard',
  'Isanti',
  'Itasca',
  'Jackson',
  'Kanabec',
  'Kandiyohi',
  'Kittson',
  'Koochiching',
  'Lac qui Parle',
  'Lake',
  'Lake of the Woods',
  'Le Sueur',
  'Lincoln',
  'Lyon',
  'Mahnomen',
  'Marshall',
  'Martin',
  'McLeod',
  'Meeker',
  'Mille Lacs',
  'Morrison',
  'Mower',
  'Murray',
  'Nicollet',
  'Nobles',
  'Norman',
  'Olmsted',
  'Otter Tail',
  'Pennington',
  'Pine',
  'Pipestone',
  'Polk',
  'Pope',
  'Ramsey',
  'Red Lake',
  'Redwood',
  'Renville',
  'Rice',
  'Rock',
  'Roseau',
  'Scott',
  'Sherburne',
  'Sibley',
  'St. Louis',
  'Stearns',
  'Steele',
  'Stevens',
  'Swift',
  'Todd',
  'Traverse',
  'Wabasha',
  'Wadena',
  'Waseca',
  'Washington',
  'Watonwan',
  'Wilkin',
  'Winona',
  'Wright',
  'Yellow Medicine',
]);

const MN_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map([
  ...[...MN_COUNTIES].map((c): readonly [string, string] => [c.toLowerCase(), c]),
  ['saint louis', 'St. Louis'],
  ['st louis', 'St. Louis'],
]);

/**
 * Multi-county Minnesota township namesakes requiring explicit county confirmation on the page
 * (or dotgov city/county hint corroborated by the page text) before emitting rows.
 */
export const MN_AMBIGUOUS_TOWN_NAMES: ReadonlySet<string> = new Set([
  'Albion',
  'Alton',
  'Arlington',
  'Aurora',
  'Bear Creek',
  'Bellevue',
  'Benton',
  'Bergen',
  'Birch',
  'Bloomfield',
  'Bradford',
  'Brookfield',
  'Buffalo',
  'Cambridge',
  'Camden',
  'Canton',
  'Cedar Lake',
  'Center',
  'Chester',
  'Clear Lake',
  'Clinton',
  'Columbia',
  'Concord',
  'Dayton',
  'Deerfield',
  'Delaware',
  'Dover',
  'Eden',
  'Elba',
  'Elm Creek',
  'Eureka',
  'Fairfield',
  'Fairview',
  'Florence',
  'Forest',
  'Fountain',
  'Franklin',
  'Freedom',
  'Fremont',
  'Garfield',
  'Geneva',
  'Germantown',
  'Glendale',
  'Grant',
  'Greenfield',
  'Greenwood',
  'Harmony',
  'Hartford',
  'Helena',
  'Highland',
  'Home',
  'Hope',
  'Independence',
  'Island Lake',
  'Jackson',
  'Jefferson',
  'King',
  'Kingston',
  'Lakeview',
  'Lansing',
  'Liberty',
  'Lima',
  'Lincoln',
  'Linden',
  'Logan',
  'Long Lake',
  'Lowell',
  'Madison',
  'Manchester',
  'Maple',
  'Marion',
  'Marshall',
  'Martin',
  'May',
  'Minden',
  'Monroe',
  'Moose Lake',
  'Morgan',
  'Mound',
  'Nelson',
  'New Haven',
  'Newton',
  'Norway',
  'Oakland',
  'Oakwood',
  'Osceola',
  'Oxford',
  'Palmyra',
  'Parker',
  'Perry',
  'Pine Lake',
  'Plainview',
  'Pleasant Valley',
  'Preston',
  'Princeton',
  'Quincy',
  'Randolph',
  'Richland',
  'Richmond',
  'Riverside',
  'Rock Creek',
  'Rockford',
  'Rockville',
  'Roosevelt',
  'Rose',
  'Royalton',
  'Salem',
  'Sand Creek',
  'Saratoga',
  'Sharon',
  'Shelby',
  'Sheldon',
  'Sheridan',
  'Sherman',
  'Silver Creek',
  'Silver Lake',
  'Somerset',
  'Spring Lake',
  'Springfield',
  'Stanton',
  'Star Lake',
  'Sterling',
  'Stockholm',
  'Summit',
  'Sumner',
  'Sylvan',
  'Taylor',
  'Troy',
  'Turtle Lake',
  'Twin Lakes',
  'Union',
  'Verona',
  'Victor',
  'Vienna',
  'Waltham',
  'Warren',
  'Warsaw',
  'Washington',
  'Waterford',
  'Waterloo',
  'Watertown',
  'Waverly',
  'Webster',
  'Wellington',
  'Westfield',
  'Wheatland',
  'White Oak',
  'Whitewater',
  'Wilmington',
  'Wilson',
  'Wilton',
  'Windsor',
  'Winfield',
  'Woodland',
  'Woodside',
  'Woodville',
  'York',
]);

const AMBIGUOUS_LOWER: ReadonlySet<string> = new Set(
  [...MN_AMBIGUOUS_TOWN_NAMES].map((name) => name.toLowerCase()),
);

/** True when a Minnesota township name occurs in more than one county. */
export function isAmbiguousMnTownName(townName: string): boolean {
  const normalized = words(townName)
    .replace(/\b(?:township|town\s+of)\b/giu, '')
    .trim()
    .toLowerCase();
  return AMBIGUOUS_LOWER.has(normalized);
}

const COVERED_HOSTS: ReadonlySet<string> = new Set(
  MN_CHECKED_TOWN_PAGES.map((page) =>
    new URL(page.url).hostname.toLowerCase().replace(/^www\./u, ''),
  ),
);

const EXCLUDED_ORG_RE =
  /\b(?:city\s+of|county|school\s+district|independent\s+school|watershed|soil\s+and\s+water|swcd|fire\s+district|fire\s+department|water\s+district|sanitary|hospital|housing|library|transit|port\s+authority|economic\s+development|regional|tribal|band\s+of|community\s+of|reservation)\b/iu;

const TOWNSHIP_INDICATOR_RE = /\b(?:township|twp\.?|town\s+of)\b/iu;

const DOMAIN_TOWNSHIP_HINT_RE = /(?:township|twp|^townof|-town(?:mn)?\.gov$)/iu;

export type MnDotgovTownSpec = {
  readonly domain: string;
  readonly homeUrl: string;
  readonly townName: string;
  readonly organization: string;
  readonly cityHint: string | null;
  readonly countyHint: string | null;
};

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./u, '');
}

function titleCaseTown(raw: string): string {
  return words(raw)
    .split(' ')
    .filter((w) => w !== '')
    .map((word) => {
      if (/^st\.?$/iu.test(word)) return 'St.';
      const lower = word.toLowerCase();
      if (lower === 'of' || lower === 'and') return lower;
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
}

function extractTownNameFromDotgov(row: DotgovRow): string | null {
  const org = words(row.organization);
  const twpSuffix = /^(.+?)\s+(?:Township|Twp\.?)(?:\s*,.*|\s+MN|\s+Minnesota)?$/iu.exec(org);
  if (twpSuffix?.[1] !== undefined) {
    const cleaned = words(twpSuffix[1].replace(/^Town\s+of\s+/iu, ''));
    if (cleaned !== '') return titleCaseTown(cleaned);
  }
  const townOf =
    /^Town\s+of\s+([A-Za-z][A-Za-z'.\s-]{1,40}?)(?:\s*,.*|\s+MN|\s+Minnesota)?$/iu.exec(org);
  if (townOf?.[1] !== undefined) {
    const cleaned = words(townOf[1].replace(/\s+Township$/iu, ''));
    if (cleaned !== '') return titleCaseTown(cleaned);
  }
  return null;
}

function extractCountyHintFromOrg(org: string): string | null {
  const match = /\b([A-Za-z.]+(?:\s+[A-Za-z]+){0,2})\s+County\b/iu.exec(org);
  if (match?.[1] === undefined) return null;
  const candidate = words(match[1]).toLowerCase();
  const direct = MN_COUNTY_BY_LOWER.get(candidate);
  if (direct !== undefined) return direct;
  const last = candidate.split(' ').pop() ?? '';
  return MN_COUNTY_BY_LOWER.get(last) ?? null;
}

/**
 * Selects Minnesota local `.gov` town/township sites from CISA `DotgovRow` records that are not
 * already covered in `MN_CHECKED_TOWN_PAGES`.
 */
export function selectUncoveredMnDotgovTowns(
  dotgovRows: readonly DotgovRow[],
): readonly MnDotgovTownSpec[] {
  const out: MnDotgovTownSpec[] = [];
  const seenHosts = new Set<string>();

  for (const row of dotgovRows) {
    if (row.state.toUpperCase() !== 'MN') continue;
    const host = normalizeHost(row.domain);
    if (!host.endsWith('.gov')) continue;
    if (COVERED_HOSTS.has(host) || seenHosts.has(host)) continue;

    if (EXCLUDED_ORG_RE.test(row.organization)) continue;
    const isTownship =
      TOWNSHIP_INDICATOR_RE.test(row.organization) || DOMAIN_TOWNSHIP_HINT_RE.test(host);
    if (!isTownship) continue;

    const townName = extractTownNameFromDotgov(row);
    if (townName === null) continue;

    seenHosts.add(host);
    out.push({
      domain: host,
      homeUrl: `https://${host}/`,
      townName,
      organization: row.organization,
      cityHint: row.city,
      countyHint: extractCountyHintFromOrg(row.organization),
    });
  }

  return out.sort(
    (a, b) => a.townName.localeCompare(b.townName) || a.domain.localeCompare(b.domain),
  );
}

// --- Board Page Link Discovery -------------------------------------------------------------------

const BOARD_LINK_REJECT_HREF_RE =
  /(?:^(?:mailto|tel|javascript):|\.(?:pdf|docx?|xlsx?|png|jpe?g|gif|svg|zip)(?:$|[?#])|\/(?:minutes|agendas?|calendar|events|news|forms?|permits?|ordinances?|zoning|planning|roads?|elections?|taxes?|budgets?|documents?|archive)\b)/iu;

const BOARD_LINK_REJECT_TEXT_RE =
  /\b(?:minutes|agendas?|calendar|events|news|forms?|permits?|ordinances?|zoning|planning|roads?|maintenance|budget|tax|download|pdf|archive|meeting\s+schedule)\b/iu;

function scoreBoardCandidate(hrefPath: string, linkText: string): number {
  if (BOARD_LINK_REJECT_HREF_RE.test(hrefPath) || BOARD_LINK_REJECT_TEXT_RE.test(linkText)) {
    return 0;
  }
  const combined = `${hrefPath} ${linkText}`.toLowerCase();
  if (/\b(?:board[- ]of[- ]supervisors|town[- ]board|township[- ]board)\b/u.test(combined)) {
    return 100;
  }
  if (
    /\b(?:elected[- ]officials|township[- ]officials|town[- ]officials|officials|supervisors|officers)\b/u.test(
      combined,
    )
  ) {
    return 90;
  }
  if (/\b(?:board[- ]members?|board)\b/u.test(combined)) {
    return 75;
  }
  if (/\b(?:government|leadership|directory)\b/u.test(combined)) {
    return 55;
  }
  if (/\b(?:contact(?:-us|\s+us)?|about(?:-us|\s+us)?)\b/u.test(combined)) {
    return 35;
  }
  return 0;
}

/**
 * Discovers at most one same-site board/officials page link from a Minnesota township's home page.
 * Returns `null` when no suitable internal link is found or the only match is the home page itself.
 */
export function discoverMnBoardPageLink(homeHtml: string, baseUrl: string): string | null {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  const baseHost = normalizeHost(base.hostname);
  const baseNorm = `${base.origin}${base.pathname.replace(/\/+$/u, '')}`;

  const $ = load(homeHtml);
  let bestUrl: string | null = null;
  let bestScore = 0;

  $('a[href]').each((_, el) => {
    const rawHref = $(el).attr('href')?.trim();
    if (!rawHref || rawHref.startsWith('#')) return;
    if (BOARD_LINK_REJECT_HREF_RE.test(rawHref)) return;

    let resolved: URL;
    try {
      resolved = new URL(rawHref, base);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (normalizeHost(resolved.hostname) !== baseHost) return;

    resolved.hash = '';
    const resolvedNorm = `${resolved.origin}${resolved.pathname.replace(/\/+$/u, '')}`;
    if (resolvedNorm === baseNorm && resolved.search === '') return;

    const text = words($(el).text());
    const score = scoreBoardCandidate(`${resolved.pathname} ${resolved.search}`, text);
    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved.toString().replace(/^http:\/\//iu, 'https://');
    }
  });

  return bestScore > 0 ? bestUrl : null;
}

// --- Inline PII Stripping & Role / Term Guards ---------------------------------------------------

const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const INLINE_PHONE_RE =
  /(?:\(\s*(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\s*\)|(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\b)/gu;
const INLINE_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;

function stripMnInlinePii(text: string): string {
  return text
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .replace(INLINE_PO_BOX_RE, ' ')
    .replace(INLINE_STREET_RE, ' ');
}

const SKIP_ROLE_RE =
  /\b(?:deputy|assistant|planning|zoning|road|maintenance|interim|acting|appointed|staff|employee|assessor|attorney|lawyer|engineer|building\s+official|inspector|fire\s+warden|fire\s+chief|weed\s+inspector|animal\s+control|cemetery|constable|moderator|administrator|manager|secretary|operator|gravel|snowplow|grader)\b/iu;

const UNSAFE_NAME_RE =
  /\b(?:unknown|vacant|vacancy|none|open|unfilled|pending|tbd|appointed|interim|acting|deputy|planning|zoning|road|maintenance|township|board|supervisors?|clerk|treasurer|chair(?:man|woman|person)?|contact|email|phone|office|hours|town\s+hall|city\s+hall|meetings?)\b/iu;

const MARCH_TERM_END_BY_YEAR: Readonly<Record<number, string>> = Object.freeze({
  2025: '2025-03-11',
  2026: '2026-03-10',
  2027: '2027-03-09',
  2028: '2028-03-14',
  2029: '2029-03-13',
  2030: '2030-03-12',
});

type ParsedRole = {
  readonly officeTitle: 'Supervisor' | 'Clerk' | 'Treasurer';
  readonly role: 'Chair' | 'Vice Chair' | null;
};

function classifyMnRole(rawRole: string): ParsedRole | null {
  const cleaned = words(rawRole);
  if (cleaned === '' || SKIP_ROLE_RE.test(cleaned)) return null;
  if (/\bvice\s*chair(?:man|woman|person)?\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: 'Vice Chair' };
  }
  if (/\bchair(?:man|woman|person)?\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: 'Chair' };
  }
  if (/\bsupervisor\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: null };
  }
  if (/\bclerk\b/iu.test(cleaned) && !/\btreasurer\b/iu.test(cleaned)) {
    return { officeTitle: 'Clerk', role: null };
  }
  if (/\btreasurer\b/iu.test(cleaned) && !/\bclerk\b/iu.test(cleaned)) {
    return { officeTitle: 'Treasurer', role: null };
  }
  return null;
}

type ParsedTermResult =
  { readonly kind: 'ok'; readonly value: string | null } | { readonly kind: 'expired' };

function parseMnTermEnd(text: string, readOn: string): ParsedTermResult {
  const rangeMatch = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  const expiresMatch =
    /\b(?:term\s+(?:ends?|expires?|exp\.?|through|until)|expires?|exp\.?|ends?)\s*:?\s*(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|nov(?:ember)?|dec(?:ember)?)\s*(?:\d{1,2},?\s*)?)?(20\d{2})\b/iu.exec(
      text,
    );
  const monthYearMatch = /\b(mar(?:ch)?|dec(?:ember)?)\s+(20\d{2})\b/iu.exec(text);

  const endYearStr = rangeMatch?.[2] ?? expiresMatch?.[2] ?? monthYearMatch?.[2] ?? null;
  if (endYearStr === null) return { kind: 'ok', value: null };

  const endYear = Number(endYearStr);
  if (!Number.isFinite(endYear) || endYear < 2000 || endYear > 2040) {
    return { kind: 'expired' };
  }

  const explicitMonth = (expiresMatch?.[1] ?? monthYearMatch?.[1] ?? '').toLowerCase();
  const iso = explicitMonth.startsWith('dec')
    ? `${String(endYear)}-12-31`
    : (MARCH_TERM_END_BY_YEAR[endYear] ?? `${String(endYear)}-03-10`);

  if (iso < readOn) return { kind: 'expired' };
  return { kind: 'ok', value: iso };
}

function extractPageMnCounties(pageText: string): readonly string[] {
  const found = new Set<string>();
  const matches = pageText.matchAll(/\b([A-Za-z.]+(?:\s+[A-Za-z]+){0,3})\s+County\b/giu);
  for (const match of matches) {
    const raw = words(match[1] ?? '');
    if (raw === '') continue;
    const tokens = raw.split(' ');
    for (let len = Math.min(4, tokens.length); len >= 1; len -= 1) {
      const suffix = tokens
        .slice(tokens.length - len)
        .join(' ')
        .toLowerCase();
      const canonical = MN_COUNTY_BY_LOWER.get(suffix);
      if (canonical !== undefined) {
        found.add(canonical);
        break;
      }
    }
  }
  return [...found];
}

function resolveMnCountyGuard(
  pageText: string,
  spec: MnDotgovTownSpec,
):
  | { readonly ok: true; readonly county: string | null }
  | { readonly ok: false; readonly reason: string } {
  const pageCounties = extractPageMnCounties(pageText);
  const ambiguous = isAmbiguousMnTownName(spec.townName);

  // Conflicting multiple Minnesota counties printed on the page -> hold.
  if (pageCounties.length > 1) {
    return { ok: false, reason: 'conflicting_counties' };
  }

  const pageCounty = pageCounties[0] ?? null;

  // If dotgov org already carried a county hint and the page prints a different county -> hold.
  if (spec.countyHint !== null && pageCounty !== null && spec.countyHint !== pageCounty) {
    return { ok: false, reason: 'county_mismatch' };
  }

  if (ambiguous) {
    if (pageCounty !== null) {
      return { ok: true, county: pageCounty };
    }
    // Allow dotgov countyHint ONLY when confirmed by dotgov cityHint matching page text.
    if (spec.countyHint !== null && spec.cityHint !== null) {
      const cityPattern = new RegExp(
        `\\b${spec.cityHint.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`,
        'iu',
      );
      if (cityPattern.test(pageText)) {
        return { ok: true, county: spec.countyHint };
      }
    }
    return { ok: false, reason: 'ambiguous_county' };
  }

  return { ok: true, county: pageCounty ?? spec.countyHint ?? null };
}

function cleanMnPersonName(raw: string) {
  const stripped = words(stripMnInlinePii(raw))
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\b(?:term\s+(?:ends?|expires?|through|until)|expires?|exp\.?|20\d{2}).*$/iu, '')
    .replace(/^[,:\-–—\s]+|[,:\-–—\s]+$/gu, '')
    .trim();
  const holder = holderName(stripped);
  if (holder === null || holder.full !== stripped) return null;
  if (UNSAFE_NAME_RE.test(stripped) || hasUnsafeComma(stripped, holder)) return null;
  return holder;
}

export type ParseMnDotgovTownPageResult = {
  readonly rows: readonly DirectoryRow[];
  readonly county: string | null;
  readonly droppedContact: number;
  readonly heldReason: string | null;
};

/**
 * Parses one Minnesota `.gov` township HTML page into `DirectoryRow` records.
 * Enforces county disambiguation for multi-county namesakes, strict role filtering, expired-term
 * rejection, and immediate in-memory PII stripping.
 */
export function parseMnDotgovTownPageHtml(
  html: string,
  spec: MnDotgovTownSpec,
  opts: { readonly readOn: string; readonly sourceUrl: string },
): ParseMnDotgovTownPageResult {
  const $ = load(html);
  $('script, style, noscript').remove();
  const fullPageText = words($.root().text());

  const countyCheck = resolveMnCountyGuard(fullPageText, spec);
  if (!countyCheck.ok) {
    return { rows: [], county: null, droppedContact: 0, heldReason: countyCheck.reason };
  }

  $('nav, footer').remove();

  type RawEntry = {
    readonly roleText: string;
    readonly nameText: string;
    readonly fullLine: string;
  };
  const entries: RawEntry[] = [];

  // 1. Table rows
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((c) => words($(c).text()))
      .filter((t) => t !== '');
    if (cells.length < 2) return;
    const joined = cells.join(' | ');
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    if (classifyMnRole(c0) !== null) {
      entries.push({ roleText: c0, nameText: c1, fullLine: joined });
    } else if (classifyMnRole(c1) !== null) {
      entries.push({ roleText: c1, nameText: c0, fullLine: joined });
    }
  });

  // 2. Definition lists
  $('dt').each((_, dt) => {
    const term = words($(dt).text());
    const dd = words($(dt).next('dd').text());
    if (term === '' || dd === '') return;
    const joined = `${term}: ${dd}`;
    if (classifyMnRole(term) !== null) {
      entries.push({ roleText: term, nameText: dd, fullLine: joined });
    } else if (classifyMnRole(dd) !== null) {
      entries.push({ roleText: dd, nameText: term, fullLine: joined });
    }
  });

  // 3. Paragraphs / list items / simple blocks
  $('p, li, div.official, div.member, div.board-member').each((_, el) => {
    if ($(el).find('tr, dt, p, li').length > 0) return;
    const line = words($(el).text());
    if (line === '' || line.length > 260) return;

    const roleFirst =
      /^((?:town(?:ship)?\s+)?(?:vice\s*chair(?:man|woman|person)?|chair(?:man|woman|person)?|supervisor(?:\s+(?:seat\s+)?[A-E1-5])?|clerk|treasurer)(?:\s*\/\s*(?:chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|supervisor))?)\s*[:\-–—,]\s*(.+)$/iu.exec(
        line,
      );
    if (roleFirst?.[1] !== undefined && roleFirst[2] !== undefined) {
      entries.push({ roleText: roleFirst[1], nameText: roleFirst[2], fullLine: line });
      return;
    }

    const nameFirst =
      /^([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s*[:\-–—,]\s*((?:town(?:ship)?\s+)?(?:vice\s*chair(?:man|woman|person)?|chair(?:man|woman|person)?|supervisor(?:\s+(?:seat\s+)?[A-E1-5])?|clerk|treasurer).*)$/iu.exec(
        line,
      );
    if (nameFirst?.[1] !== undefined && nameFirst[2] !== undefined) {
      entries.push({ roleText: nameFirst[2], nameText: nameFirst[1], fullLine: line });
    }
  });

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (SKIP_ROLE_RE.test(entry.roleText)) continue;
    const firstCol = entry.fullLine.split('|')[0] ?? '';
    if (SKIP_ROLE_RE.test(firstCol)) continue;

    const classified = classifyMnRole(entry.roleText);
    if (classified === null) continue;

    const holder = cleanMnPersonName(entry.nameText);
    if (holder === null) continue;

    const termCheck = parseMnTermEnd(entry.fullLine, opts.readOn);
    if (termCheck.kind === 'expired') continue;

    const dedupeKey = `${classified.officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const countySuffix = countyCheck.county ? ` (${countyCheck.county} County)` : '';
    rawRows.push(
      directoryRow({
        directory: MN_DOTGOV_TOWN_PAGES.key,
        unit: {
          state: 'MN',
          county: countyCheck.county,
          kind: 'township',
          name: spec.townName,
        },
        officeTitle: classified.officeTitle,
        bodyName: classified.officeTitle === 'Supervisor' ? 'Board of Supervisors' : null,
        holder,
        role: classified.role,
        termEnd: termCheck.value,
        selection: 'elected',
        unitSite: spec.homeUrl,
        bodyPage: opts.sourceUrl !== spec.homeUrl ? opts.sourceUrl : null,
        sourceUrl: opts.sourceUrl,
        quote: `${spec.townName} Township${countySuffix} | ${classified.officeTitle} | ${holder.full}${termCheck.value ? ` | term to ${termCheck.value}` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    county: countyCheck.county,
    droppedContact: cleaned.droppedContact,
    heldReason: null,
  };
}

export type ReadMnDotgovTownPagesOptions = {
  readonly dotgovRows?: readonly DotgovRow[];
  readonly maxTowns?: number;
};

/**
 * Reads uncovered Minnesota `.gov` township websites discovered from CISA dotgov-data.
 * Fetches each town's home page and at most one discovered board/officials page.
 */
export async function readMnDotgovTownPages(
  ctx: RunContext,
  opts: ReadMnDotgovTownPagesOptions = {},
): Promise<DirectoryRead> {
  const directory = MN_DOTGOV_TOWN_PAGES.key;
  let dotgovRows = opts.dotgovRows;

  if (dotgovRows === undefined) {
    const csvRes = await fetchBody(ctx, DOTGOV_URL, {
      class: 'dataset',
      maxBytes: 50_000_000,
      state: 'MN',
    });
    if (csvRes.kind !== 'ok') {
      return readFailure(directory, csvRes);
    }
    try {
      dotgovRows = readDotgov(csvRes.bytes);
    } catch {
      return { kind: 'format', directory, url: DOTGOV_URL };
    }
  }

  const targets = selectUncoveredMnDotgovTowns(dotgovRows).slice(0, opts.maxTowns ?? 500);
  const decoder = new TextDecoder('utf-8');

  const deduped = new Map<string, DirectoryRow>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const spec of targets) {
    const homeRes = await fetchBody(ctx, spec.homeUrl, {
      class: 'adapter',
      maxBytes: 4_000_000,
      state: 'MN',
    });
    if (homeRes.kind !== 'ok') {
      if (homeRes.kind === 'deferred' && documents === 0) return readFailure(directory, homeRes);
      if (homeRes.kind === 'refused') refused.push(spec.homeUrl);
      else failed.push(spec.homeUrl);
      continue;
    }
    documents += 1;
    const homeHtml = decoder.decode(homeRes.bytes);
    const homeParsed = parseMnDotgovTownPageHtml(homeHtml, spec, {
      readOn: ctx.today,
      sourceUrl: homeRes.finalUrl,
    });
    droppedContact += homeParsed.droppedContact;

    const pageRows: DirectoryRow[] = [...homeParsed.rows];

    // Fetch at most ONE discovered board/officials page per town.
    const boardLink = discoverMnBoardPageLink(homeHtml, homeRes.finalUrl);
    if (boardLink !== null) {
      const boardRes = await fetchBody(ctx, boardLink, {
        class: 'adapter',
        maxBytes: 4_000_000,
        state: 'MN',
      });
      if (boardRes.kind === 'ok') {
        documents += 1;
        const boardHtml = decoder.decode(boardRes.bytes);
        const boardParsed = parseMnDotgovTownPageHtml(boardHtml, spec, {
          readOn: ctx.today,
          sourceUrl: boardRes.finalUrl,
        });
        droppedContact += boardParsed.droppedContact;
        pageRows.push(...boardParsed.rows);
      } else if (boardRes.kind === 'refused') {
        refused.push(boardLink);
      } else {
        failed.push(boardLink);
      }
    }

    if (pageRows.length === 0) {
      unread += 1;
      continue;
    }

    for (const row of pageRows) {
      const key = [
        row.unit.name.toLowerCase(),
        (row.unit.county ?? '').toLowerCase(),
        (row.officeTitle ?? '').toLowerCase(),
        (row.holder?.full ?? '').toLowerCase(),
      ].join('|');
      if (!deduped.has(key)) {
        deduped.set(key, row);
      }
    }
  }

  if (documents === 0 && targets.length > 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? DOTGOV_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? DOTGOV_URL };
  }

  const cleaned = cleanRows([...deduped.values()]);
  droppedContact += cleaned.droppedContact;

  const sorted = [...cleaned.rows].sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.unit.county ?? '').localeCompare(b.unit.county ?? '') ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
