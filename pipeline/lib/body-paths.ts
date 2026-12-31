// Additional same-site navigation and checked proof-word bindings for official body pages.
// Every path is bound to its unit key and host, and optional checked proof words are re-verified
// against the live page on each read. The discovery walk still screens terms and robots.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOf, personalMatch } from '../crawl/registry-schema.ts';
import { isSuspiciousPage } from '../crawlers/domain-guard.ts';
import { hostOf, isScreenedOfficialUrl, spelling } from './data-files-officers.ts';
import { isForbiddenHost, isSharedStorageHost } from './fetch/hosts.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export type DirectoryUnit = Pick<
  BJurisdiction,
  'source_key' | 'state' | 'name' | 'kind' | 'census_active' | 'website'
>;

export type DirectoryUnitKind =
  'city' | 'township' | 'county' | 'school_district' | 'special_district';

export type ActiveDirectoryEntry = {
  readonly url: string;
  readonly checkedOn?: string;
  readonly proofWords?: string;
};

export type SkippedDirectoryRow = {
  readonly index: number;
  readonly reason: 'invalid_row' | 'duplicate_unit' | 'duplicate_site';
};

const DISALLOWED_HOST_SUFFIX =
  /(?:^|\.)(?:local|localhost|facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|wordpress\.com|weebly\.com|wixsite\.com)$/u;

const STALE_MUNICIPAL_YEAR_PATH = /(?:^|[/_.-])20[0-3]\d(?:$|[/_.-])/u;
const STALE_SCHOOL_YEAR_PATH = /(?:^|[/_.-])(?:19\d{2}|20[0-3]\d)(?:$|[/_.-])/u;

const DIRECTORY_DISALLOWED_TOKEN =
  /^(?:contacts?|biographies|staff|clerk|treasurer|minutes|agendas?|login|signin|logout|former|past|candidates?|archive|archives|news|events?|calendar|athletics|sports|portal)$/u;

const DIRECTORY_ROLE_TOKEN =
  /^(?:alderman|aldermen|alderperson|alderpersons|alderwoman|alderwomen|boardmembers|boardofalderman|boardofaldermen|boardofcommissioners|boardofdirectors|boardofed|boardofeducation|boardofregents|boardofselectmen|boardofsupervisors|boardoftrustee|boardoftrustees|boards?|boardtrustees|bod|boe|borough|bos|bot|botmembers|cityalderman|citycommission|citycommissioners|citycouncil|commission|commissioners?|committees?|commoncouncil|council|councillors|councilmember|councilmembers|councilors|directors?|elected|electedofficers|electedofficials|firecommissioners|firedistrict|gb|governance|governing|governingboard|governors?|leadership|localboard|mayorandaldermen|mayorandboard|mayorandcouncil|mayorcouncil|mayors?|meetourtrustees|meettheboard|members?|officers?|officials?|ourboard|prudential|publicofficials|regents?|representatives|schoolboard|schoolboardmembers|schoolcommittee|select|selectboard|selectman|selectmen|selectmens|selectpersons|selectwomen|supervisors?|townboard|towncommission|towncouncil|townofficers|townofficials|townselectmen|townshipboard|trustees?|villageboard|villagecouncil|wardens?)$/u;

