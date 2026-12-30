/**
 * Strict Zod schemas and typed sync/async loaders for all 7 live-verified Exa discovery
 * address-only registries under `data/discovered/`:
 *   1. `exa-county-directories.json`               — county directories (Waves 1A–1C, 8A, 12D)
 *   2. `exa-county-elections-and-cancellations.json` — canvass, Class A cancellations & .gov writs
 *   3. `exa-municipal-councils-and-towns.json`     — city councils, townships, boroughs, NE towns
 *   4. `exa-school-and-special-districts.json`     — school boards, special & fire districts
 *   5. `exa-civic-lanes.json`                      — minutes/votes, ballot measures, pay, finance, how-to-run, party precincts
 *   6. `exa-vendor-mirrors-and-portals.json`       — CivicClerk (metadata-only), PrimeGov, eScribe, Diligent, Legistar, TownWeb, CivicWeb, Granicus, Revize, S3, bulk aggregators
 *   7. `exa-arcgis-polygon-layers.json`            — live `?f=pjson`-verified esriGeometryPolygon layers
 *
 * Security & privacy invariants:
 *   - ADDRESS-ONLY: ZERO personal names, emails, phones, street addresses, PO boxes, or OCR snippets.
 *   - HTTPS-only safe URLs (no credentials, no fragments, no suspicious/parked/forbidden hosts).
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

export const DiscoveredAddressEntrySchema = z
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
    isPdf: z.boolean(),
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx, {
      allowParty: row.bucket === 'party_precinct',
    });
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
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx, {
      allowCivicClerk: row.platform === 'civicclerk',
      allowParty: row.bucket === 'bulk_party_pamphlet',
    });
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
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx);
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

/**
 * Builds a held-address lookup function (`(key: string) => readonly string[]`) indexed by
 * `unitKey` and `geoid` across all address-bearing registries for the held-address-first Exa gate.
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
      add(row.unitKey, row.url);
      add(row.geoid, row.url);
    }
  }

  return (key: string) => {
    const found = index.get(key);
    return found === undefined ? [] : [...found];
  };
}
