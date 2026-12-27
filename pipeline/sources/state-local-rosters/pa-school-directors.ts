// Pennsylvania statewide school districts — Boards of School Directors directory reader
// (`https://greatpaschools.com/school_entity-sitemap.xml` and per-district pages
// `https://greatpaschools.com/school-entity/<slug>/`).
//
// Under 24 P.S. § 3-303(a), Pennsylvania's second-, third-, and fourth-class school districts
// elect nine-member Boards of School Directors to staggered four-year terms beginning on the first
// Monday of December following odd-year municipal elections (with one- or two-year terms for
// appointees or unexpired-term winners).
//
// Scope & accuracy guards:
// - Streams the sitemap and each district page strictly in memory (`transientStream: true`) so
//   raw HTML never touches disk cache.
// - Skips Philadelphia (appointed board), Career & Technical Centers (CTCs / AVTS / vo-tech),
//   Intermediate Units (IUs), and any district flagged as under a state receiver / appointed board.
// - Always qualifies every emitted row with its verified Pennsylvania county so same-named
//   districts (notably the two Riverside districts in Lackawanna County and Beaver County) never
//   collide during downstream jurisdiction matching.
// - Never treats a tax firm, tax collector entity, corporation, or administrative staff line as a
//   school director.
// - Strips any inline contact details (emails, phones, street addresses, PO boxes) before parsing
//   and enforces zero PII via `cleanRows` and `withoutContact`.
// - Blocks known out-of-state website links (e.g., `palmyraschools.com`).
// - Preserves the last-good snapshot with its original `readOn` date and logs a warning whenever
//   a live full run falls below the expected district or director floor (480 districts / 4,200
//   directors) or fails to load the sitemap.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  FetchFailure,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['pa-school-directors'] as const;

export const PA_SCHOOL_DIRECTORS_HOST = 'greatpaschools.com';
export const PA_SCHOOL_DIRECTORS_SITEMAP_URL =
  'https://greatpaschools.com/school_entity-sitemap.xml';
export const PA_SCHOOL_ENTITY_PREFIX = 'https://greatpaschools.com/school-entity/';

export const PA_SCHOOL_BOARD_SEATS = 9;
export const PA_SCHOOL_DEFAULT_MIN_DISTRICTS = 480;
export const PA_SCHOOL_DEFAULT_MIN_HOLDERS = 4_200;

export const PA_SCHOOL_DIRECTORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Pennsylvania School Districts — Boards of School Directors',
  publisher: 'Great PA Schools',
  url: PA_SCHOOL_DIRECTORS_SITEMAP_URL,
  hosts: [PA_SCHOOL_DIRECTORS_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'bodySize',
    'selection',
    'unitSite',
  ],
  notes:
    'Streams the Great PA Schools entity sitemap and per-district pages in memory, extracting nine-member elected Boards of School Directors with county qualification and term years while excluding Philadelphia, Career & Technical Centers, Intermediate Units, tax firms, and contact PII.',
};

const MAX_SITEMAP_BYTES = 2_000_000;
const MAX_PAGE_BYTES = 1_500_000;
const SNAPSHOT_KEY = 'state-local-rosters/pa-school-directors/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  digest: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

/**
 * Pennsylvania's 66 non-Philadelphia counties (Philadelphia's school board is appointed and
 * excluded). Keys are lowercase slug/name forms mapped to canonical `<County> County` labels.
 */
