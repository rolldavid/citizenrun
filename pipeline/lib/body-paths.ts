// Additional same-site navigation only. A path is not a source, an approved host or
// evidence for a page role. The discovery walk still checks the current home and terms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOf, personalMatch } from '../crawl/registry-schema.ts';
import { hostOf, isScreenedOfficialUrl, spelling } from './data-files-officers.ts';
import { isForbiddenHost, isSharedStorageHost } from './fetch/hosts.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export type DirectoryUnit = Pick<
  BJurisdiction,
  'source_key' | 'state' | 'name' | 'kind' | 'census_active' | 'website'
>;

const DIRECTORY_EXCLUDED_TOKEN =
  /^(?:contacts?|biographies|bios|staff|clerk|treasurer|minutes|agendas?|news|events?|calendars?|former|past|prior|previous|archive|archived|history|historical|candidates?|jobs?|careers?|employment|login|signin|search|policies|policy|bylaws?|forms?|bids?|auxiliary|ladies|inquiry|personnel|employees?|teacherpage|student|youth|planning|zoning|parks?|recreation|ethics|advisory|appeals?|adjustment|housing|cemetery|health|tax|assessor|assessors|police|budget|finance|payroll|permits?|licensing|elections?|voting|voter|ballot|polls?|precinct|profiles?|copy|appointed|civicalerts|cityclerk|townclerk|meeting|meetings|manager|management|chiefs?|company)$/u;

const DIRECTORY_ROLE_TOKEN =
  /^(?:aldermen|alderman|alderpersons|alderwomen|alderwoman|borough|boards?|boardoftrustees|boardmembers|boardofed|boardofeducation|boardofcommissioners|boardofdirectors|boardofselectmen|boardofsupervisors|boardofaldermen|boardtrustees|boe|bos|bot|citycouncil|citycommission|citycommissioners|cityalderman|commissioners?|commission|committees?|commoncouncil|council|councilmember|councilmembers|councilors|councillors|directors|elected|electedofficials|firecommissioners|firedistrict|governance|governing|governingboard|leadership|localboard|mayors?|mayorcouncil|mayorandcouncil|meetourtrustees|meettheboard|members?|officers?|officials?|ourboard|publicofficials|representatives|schoolboard|schoolboardmembers|schoolcommittee|select|selectboard|selectmen|selectman|selectmens|selectpersons|selectwomen|supervisors|townboard|towncouncil|towncommission|townofficers|townofficials|townselectmen|townshipboard|trustees|villageboard|villagecouncil)$/u;

const DIRECTORY_ALLOWED_TOKEN =
  /^(?:about|aboutus|administration|alderman|aldermen|alderpersons|alderwoman|alderwomen|and|apps|are|area|asp|aspx|authorities|board|boardmembers|boardofaldermen|boardofcommissioners|boardofdirectors|boardofed|boardofeducation|boardofselectmen|boardofsupervisors|boardoftrustees|boardtrustees|boards|bodies|body|boe|borough|bos|bot|cfm|city|cityalderman|citycommission|citycommissioners|citycouncil|commission|commissioner|commissioners|commissions|committee|committees|common|commoncouncil|community|content|council|councilmember|councilmembers|councillors|councilors|county|current|default|department|departments|dept|directories|directory|directors|dist|district|districtpage|division|ed|edu|education|elected|electedofficials|en|etc|fire|firecommissioners|firedistrict|gov|governance|governing|governingboard|government|govt|hall|home|homepage|htm|html|index|info|information|jsp|leadership|list|local|localboard|m|mayor|mayorandcouncil|mayorcouncil|mayors|meet|meetourtrustees|meettheboard|member|members|municipal|my|nav|node|of|office|officer|officers|offices|official|officials|our|ourboard|ourdistrict|overview|p|page|pages|php|president|public|publicofficials|representatives|residents|roster|school|schoolboard|schoolboardmembers|schoolcommittee|schools|select|selectboard|selectman|selectmen|selectmens|selectpersons|selectwomen|services|supervisor|supervisors|the|town|townboard|towncommission|towncouncil|townofficers|townofficials|townselectmen|township|townshipboard|trustee|trustees|twp|us|village|villageboard|villagecouncil|visitors|we|who|your|\d{1,5}|[0-9a-f]{8})$/u;

// Exclude contacts, profiles, staff, historical pages and documents even if encountered as a majority source.
export function directoryPath(raw: string) {
  if (!isScreenedOfficialUrl(raw)) return false;
  const pathname = new URL(raw).pathname;
  if (pathname === '/' || /20[0-9][0-9]/u.test(pathname)) return false;
  const parts = pathname
    .toLowerCase()
    .split(/[./_-]+/u)
    .filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.some((t) => DIRECTORY_EXCLUDED_TOKEN.test(t) || !DIRECTORY_ALLOWED_TOKEN.test(t))) {
    return false;
  }
  return (
    parts.some((t) => DIRECTORY_ROLE_TOKEN.test(t)) ||
    (parts.includes('fire') && parts.includes('district'))
  );
}

