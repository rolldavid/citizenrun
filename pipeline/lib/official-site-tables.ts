// Unified official site table candidates joined by Census unit key from prior curated
// government-site tables. Stored independently from stage 9's `site_candidates` roster state
// so stage 9 refreshes never overwrite it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { isKnownParkedHost } from '../crawlers/website-hygiene.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export const OFFICIAL_SITE_TABLES_FILE = 'official-site-tables.json';

export const OfficialSiteTableRowSchema = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d{6}$/u),
  SafeUrlSchema.max(300),
  z.union([z.literal(0), z.literal(1)]),
]);
export type OfficialSiteTableRow = z.infer<typeof OfficialSiteTableRowSchema>;

export const OfficialSiteTablesSchema = z.strictObject({
  version: z.literal(1),
  entries: z.array(OfficialSiteTableRowSchema).max(100_000),
});
export type OfficialSiteTablesData = z.infer<typeof OfficialSiteTablesSchema>;

export type OfficialSiteTableCandidate = {
  readonly url: string;
  readonly found_via: 'site_table';
  /** True for AI/guessed/filing-domain rows that must pass strict `confirmSiteIdentity`. */
  readonly requireStrictIdentity: boolean;
};

export type OfficialSiteTablesIndex = {
  readonly byState: ReadonlyMap<string, ReadonlyMap<string, readonly OfficialSiteTableCandidate[]>>;
  readonly totalEntries: number;
  readonly uniqueUnits: number;
  readonly curatedEntries: number;
  readonly strictEntries: number;
};

function bareHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    return parsed.hostname
      .toLowerCase()
      .replace(/\.+$/u, '')
      .replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/**
 * Parses and indexes an official site tables JSON payload. Rejects schema errors and drops
 * any shared host (appearing on two or more distinct Census units), forbidden platform, or
 * known parked/suspicious domain so county portals and management firms never enter discovery
 * as a unit's own site.
 */
export function parseOfficialSiteTables(input: unknown): OfficialSiteTablesIndex {
  const parsed = OfficialSiteTablesSchema.safeParse(input);
  if (!parsed.success) {
    throw new DataFileError([
      `data/${OFFICIAL_SITE_TABLES_FILE}: invalid official site tables format`,
    ]);
  }
  const hostOwners = new Map<string, Set<string>>();
  for (const [, unitKey, url] of parsed.data.entries) {
    const host = bareHost(url);
    if (host === null) continue;
    let owners = hostOwners.get(host);
    if (owners === undefined) {
      owners = new Set<string>();
      hostOwners.set(host, owners);
    }
    owners.add(unitKey);
  }

  const byState = new Map<string, Map<string, OfficialSiteTableCandidate[]>>();
  const uniqueUnits = new Set<string>();
  let totalEntries = 0;
  let curatedEntries = 0;
  let strictEntries = 0;

  for (const [state, unitKey, url, strictFlag] of parsed.data.entries) {
    const host = bareHost(url);
    if (host === null) continue;
    if ((hostOwners.get(host)?.size ?? 0) > 1) continue;
    if (forbiddenPlatformOfUrl(url) !== null) continue;
    if (isSuspiciousDomain(host) || isKnownParkedHost(host)) continue;

    let stateMap = byState.get(state);
    if (stateMap === undefined) {
      stateMap = new Map<string, OfficialSiteTableCandidate[]>();
      byState.set(state, stateMap);
    }
    let list = stateMap.get(unitKey);
    if (list === undefined) {
      list = [];
      stateMap.set(unitKey, list);
    }
    if (list.some((existing) => existing.url === url)) continue;
    const requireStrictIdentity = strictFlag === 1;
    list.push({
      url,
      found_via: 'site_table',
      requireStrictIdentity,
    });
    uniqueUnits.add(unitKey);
    totalEntries += 1;
    if (requireStrictIdentity) strictEntries += 1;
    else curatedEntries += 1;
  }

  return {
    byState,
    totalEntries,
    uniqueUnits: uniqueUnits.size,
    curatedEntries,
    strictEntries,
  };
}

let cachedIndex: OfficialSiteTablesIndex | null = null;

/** Loads and caches `data/official-site-tables.json`. */
export function loadOfficialSiteTables(): OfficialSiteTablesIndex {
  if (cachedIndex !== null) return cachedIndex;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dataDir(), OFFICIAL_SITE_TABLES_FILE), 'utf8'));
  } catch {
    throw new DataFileError([`data/${OFFICIAL_SITE_TABLES_FILE}: unreadable or invalid JSON`]);
  }
  cachedIndex = parseOfficialSiteTables(raw);
  return cachedIndex;
}

const EMPTY_STATE_MAP: ReadonlyMap<string, readonly OfficialSiteTableCandidate[]> = new Map();

/** Candidate sites for `state` from the unified official site tables, keyed by `census:<PID6>`. */
export function officialSiteTableCandidatesForState(
  state: string,
  index: OfficialSiteTablesIndex = loadOfficialSiteTables(),
): ReadonlyMap<string, readonly OfficialSiteTableCandidate[]> {
  return index.byState.get(state.toUpperCase()) ?? EMPTY_STATE_MAP;
}
