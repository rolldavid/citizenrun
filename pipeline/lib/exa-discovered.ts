/**
 * Strict Zod schemas, typed sync/async loaders, and discovery-lane routers for all 7 live-verified
 * address-only registries under `data/discovered/`:
 *   1. `exa-county-directories.json`               — county directories
 *   2. `exa-county-elections-and-cancellations.json` — canvass, cancellation notices & .gov writs
 *   3. `exa-municipal-councils-and-towns.json`     — city councils, townships, boroughs, NE towns
 *   4. `exa-school-and-special-districts.json`     — school boards, special & fire districts
 *   5. `exa-civic-lanes.json`                      — minutes/votes, ballot measures, pay, finance, how-to-run, party precincts
 *   6. `exa-vendor-mirrors-and-portals.json`       — CivicClerk (metadata-only), PrimeGov, eScribe, Diligent, Legistar, TownWeb, CivicWeb, Granicus, Revize, S3, bulk aggregators
 *   7. `exa-arcgis-polygon-layers.json`            — live `?f=pjson`-verified esriGeometryPolygon layers
 *
 * Security & privacy invariants:
 *   - ADDRESS-ONLY: ZERO personal names, emails, phones, street addresses, PO boxes, or OCR snippets.
 *   - HTTPS-only safe URLs (no credentials, no fragments, no suspicious/parked/forbidden hosts).
 *   - Non-official third-party aggregators are explicitly marked `official: false` and excluded from
 *     official government site queues.
 *   - Blocked unit-key joins are explicitly marked `unitKeyStatus: 'blocked'` with a reason and are
 *     never routed to a unit without verification.
 *   - CivicClerk portals (`*.portal.civicclerk.com`) are recorded as `crawlable: false` metadata-only leads.
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  IsoDateSchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { isKnownParkedHost } from '../crawlers/website-hygiene.ts';
import { dataDir } from './paths.ts';

export const DISCOVERED_DIR_NAME = 'discovered';
export const DISCOVERED_COUNTY_DIRECTORIES_FILE = 'exa-county-directories.json';
export const DISCOVERED_ELECTION_NOTICES_FILE = 'exa-county-elections-and-cancellations.json';
export const DISCOVERED_MUNICIPAL_COUNCILS_FILE = 'exa-municipal-councils-and-towns.json';
export const DISCOVERED_SCHOOL_SPECIAL_DISTRICTS_FILE = 'exa-school-and-special-districts.json';
export const DISCOVERED_CIVIC_LANES_FILE = 'exa-civic-lanes.json';
export const DISCOVERED_MEETING_PORTALS_FILE = 'exa-vendor-mirrors-and-portals.json';
export const DISCOVERED_ARCGIS_BOUNDARIES_FILE = 'exa-arcgis-polygon-layers.json';

export const ALL_DISCOVERED_FILES: readonly string[] = Object.freeze([
  DISCOVERED_COUNTY_DIRECTORIES_FILE,
  DISCOVERED_ELECTION_NOTICES_FILE,
  DISCOVERED_MUNICIPAL_COUNCILS_FILE,
  DISCOVERED_SCHOOL_SPECIAL_DISTRICTS_FILE,
  DISCOVERED_CIVIC_LANES_FILE,
  DISCOVERED_MEETING_PORTALS_FILE,
  DISCOVERED_ARCGIS_BOUNDARIES_FILE,
]);

/** Non-official / forbidden hosts never allowed in any discovered registry. */
export const DISCOVERED_FORBIDDEN_HOSTS: readonly string[] = Object.freeze([
  'boarddocs.com',
  'livedemocracy.us',
  'citydirectory.us',
  'opendatamaps.com',
  'exa.ai',
  'ballotpedia.org',
  'ballotpedia.s3.amazonaws.com',
  'ballotready.org',
  'wikipedia.org',
  'wikimedia.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'tiktok.com',
  'reddit.com',
  'disney.go.com',
  'yelp.com',
  'legiscan.com',
  'cicerodata.com',
  'littlesis.org',
  'ncsl.org',
  'csg.org',
  'publiclaws.org',
  'usgovexplained.org',
  'edgepedia.org',
  'board-of-elections.org',
]);

/** Non-official third-party hosts that must always be marked `official: false` if present. */
export const UNOFFICIAL_DISCOVERED_HOSTS: readonly string[] = Object.freeze([
  'offorandbythepeople.com',
  'ladf.us',
  'countycommons.us',
]);

/** True when `host` is a known non-official third-party aggregator rather than a government site. */
export function isUnofficialDiscoveredHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.+$/u, '');
  return UNOFFICIAL_DISCOVERED_HOSTS.some((d) => lower === d || lower.endsWith(`.${d}`));
}

const BALLOTPEDIA_BUCKET_RE = /^ballotpedia(?:[.-].*)?\.amazonaws\.com$/i;

const NON_OFFICIAL_NON_PARTY_RE =
  /(?:^|\.)(?:gop|democrats?|republicans?|dems)(?:\.|$)|(?:gop|democrat|democrats|chamber|news|times|tribune|herald|gazette|journal|record|patch|today|obituar)\.(?:com|org|net|us|info)$|\.gop$/i;

const NON_OFFICIAL_PARTY_ALLOWED_RE =
  /(?:chamber|news|times|tribune|herald|gazette|journal|record|patch|today|obituar)\.(?:com|org|net|us|info)$/i;

