// CivicPatch open-data (CC0-1.0) verified council pages, government website candidates,
// and strictly-sanitized local officeholder leads.
//
// Personal contact fields (emails, phone numbers, street addresses, images) are dropped at parse
// time and never retained. Records emitted by the archive lead loader are LEADS ONLY and must be
// verified live on each municipality's official website before any holder is published.
import type { Readable } from 'node:stream';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { directoryPath } from '../lib/body-paths.ts';
import { hostOf } from '../lib/data-files-officers.ts';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import {
  DatasetUnavailableError,
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  readEditionRecord,
  rememberEditionRecord,
} from './dataset.ts';
import { readTarGz } from './openstates-executive.ts';
import { officialUrl, words } from './state-local-rosters/types.ts';
import type { DirectoryUnitKind } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civicpatch'] as const;

export const CIVICPATCH_DATASET = 'civicpatch';
export const CIVICPATCH_SOURCE_URL = 'https://github.com/CivicPatch/open-data';
export const CIVICPATCH_TARBALL_URL =
  'https://codeload.github.com/CivicPatch/open-data/tar.gz/refs/heads/main';
export const CIVICPATCH_LICENSE_URL = 'https://github.com/CivicPatch/open-data/blob/main/LICENSE';

/** All states with local directories in the CivicPatch CC0 archive. */
export const CIVICPATCH_STATES = [
  'CA',
  'CO',
  'DE',
  'HI',
  'ID',
  'MA',
  'ME',
  'MI',
  'NC',
  'ND',
  'NH',
  'NJ',
  'NM',
  'OR',
  'SC',
  'TN',
  'TX',
  'VT',
  'WA',
] as const;

/** States currently populated with local official records in the CivicPatch CC0 archive. */
export const CIVICPATCH_ACTIVE_STATES = [
  'CA',
  'CO',
  'HI',
  'ID',
  'MA',
  'ME',
  'MI',
  'NC',
  'ND',
  'NH',
  'NJ',
  'NM',
  'OR',
  'SC',
  'TN',
  'TX',
  'VT',
  'WA',
] as const;

export const CIVICPATCH_JURISDICTIONS_PATH =
  /^[^/]+\/data_source\/([a-z]{2})\/(local|counties)\/jurisdictions\.yml$/u;
export const CIVICPATCH_PEOPLE_PATH = /^[^/]+\/data\/([a-z]{2})\/local\/([^/]+)\.yml$/u;

const DISALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'amlegal.com',
  'ballotpedia.org',
  'blogspot.com',
  'civicpatch.org',
  'ecode360.com',
  'facebook.com',
  'fb.com',
  'generalcode.com',
  'github.com',
  'githubusercontent.com',
  'google.com',
  'instagram.com',
  'linkedin.com',
  'linktr.ee',
  'municode.com',
  'squarespace.com',
  'tiktok.com',
  'twitter.com',
  'weebly.com',
  'wikipedia.org',
  'wixsite.com',
  'wordpress.com',
  'x.com',
  'youtube.com',
]);

const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'dc',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'newhampshire',
  NJ: 'newjersey',
  NM: 'newmexico',
  NY: 'newyork',
  NC: 'northcarolina',
  ND: 'northdakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhodeisland',
  SC: 'southcarolina',
  SD: 'southdakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'westvirginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};

const DESIGNATOR_LEADING =
  /^(?:the\s+)?(?:incorporated\s+village|charter\s+township|city\s+and\s+county|city|town|village|borough|township|municipality|county|parish)\s+of\s+/iu;
const DESIGNATOR_TRAILING =
  /\s+(?:incorporated\s+village|charter\s+township|city|town|village|borough|township|municipality|county|parish)$/iu;