export const PA_ELIGIBLE_SCHOOL_COUNTIES: ReadonlyMap<string, string> = new Map([
  ['adams', 'Adams County'],
  ['allegheny', 'Allegheny County'],
  ['armstrong', 'Armstrong County'],
  ['beaver', 'Beaver County'],
  ['bedford', 'Bedford County'],
  ['berks', 'Berks County'],
  ['blair', 'Blair County'],
  ['bradford', 'Bradford County'],
  ['bucks', 'Bucks County'],
  ['butler', 'Butler County'],
  ['cambria', 'Cambria County'],
  ['cameron', 'Cameron County'],
  ['carbon', 'Carbon County'],
  ['centre', 'Centre County'],
  ['chester', 'Chester County'],
  ['clarion', 'Clarion County'],
  ['clearfield', 'Clearfield County'],
  ['clinton', 'Clinton County'],
  ['columbia', 'Columbia County'],
  ['crawford', 'Crawford County'],
  ['cumberland', 'Cumberland County'],
  ['dauphin', 'Dauphin County'],
  ['delaware', 'Delaware County'],
  ['elk', 'Elk County'],
  ['erie', 'Erie County'],
  ['fayette', 'Fayette County'],
  ['forest', 'Forest County'],
  ['franklin', 'Franklin County'],
  ['fulton', 'Fulton County'],
  ['greene', 'Greene County'],
  ['huntingdon', 'Huntingdon County'],
  ['indiana', 'Indiana County'],
  ['jefferson', 'Jefferson County'],
  ['juniata', 'Juniata County'],
  ['lackawanna', 'Lackawanna County'],
  ['lancaster', 'Lancaster County'],
  ['lawrence', 'Lawrence County'],
  ['lebanon', 'Lebanon County'],
  ['lehigh', 'Lehigh County'],
  ['luzerne', 'Luzerne County'],
  ['lycoming', 'Lycoming County'],
  ['mckean', 'McKean County'],
  ['mercer', 'Mercer County'],
  ['mifflin', 'Mifflin County'],
  ['monroe', 'Monroe County'],
  ['montgomery', 'Montgomery County'],
  ['montour', 'Montour County'],
  ['northampton', 'Northampton County'],
  ['northumberland', 'Northumberland County'],
  ['perry', 'Perry County'],
  ['pike', 'Pike County'],
  ['potter', 'Potter County'],
  ['schuylkill', 'Schuylkill County'],
  ['snyder', 'Snyder County'],
  ['somerset', 'Somerset County'],
  ['sullivan', 'Sullivan County'],
  ['susquehanna', 'Susquehanna County'],
  ['tioga', 'Tioga County'],
  ['union', 'Union County'],
  ['venango', 'Venango County'],
  ['warren', 'Warren County'],
  ['washington', 'Washington County'],
  ['wayne', 'Wayne County'],
  ['westmoreland', 'Westmoreland County'],
  ['wyoming', 'Wyoming County'],
  ['york', 'York County'],
]);

/** Website hosts known to belong to another state's district rather than Pennsylvania. */
const BLOCKED_UNIT_SITE_HOSTS: ReadonlySet<string> = new Set([
  'palmyraschools.com',
  'www.palmyraschools.com',
]);

const SCHOOL_DISTRICT_SLUG_RE = /(?:^|-)school-district(?:$|-)/iu;

const EXCLUDED_SLUG_RE =
  /(?:^|-)(?:philadelphia|avts|ctc|c-t-c|vo-tech|votech|career|technical|technology|tech|iu|intermediate-unit|charter|cyber)(?:$|-|\d)/iu;

const EXCLUDED_ENTITY_NAME_RE =
  /\b(?:philadelphia|career\s+(?:and|&)?\s*tech(?:nical|nology)?|career\s+center|career\s+institute|technical\s+(?:center|school|high\s+school|institute|college)|technology\s+centers?|vo-?tech|avts|ctc|c\.t\.c\.|center\s+for\s+arts|intermediate\s+unit|iu\s*\d+|charter\s+school|cyber\s+school)\b/iu;

const STATE_RECEIVER_OR_APPOINTED_RE =
  /\b(?:under\s+(?:a\s+)?state\s+receiver(?:ship)?|appointed\s+by\s+the\s+(?:mayor|governor|state)|board\s+of\s+education\s+is\s+appointed|school\s+reform\s+commission|elected\s+board\s+(?:is\s+)?suspended)\b/iu;

