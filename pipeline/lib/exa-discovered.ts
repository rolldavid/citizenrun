/**
 * Strict Zod schemas and typed sync/async loaders for live-verified Exa discovery
 * registries stored under `data/discovered/`:
 *   1. `county-directories.json`               — live HTTP-200 hostname-matched county directories
 *   2. `arcgis-boundaries.json`                — live `?f=pjson`-verified esriGeometryPolygon layers
 *   3. `meeting-portals.json`                  — live unique CivicClerk (metadata-only), PrimeGov, eScribe portals
 *   4. `election-canvass-and-cancellations.json` — live HTTP-200 canvass, Class A cancellation & .gov vacancy URLs
 *
 * Security & privacy invariants:
 *   - ZERO PII (no emails, phones, street addresses, PO boxes, or person-name fields).
 *   - HTTPS-only safe URLs (no credentials, no fragments, no suspicious/parked/forbidden hosts).
 *   - CivicClerk portals are recorded as `crawlable: false` metadata-only leads and NEVER crawled.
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
export const DISCOVERED_COUNTY_DIRECTORIES_FILE = 'county-directories.json';
export const DISCOVERED_ARCGIS_BOUNDARIES_FILE = 'arcgis-boundaries.json';
export const DISCOVERED_MEETING_PORTALS_FILE = 'meeting-portals.json';
export const DISCOVERED_ELECTION_NOTICES_FILE = 'election-canvass-and-cancellations.json';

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
]);

const NON_OFFICIAL_HOST_RE =
  /(?:^|\.)(?:gop|democrats?|republicans?|dems)(?:\.|$)|(?:gop|democrat|democrats|chamber|news|times|tribune|herald|gazette|journal|record|patch|today|obituar)\.(?:com|org|net|us|info)$|\.gop$/i;

const STATEWIDE_SOS_HOST_RE = /^(?:www\.)?sos\.|\.sos\./i;

/** Returns the directory holding committed discovered registries (`data/discovered`). */
export function discoveredDir(baseDataDir: string = dataDir()): string {
  return join(baseDataDir, DISCOVERED_DIR_NAME);
}

/** True when `host` is a forbidden, non-official, suspicious, or parked host. */
export function isForbiddenDiscoveredHost(
  host: string,
  opts: { readonly allowCivicClerk?: boolean } = {},
): boolean {
  const lower = host.toLowerCase().replace(/\.+$/u, '');
  if (lower === '' || !lower.includes('.')) return true;
  if (
    opts.allowCivicClerk !== true &&
    (lower === 'civicclerk.com' || lower.endsWith('.civicclerk.com'))
  ) {
    return true;
  }
  for (const bad of DISCOVERED_FORBIDDEN_HOSTS) {
    if (lower === bad || lower.endsWith(`.${bad}`)) return true;
  }
  if (NON_OFFICIAL_HOST_RE.test(lower)) return true;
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
  opts: { readonly allowCivicClerk?: boolean; readonly rejectStatewideSos?: boolean } = {},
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
  if (opts.rejectStatewideSos === true && STATEWIDE_SOS_HOST_RE.test(host)) {
    ctx.addIssue({
      code: 'custom',
      path: ['host'],
      message: `statewide secretary-of-state host not allowed for county directory: ${host}`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// 1. County Directories (`data/discovered/county-directories.json`)

export const DiscoveredCountyDirectorySchema = z
  .strictObject({
    county_geoid: z.string().regex(/^\d{5}$/, 'must be a 5-digit county FIPS GEOID'),
    state: StateCodeSchema,
    county: noPersonalString(text(120)),
    url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    format: z.enum(['pdf', 'html']),
    verified_on: IsoDateSchema,
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx, { rejectStatewideSos: true });
  });
export type DiscoveredCountyDirectory = z.infer<typeof DiscoveredCountyDirectorySchema>;

export const DiscoveredCountyDirectoriesFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredCountyDirectorySchema).max(5_000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (seen.has(entry.county_geoid)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'county_geoid'],
          message: `duplicate county_geoid ${entry.county_geoid}`,
        });
      }
      seen.add(entry.county_geoid);
    }
  });
export type DiscoveredCountyDirectoriesFile = z.infer<typeof DiscoveredCountyDirectoriesFileSchema>;

// ---------------------------------------------------------------------------------------------
// 2. ArcGIS Boundaries (`data/discovered/arcgis-boundaries.json`)

export const DISCOVERED_ARCGIS_KINDS = [
  'city-council',
  'county-gis',
  'county-school',
  'municipal-wards',
  'school-board',
  'special-district',
] as const;
export type DiscoveredArcGisKind = (typeof DISCOVERED_ARCGIS_KINDS)[number];