function normalizeLetters(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function unitStemWords(unitName: string): string[] {
  const cleaned = normalizeLetters(unitName)
    .replace(DESIGNATOR_LEADING, '')
    .replace(DESIGNATOR_TRAILING, '')
    .replace(DESIGNATOR_LEADING, '')
    .trim();
  return cleaned === '' ? [] : cleaned.split(' ');
}

function isHostOrSubdomain(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

function isBareStatePortal(host: string, state: string): boolean {
  const st = state.toLowerCase();
  const full = STATE_NAMES[state.toUpperCase()];
  if (host === `${st}.gov` || host === `state.${st}.us`) return true;
  if (full !== undefined && host === `${full}.gov`) return true;
  return false;
}

/**
 * Verifies that `rawUrl` (a full URL or bare hostname) belongs to the official place `unitName`
 * in `state`, rejecting social media, aggregators, bare state portals, COGs, and unrelated county
 * hosts.
 */
export function isOfficialPlaceHost(rawUrl: string, unitName: string, state: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed === '' || looksPersonal(trimmed)) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  if (
    host === '' ||
    host === 'localhost' ||
    /^\d+(?:\.\d+){3}$/u.test(host) ||
    !host.includes('.')
  ) {
    return false;
  }
  for (const blocked of DISALLOWED_HOSTS) {
    if (isHostOrSubdomain(host, blocked)) return false;
  }
  if (isBareStatePortal(host, state)) return false;

  const normalizedUnit = normalizeLetters(unitName);
  const unitIsCounty = /\b(?:county|parish)\b/u.test(normalizedUnit);
  const labels = host.split('.');
  const primaryLabels = labels.slice(0, -1);
  const joinedHost = primaryLabels.join('').replace(/[^a-z0-9]/gu, '');
  if (!unitIsCounty) {
    // Reject county websites and councils of government (e.g. kerncog.org, bacacountyco.gov)
    // when matching a municipality or town.
    if (primaryLabels.some((label) => /(?:county|cog)$/u.test(label) || /county/u.test(label))) {
      return false;
    }
  }

  const words = unitStemWords(unitName);
  if (words.length === 0) return false;
  const slug = words.join('');
  if (slug.length < 3) return false;

  if (joinedHost.includes(slug)) {
    return true;
  }

  // Handle Saint/St. variations (e.g. saintpaul -> stpaul).
  const saintCompact = slug.replace(/^saint/, 'st');
  if (saintCompact !== slug && saintCompact.length >= 4 && joinedHost.includes(saintCompact)) {
    return true;
  }

  // Handle established municipal initials for multi-word places (e.g. La Canada Flintridge ->
  // cityoflcf.org, Green Mountain Falls -> gmfco.us) when paired with a municipal/state token.
  if (words.length >= 2) {
    const initials = words.map((w) => w[0] ?? '').join('');
    const st = state.toLowerCase();
    const firstLabel = (primaryLabels[0] ?? '').replace(/[^a-z0-9]/gu, '');
    if (
      initials.length >= 2 &&
      (firstLabel === `cityof${initials}` ||
        firstLabel === `townof${initials}` ||
        firstLabel === `villageof${initials}` ||
        firstLabel === `${initials}${st}` ||
        firstLabel === `ci${initials}` ||
        firstLabel === `${initials}gov`)
    ) {
      return true;
    }
  }

  return false;
}

export type CivicPatchWebsiteCandidate = {
  readonly state: string;
  readonly unit: string;
  readonly site: string;
};

export type CivicPatchCouncilPageCandidate = {
  readonly state: string;
  readonly censusId: string;
  readonly unit: string;
  readonly councilPage: string;
};

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const StateCodeSchema = z.string().regex(/^[A-Z]{2}$/u);
const CensusIdSchema = z.string().regex(/^\d{6}$/u);

/**
 * Parses a CivicPatch website candidate CSV (`state,unit,census_site,site_in_civicpatch_list`)
 * and keeps only candidates whose host passes `isOfficialPlaceHost`.
 */
export function parseCivicPatchWebsitesCsv(csv: string): readonly CivicPatchWebsiteCandidate[] {
  const lines = csv
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const stateIdx = header.indexOf('state');
  const unitIdx = header.indexOf('unit');
  const siteIdx = header.indexOf('site_in_civicpatch_list');
  if (stateIdx < 0 || unitIdx < 0 || siteIdx < 0) return [];

  const out: CivicPatchWebsiteCandidate[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const state = (cols[stateIdx] ?? '').toUpperCase();
    const unit = cols[unitIdx] ?? '';
    const rawSite = cols[siteIdx] ?? '';
    if (!StateCodeSchema.safeParse(state).success || unit === '' || rawSite === '') continue;
    if (!isOfficialPlaceHost(rawSite, unit, state)) continue;
    const url = rawSite.includes('://') ? rawSite : `https://${rawSite}`;
    let origin: string;
    try {
      const parsed = new URL(url);
      parsed.protocol = 'https:';
      origin = `${parsed.protocol}//${parsed.hostname.toLowerCase()}/`;
    } catch {
      continue;
    }
    const key = `${state}|${unit.toLowerCase()}|${origin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ state, unit, site: origin });
  }
  return out;
}

/**
 * Parses a CivicPatch council page CSV (`state,census_id,unit,census_site,council_page`)
 * and keeps only https council pages that pass both `directoryPath` and `isOfficialPlaceHost`.
 */
export function parseCivicPatchCouncilPagesCsv(
  csv: string,
): readonly CivicPatchCouncilPageCandidate[] {
  const lines = csv
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const stateIdx = header.indexOf('state');
  const idIdx = header.indexOf('census_id');
  const unitIdx = header.indexOf('unit');
  const pageIdx = header.indexOf('council_page');
  if (stateIdx < 0 || idIdx < 0 || unitIdx < 0 || pageIdx < 0) return [];

  const out: CivicPatchCouncilPageCandidate[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const state = (cols[stateIdx] ?? '').toUpperCase();
    const censusId = cols[idIdx] ?? '';
    const unit = cols[unitIdx] ?? '';
    const councilPage = cols[pageIdx] ?? '';
    if (
      !StateCodeSchema.safeParse(state).success ||
      !CensusIdSchema.safeParse(censusId).success ||
      unit === '' ||
      !directoryPath(councilPage) ||
      !isOfficialPlaceHost(councilPage, unit, state)
    ) {
      continue;
    }
    const key = `${state}|${censusId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ state, censusId, unit, councilPage });
  }
  return out;
}

