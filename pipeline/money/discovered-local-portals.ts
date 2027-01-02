// Official local campaign finance and ethics portal discovery index, platform classifier,
// curated-scope deduplicator, rotating probe selector, and structured link-out metadata builder.
//
// Reads all verified official local campaign finance & ethics portal URLs from:
// - `data/discovered/exa-civic-lanes.json` (`county_local_finance`, `city_campaign_money`,
//   `local_campaign_money`)
// - `data/discovered/exa-vendor-mirrors-and-portals.json` (`bulk_ethics_finance`)
//
// Strictly zero PII, zero paid calls: filters out forbidden/unofficial/news hosts and
// conditioned-vote special districts, classifies known structured platforms (NetFile, SouthTech,
// Granicus, Socrata, CivicPlus, vendor e-file, and official `.gov` PDF/HTML clerk portals),
// deduplicates against `data/funding/scopes.yaml` and `CITY_PORTALS`, and exposes both a bounded
// rotating probe selector and structured link-out metadata for local jurisdictions.
import { SafeUrlSchema, StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import { loadFundingDir } from '../lib/data-files-funding.ts';
import {
  canonicalDiscoveredUnitKey,
  isBlockedDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  isUnofficialDiscoveredHost,
  loadDiscoveredCivicLanes,
  loadDiscoveredCivicLanesSync,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
  type AllDiscoveredRegistries,
} from '../lib/exa-discovered.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { selectRotatingSlice } from '../sources/state-local-rosters/types.ts';
import { CITY_PORTALS, type CityPortal } from './city-portals.ts';

export const DEFAULT_MAX_DISCOVERED_FINANCE_PORTALS_PER_STATE = 20;

export const LOCAL_FINANCE_CIVIC_BUCKETS = [
  'county_local_finance',
  'city_campaign_money',
  'local_campaign_money',
] as const;

export type DiscoveredLocalFinanceLane =
  (typeof LOCAL_FINANCE_CIVIC_BUCKETS)[number] | 'bulk_ethics_finance';

export const LOCAL_FINANCE_PORTAL_PLATFORMS = [
  'netfile',
  'southtech',
  'granicus',
  'socrata',
  'civicplus_portal',
  'vendor_efile',
  'gov_html',
  'gov_pdf',
] as const;
export type LocalFinancePortalPlatform = (typeof LOCAL_FINANCE_PORTAL_PLATFORMS)[number];

export type DiscoveredLocalFinancePortal = {
  readonly state: StateCode;
  readonly lane: DiscoveredLocalFinanceLane;
  readonly platform: LocalFinancePortalPlatform;
  readonly format: 'pdf' | 'html';
  readonly url: string;
  readonly host: string;
  readonly isPdf: boolean;
  readonly unitKey: string | null;
  readonly geoid: string | null;
  readonly name: string | null;
  readonly official: true;
  /** Matched scope id or city-portal name when the host/URL is already covered by curated configs. */
  readonly coveredByCurated: string | null;
};

export const LocalFinanceLinkOutMetadataSchema = z.strictObject({
  state: StateCodeSchema,
  unitKey: z
    .string()
    .regex(/^census:\d{6}$/u)
    .nullable(),
  geoid: z
    .string()
    .regex(/^\d{5}$/u)
    .nullable(),
  jurisdictionName: z.string().min(1).max(160).nullable(),
  portalUrl: SafeUrlSchema,
  host: z.string().min(3).max(253),
  platform: z.enum(LOCAL_FINANCE_PORTAL_PLATFORMS),
  format: z.enum(['html', 'pdf']),
  lane: z.enum([
    'county_local_finance',
    'city_campaign_money',
    'local_campaign_money',
    'bulk_ethics_finance',
  ]),
  label: z.string().min(1).max(200),
  official: z.literal(true),
});
export type LocalFinanceLinkOutMetadata = z.infer<typeof LocalFinanceLinkOutMetadataSchema>;

export type CuratedFinanceCoverageIndex = {
  readonly hosts: ReadonlyMap<string, string>;
  readonly urls: ReadonlyMap<string, string>;
  readonly statewideLocalStates: ReadonlySet<string>;
};

export type LoadDiscoveredLocalFinanceOptions = {
  readonly state?: string;
  readonly baseDataDir?: string;
  readonly fundingDataDir?: string;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly curatedCoverage?: CuratedFinanceCoverageIndex;
  /** When true, omits portals whose host or URL is already covered in `scopes.yaml` or `CITY_PORTALS`. */
  readonly excludeCuratedDuplicates?: boolean;
  readonly includePdfs?: boolean;
  readonly includeHtml?: boolean;
  readonly includeBulkEthics?: boolean;
};

export type DiscoveredLocalFinanceSummary = {
  readonly totalOfficialLoaded: number;
  readonly netNewPortals: number;
  readonly deduplicatedCuratedCount: number;
  readonly byPlatform: Readonly<Record<LocalFinancePortalPlatform, number>>;
  readonly byLane: Readonly<Record<DiscoveredLocalFinanceLane, number>>;
  readonly stateCount: number;
};

const CIVIC_BUCKET_SET: ReadonlySet<string> = new Set(LOCAL_FINANCE_CIVIC_BUCKETS);

// Third-party journalism, blog, and advocacy domains that are not official disclosure portals.
const UNOFFICIAL_FINANCE_HOSTS: ReadonlySet<string> = new Set([
  'theculpernetwork.com',
  'vtdigger.org',
  'ballotproject.org',
  'publicrecordnj.com',
  'salemreporter.com',
  'infocville.com',
  'wevote4va.com',
  'nevadapoliticalestablishment.com',
  'encinitaswave.com',
  'theballotbox.com',
  'powercoalition.org',
  'kimmonson.com',
  'votingonamerica.com',
  'progressivevotersguide.com',
]);

const CONDITIONED_VOTE_FINANCE_RE =
  /\b(?:landowner(?:s)?|taxpaying\s+electors?|irrigation\s+(?:district|lateral)|drainage\s+district|reclamation\s+district|levee\s+district|community\s+development\s+district|\bcdd\b|municipal\s+utility\s+district|\bmud\b|local\s+improvement\s+district|public\s+improvement\s+district|special\s+taxing\s+district)\b/iu;

const SOCRATA_HOST_RE =
  /(?:^|\.)(?:socrata\.com|opendata\..+|datahub\..+|data\.(?:[a-z0-9-]+\.)?(?:gov|org|us)|dallasopendata\.com|catalog\.data\.gov)$/iu;
const SOCRATA_PATH_RE = /\/(?:resource|d|s)\/[a-z0-9]{4}-[a-z0-9]{4}\b/iu;
const CIVICPLUS_PATH_RE =
  /\/(?:DocumentCenter|ArchiveCenter|FormCenter|AgendaCenter)\/|\brevize\.com$/iu;
const VENDOR_EFILE_RE =
  /(?:^|\.)(?:voterfocus\.com|ethicsefile\.com|entellitrak\.com|easycampaignfinance\.com|campaignfinanceonline\.com|njelecefilesearch\.com|vistasg\.com)$|^efile\./iu;

const PLATFORM_PRIORITY: Readonly<Record<LocalFinancePortalPlatform, number>> = Object.freeze({
  netfile: 0,
  southtech: 1,
  socrata: 2,
  granicus: 3,
  vendor_efile: 4,
  civicplus_portal: 5,
  gov_html: 6,
  gov_pdf: 7,
});

function canonicalUrlKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname;
    return `https://${host}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/\.+$/u, '')
    .replace(/^www\./u, '');
}

/** True when `host` is forbidden, unofficial, excluded, or a non-official news/advocacy site. */
export function isDisallowedLocalFinanceHost(
  host: string,
  excludedHosts: ReadonlySet<string> = new Set(),
): boolean {
  const lower = host.trim().toLowerCase().replace(/\.+$/u, '');
  const bare = normalizeHost(lower);
  if (lower === '' || !lower.includes('.')) return true;
  if (excludedHosts.has(lower) || excludedHosts.has(bare) || excludedHosts.has(`www.${bare}`)) {
    return true;
  }
  for (const bad of UNOFFICIAL_FINANCE_HOSTS) {
    if (lower === bad || lower.endsWith(`.${bad}`)) return true;
  }
  if (isUnofficialDiscoveredHost(lower)) return true;
  return isForbiddenDiscoveredHost(lower);
}

/**
 * Classifies an official local campaign finance / ethics portal URL into its structured platform
 * family (`netfile`, `southtech`, `granicus`, `socrata`, `civicplus_portal`, `vendor_efile`,
 * `gov_html`, or `gov_pdf`).
 */
export function classifyLocalFinancePortalPlatform(input: {
  readonly url: string;
  readonly host: string;
  readonly isPdf: boolean;
}): LocalFinancePortalPlatform {
  const host = input.host.trim().toLowerCase();
  const url = input.url.trim();
  if (host === 'netfile.com' || host.endsWith('.netfile.com')) return 'netfile';
  if (host === 'southtechhosting.com' || host.endsWith('.southtechhosting.com')) return 'southtech';
  if (
    host === 'granicus.com' ||
    host.endsWith('.granicus.com') ||
    host.endsWith('.legistar.com') ||
    host.endsWith('.iqm2.com')
  ) {
    return 'granicus';
  }
  if (SOCRATA_HOST_RE.test(host) || SOCRATA_PATH_RE.test(url)) return 'socrata';
  if (VENDOR_EFILE_RE.test(host)) return 'vendor_efile';
  if (CIVICPLUS_PATH_RE.test(url) || host.endsWith('.revize.com')) return 'civicplus_portal';
  return input.isPdf ? 'gov_pdf' : 'gov_html';
}

export type CuratedScopeSummary = {
  readonly scope: string;
  readonly official_hosts?: readonly string[] | null | undefined;
  readonly state_site_url?: string | null | undefined;
  readonly itemisation_rule_url?: string | null | undefined;
  readonly local?: { readonly jurisdictions: 'all' | readonly string[] } | null | undefined;
};

/**
 * Builds a host & URL coverage index from `data/funding/scopes.yaml` and `CITY_PORTALS` so
 * discovered local finance portals can be deduplicated cleanly against curated adapters/surveys.
 */
export function buildCuratedFinanceCoverageIndex(input: {
  readonly scopes: readonly CuratedScopeSummary[];
  readonly cityPortals?: readonly CityPortal[];
}): CuratedFinanceCoverageIndex {
  const hosts = new Map<string, string>();
  const urls = new Map<string, string>();
  const statewideLocalStates = new Set<string>();

  const addHost = (rawHost: string, label: string) => {
    const bare = normalizeHost(rawHost);
    if (bare !== '' && !hosts.has(bare)) {
      hosts.set(bare, label);
    }
  };
  const addUrl = (rawUrl: string | null | undefined, label: string) => {
    if (rawUrl === undefined || rawUrl === null) return;
    const key = canonicalUrlKey(rawUrl);
    if (key !== null && !urls.has(key)) {
      urls.set(key, label);
    }
  };

  for (const scope of input.scopes) {
    const label = `scope:${scope.scope}`;
    for (const h of scope.official_hosts ?? []) {
      addHost(h, label);
    }
    addUrl(scope.state_site_url, label);
    addUrl(scope.itemisation_rule_url, label);
    if (scope.local?.jurisdictions === 'all') {
      statewideLocalStates.add(scope.scope.slice(0, 2).toUpperCase());
    }
  }

  for (const portal of input.cityPortals ?? CITY_PORTALS) {
    const label = `city-portal:${portal.state}-${portal.city}`;
    for (const h of portal.hosts) {
      addHost(h, label);
    }
  }

  return { hosts, urls, statewideLocalStates };
}

let cachedCuratedCoverage: {
  readonly dir: string;
  readonly index: CuratedFinanceCoverageIndex;
} | null = null;

/** Loads and caches the curated coverage index from `data/funding/scopes.yaml` + `CITY_PORTALS`. */
export function loadCuratedFinanceCoverageSync(
  fundingDataDir: string = dataDir(),
): CuratedFinanceCoverageIndex {
  if (cachedCuratedCoverage?.dir === fundingDataDir) {
    return cachedCuratedCoverage.index;
  }
  const funding = loadFundingDir(fundingDataDir);
  const index = buildCuratedFinanceCoverageIndex({
    scopes: funding.scopes,
    cityPortals: CITY_PORTALS,
  });
  cachedCuratedCoverage = { dir: fundingDataDir, index };
  return index;
}

/**
 * Extracts, classifies, and deduplicates official local campaign finance & ethics portal URLs
 * from `exa-civic-lanes.json` and `exa-vendor-mirrors-and-portals.json`.
 */
export function extractDiscoveredLocalFinancePortals(
  registries: Pick<AllDiscoveredRegistries, 'civicLanes' | 'meetingPortals'>,
  opts: Omit<LoadDiscoveredLocalFinanceOptions, 'baseDataDir' | 'fundingDataDir'> = {},
): readonly DiscoveredLocalFinancePortal[] {
  const targetState = opts.state?.trim().toUpperCase();
  const excludedHosts = opts.excludedHosts ?? new Set<string>();
  const includePdfs = opts.includePdfs ?? true;
  const includeHtml = opts.includeHtml ?? true;
  const includeBulkEthics = opts.includeBulkEthics ?? true;
  const excludeCurated = opts.excludeCuratedDuplicates ?? false;
  const coverage = opts.curatedCoverage ?? loadCuratedFinanceCoverageSync();

  const seenUrls = new Set<string>();
  const out: DiscoveredLocalFinancePortal[] = [];

  const consider = (row: {
    readonly state: string;
    readonly lane: DiscoveredLocalFinanceLane;
    readonly url: string;
    readonly host: string;
    readonly isPdf: boolean;
    readonly unitKey: string | null;
    readonly geoid: string | null;
    readonly name: string | null;
  }) => {
    const parsedState = StateCodeSchema.safeParse(row.state);
    if (!parsedState.success) return;
    if (targetState !== undefined && parsedState.data !== targetState) return;
    if (row.isPdf && !includePdfs) return;
    if (!row.isPdf && !includeHtml) return;
    const lowerHost = row.host.toLowerCase();
    if (isDisallowedLocalFinanceHost(lowerHost, excludedHosts)) return;
    if (forbiddenPlatformOfUrl(row.url) !== null) return;
    if (CONDITIONED_VOTE_FINANCE_RE.test(`${row.name ?? ''} ${row.url}`)) return;

    const dedupKey = canonicalUrlKey(row.url);
    if (dedupKey === null || seenUrls.has(dedupKey)) return;
    seenUrls.add(dedupKey);

    const bareHost = normalizeHost(lowerHost);
    const coveredByCurated = coverage.urls.get(dedupKey) ?? coverage.hosts.get(bareHost) ?? null;
    if (excludeCurated && coveredByCurated !== null) return;

    const platform = classifyLocalFinancePortalPlatform({
      url: row.url,
      host: lowerHost,
      isPdf: row.isPdf,
    });

    out.push({
      state: parsedState.data as StateCode,
      lane: row.lane,
      platform,
      format: row.isPdf ? 'pdf' : 'html',
      url: row.url,
      host: lowerHost,
      isPdf: row.isPdf,
      unitKey: row.unitKey,
      geoid: row.geoid,
      name: row.name,
      official: true,
      coveredByCurated,
    });
  };

  for (const row of registries.civicLanes) {
    if (!CIVIC_BUCKET_SET.has(row.bucket)) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;
    if (isBlockedDiscoveredUnitKey(row)) continue;
    consider({
      state: row.state,
      lane: row.bucket as (typeof LOCAL_FINANCE_CIVIC_BUCKETS)[number],
      url: row.url,
      host: row.host,
      isPdf: row.isPdf,
      unitKey: canonicalDiscoveredUnitKey(row),
      geoid: row.geoid ?? null,
      name: row.name ?? null,
    });
  }

  if (includeBulkEthics) {
    for (const row of registries.meetingPortals) {
      if (row.bucket !== 'bulk_ethics_finance') continue;
      if (row.state === null || !row.crawlable) continue;
      if (!isOfficialDiscoveredEntry(row)) continue;
      consider({
        state: row.state,
        lane: 'bulk_ethics_finance',
        url: row.url,
        host: row.host,
        isPdf: row.isPdf,
        unitKey: null,
        geoid: null,
        name: null,
      });
    }
  }

  return out;
}

/** Synchronously loads classified official local campaign finance & ethics portals. */
export function loadDiscoveredLocalFinancePortalsSync(
  opts: LoadDiscoveredLocalFinanceOptions = {},
): readonly DiscoveredLocalFinancePortal[] {
  const curatedCoverage =
    opts.curatedCoverage ?? loadCuratedFinanceCoverageSync(opts.fundingDataDir);
  return extractDiscoveredLocalFinancePortals(
    {
      civicLanes: loadDiscoveredCivicLanesSync(opts.baseDataDir),
      meetingPortals:
        opts.includeBulkEthics === false ? [] : loadDiscoveredMeetingPortalsSync(opts.baseDataDir),
    },
    { ...opts, curatedCoverage },
  );
}

/** Asynchronously loads classified official local campaign finance & ethics portals. */
export async function loadDiscoveredLocalFinancePortals(
  opts: LoadDiscoveredLocalFinanceOptions = {},
): Promise<readonly DiscoveredLocalFinancePortal[]> {
  const curatedCoverage =
    opts.curatedCoverage ?? loadCuratedFinanceCoverageSync(opts.fundingDataDir);
  const [civicLanes, meetingPortals] = await Promise.all([
    loadDiscoveredCivicLanes(opts.baseDataDir),
    opts.includeBulkEthics === false
      ? Promise.resolve([])
      : loadDiscoveredMeetingPortals(opts.baseDataDir),
  ]);
  return extractDiscoveredLocalFinancePortals(
    { civicLanes, meetingPortals },
    { ...opts, curatedCoverage },
  );
}

/**
 * Selects a bounded rotating slice of net-new official local finance portals for `state` (or
 * nationwide when `state` is omitted), prioritizing structured disclosure platforms (NetFile,
 * SouthTech, Socrata, Granicus, vendor e-file) and canonical unit-keyed jurisdictions first.
 */
export function selectDiscoveredLocalFinancePortals(opts: {
  readonly state?: string;
  readonly today: string;
  readonly maxPortals?: number;
  readonly excludeCuratedDuplicates?: boolean;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly curatedCoverage?: CuratedFinanceCoverageIndex;
  readonly baseDataDir?: string;
  readonly fundingDataDir?: string;
  readonly portals?: readonly DiscoveredLocalFinancePortal[];
}): readonly DiscoveredLocalFinancePortal[] {
  const targetState = opts.state?.trim().toUpperCase();
  const maxPortals = opts.maxPortals ?? DEFAULT_MAX_DISCOVERED_FINANCE_PORTALS_PER_STATE;
  const excludeCurated = opts.excludeCuratedDuplicates ?? true;

  const base =
    opts.portals ??
    loadDiscoveredLocalFinancePortalsSync({
      ...(targetState !== undefined ? { state: targetState } : {}),
      excludeCuratedDuplicates: excludeCurated,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.curatedCoverage !== undefined ? { curatedCoverage: opts.curatedCoverage } : {}),
      ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
      ...(opts.fundingDataDir !== undefined ? { fundingDataDir: opts.fundingDataDir } : {}),
    });

  const filtered = base.filter((entry) => {
    if (targetState !== undefined && entry.state !== targetState) return false;
    if (excludeCurated && entry.coveredByCurated !== null) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const pDiff = PLATFORM_PRIORITY[a.platform] - PLATFORM_PRIORITY[b.platform];
    if (pDiff !== 0) return pDiff;
    const aUnit = a.unitKey !== null ? 0 : a.geoid !== null ? 1 : 2;
    const bUnit = b.unitKey !== null ? 0 : b.geoid !== null ? 1 : 2;
    if (aUnit !== bUnit) return aUnit - bUnit;
    return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
  });

  return selectRotatingSlice(sorted, maxPortals, opts.today);
}

/** Summarizes discovered local finance portals by platform, lane, state coverage, and dedupe counts. */
export function summarizeDiscoveredLocalFinancePortals(
  portals: readonly DiscoveredLocalFinancePortal[],
): DiscoveredLocalFinanceSummary {
  const byPlatform: Record<LocalFinancePortalPlatform, number> = {
    netfile: 0,
    southtech: 0,
    granicus: 0,
    socrata: 0,
    civicplus_portal: 0,
    vendor_efile: 0,
    gov_html: 0,
    gov_pdf: 0,
  };
  const byLane: Record<DiscoveredLocalFinanceLane, number> = {
    county_local_finance: 0,
    city_campaign_money: 0,
    local_campaign_money: 0,
    bulk_ethics_finance: 0,
  };
  const states = new Set<string>();
  let deduplicatedCuratedCount = 0;

  for (const portal of portals) {
    byPlatform[portal.platform] += 1;
    byLane[portal.lane] += 1;
    states.add(portal.state);
    if (portal.coveredByCurated !== null) {
      deduplicatedCuratedCount += 1;
    }
  }

  return {
    totalOfficialLoaded: portals.length,
    netNewPortals: portals.length - deduplicatedCuratedCount,
    deduplicatedCuratedCount,
    byPlatform,
    byLane,
    stateCount: states.size,
  };
}

function linkOutLabelForPortal(portal: DiscoveredLocalFinancePortal): string {
  const baseName =
    portal.name !== null && portal.name.trim() !== '' && !looksPersonal(portal.name)
      ? portal.name.trim()
      : `${portal.state} Local`;
  switch (portal.platform) {
    case 'netfile':
      return `${baseName} Campaign Finance Portal (NetFile)`.slice(0, 200);
    case 'southtech':
      return `${baseName} Campaign Finance Portal (SouthTech)`.slice(0, 200);
    case 'socrata':
      return `${baseName} Campaign Finance Open Data`.slice(0, 200);
    case 'granicus':
      return `${baseName} Campaign Finance Portal (Granicus)`.slice(0, 200);
    case 'vendor_efile':
      return `${baseName} Electronic Campaign Finance Filings`.slice(0, 200);
    case 'civicplus_portal':
      return `${baseName} Campaign Finance Disclosures`.slice(0, 200);
    case 'gov_pdf':
      return `${baseName} Campaign Finance Disclosure Document (PDF)`.slice(0, 200);
    case 'gov_html':
      return `${baseName} Official Campaign Finance Disclosure Portal`.slice(0, 200);
  }
}

/**
 * Converts classified official local finance portals into schema-validated, zero-PII link-out
 * metadata entries so local jurisdictions and offices can surface official local finance links.
 */
export function buildLocalFinanceLinkOutMetadata(
  portals: readonly DiscoveredLocalFinancePortal[],
  opts: { readonly excludeCuratedDuplicates?: boolean } = {},
): readonly LocalFinanceLinkOutMetadata[] {
  const excludeCurated = opts.excludeCuratedDuplicates ?? false;
  const out: LocalFinanceLinkOutMetadata[] = [];

  for (const portal of portals) {
    if (excludeCurated && portal.coveredByCurated !== null) continue;
    const label = linkOutLabelForPortal(portal);
    if (looksPersonal(label) || looksPersonal(portal.url)) continue;
    const parsed = LocalFinanceLinkOutMetadataSchema.safeParse({
      state: portal.state,
      unitKey: portal.unitKey,
      geoid: portal.geoid,
      jurisdictionName:
        portal.name !== null && !looksPersonal(portal.name) ? portal.name.slice(0, 160) : null,
      portalUrl: portal.url,
      host: portal.host,
      platform: portal.platform,
      format: portal.format,
      lane: portal.lane,
      label,
      official: true,
    });
    if (parsed.success) {
      out.push(parsed.data);
    }
  }

  return out;
}

/**
 * Returns structured official local campaign-finance disclosure link-out metadata for a specific
 * jurisdiction by canonical `unitKey` (`census:<PID6>`) and/or 5-digit county `geoid`.
 */
export function localFinanceLinkOutsForJurisdiction(
  query: {
    readonly state: string;
    readonly unitKey?: string | null;
    readonly geoid?: string | null;
  },
  portals: readonly DiscoveredLocalFinancePortal[] = loadDiscoveredLocalFinancePortalsSync({
    state: query.state,
  }),
): readonly LocalFinanceLinkOutMetadata[] {
  const upper = query.state.trim().toUpperCase();
  const unitKey = query.unitKey?.trim() ?? null;
  const geoid = query.geoid?.trim() ?? null;
  if (unitKey === null && geoid === null) return [];

  const matched = portals.filter((portal) => {
    if (portal.state !== upper) return false;
    if (unitKey !== null && portal.unitKey === unitKey) return true;
    if (geoid !== null && portal.geoid === geoid) return true;
    return false;
  });

  matched.sort(
    (a, b) =>
      PLATFORM_PRIORITY[a.platform] - PLATFORM_PRIORITY[b.platform] ||
      (a.url < b.url ? -1 : a.url > b.url ? 1 : 0),
  );
  return buildLocalFinanceLinkOutMetadata(matched);
}

export type LocalFinancePortalProbeStatus = 'ok' | 'refused' | 'error';

export type LocalFinancePortalProbeResult = {
  readonly portal: DiscoveredLocalFinancePortal;
  readonly status: LocalFinancePortalProbeStatus;
  readonly httpStatus: number | null;
};

/**
 * Politely probes tonight's bounded rotating slice of net-new official local finance portals for
 * `state`, stopping per host on robots disallow / 403 / 429 and retaining zero PII.
 */
export async function probeDiscoveredLocalFinancePortalsForState(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxPortals?: number;
    readonly portals?: readonly DiscoveredLocalFinancePortal[];
    readonly excludeCuratedDuplicates?: boolean;
  } = {},
): Promise<{
  readonly results: readonly LocalFinancePortalProbeResult[];
  readonly okCount: number;
  readonly refusedCount: number;
  readonly errorCount: number;
}> {
  const targets = selectDiscoveredLocalFinancePortals({
    state,
    today: ctx.today,
    ...(opts.maxPortals !== undefined ? { maxPortals: opts.maxPortals } : {}),
    ...(opts.portals !== undefined ? { portals: opts.portals } : {}),
    ...(opts.excludeCuratedDuplicates !== undefined
      ? { excludeCuratedDuplicates: opts.excludeCuratedDuplicates }
      : {}),
  });

  const results: LocalFinancePortalProbeResult[] = [];
  const refusedHosts = new Set<string>();
  let okCount = 0;
  let refusedCount = 0;
  let errorCount = 0;

  for (const portal of targets) {
    if (refusedHosts.has(portal.host)) continue;
    const fetched = await ctx.fetcher.fetch({
      url: portal.url,
      class: 'crawl',
      method: 'HEAD',
      state: portal.state,
      maxBytes: 65_536,
    });
    if (fetched.kind === 'disallowed') {
      refusedHosts.add(portal.host);
      refusedCount += 1;
      results.push({ portal, status: 'refused', httpStatus: null });
      continue;
    }
    if (fetched.kind === 'error') {
      if (fetched.status === 403 || fetched.status === 429) {
        refusedHosts.add(portal.host);
        refusedCount += 1;
        results.push({ portal, status: 'refused', httpStatus: fetched.status });
      } else {
        errorCount += 1;
        results.push({ portal, status: 'error', httpStatus: fetched.status ?? null });
      }
      continue;
    }
    if (fetched.kind === 'ok') {
      okCount += 1;
      results.push({ portal, status: 'ok', httpStatus: fetched.status });
      continue;
    }
    errorCount += 1;
    results.push({ portal, status: 'error', httpStatus: null });
  }

  return { results, okCount, refusedCount, errorCount };
}