/** Returns the directory holding committed discovered registries (`data/discovered`). */
export function discoveredDir(baseDataDir: string = dataDir()): string {
  return join(baseDataDir, DISCOVERED_DIR_NAME);
}

/** True when `host` is a forbidden, non-official, suspicious, or parked host. */
export function isForbiddenDiscoveredHost(
  host: string,
  opts: { readonly allowCivicClerk?: boolean; readonly allowParty?: boolean } = {},
): boolean {
  const lower = host.toLowerCase().replace(/\.+$/u, '');
  if (lower === '' || !lower.includes('.')) return true;
  if (
    opts.allowCivicClerk === true &&
    lower.endsWith('.portal.civicclerk.com') &&
    !isSuspiciousDomain(lower) &&
    !isKnownParkedHost(lower)
  ) {
    return false;
  }
  if (lower === 'civicclerk.com' || lower.endsWith('.civicclerk.com')) {
    return true;
  }
  for (const bad of DISCOVERED_FORBIDDEN_HOSTS) {
    if (lower === bad || lower.endsWith(`.${bad}`)) return true;
  }
  if (BALLOTPEDIA_BUCKET_RE.test(lower)) return true;
  const nonOfficialRe =
    opts.allowParty === true ? NON_OFFICIAL_PARTY_ALLOWED_RE : NON_OFFICIAL_NON_PARTY_RE;
  if (nonOfficialRe.test(lower)) return true;
  if (isSuspiciousDomain(lower) || isKnownParkedHost(lower)) return true;
  return false;
}

function noPersonalString<T extends z.ZodType<string>>(schema: T) {
  return schema.superRefine((value, ctx) => {
    if (looksPersonal(value)) {
      ctx.addIssue({ code: 'custom', message: 'must not contain personal contact data' });
    }
  });
}

const DiscoveredHostSchema = z
  .string()
  .min(3)
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    'must be a lowercase hostname',
  );

const HttpsDiscoveredUrlSchema = noPersonalString(SafeUrlSchema).refine((url) => {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.hash === ''
    );
  } catch {
    return false;
  }
}, 'must be a clean https URL with no credentials or fragment');

function checkUrlMatchesHost(
  url: string,
  host: string,
  ctx: z.RefinementCtx,
  opts: { readonly allowCivicClerk?: boolean; readonly allowParty?: boolean } = {},
): void {
  let parsedHost = '';
  try {
    parsedHost = new URL(url).hostname.toLowerCase();
  } catch {
    ctx.addIssue({ code: 'custom', path: ['url'], message: 'unparseable URL' });
    return;
  }
  if (parsedHost !== host) {
    ctx.addIssue({ code: 'custom', path: ['host'], message: 'host must match URL hostname' });
  }
  if (isForbiddenDiscoveredHost(host, opts)) {
    ctx.addIssue({
      code: 'custom',
      path: ['host'],
      message: `forbidden or non-official host: ${host}`,
    });
  }
}

function checkUniqueUrls(entries: readonly { readonly url: string }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (seen.has(entry.url)) {
      ctx.addIssue({
        code: 'custom',
        path: ['entries', index, 'url'],
        message: `duplicate url ${entry.url}`,
      });
    }
    seen.add(entry.url);
  }
}

// ---------------------------------------------------------------------------------------------
// Shared Address-Only Entry Schema (files 1–5)

export const DISCOVERED_UNIT_KEY_RESOLVED_REASONS = [
  'county_label_match',
  'mn_slug_match',
  'ma_municipality_match',
  'nces_school_series_match',
] as const;
export type DiscoveredUnitKeyResolvedReason = (typeof DISCOVERED_UNIT_KEY_RESOLVED_REASONS)[number];

export const DISCOVERED_UNIT_KEY_BLOCKED_REASONS = [
  'wrong_family',
  'no_unique_key',
  'unnormalized',
  'state_mismatch',
] as const;
export type DiscoveredUnitKeyBlockedReason = (typeof DISCOVERED_UNIT_KEY_BLOCKED_REASONS)[number];

export const DISCOVERED_UNIT_KEY_REASONS = [
  ...DISCOVERED_UNIT_KEY_RESOLVED_REASONS,
  ...DISCOVERED_UNIT_KEY_BLOCKED_REASONS,
] as const;
export type DiscoveredUnitKeyReason = (typeof DISCOVERED_UNIT_KEY_REASONS)[number];

const RESOLVED_REASON_SET: ReadonlySet<string> = new Set(DISCOVERED_UNIT_KEY_RESOLVED_REASONS);
const BLOCKED_REASON_SET: ReadonlySet<string> = new Set(DISCOVERED_UNIT_KEY_BLOCKED_REASONS);
const CANONICAL_CENSUS_KEY_RE = /^census:\d{6}$/u;

function checkOfficialMarker(
  host: string,
  official: boolean | undefined,
  ctx: z.RefinementCtx,
): void {
  if (isUnofficialDiscoveredHost(host) && official !== false) {
    ctx.addIssue({
      code: 'custom',
      path: ['official'],
      message: `non-official host ${host} must be marked official: false`,
    });
  }
}