/** Extracts the normalized lowercase host of a verified CivicPatch URL, or empty string. */
export function civicPatchHostOf(url: string): string {
  return hostOf(url);
}

// ---------------------------------------------------------------------------------------------
// CC0 archive lead reader (in-memory streaming, strict zero-PII, unique non-social contact URLs)

const DEFAULT_EDITION = 'main';
const MAX_TARBALL_BYTES = 120_000_000;
const HTML_CONTENT_TYPE = /^text\/html\b/iu;

const SOCIAL_AND_EXCLUDED_CONTACT_HOSTS: ReadonlySet<string> = new Set([
  ...DISALLOWED_HOSTS,
  'ballotready.org',
  'bit.ly',
  'bsky.app',
  'cicerodata.com',
  'csg.org',
  'followthemoney.org',
  'mastodon.social',
  'medium.com',
  'ncsl.org',
  'nextdoor.com',
  'opensecrets.org',
  'pinterest.com',
  'reddit.com',
  'snapchat.com',
  'substack.com',
  't.co',
  'threads.net',
  'tinyurl.com',
  'vimeo.com',
  'wikidata.org',
  'youtu.be',
]);

const NON_ELECTED_ROLE_IDS: ReadonlySet<string> = new Set([
  'unmatched',
  'city-manager',
  'town-manager',
  'village-manager',
  'county-manager',
  'borough-manager',
  'township-manager',
  'manager',
  'administrator',
  'town-administrator',
  'city-administrator',
  'county-administrator',
  'village-administrator',
  'deputy-clerk',
  'assistant-clerk',
  'deputy-treasurer',
  'assistant-treasurer',
  'city-attorney',
  'town-attorney',
  'village-attorney',
  'municipal-attorney',
  'solicitor',
  'engineer',
  'planner',
  'staff',
  'police-chief',
  'fire-chief',
]);

const NON_ELECTED_ROLE_TITLE_RE =
  /\b(?:unmatched|(?:city|town|village|county|borough|township|municipal)\s+(?:manager|administrator)|deputy\s+(?:clerk|treasurer|manager)|assistant\s+(?:city|town|village|county)?\s*(?:manager|administrator|clerk|treasurer)|administrative\s+assistant|finance\s+director|public\s+works\s+director|planning\s+director|police\s+chief|fire\s+chief|building\s+inspector|code\s+enforcement|human\s+resources)\b/iu;

const PARTIAL_DATE_RE = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u;
const MIN_END_YEAR = 2020;
const MAX_END_YEAR = 2038;

export type CivicPatchJurisdiction = {
  readonly id: string;
  readonly state: string;
  readonly name: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly geoid: string | null;
  readonly website: string | null;
};

/**
 * One officeholder lead extracted from the CivicPatch CC0 archive.
 * NEVER publish directly from this record: every holder and term end must be proven live on the
 * official municipal/county website first.
 */
export type CivicPatchLead = {
  readonly state: string;
  readonly jurisdictionId: string;
  readonly jurisdictionName: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly personName: string;
  readonly roleName: string;
  readonly roleId: string | null;
  readonly seat: string | null;
  readonly divisionOcdid: string | null;
  /** Unverified candidate term end from CivicPatch (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`). */
  readonly leadEndDate: string | null;
  /** Unverified candidate term-end year from CivicPatch; never published without page proof. */
  readonly leadEndYear: number | null;
  /** Candidate official source URLs where the holder should be verified. */
  readonly sourceUrls: readonly string[];
  /** Official root site of the municipality/county, when known. */
  readonly unitSite: string | null;
  /** Single-person, non-social contact/profile page URL, or null if shared/social/absent. */
  readonly uniqueContactUrl: string | null;
  readonly updatedAt: string | null;
};

export type CivicPatchArchive = {
  readonly key: string;
  readonly edition: string;
  readonly leadsByState: Readonly<Record<string, readonly CivicPatchLead[]>>;
  readonly invalid: number;
};

export type LoadCivicPatchOptions = {
  readonly edition?: string;
  readonly tarballUrl?: string;
  readonly states?: readonly string[];
};

const JurisdictionItemSchema = z.object({
  id: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  geoid: z.union([z.string(), z.number()]).optional(),
  url: z.string().max(2000).nullable().optional(),
  status: z.string().max(60).nullable().optional(),
});