const DIRECTORY_ALLOWED_TOKEN =
  /^(?:about|aboutus|additional|administration|affairs|airport|alderman|aldermen|alderperson|alderpersons|alderwoman|alderwomen|and|apps|are|area|areas?|asp|aspx|at|authorities|authority|avfd|bios?|board|boardmembers|boardofalderman|boardofaldermen|boardofcommissioners|boardofdirectors|boardofed|boardofeducation|boardofregents|boardofselectmen|boardofsupervisors|boardoftrustee|boardoftrustees|boards|boardtrustees|bod|bodies|body|boe|borough|bos|bot|botmembers|bsf|campus|cemetery|cfm|chancellor|city|cityalderman|citycommission|citycommissioners|citycouncil|college|collegeleadership|commission|commissioner|commissioners|commissions|committee|committees|common|commoncouncil|community|content|council|councillors|councilmember|councilmembers|councilors|county|current|default|department|departments|dept|directories|directors|directory|discover|dist|district|districtpage|districts|division|ed|edu|education|elected|electedofficers|electedofficials|en|etc|finance|fire|firecommissioners|firedistrict|gb|general|gov|governance|governing|governingboard|government|governors|govt|hall|health|healthcare|home|homepage|hospital|htm|html|index|info|information|irrigation|jsp|leadership|library|list|local|localboard|m|main|maps?|mayor|mayorandaldermen|mayorandboard|mayorandcouncil|mayorcouncil|mayors|meet|meetourtrustees|meettheboard|member|members|municipal|my|nav|node|of|office|officer|officers|offices|official|officials|operations|organization|our|ourboard|ourdistrict|overview|p|page|pages|parks?|people|pg|php|policies|port|president|profiles?|prospective|prudential|public|publicofficials|regents?|representatives|residents|road|roster|sanitation|school|schoolboard|schoolboardmembers|schoolcommittee|schools|select|selectboard|selectman|selectmen|selectmens|selectpersons|selectwomen|services|sewer|shtml|special|students|subpages|summit|supervisor|supervisors|the|to|town|townboard|towncommission|towncouncil|townofficers|townofficials|townselectmen|township|townshipboard|transit|trustee|trustees|twp|us|utilities|utility|village|villageboard|villagecouncil|visitors|wardens?|water|we|welcome|who|your|[0-9a-f]{7,8}|\d{1,5})$/u;

const ABOUT_SHORT_SEGMENT =
  /^_?(?:about|discover|welcome-to)(?:-[a-z0-9]{1,20}){1,3}$|^about[a-z]{2,12}$/u;