const SCHOOL_ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'page_id',
  'urec_id',
  'prec_id',
  'type',
]);
const SCHOOL_DISALLOWED_SEGMENT =
  /^(?:login|signin|sign-in|logout|admin|wp-admin|wp-login|search|calendar|events?|minutes|agendas?|archive|archives|candidates?|former|past|athletics|sports|employment|jobs|careers|lunch|menus?|bus|transportation|portal)$/iu;

/**
 * Validates a checked public school-district board page URL. Allows school CMS paths
 * (Edlio `index.jsp?uREC_ID=...`, WordPress `?page_id=...`, numeric CMS page IDs, and
 * district-scoped `sites.google.com/<site>/...`) while rejecting non-https URLs, fragments,
 * personal data, social platforms, forbidden hosts, and stale-year or non-board paths.
 */
export function schoolDirectoryPath(raw: string): boolean {
  if (!SafeUrlSchema.safeParse(raw).success) return false;
  const url = URL.parse(raw);
  if (
    !url ||
    url.href !== raw ||
    url.protocol !== 'https:' ||
    url.hash !== '' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    personalMatch(raw) !== null
  ) {
    return false;
  }
  const host = spelling(url.hostname);
  if (
    !host.includes('.') ||
    /^[\d.]+$/u.test(host) ||
    /(?:^|\.)(?:local|localhost|facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|wordpress\.com|weebly\.com|wixsite\.com)$/u.test(
      host,
    ) ||
    (host.endsWith('google.com') && host !== 'sites.google.com') ||
    forbiddenPlatformOf(host) !== null ||
    isSharedStorageHost(host) ||
    isForbiddenHost(host, { forbiddenHosts: [], resultsHosts: [], keyedApis: [] })
  ) {
    return false;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (host === 'sites.google.com' && segments.length < 2) return false;
  if (url.pathname === '/' && url.search === '') return false;
  if (/(?:^|[/_.-])(?:19\d{2}|20[0-3]\d)(?:$|[/_.-])/u.test(url.pathname)) return false;
  for (const seg of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return false;
    }
    if (decoded.split(/[./_| -]+/u).some((tok) => SCHOOL_DISALLOWED_SEGMENT.test(tok))) {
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
export function directoryPathForKind(
  raw: string,
  kind?: 'city' | 'township' | 'county' | 'school_district' | 'special_district',
): boolean {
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
  if (host === 'sites.google.com') {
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

const municipalPath = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d+$/u),
  z.enum(['city', 'township', 'county', 'school_district', 'special_district']),
  z
    .string()
    .min(2)
    .max(100)
    .regex(/^[\p{L}\d.'’(),/ -]+$/u)
    .refine((s) => !personalMatch(s)),
  z.string().max(320).refine(directoryPath),
]);
const verifiedMunicipalPath = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d+$/u),
  z.enum(['city', 'township', 'county', 'special_district']),
  z
    .string()
    .min(2)
    .max(100)
    .regex(/^[\p{L}\d.'’(),/ -]+$/u)
    .refine((s) => !personalMatch(s)),
  z.string().max(320).refine(verifiedGovBoardPath),
  z.literal('verified'),
]);
const schoolPath = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d+$/u),
  z.literal('school_district'),
  z
    .string()
    .max(100)
    .regex(/^[\p{L}\p{N}.'’ -]+$/u),
  z.string().max(320).refine(schoolDirectoryPath),
]);
const path = z.union([municipalPath, verifiedMunicipalPath, schoolPath]);
export type DirectoryPath = z.infer<typeof path>;
const file = 'official-body-paths.json';
const invalid = () =>
  new DataFileError(['data/' + file + ': invalid official path or repeated unit or host']);
const schema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  paths: z.array(path).max(50_000),
});
export function directoryIndex(input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid();
  const sites = new Set<string>();
  const result = new Map<string, DirectoryPath>();
  for (const lead of parsed.data.paths) {
    const [state, key, , , url] = lead;
    const site = directorySiteKey(url);
    const id = state + ':' + key;
    if (!site || sites.has(site) || result.has(id)) throw invalid();
    sites.add(site);
    result.set(id, lead);
  }
  return result;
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

export function activeDirectoryPaths(
  state: string,
  units: readonly DirectoryUnit[],
  index = currentPaths(),
) {
  const result = new Map<string, string>();
  const hosts = uniqueDirectoryHosts(units);
  for (const u of units) {
    if (state !== u.state || !u.census_active) continue;
    const row = index.get(state + ':' + u.source_key);
    if (!row) continue;
    const [, , kind, name, url] = row;
    if (kind !== u.kind || name !== u.name) continue;
    const urlHost = hostOf(url);
    if (kind === 'school_district') {
      // School districts frequently migrate domains away from the Census website; allow a
      // checked school path unless another active unit in the state owns that host.
      const owner = hosts.get(urlHost);
      if (owner === undefined || owner === u || urlHost === 'sites.google.com') {
        result.set(u.source_key, url);
      }
      continue;
    }
    if (u.website && hosts.get(urlHost) === u) {
      result.set(u.source_key, url);
    }
  }
  return result;
}