const JurisdictionsFileSchema = z.union([
  z.object({
    jurisdictions: z.array(JurisdictionItemSchema).max(10_000),
  }),
  z.array(JurisdictionItemSchema).max(10_000),
]);

const NullableDateString = z
  .union([z.string(), z.date(), z.number().int(), z.null(), z.undefined()])
  .transform((value) => {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const trimmed = String(value).trim();
    return PARTIAL_DATE_RE.test(trimmed) ? trimmed : null;
  });

const RoleSchema = z.object({
  name: z.string().min(1).max(300),
  role_id: z.string().max(120).nullable().optional(),
  jurisdiction_ocdid: z.string().max(300).nullable().optional(),
  division_ocdid: z.string().max(300).nullable().optional(),
  start_date: NullableDateString.optional(),
  end_date: NullableDateString.optional(),
});

// z.object (not strictObject): emails, phones, phone_numbers, image, cdn_image, addresses, and
// other_names are dropped immediately at parse time and never enter memory.
const PersonItemSchema = z.object({
  id: z.string().max(200).optional(),
  name: z.string().min(1).max(300),
  urls: z.array(z.string().max(2000)).max(50).nullable().optional(),
  source_urls: z.array(z.string().max(2000)).max(50).nullable().optional(),
  updated_at: z
    .union([z.string().max(80), z.date()])
    .nullable()
    .optional(),
  jurisdiction_ocdid: z.string().max(300).nullable().optional(),
  roles: z.array(RoleSchema).max(20).nullable().optional(),
  office: z
    .object({
      name: z.string().min(1).max(300),
      division_ocdid: z.string().max(300).nullable().optional(),
    })
    .nullable()
    .optional(),
  start_date: NullableDateString.optional(),
  end_date: NullableDateString.optional(),
});