/** Strips explicit default HTTPS port `:443` so canonical `URL.href` comparison accepts it. */
function stripDefaultHttpsPort(raw: string): string {
  return raw.replace(/^(https:\/\/[^/?#]+):443(?=[/?#]|$)/iu, '$1');
}

function parseSafeDirectoryUrl(raw: string, allowGoogleSites: boolean): URL | null {
  if (!SafeUrlSchema.safeParse(raw).success) return null;
  const url = URL.parse(raw);
  if (
    !url ||
    url.href !== stripDefaultHttpsPort(raw) ||
    url.protocol !== 'https:' ||
    url.hash !== '' ||
    (url.port !== '' && !/^\d{2,5}$/u.test(url.port)) ||
    url.username !== '' ||
    url.password !== '' ||
    personalMatch(raw) !== null
  ) {
    return null;
  }
  const host = spelling(url.hostname);
  if (
    !host.includes('.') ||
    /^[\d.]+$/u.test(host) ||
    DISALLOWED_HOST_SUFFIX.test(host) ||
    (host.endsWith('google.com') && (!allowGoogleSites || host !== 'sites.google.com')) ||
    forbiddenPlatformOf(host) !== null ||
    isSharedStorageHost(host) ||
    isForbiddenHost(host, { forbiddenHosts: [], resultsHosts: [], keyedApis: [] })
  ) {
    return null;
  }
  return url;
}

// Exclude contacts, profiles, staff, minutes, and individual names while permitting checked
// institutional governance paths (including `bot`, `gb`, `regents`, `trustee-areas`,
// `governance-operations`, `our-people`, `about-<short>`, `index.php`, and explicit HTTPS ports).
export function directoryPath(raw: string): boolean {
  const normalized = stripDefaultHttpsPort(raw);
  if (!isScreenedOfficialUrl(normalized)) return false;
  const url = parseSafeDirectoryUrl(raw, false);
  if (
    !url ||
    url.port !== '' ||
    url.search !== '' ||
    url.pathname === '/' ||
    STALE_MUNICIPAL_YEAR_PATH.test(url.pathname)
  ) {
    return false;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const decodedSegments: string[] = [];
  for (const seg of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg).toLowerCase();
    } catch {
      return false;
    }
    if (STALE_MUNICIPAL_YEAR_PATH.test(decoded)) return false;
    decodedSegments.push(decoded);
  }
  let hasRole = false;
  let hasFire = false;
  let hasDistrict = false;
  for (let i = 0; i < decodedSegments.length; i += 1) {
    const seg = decodedSegments[i] as string;
    const isLast = i === decodedSegments.length - 1;
    const tokens = seg.split(/[./_& -]+/u).filter(Boolean);
    if (tokens.some((tok) => DIRECTORY_DISALLOWED_TOKEN.test(tok))) return false;
    if (tokens.some((tok) => DIRECTORY_ROLE_TOKEN.test(tok))) {
      hasRole = true;
    }
    if (tokens.includes('fire')) hasFire = true;
    if (tokens.includes('district')) hasDistrict = true;
    if (!isLast && ABOUT_SHORT_SEGMENT.test(seg)) {
      continue;
    }
    for (const tok of tokens) {
      if (tok === 'admin' && !isLast) continue;
      if (!DIRECTORY_ALLOWED_TOKEN.test(tok)) return false;
    }
  }
  return hasRole || (hasFire && hasDistrict);
}

const CHECKED_OVERVIEW_PATH_RE = /^\/(?:about-us|government\/government-home)\/?$/iu;

/**
 * Validates a checked, proof-word-bound municipal or special-district board page URL.
 * Accepts everything `directoryPath` accepts, plus live-verified pages whose final slug prefixes
 * the district's own name before a role keyword (e.g. `lower-umpqua-hospital-district-board-of-directors`)
 * or institutional overview pages (`/about-us/`, `/Government/Government-Home`) while still
 * strictly rejecting personal bio pages, contacts, minutes, staff, and stale-year URLs.
 */
export function checkedDirectoryPath(raw: string): boolean {
  if (directoryPath(raw)) return true;
  const normalized = stripDefaultHttpsPort(raw);
  if (!isScreenedOfficialUrl(normalized)) return false;
  const url = parseSafeDirectoryUrl(raw, false);
  if (
    !url ||
    url.port !== '' ||
    url.search !== '' ||
    url.pathname === '/' ||
    STALE_MUNICIPAL_YEAR_PATH.test(url.pathname)
  ) {
    return false;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const decodedSegments: string[] = [];
  for (const seg of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg).toLowerCase();
    } catch {
      return false;
    }
    if (STALE_MUNICIPAL_YEAR_PATH.test(decoded)) return false;
    const tokens = decoded.split(/[./_& -]+/u).filter(Boolean);
    if (tokens.some((tok) => DIRECTORY_DISALLOWED_TOKEN.test(tok))) return false;
    decodedSegments.push(decoded);
  }
  if (CHECKED_OVERVIEW_PATH_RE.test(url.pathname)) {
    return true;
  }
  // Allow district-named board slugs ONLY when the final segment itself carries a role keyword
  // (e.g. `lower-umpqua-hospital-district-board-of-directors`), never a child bio slug like
  // `/council/jane-doe`.
  const lastTokens = (decodedSegments.at(-1) ?? '').split(/[./_& -]+/u).filter(Boolean);
  const lastHasRole = lastTokens.some((tok) => DIRECTORY_ROLE_TOKEN.test(tok));
  if (!lastHasRole) return false;
  for (let i = 0; i < decodedSegments.length - 1; i += 1) {
    const seg = decodedSegments[i] as string;
    if (ABOUT_SHORT_SEGMENT.test(seg)) continue;
    const tokens = seg.split(/[./_& -]+/u).filter(Boolean);
    for (const tok of tokens) {
      if (tok === 'admin') continue;
      if (!DIRECTORY_ALLOWED_TOKEN.test(tok)) return false;
    }
  }
  return true;
}

const SCHOOL_ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'page',
  'page_id',
  'urec_id',
  'prec_id',
  'type',
]);
const SCHOOL_DISALLOWED_SEGMENT =
  /^(?:login|signin|sign-in|logout|wp-admin|wp-login|search|calendar|events?|minutes|agendas?|archive|archives|candidates?|former|past|athletics|sports|jobs|careers|lunch|menus?|bus|transportation|portal)$/iu;
const SCHOOL_HUB_DISALLOWED_IF_LEAF = /^(?:admin|employment)$/iu;

/**
 * Validates a checked public school-district or community-college board page URL. Allows school
 * CMS paths (Edlio `index.jsp?uREC_ID=...`, WordPress `?page_id=...`, pagination `?page=0`,
 * numeric CMS page IDs, explicit HTTPS ports, and district-scoped `sites.google.com/<site>/...`)
 * while rejecting non-https URLs, fragments, personal data, social platforms, forbidden hosts,
 * and stale-year or non-board paths.
 */