export const DiscoveredArcGisBoundarySchema = z
  .strictObject({
    state: StateCodeSchema,
    kind: z.enum(DISCOVERED_ARCGIS_KINDS),
    layer_url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    layer_name: noPersonalString(text(200)),
    label_field: noPersonalString(text(80)).nullable(),
    geometry_type: z.literal('esriGeometryPolygon'),
    verified_on: IsoDateSchema,
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.layer_url, row.host, ctx);
  });
export type DiscoveredArcGisBoundary = z.infer<typeof DiscoveredArcGisBoundarySchema>;

export const DiscoveredArcGisBoundariesFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredArcGisBoundarySchema).max(20_000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (seen.has(entry.layer_url)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'layer_url'],
          message: `duplicate layer_url ${entry.layer_url}`,
        });
      }
      seen.add(entry.layer_url);
    }
  });
export type DiscoveredArcGisBoundariesFile = z.infer<typeof DiscoveredArcGisBoundariesFileSchema>;

// ---------------------------------------------------------------------------------------------
// 3. Meeting Portals (`data/discovered/meeting-portals.json`)

export const DISCOVERED_PORTAL_PLATFORMS = ['civicclerk', 'primegov', 'escribe'] as const;
export type DiscoveredPortalPlatform = (typeof DISCOVERED_PORTAL_PLATFORMS)[number];

export const DiscoveredMeetingPortalSchema = z
  .strictObject({
    platform: z.enum(DISCOVERED_PORTAL_PLATFORMS),
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,100}$/, 'must be a lowercase portal slug'),
    host: DiscoveredHostSchema,
    state_hint: StateCodeSchema.nullable(),
    portal_url: HttpsDiscoveredUrlSchema,
    crawlable: z.boolean(),
    verified_on: IsoDateSchema,
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.portal_url, row.host, ctx, {
      allowCivicClerk: row.platform === 'civicclerk',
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
    } else if (row.platform === 'primegov' && !row.host.endsWith('.primegov.com')) {
      ctx.addIssue({
        code: 'custom',
        path: ['host'],
        message: 'primegov portal host must end with .primegov.com',
      });
    } else if (row.platform === 'escribe' && !row.host.endsWith('.escribemeetings.com')) {
      ctx.addIssue({
        code: 'custom',
        path: ['host'],
        message: 'escribe portal host must end with .escribemeetings.com',
      });
    }
  });
export type DiscoveredMeetingPortal = z.infer<typeof DiscoveredMeetingPortalSchema>;

export const DiscoveredMeetingPortalsFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredMeetingPortalSchema).max(20_000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (seen.has(entry.host)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'host'],
          message: `duplicate portal host ${entry.host}`,
        });
      }
      seen.add(entry.host);
    }
  });
export type DiscoveredMeetingPortalsFile = z.infer<typeof DiscoveredMeetingPortalsFileSchema>;

// ---------------------------------------------------------------------------------------------
// 4. Election Canvass, Off-Ballot Cancellations & Special Election Vacancies

export const DISCOVERED_ELECTION_NOTICE_KINDS = [
  'canvass_filing',
  'off_ballot_cancel',
  'special_election_vacancy',
] as const;
export type DiscoveredElectionNoticeKind = (typeof DISCOVERED_ELECTION_NOTICE_KINDS)[number];

export const DiscoveredElectionNoticeSchema = z
  .strictObject({
    kind: z.enum(DISCOVERED_ELECTION_NOTICE_KINDS),
    state: StateCodeSchema,
    county_geoid: z
      .string()
      .regex(/^\d{5}$/, 'must be a 5-digit county FIPS GEOID')
      .nullable(),
    county: noPersonalString(text(120)).nullable(),
    url: HttpsDiscoveredUrlSchema,
    host: DiscoveredHostSchema,
    format: z.enum(['pdf', 'html']),
    verified_on: IsoDateSchema,
  })
  .superRefine((row, ctx) => {
    checkUrlMatchesHost(row.url, row.host, ctx);
    if (
      (row.kind === 'canvass_filing' || row.kind === 'off_ballot_cancel') &&
      (row.county_geoid === null || row.county === null)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['county_geoid'],
        message: `${row.kind} entries require county_geoid and county`,
      });
    }
  });
export type DiscoveredElectionNotice = z.infer<typeof DiscoveredElectionNoticeSchema>;

export const DiscoveredElectionNoticesFileSchema = z
  .strictObject({
    version: z.literal(1),
    verified_on: IsoDateSchema,
    entries: z.array(DiscoveredElectionNoticeSchema).max(20_000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (seen.has(entry.url)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'url'],
          message: `duplicate election notice URL ${entry.url}`,
        });
      }
      seen.add(entry.url);
    }
  });
export type DiscoveredElectionNoticesFile = z.infer<typeof DiscoveredElectionNoticesFileSchema>;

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

/** Loads `data/discovered/county-directories.json` synchronously; returns `[]` if file absent. */
export function loadDiscoveredCountyDirectoriesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredCountyDirectory[] {
  const path = join(dir, DISCOVERED_COUNTY_DIRECTORIES_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredCountyDirectoriesFileSchema).entries;
}