const PeopleFileSchema = z.array(PersonItemSchema).max(500);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Canonicalizes a URL for cross-person deduplication (lowercase host without `www.`, no trailing slash, no hash). */
export function canonicalUrlKey(raw: string): string | null {
  const safe = officialUrl(raw);
  if (safe === null) return null;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./u, '')
      .replace(/\.$/u, '');
    const path = parsed.pathname.replace(/\/+$/u, '') || '/';
    return `https://${host}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

/** True when `rawUrl` is on a social network, aggregator, banned source, or non-contact host. */
export function isSocialOrDisallowedContactUrl(rawUrl: string): boolean {
  const safe = officialUrl(rawUrl);
  if (safe === null || looksPersonal(safe)) return true;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return true;
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./u, '')
    .replace(/\.$/u, '');
  if (host === '' || !host.includes('.') || host === 'localhost') return true;
  for (const blocked of SOCIAL_AND_EXCLUDED_CONTACT_HOSTS) {
    if (isHostOrSubdomain(host, blocked)) return true;
  }
  if (host.includes('mastodon')) return true;
  return false;
}

/**
 * Selects a single-person, non-social contact/profile page URL from a person's `urls` list:
 * keeps a URL ONLY when used by exact 1 person in the jurisdiction (`urlPersonCounts.get(key) === 1`),
 * not on a social network or disallowed host, not carrying personal contact data, and not merely
 * the jurisdiction's bare root homepage.
 */
export function selectUniqueNonSocialContactUrl(
  personUrls: readonly string[],
  urlPersonCounts: ReadonlyMap<string, number>,
  jurisdictionWebsite: string | null,
): string | null {
  const homeKey = jurisdictionWebsite === null ? null : canonicalUrlKey(jurisdictionWebsite);
  for (const raw of personUrls) {
    const safe = officialUrl(raw);
    if (safe === null || isSocialOrDisallowedContactUrl(safe)) continue;
    const key = canonicalUrlKey(safe);
    if (key === null) continue;
    if (urlPersonCounts.get(key) !== 1) continue;
    if (homeKey !== null && key === homeKey) continue;
    return safe;
  }
  return null;
}

function inferUnitNameAndKind(
  rawName: string,
  jurisdictionId: string,
): { readonly unitName: string; readonly unitKind: DirectoryUnitKind } {
  const trimmed = words(rawName);
  let unitKind: DirectoryUnitKind = 'municipality';
  if (/\/county:[^/]+\/government$/iu.test(jurisdictionId) || /\bcounty$/iu.test(trimmed)) {
    unitKind = 'county';
  } else if (/\b(?:charter\s+|civil\s+)?township$/iu.test(trimmed)) {
    unitKind = 'township';
  } else if (/\bvillage$/iu.test(trimmed)) {
    unitKind = 'village';
  } else if (/\bborough$/iu.test(trimmed)) {
    unitKind = 'borough';
  } else if (/\btown$/iu.test(trimmed)) {
    unitKind = 'town';
  } else if (/\bcity$/iu.test(trimmed)) {
    unitKind = 'city';
  }
  const unitName = words(
    trimmed
      .replace(
        /^(?:the\s+)?(?:city|town|village|borough|charter\s+township|civil\s+township|township|county|parish)\s+of\s+/iu,
        '',
      )
      .replace(
        /\s+(?:city|town|village|borough|charter\s+township|civil\s+township|township|county|parish|municipality)$/iu,
        '',
      ),
  );
  return { unitName: unitName !== '' ? unitName : trimmed, unitKind };
}

function unitFromFileSlug(fileSlug: string): {
  readonly jurisdictionName: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
} {
  let unitKind: DirectoryUnitKind = 'municipality';
  let slug = fileSlug.replace(/\.yml$/iu, '');
  if (slug.startsWith('county_subdivision_')) {
    unitKind = 'township';
    slug = slug.slice('county_subdivision_'.length);
  } else if (slug.startsWith('county_')) {
    unitKind = 'county';
    slug = slug.slice('county_'.length);
  } else if (slug.startsWith('place_')) {
    slug = slug.slice('place_'.length);
  }
  const titled = slug
    .split('_')
    .filter(Boolean)
    .map((part) => (part[0] ? `${part[0].toUpperCase()}${part.slice(1)}` : ''))
    .join(' ');
  const jurisdictionName = unitKind === 'county' ? `${titled} County` : titled;
  return { jurisdictionName, unitName: titled, unitKind };
}

function extractSeatFromRole(roleName: string, divisionOcdid: string | null): string | null {
  const fromTitle =
    /\b(?:ward|district|dist\.?|precinct|seat|position|pos\.?|place|zone|group|post|area)\s*(?:no\.?|#)?\s*([0-9]+[a-z]?|[a-z])\b/iu.exec(
      roleName,
    );
  if (fromTitle !== null) {
    const label = fromTitle[0].replace(/\s+/gu, ' ').trim();
    return label.replace(/^dist\b\.?\s*/iu, 'District ').replace(/^pos\b\.?\s*/iu, 'Position ');
  }
  if (/\bat[\s-]+large\b/iu.test(roleName)) return 'At Large';
  if (divisionOcdid !== null) {
    const ward = /\/ward:([a-z0-9_-]+)$/iu.exec(divisionOcdid);
    if (ward?.[1]) return `Ward ${ward[1].toUpperCase()}`;
    const dist =
      /\/(?:council_district|district|commissioner_district|precinct|seat):([a-z0-9_-]+)$/iu.exec(
        divisionOcdid,
      );
    if (dist?.[1]) return `District ${dist[1].toUpperCase()}`;
  }
  return null;
}

function isEligibleRole(roleName: string, roleId: string | null): boolean {
  const normalizedId = roleId?.trim().toLowerCase() ?? null;
  if (normalizedId !== null && NON_ELECTED_ROLE_IDS.has(normalizedId)) return false;
  if (NON_ELECTED_ROLE_TITLE_RE.test(roleName)) return false;
  return true;
}

function parseEndYear(endDate: string | null): number | null {
  if (endDate === null) return null;
  const year = Number.parseInt(endDate.slice(0, 4), 10);
  if (!Number.isInteger(year) || year < MIN_END_YEAR || year > MAX_END_YEAR) return null;
  return year;
}

/** Parses `data_source/<st>/(local|counties)/jurisdictions.yml` into a map keyed by OCD jurisdiction ID. */
export function parseCivicPatchJurisdictionsYaml(
  text: string,
  state: string,
): ReadonlyMap<string, CivicPatchJurisdiction> {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'civicpatch-jurisdictions');
  } catch (error) {
    if (error instanceof DataFileError) return new Map();
    throw error;
  }
  const parsed = JurisdictionsFileSchema.safeParse(raw);
  if (!parsed.success) return new Map();
  const items = Array.isArray(parsed.data) ? parsed.data : parsed.data.jurisdictions;
  const st = state.toUpperCase();
  const out = new Map<string, CivicPatchJurisdiction>();
  for (const item of items) {
    if (item.status?.toLowerCase() === 'inactive') continue;
    const id = item.id.trim().toLowerCase();
    const { unitName, unitKind } = inferUnitNameAndKind(item.name, id);
    if (unitName === '' || looksPersonal(unitName)) continue;
    const site =
      item.url !== null && item.url !== undefined && !isSocialOrDisallowedContactUrl(item.url)
        ? officialUrl(item.url)
        : null;
    const geoid = item.geoid !== undefined ? String(item.geoid).trim() || null : null;
    out.set(id, {
      id,
      state: st,
      name: words(item.name),
      unitName,
      unitKind,
      geoid,
      website: site,
    });
  }
  return out;
}

/**
 * Parses one CivicPatch `data/<st>/local/*.yml` file into sanitized officeholder leads.
 * Strips all emails, phone numbers, images, and street addresses at parse time.
 */