/**
 * Rejects tax collection firms, corporate/legal entities, administrative staff, and vacancy
 * placeholders so they are never treated as sitting school directors.
 */
const NON_PERSON_OR_ORG_RE =
  /\b(?:tax\s+(?:firm|collector|bureau|office|agency|services|collection|collections|associates|authority)|berkheimer|keystone\s+collections?|jordan\s+tax|hab[-\s]?dlt|central\s+tax|municipal\s+tax|collector|llc|l\.l\.c\.|llp|l\.l\.p\.|inc\.?|corp\.?|corporation|company|ltd\.?|p\.c\.|pc|associates|partners(?:hip)?|group|services|solutions|consulting|consultants?|firm|agency|bureau|authority|department|office|bank|trust|law\s+(?:firm|office)|superintendent|solicitor|attorney|counsel|business\s+manager|vacant|vacancy|open\s+seat|unfilled|tbd|tba|pending|unknown|none|n\/a|interim|former|deceased|resigned|student\s+rep(?:resentative)?|ex[-\s]?officio|receiver)\b|[&/]/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|D\.?O\.?|Esq\.?|CPA|RN)$/iu;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const URL_RE = /https?:\/\/\S+|www\.\S+/giu;
const PHONE_RE =
  /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,5})?/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const STREET_ADDR_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Blvd|Boulevard|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Pike|Terr(?:ace)?|Trl|Trail)\.?(?:,?\s+[A-Za-z .'-]+,?\s+PA\s+\d{5}(?:-\d{4})?)?\b/giu;

const TERM_RANGE_RE = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns the ISO date (`YYYY-12-0X`) of the first Monday of December in `year`, which is when
 * Pennsylvania school director terms begin and expiring terms end under 24 P.S. § 3-303(a).
 */
export function paSchoolTermTurnDate(year: number): string {
  const dec1 = new Date(Date.UTC(year, 11, 1));
  const offset = (8 - dec1.getUTCDay()) % 7;
  const day = 1 + offset;
  return `${String(year)}-12-${String(day).padStart(2, '0')}`;
}

/**
 * True when a Pennsylvania school director term ending in `endYear` has already expired on
 * `readOn` (`YYYY-MM-DD`). Under 24 P.S. § 3-303(a), outgoing directors serve until the first
 * Monday of December of `endYear`.
 */
export function isPaSchoolTermExpired(endYear: number, readOn: string): boolean {
  if (!IsoDateSchema.safeParse(readOn).success) return true;
  return readOn >= paSchoolTermTurnDate(endYear);
}

/**
 * Normalizes a Pennsylvania county label or URL slug into canonical `<Name> County`, returning
 * null for Philadelphia County (appointed board) or unknown values.
 */
export function normalizePaSchoolCounty(raw: string): string | null {
  const cleaned = words(raw)
    .toLowerCase()
    .replace(/\s+county$/iu, '')
    .replace(/[^a-z]+/gu, '');
  if (cleaned === '' || cleaned === 'philadelphia') return null;
  return PA_ELIGIBLE_SCHOOL_COUNTIES.get(cleaned) ?? null;
}

/**
 * Deterministic county-qualified key for joining a Pennsylvania school district so same-named
 * districts in different counties (e.g., Riverside in Lackawanna vs. Beaver) never collide.
 */
export function paSchoolDistrictCountyKey(districtName: string, county: string): string {
  const normalizedCounty = normalizePaSchoolCounty(county) ?? words(county);
  const districtStem = words(districtName)
    .toLowerCase()
    .replace(/^the\s+/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${normalizedCounty.toLowerCase()}|${districtStem}`;
}

/** True when a Great PA Schools entity slug represents Philadelphia, a CTC/AVTS, or an IU. */
export function isExcludedPaSchoolSlug(slug: string): boolean {
  const normalized = slug
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/gu, '');
  if (normalized === '') return true;
  if (EXCLUDED_SLUG_RE.test(normalized)) return true;
  return !SCHOOL_DISTRICT_SLUG_RE.test(normalized);
}

/**
 * Extracts eligible Pennsylvania school district entity URLs from the Great PA Schools sitemap
 * XML, filtering out Philadelphia, Career & Technical Centers, and Intermediate Units.
 */
export function parsePaSchoolEntitySitemap(xml: string): readonly string[] {
  const urls = new Set<string>();
  const locRe = /<loc>\s*([^<\s]+)\s*<\/loc>/giu;
  for (const match of xml.matchAll(locRe)) {
    const raw = (match[1] ?? '').trim();
    if (raw === '') continue;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.hostname.toLowerCase() !== PA_SCHOOL_DIRECTORS_HOST) continue;
    const pathMatch = /^\/school-entity\/([^/]+)\/?$/iu.exec(parsed.pathname);
    const slug = pathMatch?.[1]?.toLowerCase() ?? '';
    if (slug === '' || isExcludedPaSchoolSlug(slug)) continue;
    urls.add(`${PA_SCHOOL_ENTITY_PREFIX}${slug}/`);
  }
  return [...urls].sort(byteOrder);
}

function stripInlineContact(raw: string): string {
  return words(
    raw
      .replace(EMAIL_RE, ' ')
      .replace(URL_RE, ' ')
      .replace(PHONE_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(STREET_ADDR_RE, ' '),
  );
}

function cleanDirectorName(raw: string): HolderName | null {
  const contactStripped = stripInlineContact(raw);
  if (contactStripped === '' || NON_PERSON_OR_ORG_RE.test(contactStripped)) return null;

  let cleaned = words(contactStripped.replace(/[\u200B-\u200D\uFEFF]/gu, ''))
    .replace(/\([^)]*\)/gu, ' ')
    .replace(HONORIFIC_RE, '')
    .trim();

  for (let i = 0; i < 3 && CREDENTIAL_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(CREDENTIAL_RE, '').trim();
  }
  cleaned = words(cleaned).replace(/^[-•*:,;.\s]+|[-•*:,;\s]+$/gu, '');
  if (cleaned === '' || NON_PERSON_OR_ORG_RE.test(cleaned) || looksPersonal(cleaned)) {
    return null;
  }

  const parsed = holderName(cleaned);
  if (parsed === null || hasUnsafeComma(cleaned, parsed)) return null;
  return parsed;
}

function normalizeDirectorRole(raw: string): string | null {
  const cleaned = stripInlineContact(raw);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (/^(?:board\s+)?(?:member|director|school\s+director)$/iu.test(cleaned)) return null;
  if (NON_PERSON_OR_ORG_RE.test(cleaned)) return null;
  if (/^board\s+president$/iu.test(cleaned)) return 'Board President';
  if (/^president$/iu.test(cleaned)) return 'Board President';
  if (/^board\s+vice[- ]?president$/iu.test(cleaned)) return 'Board Vice President';
  if (/^vice[- ]?president$/iu.test(cleaned)) return 'Board Vice President';
  if (/^(?:board\s+)?assistant\s+secretary$/iu.test(cleaned)) return 'Assistant Secretary';
  if (/^(?:board\s+)?secretary$/iu.test(cleaned)) return 'Board Secretary';
  if (/^(?:board\s+)?treasurer$/iu.test(cleaned)) return 'Board Treasurer';
  return cleaned.length <= 48 ? cleaned : null;
}

function parseTermYears(raw: string): { readonly start: number; readonly end: number } | null {
  const match = TERM_RANGE_RE.exec(raw);
  if (match === null) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  const span = end - start;
  // Standard PA terms are 4 years; 1- or 2-year spans denote appointees or unexpired-term winners.
  if (start < 2000 || end > 2040 || span < 1 || span > 6) return null;
  return { start, end };
}

function safeUnitSite(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (BLOCKED_UNIT_SITE_HOSTS.has(host)) return null;
  return url;
}

function extractDistrictCounty($: ReturnType<typeof load>): {
  readonly county: string | null;
  readonly sawPhiladelphia: boolean;
} {
  let sawPhiladelphia = false;
  const candidates: string[] = [];

  // Primary: breadcrumb and metadata links to `/county/<slug>/`.
  $('a[href*="/county/"]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const text = words($(el).text());
    if (text !== '') candidates.push(text);
    const slugMatch = /\/county\/([^/?#]+)/iu.exec(href);
    if (slugMatch?.[1]) candidates.push(slugMatch[1].replace(/-/gu, ' '));
  });

  // Fallback: explicit `County:` table/definition-list rows.
  $('tr').each((_, tr) => {
    const cells = $(tr).children('th, td');
    if (cells.length >= 2 && /^county:?$/iu.test(words(cells.eq(0).text()))) {
      candidates.push(words(cells.eq(1).text()));
    }
  });
  $('dt').each((_, dt) => {
    if (/^county:?$/iu.test(words($(dt).text()))) {
      const dd = $(dt).next('dd');
      if (dd.length > 0) candidates.push(words(dd.text()));
    }
  });

  for (const candidate of candidates) {
    if (/\bphiladelphia\b/iu.test(candidate)) {
      sawPhiladelphia = true;
      continue;
    }
    const normalized = normalizePaSchoolCounty(candidate);
    if (normalized !== null) return { county: normalized, sawPhiladelphia: false };
  }
  return { county: null, sawPhiladelphia };
}

function findDirectorsTable($: ReturnType<typeof load>): {
  readonly table: ReturnType<typeof $> | null;
  readonly sectionText: string;
} {
  for (const el of $('h2, h3, h4').toArray()) {
    if (!/school\s+board\s+directors/iu.test(words($(el).text()))) continue;
    const siblingTable = $(el).nextAll('.table__wrapper, table').first();
    const table = siblingTable.is('table') ? siblingTable : siblingTable.find('table').first();
    if (table.length > 0) {
      return {
        table,
        sectionText: words($(el).closest('details, .district-section, section').text()),
      };
    }
  }
  for (const el of $('table').toArray()) {
    const headers = $(el)
      .find('thead th, tr:first-child th')
      .map((_, th) => words($(th).text()).toLowerCase())
      .get();
    if (
      headers.some((h) => h.includes('name')) &&
      headers.some((h) => h.includes('current term') || h === 'term')
    ) {
      return {
        table: $(el),
        sectionText: words($(el).closest('details, .district-section, section').text()),
      };
    }
  }
  return { table: null, sectionText: '' };
}

/** Deterministic SHA-256 digest of a district's normalized directors roster for change detection. */
export function directorsBlockHash(rows: readonly DirectoryRow[]): string {
  const lines = rows
    .map((r) =>
      [
        r.unit.county ?? '',
        r.unit.name,
        r.holder?.full ?? '',
        r.role ?? '',
        r.termStart ?? '',
        r.termEnd ?? '',
      ].join('|'),
    )
    .sort(byteOrder);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

export type ParsePaDistrictOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly districtName?: string;
};

export type ParsedPaDistrict = {
  readonly districtName: string | null;
  readonly county: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedReason:
    | 'not_found'
    | 'excluded_entity'
    | 'state_receiver'
    | 'missing_county'
    | 'no_directors_table'
    | 'oversized_board'
    | null;
  readonly digest: string;
};

/**
 * Parses one Great PA Schools district page (`https://greatpaschools.com/school-entity/<slug>/`)
 * into county-qualified `DirectoryRow` records for its sitting Board of School Directors.
 */
export function parsePaSchoolDistrictPage(
  html: string,
  opts: ParsePaDistrictOptions,
): ParsedPaDistrict {
  const $ = load(html);
  const unread: string[] = [];

  const heading = words($('h1').first().text());
  const districtName = words(opts.districtName ?? heading);
  if (
    districtName === '' ||
    /^page\s+not\s+found$/iu.test(districtName) ||
    /^404\b/u.test(districtName)
  ) {
    return {
      districtName: null,
      county: null,
      rows: [],
      unread,
      skippedReason: 'not_found',
      digest: directorsBlockHash([]),
    };
  }

  if (EXCLUDED_ENTITY_NAME_RE.test(districtName) || !/\bschool\s+district\b/iu.test(districtName)) {
    return {
      districtName,
      county: null,
      rows: [],
      unread,
      skippedReason: 'excluded_entity',
      digest: directorsBlockHash([]),
    };
  }

  const { county, sawPhiladelphia } = extractDistrictCounty($);
  if (sawPhiladelphia) {
    return {
      districtName,
      county: null,
      rows: [],
      unread,
      skippedReason: 'excluded_entity',
      digest: directorsBlockHash([]),
    };
  }
  if (county === null) {
    return {
      districtName,
      county: null,
      rows: [],
      unread: [`PA school district missing verified county: ${districtName}`],
      skippedReason: 'missing_county',
      digest: directorsBlockHash([]),
    };
  }

  // Locate the `School Board Directors` table.
  const located = findDirectorsTable($);
  const directorsTable = located.table;
  const directorsSectionText = located.sectionText;

  // Skip districts explicitly flagged as operating under a state receiver or appointed board.
  const headerIntroText = words($('header, .district-hero, .district-summary').text());
  if (
    STATE_RECEIVER_OR_APPOINTED_RE.test(directorsSectionText) ||
    STATE_RECEIVER_OR_APPOINTED_RE.test(headerIntroText)
  ) {
    return {
      districtName,
      county,
      rows: [],
      unread: [
        `PA school district under state receiver/appointed note: ${districtName} (${county})`,
      ],
      skippedReason: 'state_receiver',
      digest: directorsBlockHash([]),
    };
  }

  if (directorsTable === null) {
    return {
      districtName,
      county,
      rows: [],
      unread: [`PA school district missing Directors table: ${districtName} (${county})`],
      skippedReason: 'no_directors_table',
      digest: directorsBlockHash([]),
    };
  }

  // Determine column indices dynamically from header row.
  const headerCells = directorsTable
    .find('thead tr')
    .first()
    .children('th, td')
    .map((_, cell) => words($(cell).text()).toLowerCase())
    .get();

  let nameCol = headerCells.findIndex((h) => h.includes('name'));
  let termCol = headerCells.findIndex((h) => h.includes('term'));
  const roleCol = headerCells.findIndex((h) => h === 'role' || h === 'title' || h === 'office');
  if (nameCol < 0) nameCol = 0;
  if (termCol < 0) termCol = headerCells.length >= 3 ? 2 : 1;

  // Extract official website link, rejecting known out-of-state URLs.
  let unitSite: string | null = null;
  $('a').each((_, el) => {
    if (unitSite !== null) return;
    if (/^visit\s+website$/iu.test(words($(el).text()))) {
      unitSite = safeUnitSite($(el).attr('href'));
    }
  });

  type CandidateDirector = {
    readonly holder: HolderName;
    readonly role: string | null;
    readonly termStart: string;
    readonly termEnd: string;
  };

  const byPerson = new Map<string, CandidateDirector>();
  const bodyRows = directorsTable.find('tbody tr');
  const trList = bodyRows.length > 0 ? bodyRows : directorsTable.find('tr').slice(1);

  trList.each((_, tr) => {
    const cells = $(tr).children('td');
    if (cells.length < 2) return;

    const nameCell = cells.eq(nameCol);
    const strongText = words(nameCell.find('strong, b').first().text());
    const subText = words(nameCell.find('.sub-text').first().text());

    let rawName = strongText;
    if (rawName === '') {
      const cloned = nameCell.clone();
      cloned.find('.sub-text').remove();
      rawName = words(cloned.text());
    }

    const rawRole = roleCol >= 0 ? words(cells.eq(roleCol).text()) : subText;
    const rawTerm = words(cells.eq(termCol).text());

    // Blank rows represent vacant seats on Great PA Schools (e.g., empty `<strong></strong>`).
    if (rawName === '') return;

    const holder = cleanDirectorName(rawName);
    if (holder === null) {
      if (!looksPersonal(rawName)) {
        unread.push(`PA school director skipped (${districtName}, ${county}): ${words(rawName)}`);
      }
      return;
    }

    const term = parseTermYears(rawTerm);
    if (term === null) {
      unread.push(
        `PA school director missing/invalid term (${districtName}, ${county}): ${holder.full}`,
      );
      return;
    }

    if (isPaSchoolTermExpired(term.end, opts.readOn)) {
      unread.push(
        `PA school director expired term ${String(term.start)}-${String(term.end)} (${districtName}, ${county}): ${holder.full}`,
      );
      return;
    }

    const role = normalizeDirectorRole(rawRole);
    const key = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (!byPerson.has(key)) {
      byPerson.set(key, {
        holder,
        role,
        termStart: String(term.start),
        termEnd: String(term.end),
      });
    }
  });

  if (byPerson.size > PA_SCHOOL_BOARD_SEATS) {
    return {
      districtName,
      county,
      rows: [],
      unread: [
        `PA school district oversized board (${String(byPerson.size)} > ${String(PA_SCHOOL_BOARD_SEATS)}): ${districtName} (${county})`,
      ],
      skippedReason: 'oversized_board',
      digest: directorsBlockHash([]),
    };
  }

  const sorted = [...byPerson.values()].sort((a, b) => byteOrder(a.holder.full, b.holder.full));
  const rawRows: DirectoryRow[] = sorted.map((director) => {
    const roleSuffix = director.role !== null ? ` (${director.role})` : '';
    const quote = `${districtName} (${county}) | School Director | ${director.holder.full}${roleSuffix} | ${director.termStart}-${director.termEnd}`;
    return directoryRow({
      directory: PA_SCHOOL_DIRECTORS.key,
      unit: {
        state: 'PA',
        name: districtName,
        kind: 'school_district',
        county,
      },
      officeTitle: 'School Director',
      bodyName: 'Board of School Directors',
      holder: director.holder,
      role: director.role,
      termStart: director.termStart,
      termEnd: director.termEnd,
      bodySize: PA_SCHOOL_BOARD_SEATS,
      selection: 'elected',
      unitSite,
      sourceUrl: opts.sourceUrl,
      quote,
      readOn: opts.readOn,
    });
  });

  const cleaned = cleanRows(rawRows);
  return {
    districtName,
    county,
    rows: cleaned.rows,
    unread: withoutContact(unread),
    skippedReason: null,
    digest: directorsBlockHash(cleaned.rows),
  };
}

async function streamText(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<{ readonly text: string; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > maxBytes) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { text: new TextDecoder('utf-8').decode(merged), finalUrl: result.finalUrl };
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    const saved = await ctx.bucket.getJson(SNAPSHOT_KEY, SnapshotSchema);
    return saved !== null && saved.rows.length > 0 ? saved.rows : null;
  } catch {
    return null;
  }
}

async function saveLastGoodRows(
  ctx: RunContext,
  rows: readonly DirectoryRow[],
  digest: string,
): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), digest, rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrls: readonly string[],
  refusedUrls: readonly string[] = [],
  unreadLines: readonly string[] = [],
): DirectoryRead {
  const clean = cleanRows(previousRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, safeUnread.length),
    refused: [...refusedUrls],
    failed: [...failedUrls],
    unreadLines: safeUnread,
  };
}