export const DiscoveredAddressEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    unitKey: noPersonalString(text(80)).optional(),
    originalUnitKey: noPersonalString(text(80)).optional(),
    unitKeyStatus: z.enum(['resolved', 'blocked']).optional(),
    unitKeyReason: z.enum(DISCOVERED_UNIT_KEY_REASONS).optional(),
    geoid: z
      .string()
      .regex(/^\d{5}$/, 'must be a 5-digit county FIPS GEOID')
      .optional(),
    name: noPersonalString(text(160)).optional(),
    bucket: z.string().min(1).max(60),
    url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    isPdf: z.boolean(),
    official: z.boolean().optional(),
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx, {
      allowParty: row.bucket === 'party_precinct',
    });
    checkOfficialMarker(row.host, row.official, ctx);
    if (row.unitKeyStatus === 'resolved') {
      if (row.unitKey === undefined || !CANONICAL_CENSUS_KEY_RE.test(row.unitKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unitKey'],
          message: 'resolved unitKey must be a canonical census:<PID6> key',
        });
      }
      if (row.originalUnitKey === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['originalUnitKey'],
          message: 'resolved unitKey must preserve originalUnitKey',
        });
      }
      if (row.unitKeyReason === undefined || !RESOLVED_REASON_SET.has(row.unitKeyReason)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unitKeyReason'],
          message: 'resolved unitKey must specify a resolved unitKeyReason',
        });
      }
    } else if (row.unitKeyStatus === 'blocked') {
      if (row.unitKeyReason === undefined || !BLOCKED_REASON_SET.has(row.unitKeyReason)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unitKeyReason'],
          message: 'blocked unitKey must specify a blocked unitKeyReason',
        });
      }
    } else if (row.unitKeyReason !== undefined || row.originalUnitKey !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['unitKeyStatus'],
        message: 'unitKeyReason and originalUnitKey require unitKeyStatus',
      });
    }
  });
export type DiscoveredAddressEntry = z.infer<typeof DiscoveredAddressEntrySchema>;

/** Backwards-compatible aliases for county directories & election notices. */
export type DiscoveredCountyDirectory = DiscoveredAddressEntry;
export type DiscoveredElectionNotice = DiscoveredAddressEntry;

export const DiscoveredAddressFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredAddressEntrySchema).max(50_000),
  })
  .superRefine((file, ctx) => {
    checkUniqueUrls(file.entries, ctx);
  });
export type DiscoveredAddressFile = z.infer<typeof DiscoveredAddressFileSchema>;

// ---------------------------------------------------------------------------------------------
// 6. Vendor Mirrors & Portals (`data/discovered/exa-vendor-mirrors-and-portals.json`)

export const DISCOVERED_VENDOR_PLATFORMS = [
  'civicclerk',
  'primegov',
  'escribe',
  'diligent',
  'legistar',
  'townweb',
  'civicweb',
  'granicus',
  'revize',
  's3_canvass',
  'simbli',
  'boardbook',
  'rwi',
  'bulk_aggregator',
] as const;
export type DiscoveredPortalPlatform = (typeof DISCOVERED_VENDOR_PLATFORMS)[number];

export const DiscoveredMeetingPortalSchema = z
  .strictObject({
    state: StateCodeSchema.nullable(),
    platform: z.enum(DISCOVERED_VENDOR_PLATFORMS),
    bucket: z.string().min(1).max(60),
    slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,100}$/, 'must be a lowercase portal slug')
      .optional(),
    url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    isPdf: z.boolean(),
    crawlable: z.boolean(),
    official: z.boolean().optional(),
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx, {
      allowCivicClerk: row.platform === 'civicclerk',
      allowParty: row.bucket === 'bulk_party_pamphlet',
    });
    checkOfficialMarker(row.host, row.official, ctx);
    if (row.platform === 'civicclerk') {
      if (!row.host.endsWith('.portal.civicclerk.com')) {
        ctx.addIssue({
          code: 'custom',
          path: ['host'],
          message: 'civicclerk portal host must end with .portal.civicclerk.com',
        });
      }
      if (row.crawlable) {
        ctx.addIssue({
          code: 'custom',
          path: ['crawlable'],
          message: 'civicclerk portals must be metadata-only (crawlable: false)',
        });
      }
    }
  });
export type DiscoveredMeetingPortal = z.infer<typeof DiscoveredMeetingPortalSchema>;

export const DiscoveredMeetingPortalsFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredMeetingPortalSchema).max(50_000),
  })
  .superRefine((file, ctx) => {
    checkUniqueUrls(file.entries, ctx);
  });
export type DiscoveredMeetingPortalsFile = z.infer<typeof DiscoveredMeetingPortalsFileSchema>;

// ---------------------------------------------------------------------------------------------
// 7. ArcGIS Polygon Layers (`data/discovered/exa-arcgis-polygon-layers.json`)

export const DiscoveredArcGisBoundarySchema = z
  .strictObject({
    state: StateCodeSchema,
    unitKey: noPersonalString(text(80)).optional(),
    geoid: z
      .string()
      .regex(/^\d{5}$/, 'must be a 5-digit county FIPS GEOID')
      .optional(),
    name: noPersonalString(text(160)).optional(),
    bucket: z.string().min(1).max(60),
    url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    layerName: noPersonalString(text(200)),
    labelField: noPersonalString(text(80)).nullable(),
    fields: z
      .array(noPersonalString(text(80)))
      .max(50)
      .optional(),
    geometryType: z.literal('esriGeometryPolygon'),
    official: z.boolean().optional(),
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx);
    checkOfficialMarker(row.host, row.official, ctx);
  });
export type DiscoveredArcGisBoundary = z.infer<typeof DiscoveredArcGisBoundarySchema>;

export const DiscoveredArcGisBoundariesFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredArcGisBoundarySchema).max(20_000),
  })
  .superRefine((file, ctx) => {
    checkUniqueUrls(file.entries, ctx);
  });