export function parseCivicPatchPeopleYaml(
  text: string,
  state: string,
  fileSlug: string,
  jurisdictions: ReadonlyMap<string, CivicPatchJurisdiction> = new Map(),
): readonly CivicPatchLead[] {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'civicpatch-people');
  } catch (error) {
    if (error instanceof DataFileError) return [];
    throw error;
  }
  const parsed = PeopleFileSchema.safeParse(raw);
  if (!parsed.success || parsed.data.length === 0) return [];
  const st = state.toUpperCase();

  // Count how many distinct people in this jurisdiction share each normalized `urls` entry.
  const urlPersonCounts = new Map<string, number>();
  for (const person of parsed.data) {
    const seenForPerson = new Set<string>();
    for (const rawUrl of person.urls ?? []) {
      const key = canonicalUrlKey(rawUrl);
      if (key === null || seenForPerson.has(key)) continue;
      seenForPerson.add(key);
      urlPersonCounts.set(key, (urlPersonCounts.get(key) ?? 0) + 1);
    }
  }

  const fallbackUnit = unitFromFileSlug(fileSlug);
  const out: CivicPatchLead[] = [];

  for (const person of parsed.data) {
    const personName = words(person.name);
    if (personName === '' || looksPersonal(personName)) continue;

    const roles: {
      readonly name: string;
      readonly roleId: string | null;
      readonly jurisdictionOcdid: string | null;
      readonly divisionOcdid: string | null;
      readonly endDate: string | null;
    }[] = [];

    if (person.roles && person.roles.length > 0) {
      for (const role of person.roles) {
        roles.push({
          name: words(role.name),
          roleId: role.role_id?.trim().toLowerCase() ?? null,
          jurisdictionOcdid: role.jurisdiction_ocdid?.trim().toLowerCase() ?? null,
          divisionOcdid: role.division_ocdid?.trim().toLowerCase() ?? null,
          endDate: role.end_date ?? null,
        });
      }
    } else if (person.office) {
      roles.push({
        name: words(person.office.name),
        roleId: null,
        jurisdictionOcdid: person.jurisdiction_ocdid?.trim().toLowerCase() ?? null,
        divisionOcdid: person.office.division_ocdid?.trim().toLowerCase() ?? null,
        endDate: person.end_date ?? null,
      });
    }

    if (roles.length === 0) continue;

    const sourceUrls: string[] = [];
    const seenSource = new Set<string>();
    for (const rawUrl of person.source_urls ?? []) {
      const safe = officialUrl(rawUrl);
      if (safe === null || isSocialOrDisallowedContactUrl(safe)) continue;
      const key = canonicalUrlKey(safe);
      if (key === null || seenSource.has(key)) continue;
      seenSource.add(key);
      sourceUrls.push(safe);
    }

    const updatedAt =
      person.updated_at instanceof Date
        ? person.updated_at.toISOString()
        : typeof person.updated_at === 'string'
          ? person.updated_at.trim() || null
          : null;

    for (const role of roles) {
      if (role.name === '' || looksPersonal(role.name)) continue;
      if (!isEligibleRole(role.name, role.roleId)) continue;

      const jurId =
        role.jurisdictionOcdid ??
        person.jurisdiction_ocdid?.trim().toLowerCase() ??
        `ocd-jurisdiction/country:us/state:${st.toLowerCase()}/${fileSlug.replace(/\.yml$/iu, '').replace('_', ':')}/government`;
      const jur = jurisdictions.get(jurId);
      const unitName = jur?.unitName ?? fallbackUnit.unitName;
      const unitKind = jur?.unitKind ?? fallbackUnit.unitKind;
      const jurisdictionName = jur?.name ?? fallbackUnit.jurisdictionName;
      const unitSite = jur?.website ?? null;
      if (unitName === '' || looksPersonal(unitName)) continue;

      const uniqueContactUrl = selectUniqueNonSocialContactUrl(
        person.urls ?? [],
        urlPersonCounts,
        unitSite,
      );

      // Include the unique contact page as a secondary verification source URL if source_urls is empty.
      const effectiveSourceUrls =
        sourceUrls.length > 0 ? sourceUrls : uniqueContactUrl !== null ? [uniqueContactUrl] : [];
      if (effectiveSourceUrls.length === 0) continue;

      const leadEndYear = parseEndYear(role.endDate);
      const leadEndDate = leadEndYear !== null ? role.endDate : null;

      out.push({
        state: st,
        jurisdictionId: jurId,
        jurisdictionName,
        unitName,
        unitKind,
        personName,
        roleName: role.name,
        roleId: role.roleId,
        seat: extractSeatFromRole(role.name, role.divisionOcdid),
        divisionOcdid: role.divisionOcdid,
        leadEndDate,
        leadEndYear,
        sourceUrls: effectiveSourceUrls,
        unitSite,
        uniqueContactUrl,
        updatedAt,
      });
    }
  }

  return out;
}