export function schoolDirectoryPath(raw: string): boolean {
  const url = parseSafeDirectoryUrl(raw, true);
  if (!url) return false;
  const host = spelling(url.hostname);
  const segments = url.pathname.split('/').filter(Boolean);
  if (host === 'sites.google.com' && segments.length < 2) return false;
  if (url.pathname === '/' && url.search === '') return false;
  if (STALE_SCHOOL_YEAR_PATH.test(url.pathname)) return false;
  const decodedSegments: string[] = [];
  for (const seg of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return false;
    }
    if (STALE_SCHOOL_YEAR_PATH.test(decoded)) return false;
    decodedSegments.push(decoded);
  }
  const hasLaterBoardSegment = (fromIndex: number): boolean =>
    decodedSegments.slice(fromIndex + 1).some((seg) =>
      seg
        .toLowerCase()
        .split(/[./_| -]+/u)
        .some((tok) => DIRECTORY_ROLE_TOKEN.test(tok)),
    );
  for (let i = 0; i < decodedSegments.length; i += 1) {
    const decoded = decodedSegments[i] as string;
    const tokens = decoded.split(/[./_| -]+/u).filter(Boolean);
    if (tokens.some((tok) => SCHOOL_DISALLOWED_SEGMENT.test(tok))) {
      return false;
    }
    if (tokens.some((tok) => SCHOOL_HUB_DISALLOWED_IF_LEAF.test(tok)) && !hasLaterBoardSegment(i)) {
      return false;
    }
  }
  for (const [key, value] of url.searchParams.entries()) {
    if (!SCHOOL_ALLOWED_QUERY_KEYS.has(key.toLowerCase())) return false;
    if (!/^[a-z0-9_-]{1,24}$/iu.test(value)) return false;
  }
  return true;
}

/**
 * Validates a hand-verified official `.gov` municipal board page URL whose slug does not use a
 * standard board token (e.g. Town Web `/town-staff` or `/departments/town-contacts`, CivicPlus
 * `/163/Government` or `/Directory.aspx`). Strictly requires `https:`, a `.gov` host, no query
 * string, no fragment, no embedded year, and no personal data.
 */
export function verifiedGovBoardPath(raw: string): boolean {
  if (!isScreenedOfficialUrl(raw)) return false;
  const parsed = URL.parse(raw);
  if (!parsed || parsed.pathname === '/' || /20[0-9][0-9]/u.test(parsed.pathname)) return false;
  const host = spelling(parsed.hostname);
  return host.endsWith('.gov') && !host.startsWith('.');
}

/** Validates a directory path according to its jurisdiction kind. */
export function directoryPathForKind(raw: string, kind?: DirectoryUnitKind): boolean {
  return kind === 'school_district' ? schoolDirectoryPath(raw) : directoryPath(raw);
}

/**
 * Uniqueness key for a directory URL's site. Uses `sites.google.com/<site>` for Google Sites
 * so distinct districts hosted on Google Sites do not collide, and the normalized host elsewhere.
 */
export function directorySiteKey(raw: string): string {
  const url = URL.parse(raw);
  if (!url) return '';
  const host = spelling(url.hostname);
  if (host === 'sites.google.com' || host === 'yavcofire.org') {
    const first = url.pathname.split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
    return first !== '' ? `${host}/${first}` : host;
  }
  return host;
}

/** Root home URL for a verified directory URL (preserving the district prefix on Google Sites). */
export function directorySiteRoot(raw: string): string {
  const url = URL.parse(raw);
  if (!url) return raw;
  const host = spelling(url.hostname);
  if (host === 'sites.google.com') {
    const [first, second] = url.pathname.split('/').filter(Boolean);
    if (first && second) {
      return `${url.origin}/${first}/${second}/`;
    }
  }
  return `${url.origin}/`;
}

const HOST_NAME_RE = /\b[a-z0-9][a-z0-9.-]*\.(?:com|org|net|gov|us|info|biz|edu|io|co)\b/giu;

function normaliseProofText(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmount\b/gu, 'mt')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return cleaned === '' ? '' : ` ${cleaned} `;
}

function splitCamelCase(value: string): string {
  return value.replace(/([a-z])([A-Z])/gu, '$1 $2');
}

/**
 * Validates proof words attached to a checked page-table row. Requires at least two words and
 * no personal data so one-word acronyms or short names cannot match unrelated sites.
 */
export function validProofWords(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 160) return false;
  if (personalMatch(trimmed) !== null) return false;
  const normalized = normaliseProofText(trimmed).trim();
  const words = normalized.split(' ').filter(Boolean);
  return words.length >= 2 && normalized.length >= 5;
}