export type DiscoveredArcGisBoundariesFile = z.infer<typeof DiscoveredArcGisBoundariesFileSchema>;

// ---------------------------------------------------------------------------------------------
// Sync & Async Loaders

function readJsonFileSync<T>(path: string, schema: z.ZodType<T>): T {
  const raw = readFileSync(path, 'utf8');
  return schema.parse(JSON.parse(raw));
}

async function readJsonFileAsync<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const raw = await readFile(path, 'utf8');
  return schema.parse(JSON.parse(raw));
}

function loadAddressRegistrySync(dir: string, file: string): readonly DiscoveredAddressEntry[] {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredAddressFileSchema).entries;
}

async function loadAddressRegistryAsync(
  dir: string,
  file: string,
): Promise<readonly DiscoveredAddressEntry[]> {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredAddressFileSchema)).entries;
}

/** Loads `data/discovered/exa-county-directories.json` synchronously; returns `[]` if absent. */
export function loadDiscoveredCountyDirectoriesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredCountyDirectory[] {
  return loadAddressRegistrySync(dir, DISCOVERED_COUNTY_DIRECTORIES_FILE);
}

/** Loads `data/discovered/exa-county-directories.json`; returns `[]` if absent. */
export function loadDiscoveredCountyDirectories(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredCountyDirectory[]> {
  return loadAddressRegistryAsync(dir, DISCOVERED_COUNTY_DIRECTORIES_FILE);
}

/** Loads `data/discovered/exa-county-elections-and-cancellations.json` synchronously. */
export function loadDiscoveredElectionNoticesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredElectionNotice[] {
  return loadAddressRegistrySync(dir, DISCOVERED_ELECTION_NOTICES_FILE);
}

/** Loads `data/discovered/exa-county-elections-and-cancellations.json`. */
export function loadDiscoveredElectionNotices(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredElectionNotice[]> {
  return loadAddressRegistryAsync(dir, DISCOVERED_ELECTION_NOTICES_FILE);
}

/** Loads `data/discovered/exa-municipal-councils-and-towns.json` synchronously. */
export function loadDiscoveredMunicipalCouncilsSync(
  dir: string = discoveredDir(),
): readonly DiscoveredAddressEntry[] {
  return loadAddressRegistrySync(dir, DISCOVERED_MUNICIPAL_COUNCILS_FILE);
}

/** Loads `data/discovered/exa-municipal-councils-and-towns.json`. */
export function loadDiscoveredMunicipalCouncils(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredAddressEntry[]> {
  return loadAddressRegistryAsync(dir, DISCOVERED_MUNICIPAL_COUNCILS_FILE);
}

/** Loads `data/discovered/exa-school-and-special-districts.json` synchronously. */
export function loadDiscoveredSchoolAndSpecialDistrictsSync(
  dir: string = discoveredDir(),
): readonly DiscoveredAddressEntry[] {
  return loadAddressRegistrySync(dir, DISCOVERED_SCHOOL_SPECIAL_DISTRICTS_FILE);
}

/** Loads `data/discovered/exa-school-and-special-districts.json`. */
export function loadDiscoveredSchoolAndSpecialDistricts(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredAddressEntry[]> {
  return loadAddressRegistryAsync(dir, DISCOVERED_SCHOOL_SPECIAL_DISTRICTS_FILE);
}

/** Loads `data/discovered/exa-civic-lanes.json` synchronously. */
export function loadDiscoveredCivicLanesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredAddressEntry[] {
  return loadAddressRegistrySync(dir, DISCOVERED_CIVIC_LANES_FILE);
}

/** Loads `data/discovered/exa-civic-lanes.json`. */
export function loadDiscoveredCivicLanes(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredAddressEntry[]> {
  return loadAddressRegistryAsync(dir, DISCOVERED_CIVIC_LANES_FILE);
}

/** Loads `data/discovered/exa-vendor-mirrors-and-portals.json` synchronously. */
export function loadDiscoveredMeetingPortalsSync(
  dir: string = discoveredDir(),
): readonly DiscoveredMeetingPortal[] {
  const path = join(dir, DISCOVERED_MEETING_PORTALS_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredMeetingPortalsFileSchema).entries;
}

/** Loads `data/discovered/exa-vendor-mirrors-and-portals.json`. */
export async function loadDiscoveredMeetingPortals(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredMeetingPortal[]> {
  const path = join(dir, DISCOVERED_MEETING_PORTALS_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredMeetingPortalsFileSchema)).entries;
}

/** Loads `data/discovered/exa-arcgis-polygon-layers.json` synchronously. */
export function loadDiscoveredArcGisBoundariesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredArcGisBoundary[] {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredArcGisBoundariesFileSchema).entries;
}

/** Loads `data/discovered/exa-arcgis-polygon-layers.json`. */
export async function loadDiscoveredArcGisBoundaries(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredArcGisBoundary[]> {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredArcGisBoundariesFileSchema)).entries;
}

export type AllDiscoveredRegistries = {
  readonly countyDirectories: readonly DiscoveredCountyDirectory[];
  readonly electionNotices: readonly DiscoveredElectionNotice[];
  readonly municipalCouncils: readonly DiscoveredAddressEntry[];
  readonly schoolAndSpecialDistricts: readonly DiscoveredAddressEntry[];
  readonly civicLanes: readonly DiscoveredAddressEntry[];
  readonly meetingPortals: readonly DiscoveredMeetingPortal[];
  readonly arcgisBoundaries: readonly DiscoveredArcGisBoundary[];
};

/** Loads all 7 `data/discovered/exa-*.json` registries together. */
export async function loadAllDiscoveredRegistries(
  dir: string = discoveredDir(),
): Promise<AllDiscoveredRegistries> {
  const [
    countyDirectories,
    electionNotices,
    municipalCouncils,
    schoolAndSpecialDistricts,
    civicLanes,
    meetingPortals,
    arcgisBoundaries,
  ] = await Promise.all([
    loadDiscoveredCountyDirectories(dir),
    loadDiscoveredElectionNotices(dir),
    loadDiscoveredMunicipalCouncils(dir),
    loadDiscoveredSchoolAndSpecialDistricts(dir),
    loadDiscoveredCivicLanes(dir),
    loadDiscoveredMeetingPortals(dir),
    loadDiscoveredArcGisBoundaries(dir),
  ]);
  return {
    countyDirectories,
    electionNotices,
    municipalCouncils,
    schoolAndSpecialDistricts,
    civicLanes,
    meetingPortals,
    arcgisBoundaries,
  };
}

/** Indexes discovered county directories by 5-digit county FIPS GEOID (preserving all verified URLs per county). */
export function discoveredCountyDirectoriesByGeoid(
  entries: readonly DiscoveredCountyDirectory[],
): ReadonlyMap<string, readonly DiscoveredCountyDirectory[]> {
  const map = new Map<string, DiscoveredCountyDirectory[]>();
  for (const entry of entries) {
    if (entry.geoid === undefined) continue;
    const list = map.get(entry.geoid);
    if (list === undefined) map.set(entry.geoid, [entry]);
    else list.push(entry);
  }
  return map;
}

/** Indexes discovered meeting portals by lowercase hostname (first entry per host). */
export function discoveredMeetingPortalByHost(
  entries: readonly DiscoveredMeetingPortal[],
): ReadonlyMap<string, DiscoveredMeetingPortal> {
  const map = new Map<string, DiscoveredMeetingPortal>();
  for (const entry of entries) {
    if (!map.has(entry.host)) map.set(entry.host, entry);
  }
  return map;
}

/** Groups discovered vendor mirrors & portals by platform. */
export function discoveredMeetingPortalsByPlatform(
  entries: readonly DiscoveredMeetingPortal[],
): Readonly<Record<DiscoveredPortalPlatform, readonly DiscoveredMeetingPortal[]>> {
  const grouped: Record<DiscoveredPortalPlatform, DiscoveredMeetingPortal[]> = {
    civicclerk: [],
    primegov: [],
    escribe: [],
    diligent: [],
    legistar: [],
    townweb: [],
    civicweb: [],
    granicus: [],
    revize: [],
    s3_canvass: [],
    simbli: [],
    boardbook: [],
    rwi: [],
    bulk_aggregator: [],
  };
  for (const entry of entries) {
    grouped[entry.platform].push(entry);
  }
  return grouped;
}

/** True when an entry comes from an official source rather than a third-party aggregator. */
export function isOfficialDiscoveredEntry(entry: {
  readonly host: string;
  readonly official?: boolean | undefined;
}): boolean {
  return entry.official !== false && !isUnofficialDiscoveredHost(entry.host);
}

/** True when an entry's unit-key join is explicitly blocked and must not be routed to a unit. */
export function isBlockedDiscoveredUnitKey(entry: {
  readonly unitKeyStatus?: 'resolved' | 'blocked' | undefined;
}): boolean {
  return entry.unitKeyStatus === 'blocked';
}

/** Returns the canonical `census:<PID6>` unit key when safe and unblocked, else null. */
export function canonicalDiscoveredUnitKey(entry: {
  readonly unitKey?: string | undefined;
  readonly unitKeyStatus?: 'resolved' | 'blocked' | undefined;
}): string | null {
  if (entry.unitKeyStatus === 'blocked') return null;
  if (entry.unitKey === undefined || !CANONICAL_CENSUS_KEY_RE.test(entry.unitKey)) return null;
  return entry.unitKey;
}

export type DiscoveredUnitKeyExceptionSummary = {
  readonly resolved: number;
  readonly blocked: number;
  readonly resolvedByReason: Readonly<Record<DiscoveredUnitKeyResolvedReason, number>>;
  readonly blockedByReason: Readonly<Record<DiscoveredUnitKeyBlockedReason, number>>;
};

/** Summarizes resolved and blocked unit-key exceptions across all address registries. */
export function summarizeDiscoveredUnitKeyExceptions(
  registries: Pick<
    AllDiscoveredRegistries,
    | 'countyDirectories'
    | 'electionNotices'
    | 'municipalCouncils'
    | 'schoolAndSpecialDistricts'
    | 'civicLanes'
  >,
): DiscoveredUnitKeyExceptionSummary {
  const resolvedByReason: Record<DiscoveredUnitKeyResolvedReason, number> = {
    county_label_match: 0,
    mn_slug_match: 0,
    ma_municipality_match: 0,
    nces_school_series_match: 0,
  };
  const blockedByReason: Record<DiscoveredUnitKeyBlockedReason, number> = {
    wrong_family: 0,
    no_unique_key: 0,
    unnormalized: 0,
    state_mismatch: 0,
  };
  let resolved = 0;
  let blocked = 0;

  for (const list of [
    registries.countyDirectories,
    registries.electionNotices,
    registries.municipalCouncils,
    registries.schoolAndSpecialDistricts,
    registries.civicLanes,
  ]) {
    for (const row of list) {
      if (row.unitKeyStatus === 'resolved' && row.unitKeyReason !== undefined) {
        resolved += 1;
        if (row.unitKeyReason in resolvedByReason) {
          resolvedByReason[row.unitKeyReason as DiscoveredUnitKeyResolvedReason] += 1;
        }
      } else if (row.unitKeyStatus === 'blocked' && row.unitKeyReason !== undefined) {
        blocked += 1;
        if (row.unitKeyReason in blockedByReason) {
          blockedByReason[row.unitKeyReason as DiscoveredUnitKeyBlockedReason] += 1;
        }
      }
    }
  }

  return { resolved, blocked, resolvedByReason, blockedByReason };
}

export type DiscoveredBodyRole = 'home' | 'members' | 'meetings' | 'compensation';

export type DiscoveredBodyCandidatePage = {
  readonly url: string;
  readonly role: DiscoveredBodyRole;
};

export type DiscoveredBodySiteCandidate = {
  readonly url: string;
  readonly found_via: 'exa_search';
  readonly requireStrictIdentity: true;
  readonly pages?: readonly DiscoveredBodyCandidatePage[];
};

export type DiscoveredBlockedUnitKeyLog = {
  readonly registry: 'municipal_councils' | 'school_and_special_districts' | 'civic_lanes';
  readonly state: string;
  readonly unitKey: string | undefined;
  readonly reason: DiscoveredUnitKeyBlockedReason;
  readonly url: string;
};

export type DiscoveredStateRoutes = {
  readonly state: string;
  /** Official candidate sites & page hints indexed by canonical `census:<PID6>` unit key. */
  readonly bodyCandidatesByUnit: ReadonlyMap<string, readonly DiscoveredBodySiteCandidate[]>;
  /** Official county directory URLs for the county directory lane. */
  readonly countyDirectories: readonly DiscoveredCountyDirectory[];
  /** Official election canvass & vacancy notice URLs (never `off_ballot_cancel`). */
  readonly electionNotices: readonly DiscoveredElectionNotice[];
  /** Unverified cancellation-notice leads kept separate so they never count as cancellation proof. */
  readonly unverifiedCancellationLeads: readonly DiscoveredElectionNotice[];
  /** Official meeting minutes & roll-call vote URLs. */
  readonly minutesAndVotes: readonly DiscoveredAddressEntry[];
  /** Official elected-official compensation & pay-schedule URLs. */
  readonly compensationSchedules: readonly DiscoveredAddressEntry[];
  /** Official ballot-measure URLs. */
  readonly ballotMeasures: readonly DiscoveredAddressEntry[];
  /** Official local campaign-finance & disclosure URLs. */
  readonly campaignFinance: readonly DiscoveredAddressEntry[];
  /** Official how-to-run & candidate-filing guide URLs. */
  readonly howToRun: readonly DiscoveredAddressEntry[];
  /** Party precinct committee leads. */
  readonly partyPrecincts: readonly DiscoveredAddressEntry[];
  /** Direct crawlable meeting portals (PrimeGov, eScribe, Diligent, Legistar, TownWeb, bulk). */
  readonly crawlablePortals: readonly DiscoveredMeetingPortal[];
  /** Vendor mirrors kept separate so they are never used to bypass refused official hosts. */
  readonly vendorMirrors: readonly DiscoveredMeetingPortal[];
  /** Metadata-only portals (CivicClerk, `crawlable: false`), never crawled. */
  readonly metadataOnlyPortals: readonly DiscoveredMeetingPortal[];
  /** Live-verified ArcGIS polygon boundary layers for the GIS lane. */
  readonly gisBoundaryLayers: readonly DiscoveredArcGisBoundary[];
  /** Blocked unit-key joins recorded with reasons and excluded from unit routing. */
  readonly blockedUnitKeys: readonly DiscoveredBlockedUnitKeyLog[];
  /** Count of non-official (`official: false`) entries withheld from official queues. */
  readonly unofficialSkipped: number;
};

const MAX_DISCOVERED_SITES_PER_UNIT = 4;
const MAX_DISCOVERED_PAGES_PER_SITE = 4;

const VENDOR_MIRROR_BUCKETS: ReadonlySet<string> = new Set([
  'mirror_civicweb',
  'mirror_granicus',
  'mirror_revize_dir',
  'mirror_revize_canvass',
  'mirror_s3_canvass',
]);

function siteOriginUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    return `${parsed.origin}/`;
  } catch {
    return null;
  }
}

function classifyCivicLaneBucket(
  bucket: string,
):
  | 'minutes'
  | 'compensation'
  | 'ballot_measures'
  | 'campaign_finance'
  | 'how_to_run'
  | 'party_precinct' {
  if (bucket.includes('minutes')) return 'minutes';
  if (bucket.includes('elected_pay')) return 'compensation';
  if (bucket.includes('ballot_measures')) return 'ballot_measures';
  if (bucket.includes('campaign_money') || bucket.includes('local_finance')) {
    return 'campaign_finance';
  }
  if (bucket.includes('how_to_run')) return 'how_to_run';
  return 'party_precinct';
}

/**
 * Routes all 7 `data/discovered/exa-*.json` registries for `state` into typed discovery queues:
 * - Official body sites & page hints (`bodyCandidatesByUnit`) for `bodies-discover.ts`
 * - County directories, election notices, minutes/votes, compensation schedules, ballot measures,
 *   campaign finance, how-to-run guides, party precincts, crawlable portals, and GIS polygon layers
 *
 * Enforces safety & hygiene invariants:
 * - Drops any entry marked `official: false` or on an unofficial/forbidden/excluded host from
 *   official queues.
 * - Never routes blocked unit-key entries (`unitKeyStatus: 'blocked'`) to a unit, while logging
 *   every blocked join with its reason.
 * - Keeps `off_ballot_cancel`, vendor mirrors, and metadata-only CivicClerk portals segregated.
 */
export function routeDiscoveredRegistriesForState(
  state: string,
  registries: AllDiscoveredRegistries,
  opts: {
    readonly countyUnitByGeoid?: ReadonlyMap<string, string>;
    readonly excludedHosts?: ReadonlySet<string>;
  } = {},
): DiscoveredStateRoutes {
  const code = state.toUpperCase();
  const countyByGeoid = opts.countyUnitByGeoid ?? new Map<string, string>();
  const excludedHosts = opts.excludedHosts ?? new Set<string>();

  const isHostAllowed = (
    host: string,
    allowOpts: { readonly allowCivicClerk?: boolean; readonly allowParty?: boolean } = {},
  ): boolean => {
    const lower = host.toLowerCase();
    if (excludedHosts.has(lower)) return false;
    return !isForbiddenDiscoveredHost(lower, allowOpts);
  };

  type MutableSite = {
    readonly origin: string;
    readonly pages: DiscoveredBodyCandidatePage[];
    readonly seenPages: Set<string>;
  };
  const sitesByUnit = new Map<string, Map<string, MutableSite>>();

  const addBodyCandidate = (
    unitKey: string,
    entry: { readonly url: string; readonly host: string; readonly isPdf: boolean },
    role: DiscoveredBodyRole,
  ) => {
    if (entry.isPdf) return;
    const origin = siteOriginUrl(entry.url);
    if (origin === null) return;
    let unitSites = sitesByUnit.get(unitKey);
    if (unitSites === undefined) {
      unitSites = new Map<string, MutableSite>();
      sitesByUnit.set(unitKey, unitSites);
    }
    let site = unitSites.get(origin);
    if (site === undefined) {
      if (unitSites.size >= MAX_DISCOVERED_SITES_PER_UNIT) return;
      site = { origin, pages: [], seenPages: new Set<string>() };
      unitSites.set(origin, site);
    }
    if (
      entry.url !== origin &&
      !site.seenPages.has(entry.url) &&
      site.pages.length < MAX_DISCOVERED_PAGES_PER_SITE
    ) {
      site.seenPages.add(entry.url);
      site.pages.push({ url: entry.url, role });
    }
  };

  const countyDirectories: DiscoveredCountyDirectory[] = [];
  const electionNotices: DiscoveredElectionNotice[] = [];
  const unverifiedCancellationLeads: DiscoveredElectionNotice[] = [];
  const minutesAndVotes: DiscoveredAddressEntry[] = [];
  const compensationSchedules: DiscoveredAddressEntry[] = [];
  const ballotMeasures: DiscoveredAddressEntry[] = [];
  const campaignFinance: DiscoveredAddressEntry[] = [];
  const howToRun: DiscoveredAddressEntry[] = [];
  const partyPrecincts: DiscoveredAddressEntry[] = [];
  const crawlablePortals: DiscoveredMeetingPortal[] = [];
  const vendorMirrors: DiscoveredMeetingPortal[] = [];
  const metadataOnlyPortals: DiscoveredMeetingPortal[] = [];
  const gisBoundaryLayers: DiscoveredArcGisBoundary[] = [];
  const blockedUnitKeys: DiscoveredBlockedUnitKeyLog[] = [];
  let unofficialSkipped = 0;

  // 1. County directories
  for (const row of registries.countyDirectories) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    countyDirectories.push(row);
    const countyUnit = row.geoid !== undefined ? countyByGeoid.get(row.geoid) : undefined;
    if (countyUnit !== undefined) {
      addBodyCandidate(countyUnit, row, 'members');
    }
  }

  // 2. County elections & cancellations
  for (const row of registries.electionNotices) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    if (row.bucket === 'off_ballot_cancel') {
      unverifiedCancellationLeads.push(row);
    } else {
      electionNotices.push(row);
    }
  }

  // 3. Municipal councils & towns
  for (const row of registries.municipalCouncils) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    if (isBlockedDiscoveredUnitKey(row)) {
      if (row.unitKeyReason !== undefined && BLOCKED_REASON_SET.has(row.unitKeyReason)) {
        blockedUnitKeys.push({
          registry: 'municipal_councils',
          state: row.state,
          unitKey: row.unitKey,
          reason: row.unitKeyReason as DiscoveredUnitKeyBlockedReason,
          url: row.url,
        });
      }
      continue;
    }
    const unitKey = canonicalDiscoveredUnitKey(row);
    if (unitKey !== null) {
      addBodyCandidate(unitKey, row, 'members');
    }
  }

  // 4. School & special districts
  for (const row of registries.schoolAndSpecialDistricts) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    if (isBlockedDiscoveredUnitKey(row)) {
      if (row.unitKeyReason !== undefined && BLOCKED_REASON_SET.has(row.unitKeyReason)) {
        blockedUnitKeys.push({
          registry: 'school_and_special_districts',
          state: row.state,
          unitKey: row.unitKey,
          reason: row.unitKeyReason as DiscoveredUnitKeyBlockedReason,
          url: row.url,
        });
      }
      continue;
    }
    const unitKey = canonicalDiscoveredUnitKey(row);
    if (unitKey !== null) {
      addBodyCandidate(unitKey, row, 'members');
    }
  }

  // 5. Civic lanes (minutes/votes, pay, ballot measures, finance, how-to-run, party precincts)
  for (const row of registries.civicLanes) {
    if (row.state !== code) continue;
    const lane = classifyCivicLaneBucket(row.bucket);
    if (lane === 'party_precinct') {
      if (!isOfficialDiscoveredEntry(row)) {
        unofficialSkipped += 1;
        continue;
      }
      if (!isHostAllowed(row.host, { allowParty: true })) continue;
      partyPrecincts.push(row);
      continue;
    }
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    if (isBlockedDiscoveredUnitKey(row)) {
      if (row.unitKeyReason !== undefined && BLOCKED_REASON_SET.has(row.unitKeyReason)) {
        blockedUnitKeys.push({
          registry: 'civic_lanes',
          state: row.state,
          unitKey: row.unitKey,
          reason: row.unitKeyReason as DiscoveredUnitKeyBlockedReason,
          url: row.url,
        });
      }
      continue;
    }
    const resolvedUnit =
      canonicalDiscoveredUnitKey(row) ??
      (row.geoid !== undefined ? (countyByGeoid.get(row.geoid) ?? null) : null);

    switch (lane) {
      case 'minutes':
        minutesAndVotes.push(row);
        if (resolvedUnit !== null) addBodyCandidate(resolvedUnit, row, 'meetings');
        break;
      case 'compensation':
        compensationSchedules.push(row);
        if (resolvedUnit !== null) addBodyCandidate(resolvedUnit, row, 'compensation');
        break;
      case 'ballot_measures':
        ballotMeasures.push(row);
        break;
      case 'campaign_finance':
        campaignFinance.push(row);
        break;
      case 'how_to_run':
        howToRun.push(row);
        if (resolvedUnit !== null) addBodyCandidate(resolvedUnit, row, 'home');
        break;
    }
  }

  // 6. Vendor mirrors & portals
  for (const row of registries.meetingPortals) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (
      !isHostAllowed(row.host, {
        allowCivicClerk: row.platform === 'civicclerk',
        allowParty: row.bucket === 'bulk_party_pamphlet',
      })
    ) {
      continue;
    }
    if (!row.crawlable || row.platform === 'civicclerk') {
      metadataOnlyPortals.push(row);
    } else if (VENDOR_MIRROR_BUCKETS.has(row.bucket)) {
      vendorMirrors.push(row);
    } else {
      crawlablePortals.push(row);
    }
  }

  // 7. ArcGIS polygon boundary layers
  for (const row of registries.arcgisBoundaries) {
    if (row.state !== code) continue;
    if (!isOfficialDiscoveredEntry(row)) {
      unofficialSkipped += 1;
      continue;
    }
    if (!isHostAllowed(row.host)) continue;
    gisBoundaryLayers.push(row);
  }

  const bodyCandidatesByUnit = new Map<string, readonly DiscoveredBodySiteCandidate[]>();
  for (const [unitKey, unitSites] of sitesByUnit) {
    const candidates: DiscoveredBodySiteCandidate[] = [];
    for (const site of unitSites.values()) {
      candidates.push({
        url: site.origin,
        found_via: 'exa_search',
        requireStrictIdentity: true,
        ...(site.pages.length > 0 ? { pages: site.pages } : {}),
      });
    }
    if (candidates.length > 0) {
      bodyCandidatesByUnit.set(unitKey, candidates);
    }
  }

  return {
    state: code,
    bodyCandidatesByUnit,
    countyDirectories,
    electionNotices,
    unverifiedCancellationLeads,
    minutesAndVotes,
    compensationSchedules,
    ballotMeasures,
    campaignFinance,
    howToRun,
    partyPrecincts,
    crawlablePortals,
    vendorMirrors,
    metadataOnlyPortals,
    gisBoundaryLayers,
    blockedUnitKeys,
    unofficialSkipped,
  };
}