/** Parses a streamed CivicPatch CC0 `.tar.gz` archive into sanitized per-state officeholder leads. */
export async function parseCivicPatchTarGz(
  stream: Readable,
  opts?: { readonly states?: readonly string[] },
): Promise<Omit<CivicPatchArchive, 'key' | 'edition'>> {
  const allowedStates =
    opts?.states !== undefined && opts.states.length > 0
      ? new Set(opts.states.map((s) => s.toUpperCase()))
      : null;

  const jurisdictions = new Map<string, CivicPatchJurisdiction>();
  const rawPeopleFiles: {
    readonly state: string;
    readonly fileSlug: string;
    readonly text: string;
  }[] = [];

  for await (const entry of readTarGz(stream, (path) => {
    const jMatch = CIVICPATCH_JURISDICTIONS_PATH.exec(path);
    if (jMatch?.[1] !== undefined) {
      return allowedStates === null || allowedStates.has(jMatch[1].toUpperCase());
    }
    const pMatch = CIVICPATCH_PEOPLE_PATH.exec(path);
    if (pMatch?.[1] !== undefined) {
      return allowedStates === null || allowedStates.has(pMatch[1].toUpperCase());
    }
    return false;
  })) {
    const text = Buffer.from(entry.bytes).toString('utf8');
    const jMatch = CIVICPATCH_JURISDICTIONS_PATH.exec(entry.path);
    if (jMatch?.[1] !== undefined) {
      const parsed = parseCivicPatchJurisdictionsYaml(text, jMatch[1]);
      for (const [id, jur] of parsed) {
        jurisdictions.set(id, jur);
      }
      continue;
    }
    const pMatch = CIVICPATCH_PEOPLE_PATH.exec(entry.path);
    if (pMatch?.[1] !== undefined && pMatch[2] !== undefined) {
      rawPeopleFiles.push({
        state: pMatch[1].toUpperCase(),
        fileSlug: pMatch[2],
        text,
      });
    }
  }

  const byState = new Map<string, CivicPatchLead[]>();
  const invalid = 0;
  for (const file of rawPeopleFiles) {
    const leads = parseCivicPatchPeopleYaml(file.text, file.state, file.fileSlug, jurisdictions);
    if (leads.length === 0) continue;
    const list = byState.get(file.state) ?? [];
    for (const lead of leads) list.push(lead);
    byState.set(file.state, list);
  }

  const leadsByState: Record<string, CivicPatchLead[]> = {};
  for (const state of [...byState.keys()].sort(byteOrder)) {
    const list = byState.get(state) ?? [];
    list.sort(
      (a, b) =>
        byteOrder(a.unitName, b.unitName) ||
        byteOrder(a.roleName, b.roleName) ||
        byteOrder(a.personName, b.personName),
    );
    leadsByState[state] = list;
  }
  return { leadsByState, invalid };
}

const StoredLeadSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  jurisdictionId: z.string().min(1),
  jurisdictionName: z.string().min(1),
  unitName: z.string().min(1),
  unitKind: z.enum([
    'county',
    'city',
    'town',
    'village',
    'township',
    'borough',
    'municipality',
    'school_district',
    'special_district',
  ]),
  personName: z.string().min(1),
  roleName: z.string().min(1),
  roleId: z.string().nullable(),
  seat: z.string().nullable(),
  divisionOcdid: z.string().nullable(),
  leadEndDate: z.string().nullable(),
  leadEndYear: z.number().int().nullable(),
  sourceUrls: z.array(SafeUrlSchema),
  unitSite: SafeUrlSchema.nullable(),
  uniqueContactUrl: SafeUrlSchema.nullable(),
  updatedAt: z.string().nullable(),
});

const StoredArchiveSchema = z.strictObject({
  leadsByState: z.record(z.string().regex(/^[A-Z]{2}$/u), z.array(StoredLeadSchema)),
  invalid: z.number().int().min(0),
});