function visibleProofText(html: string): string {
  const withoutNoise = html
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<!--[\s\S]*?-->/gu, ' ');
  const $ = load(withoutNoise);
  const parts: string[] = [];
  const add = (value: string | undefined) => {
    if (value !== undefined && value.trim() !== '') parts.push(value);
  };
  add($('title').first().text());
  $('meta[property="og:site_name"], meta[name="application-name"]').each((_, el) => {
    add($(el).attr('content'));
  });
  $('img[alt]').each((_, el) => {
    add($(el).attr('alt'));
  });
  add($.root().text());
  return parts.join(' ').replace(HOST_NAME_RE, ' ');
}

/**
 * True when `html` is not a suspicious/parked page and its visible text (title, site-name meta,
 * image alt text, or body text excluding scripts/styles) contains `proofWords` as whole words.
 */
export function matchesProofWords(html: string, proofWords: string): boolean {
  if (!validProofWords(proofWords) || isSuspiciousPage(html)) return false;
  const visible = visibleProofText(html);
  const target = normaliseProofText(proofWords);
  if (target !== '' && normaliseProofText(visible).includes(target)) return true;
  const camelTarget = normaliseProofText(splitCamelCase(proofWords));
  return camelTarget !== '' && normaliseProofText(splitCamelCase(visible)).includes(camelTarget);
}

const stateSchema = z.string().regex(/^[A-Z]{2}$/u);
const keySchema = z.string().regex(/^census:\d+$/u);
const municipalNameSchema = z
  .string()
  .max(120)
  .regex(/^[\p{L}\p{N}.'’&,/() -]+$/u)
  .refine((s) => personalMatch(s) === null);
const checkedOnSchema = z.iso.date();
const proofWordsSchema = z.string().min(5).max(160).refine(validProofWords);

const municipalPath5 = z.tuple([
  stateSchema,
  keySchema,
  z.enum(['city', 'township', 'county']),
  municipalNameSchema,
  z.string().max(320).refine(directoryPath),
]);
const municipalPath7 = z.tuple([
  stateSchema,
  keySchema,
  z.enum(['city', 'township', 'county']),
  municipalNameSchema,
  z.string().max(320).refine(checkedDirectoryPath),
  checkedOnSchema,
  proofWordsSchema,
]);
const verifiedMunicipalPath = z.tuple([
  stateSchema,
  keySchema,
  z.enum(['city', 'township', 'county', 'special_district']),
  municipalNameSchema,
  z.string().max(320).refine(verifiedGovBoardPath),
  z.literal('verified'),
]);
const schoolPath5 = z.tuple([
  stateSchema,
  keySchema,
  z.literal('school_district'),
  municipalNameSchema,
  z.string().max(320).refine(schoolDirectoryPath),
]);
const schoolPath7 = z.tuple([
  stateSchema,
  keySchema,
  z.literal('school_district'),
  municipalNameSchema,
  z.string().max(320).refine(schoolDirectoryPath),
  checkedOnSchema,
  proofWordsSchema,
]);
const specialPath5 = z.tuple([
  stateSchema,
  keySchema,
  z.literal('special_district'),
  municipalNameSchema,
  z.string().max(320).refine(directoryPath),
]);
const specialPath7 = z.tuple([
  stateSchema,
  keySchema,
  z.literal('special_district'),
  municipalNameSchema,
  z.string().max(320).refine(checkedDirectoryPath),
  checkedOnSchema,
  proofWordsSchema,
]);

const path = z.union([
  municipalPath5,
  municipalPath7,
  verifiedMunicipalPath,
  schoolPath5,
  schoolPath7,
  specialPath5,
  specialPath7,
]);
export type DirectoryPath = z.infer<typeof path>;
const file = 'official-body-paths.json';
const invalid = () =>
  new DataFileError(['data/' + file + ': invalid official path or repeated unit or host']);
const envelopeSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  paths: z.array(z.unknown()).max(50_000),
});

/**
 * Parses the official body-paths table row by row. Invalid rows or rows colliding on a unit key
 * or site key are skipped and reported rather than invalidating the entire table; when two
 * distinct units claim the same site key, both claims are excluded.
 */