/**
 * Builds a held-address lookup function (`(key: string) => readonly string[]`) indexed by
 * `unitKey` and `geoid` across all official, unblocked address-bearing registries.
 */
export function createHeldDiscoveredAddressLookup(
  registries: Pick<
    AllDiscoveredRegistries,
    | 'countyDirectories'
    | 'electionNotices'
    | 'municipalCouncils'
    | 'schoolAndSpecialDistricts'
    | 'civicLanes'
    | 'arcgisBoundaries'
  >,
): (key: string) => readonly string[] {
  const index = new Map<string, Set<string>>();
  const add = (key: string | undefined, url: string) => {
    if (key === undefined || key === '') return;
    let urls = index.get(key);
    if (urls === undefined) {
      urls = new Set<string>();
      index.set(key, urls);
    }
    urls.add(url);
  };

  for (const list of [
    registries.countyDirectories,
    registries.electionNotices,
    registries.municipalCouncils,
    registries.schoolAndSpecialDistricts,
    registries.civicLanes,
    registries.arcgisBoundaries,
  ]) {
    for (const row of list) {
      if (!isOfficialDiscoveredEntry(row)) continue;
      if ('unitKeyStatus' in row && isBlockedDiscoveredUnitKey(row)) continue;
      add(row.unitKey, row.url);
      add(row.geoid, row.url);
    }
  }

  return (key: string) => {
    const found = index.get(key);
    return found === undefined ? [] : [...found];
  };
}