export type PaSchoolDirectorsOptions = {
  readonly sitemapUrl?: string;
  readonly maxDistricts?: number;
  readonly minDistricts?: number;
  readonly minHolders?: number;
  readonly previous?: readonly DirectoryRow[];
};

/**
 * Streams the Great PA Schools entity sitemap and per-district pages in memory
 * (`transientStream: true`), emitting county-qualified school director rows with term years,
 * enforcing zero PII and entity exclusions, and preserving the last-good snapshot with a warning
 * if a live read falls below the expected district or director floor.
 */
export async function readPaSchoolDirectors(
  ctx: RunContext,
  options?: PaSchoolDirectorsOptions,
): Promise<DirectoryRead> {
  const directory = PA_SCHOOL_DIRECTORS.key;
  const sitemapUrl = options?.sitemapUrl ?? PA_SCHOOL_DIRECTORS_SITEMAP_URL;
  const sitemap = await streamText(ctx, sitemapUrl, MAX_SITEMAP_BYTES);
  if (!('text' in sitemap)) {
    const previous = await loadLastGoodRows(ctx, options?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, [sitemapUrl]);
    }
    return readFailure(directory, sitemap);
  }

  const allUrls = parsePaSchoolEntitySitemap(sitemap.text);
  if (allUrls.length === 0) {
    const previous = await loadLastGoodRows(ctx, options?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, [sitemap.finalUrl]);
    }
    return { kind: 'format', directory, url: sitemap.finalUrl };
  }

  const urls =
    options?.maxDistricts !== undefined ? allUrls.slice(0, options.maxDistricts) : allUrls;
  const isScopedSample = options?.maxDistricts !== undefined;
  const minDistricts =
    options?.minDistricts ?? (isScopedSample ? 1 : PA_SCHOOL_DEFAULT_MIN_DISTRICTS);
  const minHolders = options?.minHolders ?? (isScopedSample ? 1 : PA_SCHOOL_DEFAULT_MIN_HOLDERS);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const seenDistrictKeys = new Set<string>();
  let documents = 1; // sitemap counted as document 1
  let districtsWithRows = 0;

  for (const url of urls) {
    const page = await streamText(ctx, url, MAX_PAGE_BYTES);
    if (!('text' in page)) {
      if (page.kind === 'deferred') {
        const previous = await loadLastGoodRows(ctx, options?.previous);
        if (previous !== null) {
          return preservedRead(directory, previous, [...failed, url], refused, unread);
        }
        return { kind: 'deferred', directory };
      }
      if (page.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }

    documents += 1;
    const parsed = parsePaSchoolDistrictPage(page.text, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    unread.push(...parsed.unread);
    if (parsed.rows.length === 0 || parsed.districtName === null || parsed.county === null) {
      continue;
    }

    const districtKey = paSchoolDistrictCountyKey(parsed.districtName, parsed.county);
    if (seenDistrictKeys.has(districtKey)) {
      unread.push(
        `PA school district duplicate county+name skipped: ${parsed.districtName} (${parsed.county})`,
      );
      continue;
    }
    seenDistrictKeys.add(districtKey);
    districtsWithRows += 1;
    rows.push(...parsed.rows);
  }

  const clean = cleanRows(rows);
  const unreadLines = withoutContact(unread);

  if (districtsWithRows < minDistricts || clean.rows.length < minHolders) {
    ctx.log.warn('local.pa_school_directors_below_floor', {
      directory,
      districtsWithRows,
      minDistricts,
      holders: clean.rows.length,
      minHolders,
      refused: refused.length,
      failed: failed.length,
    });
    const previous = await loadLastGoodRows(ctx, options?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, [...failed, sitemapUrl], refused, unreadLines);
    }
    return { kind: 'format', directory, url: sitemap.finalUrl };
  }

  const sortedRows = [...clean.rows].sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? '').toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? '').toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  if (!isScopedSample) {
    await saveLastGoodRows(ctx, sortedRows, directorsBlockHash(sortedRows));
  }

  return {
    kind: 'ok',
    directory,
    rows: sortedRows,
    counts: countsOf(sortedRows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