export function parseDirectoryIndex(input: unknown): {
  readonly index: Map<string, DirectoryPath>;
  readonly skipped: readonly SkippedDirectoryRow[];
} {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success) throw invalid();
  const seenIds = new Set<string>();
  const siteOwners = new Map<string, string | null>();
  const result = new Map<string, DirectoryPath>();
  const skipped: SkippedDirectoryRow[] = [];
  for (let i = 0; i < envelope.data.paths.length; i += 1) {
    const parsedRow = path.safeParse(envelope.data.paths[i]);
    if (!parsedRow.success) {
      skipped.push({ index: i, reason: 'invalid_row' });
      continue;
    }
    const lead = parsedRow.data;
    const [state, key, , , url] = lead;
    const site = directorySiteKey(url);
    const id = state + ':' + key;
    if (!site) {
      skipped.push({ index: i, reason: 'invalid_row' });
      continue;
    }
    if (seenIds.has(id)) {
      skipped.push({ index: i, reason: 'duplicate_unit' });
      continue;
    }
    if (siteOwners.has(site)) {
      const priorOwner = siteOwners.get(site);
      if (priorOwner && priorOwner !== id) {
        result.delete(priorOwner);
        siteOwners.set(site, null);
      }
      skipped.push({ index: i, reason: 'duplicate_site' });
      continue;
    }
    seenIds.add(id);
    siteOwners.set(site, id);
    result.set(id, lead);
  }
  return { index: result, skipped };
}

export function directoryIndex(
  input: unknown,
  options?: { readonly strict?: boolean },
): Map<string, DirectoryPath> {
  const { index, skipped } = parseDirectoryIndex(input);
  if (options?.strict && skipped.length > 0) throw invalid();
  return index;
}

export function uniqueDirectoryHosts(units: readonly DirectoryUnit[]) {
  const owners = new Map<string, DirectoryUnit | null>();
  for (const unit of units) {
    if (!unit.website) continue;
    const host = hostOf(unit.website);
    if (host) owners.set(host, owners.has(host) ? null : unit);
  }
  return owners;
}

let paths: ReturnType<typeof directoryIndex> | undefined;
let verifiedUrls: ReadonlySet<string> | undefined;
function currentPaths() {
  if (!paths) {
    try {
      paths = directoryIndex(JSON.parse(readFileSync(join(dataDir(), file), 'utf8')));
      const urls = new Set<string>();
      for (const entry of paths.values()) {
        if (entry.length === 6) {
          urls.add(entry[4]);
        }
      }
      verifiedUrls = urls;
    } catch {
      throw invalid();
    }
  }
  return paths;
}

/** True when `raw` is a verified official `.gov` municipal board path in `official-body-paths.json`. */
export function isVerifiedOfficialBodyPath(raw: string): boolean {
  currentPaths();
  return verifiedUrls?.has(raw) === true;
}

export function activeDirectoryEntries(
  state: string,
  units: readonly DirectoryUnit[],
  index = currentPaths(),
): Map<string, ActiveDirectoryEntry> {
  const result = new Map<string, ActiveDirectoryEntry>();
  const hosts = uniqueDirectoryHosts(units);
  for (const u of units) {
    if (state !== u.state || !u.census_active) continue;
    const row = index.get(state + ':' + u.source_key);
    if (!row) continue;
    const [, , kind, name, url, checkedOn, proofWords] = row;
    if (kind !== u.kind || name !== u.name) continue;
    const entry: ActiveDirectoryEntry =
      checkedOn !== undefined && proofWords !== undefined
        ? { url, checkedOn, proofWords }
        : { url };
    const urlHost = hostOf(url);
    if (kind === 'school_district' || (checkedOn !== undefined && proofWords !== undefined)) {
      // School districts and checked proof-word rows frequently migrate domains away from the
      // Census website; allow the row unless another active unit owns the host.
      const owner = hosts.get(urlHost);
      if (owner === undefined || owner === u || urlHost === 'sites.google.com') {
        result.set(u.source_key, entry);
      }
      continue;
    }
    if (u.website && hosts.get(urlHost) === u) {
      result.set(u.source_key, entry);
    }
  }
  return result;
}

export function activeDirectoryPaths(
  state: string,
  units: readonly DirectoryUnit[],
  index = currentPaths(),
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, entry] of activeDirectoryEntries(state, units, index)) {
    result.set(key, entry.url);
  }
  return result;
}