async function readStoredSnapshot(
  ctx: RunContext,
  key: string,
): Promise<Omit<CivicPatchArchive, 'key' | 'edition'> | null> {
  const raw = await ctx.bucket.getBytes(key);
  if (raw === null) return null;
  try {
    const text = gunzipSync(Buffer.from(raw)).toString('utf8');
    const parsed = StoredArchiveSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const memo = new WeakMap<object, Map<string, Promise<CivicPatchArchive>>>();

async function loadArchive(
  ctx: RunContext,
  opts?: LoadCivicPatchOptions,
): Promise<CivicPatchArchive> {
  const edition = opts?.edition ?? DEFAULT_EDITION;
  const tarballUrl = opts?.tarballUrl ?? CIVICPATCH_TARBALL_URL;
  const fileName = 'sanitized-leads.json.gz';
  const fileKey = bucketKeys.dataset(CIVICPATCH_DATASET, edition, fileName);

  const existingRecord = await readEditionRecord(ctx, CIVICPATCH_DATASET, edition);
  const listed = existingRecord?.files.find((f) => f.name === fileName) ?? null;
  const storedHead = listed === null ? null : await ctx.bucket.head(fileKey);
  const conditional =
    listed !== null && storedHead !== null
      ? { etag: listed.etag, lastModified: listed.last_modified }
      : undefined;

  const state: {
    parsed: Omit<CivicPatchArchive, 'key' | 'edition'> | null;
    meta: { etag: string | null; lastModified: string | null } | null;
  } = {
    parsed: null,
    meta: null,
  };

  // Stream the upstream CC0 archive strictly in memory (`transientStream: true`) so raw PII
  // (emails, phone numbers, images) is stripped at parse time and NEVER written to storage.
  const streamed = await ctx.fetcher.stream(
    {
      url: tarballUrl,
      class: 'dataset',
      transientStream: true,
      maxBytes: MAX_TARBALL_BYTES,
      ...(conditional === undefined ? {} : { conditional }),
    },
    async (body, meta) => {
      if (HTML_CONTENT_TYPE.test(meta.contentType ?? '')) {
        return 'abort';
      }
      state.meta = { etag: meta.etag, lastModified: meta.lastModified };
      state.parsed = await parseCivicPatchTarGz(body, {
        ...(opts?.states !== undefined ? { states: opts.states } : {}),
      });
      return 'done';
    },
  );

  if (streamed.kind === 'not_modified') {
    const cached = await readStoredSnapshot(ctx, fileKey);
    if (cached !== null) {
      if (
        existingRecord !== null &&
        (existingRecord.confirmed_on ?? existingRecord.downloaded_on) < ctx.today
      ) {
        const updatedRecord = { ...existingRecord, confirmed_on: ctx.today };
        await ctx.bucket.putJson(
          bucketKeys.dataset(CIVICPATCH_DATASET, edition, EDITION_RECORD_FILE),
          updatedRecord,
          EditionRecordSchema,
        );
        rememberEditionRecord(ctx, updatedRecord);
      }
      return { key: fileKey, edition, ...cached };
    }
    throw new DatasetUnavailableError(CIVICPATCH_DATASET, 'not_modified_without_file');
  }

  if (streamed.kind === 'streamed' && !streamed.aborted && state.parsed !== null) {
    const sanitized = StoredArchiveSchema.parse(state.parsed);
    const gzBytes = gzipSync(Buffer.from(JSON.stringify(sanitized), 'utf8'));
    const written = await ctx.bucket.putBytes(fileKey, gzBytes, 'application/gzip');
    const finalUrl = SafeUrlSchema.safeParse(streamed.finalUrl).success
      ? streamed.finalUrl
      : tarballUrl;
    const entry = {
      name: fileName,
      url: finalUrl,
      sha256: written.sha256,
      bytes: written.bytes,
      etag: state.meta?.etag ?? null,
      last_modified: state.meta?.lastModified ?? null,
    };
    const files = (existingRecord?.files ?? []).filter((f) => f.name !== fileName);
    files.push(entry);
    files.sort((a, b) => byteOrder(a.name, b.name));
    const nextRecord = {
      dataset: CIVICPATCH_DATASET,
      edition,
      downloaded_on: ctx.today,
      source_url: existingRecord?.source_url ?? tarballUrl,
      seeded: existingRecord?.seeded ?? false,
      files,
    };
    await ctx.bucket.putJson(
      bucketKeys.dataset(CIVICPATCH_DATASET, edition, EDITION_RECORD_FILE),
      nextRecord,
      EditionRecordSchema,
    );
    rememberEditionRecord(ctx, nextRecord);
    return { key: fileKey, edition, ...sanitized };
  }

  const previous = await readStoredSnapshot(ctx, fileKey);
  if (previous !== null) {
    return { key: fileKey, edition, ...previous };
  }
  throw new DatasetUnavailableError(CIVICPATCH_DATASET, streamed.kind);
}

/**
 * Loads the sanitized CivicPatch CC0 lead archive once per run id and day.
 * Every record returned is an unverified lead that must be proven on its official page before publishing.
 */
export function loadCivicPatchLeads(
  ctx: RunContext,
  opts?: LoadCivicPatchOptions,
): Promise<CivicPatchArchive> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  const scopeKey = `${ctx.runId}|${ctx.today}|${opts?.edition ?? DEFAULT_EDITION}|${opts?.tarballUrl ?? CIVICPATCH_TARBALL_URL}|${(opts?.states ?? []).join(',')}`;
  let pending = runs.get(scopeKey);
  if (pending === undefined) {
    const started = loadArchive(ctx, opts);
    runs.set(scopeKey, started);
    started.catch(() => runs.delete(scopeKey));
    pending = started;
  }
  return pending;
}