/** Loads `data/discovered/county-directories.json`; returns `[]` if file absent. */
export async function loadDiscoveredCountyDirectories(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredCountyDirectory[]> {
  const path = join(dir, DISCOVERED_COUNTY_DIRECTORIES_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredCountyDirectoriesFileSchema)).entries;
}

/** Loads `data/discovered/arcgis-boundaries.json` synchronously; returns `[]` if file absent. */
export function loadDiscoveredArcGisBoundariesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredArcGisBoundary[] {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredArcGisBoundariesFileSchema).entries;
}

/** Loads `data/discovered/arcgis-boundaries.json`; returns `[]` if file absent. */
export async function loadDiscoveredArcGisBoundaries(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredArcGisBoundary[]> {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredArcGisBoundariesFileSchema)).entries;
}

/** Loads `data/discovered/meeting-portals.json` synchronously; returns `[]` if file absent. */
export function loadDiscoveredMeetingPortalsSync(
  dir: string = discoveredDir(),
): readonly DiscoveredMeetingPortal[] {
  const path = join(dir, DISCOVERED_MEETING_PORTALS_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredMeetingPortalsFileSchema).entries;
}

/** Loads `data/discovered/meeting-portals.json`; returns `[]` if file absent. */
export async function loadDiscoveredMeetingPortals(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredMeetingPortal[]> {
  const path = join(dir, DISCOVERED_MEETING_PORTALS_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredMeetingPortalsFileSchema)).entries;
}

/** Loads `data/discovered/election-canvass-and-cancellations.json` synchronously; returns `[]` if absent. */
export function loadDiscoveredElectionNoticesSync(
  dir: string = discoveredDir(),
): readonly DiscoveredElectionNotice[] {
  const path = join(dir, DISCOVERED_ELECTION_NOTICES_FILE);
  if (!existsSync(path)) return [];
  return readJsonFileSync(path, DiscoveredElectionNoticesFileSchema).entries;
}

/** Loads `data/discovered/election-canvass-and-cancellations.json`; returns `[]` if absent. */
export async function loadDiscoveredElectionNotices(
  dir: string = discoveredDir(),
): Promise<readonly DiscoveredElectionNotice[]> {
  const path = join(dir, DISCOVERED_ELECTION_NOTICES_FILE);
  if (!existsSync(path)) return [];
  return (await readJsonFileAsync(path, DiscoveredElectionNoticesFileSchema)).entries;
}

/** Loads all 4 `data/discovered/*.json` registries together. */
export async function loadAllDiscoveredRegistries(dir: string = discoveredDir()): Promise<{
  readonly countyDirectories: readonly DiscoveredCountyDirectory[];
  readonly arcgisBoundaries: readonly DiscoveredArcGisBoundary[];
  readonly meetingPortals: readonly DiscoveredMeetingPortal[];
  readonly electionNotices: readonly DiscoveredElectionNotice[];
}> {
  const [countyDirectories, arcgisBoundaries, meetingPortals, electionNotices] = await Promise.all([
    loadDiscoveredCountyDirectories(dir),
    loadDiscoveredArcGisBoundaries(dir),
    loadDiscoveredMeetingPortals(dir),
    loadDiscoveredElectionNotices(dir),
  ]);
  return { countyDirectories, arcgisBoundaries, meetingPortals, electionNotices };
}

/** Indexes discovered county directories by 5-digit county FIPS GEOID. */
export function discoveredCountyDirectoryMap(
  entries: readonly DiscoveredCountyDirectory[],
): ReadonlyMap<string, DiscoveredCountyDirectory> {
  return new Map(entries.map((entry) => [entry.county_geoid, entry]));
}

/** Indexes discovered meeting portals by lowercase hostname. */
export function discoveredMeetingPortalByHost(
  entries: readonly DiscoveredMeetingPortal[],
): ReadonlyMap<string, DiscoveredMeetingPortal> {
  return new Map(entries.map((entry) => [entry.host, entry]));
}

/** Groups discovered meeting portals by platform (`civicclerk`, `primegov`, `escribe`). */
export function discoveredMeetingPortalsByPlatform(
  entries: readonly DiscoveredMeetingPortal[],
): Readonly<Record<DiscoveredPortalPlatform, readonly DiscoveredMeetingPortal[]>> {
  const civicclerk: DiscoveredMeetingPortal[] = [];
  const primegov: DiscoveredMeetingPortal[] = [];
  const escribe: DiscoveredMeetingPortal[] = [];
  for (const entry of entries) {
    if (entry.platform === 'civicclerk') civicclerk.push(entry);
    else if (entry.platform === 'primegov') primegov.push(entry);
    else escribe.push(entry);
  }
  return { civicclerk, primegov, escribe };
}
