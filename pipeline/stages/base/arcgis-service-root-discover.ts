// Free recurring `?f=pjson` ArcGIS REST service-root discovery helper for official municipal,
// county, and state GIS servers listed in `data/discovered/exa-vendor-mirrors-and-portals.json`
// (`bulk_gis_hub`) and `data/discovered/exa-arcgis-polygon-layers.json`. Discovers newly
// published electoral ward, council, commissioner, and school-board trustee polygon layers
// through the pipeline fetcher without any paid API calls.
import type { Readable } from 'node:stream';
import { SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  DiscoveredArcGisBoundarySchema,
  discoveredDir,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredArcGisBoundaries,
  loadDiscoveredMeetingPortals,
} from '../../lib/exa-discovered.ts';
import type {
  DiscoveredArcGisBoundary,
  DiscoveredMeetingPortal,
} from '../../lib/exa-discovered.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  classifyDiscoveredArcGisLayer,
  normalizeArcGisLayerUrl,
} from './discovered-arcgis-boundaries.ts';
import type { DiscoveredArcGisCandidate } from './discovered-arcgis-boundaries.ts';

const REST_SERVICES_RE = /^(https:\/\/[^/]+(?:\/[^?#/]+)*\/rest\/services)(?:\/|$|\?)/i;
const ARCGIS_HUB_HOST_RE = /\.(?:hub|opendata)\.arcgis\.com$/i;

/** Default polite per-root traversal limits so recurring inspection never hammers any server. */
export const DEFAULT_ROOT_MAX_FOLDERS = 12;
export const DEFAULT_ROOT_MAX_SERVICES = 25;
export const DEFAULT_ROOT_MAX_LAYERS = 40;
export const DEFAULT_ROOT_MAX_BYTES = 5_000_000;
/** Default rotating per-run slice cap and wall-clock deadline for recurring root discovery. */
export const DEFAULT_ROTATING_MAX_ROOTS = 12;
export const DEFAULT_ROTATING_DEADLINE_MS = 90_000;

const RELEVANT_FOLDER_OR_SERVICE_RE =
  /(elect|vot|ward|council|district|boundar|politic|admin|gov|commiss|supervis|school|board|trustee|open[_-]?data|public|base|civic|city|county|muni|clerk|map|general)/i;

const IRRELEVANT_FOLDER_OR_SERVICE_RE =
  /(?:^|[\s_/.-])(utilit(?:y|ies)|sewer|stormwater|water[_-]?main|hydrant|traffic|transit|parcel|assessor|tax[_-]?map|zoning|imagery|ortho|aerial|elevation|lidar|contours?|hydro|forestry|parks?|trails?|crime|police[_-]?calls|fire[_-]?hydrant|building[_-]?footprints?|addresses?|streets?|roads?|pavement|bridge|cemetery|weather|environmental|wetland|flood|fema|soil|geology|oil|gas|mining)(?:$|[\s_/.-])/i;

export type ArcGisRootOrigin = 'bulk_gis_hub' | 'arcgis_polygon_layers';

export type ArcGisServiceRoot = {
  readonly rootUrl: string;
  readonly host: string;
  readonly state: string | null;
  readonly origins: readonly ArcGisRootOrigin[];
};

export type ArcGisHubPortalLead = {
  readonly url: string;
  readonly host: string;
  readonly state: string | null;
};

export type ExtractedArcGisRoots = {
  readonly serviceRoots: readonly ArcGisServiceRoot[];
  readonly hubPortals: readonly ArcGisHubPortalLead[];
  readonly skippedForbiddenOrRefused: number;
};

/** Extracts the canonical `https://<host>/<prefix>/rest/services` root URL, or null if absent. */
export function extractRestServicesRootUrl(url: string): string | null {
  const match = REST_SERVICES_RE.exec(url.trim());
  if (match?.[1] === undefined) return null;
  try {
    const parsed = new URL(match[1]);
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    const normalized = `https://${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
    return SafeUrlSchema.safeParse(normalized).success ? normalized : null;
  } catch {
    return null;
  }
}

/**
 * Extracts and deduplicates all official ArcGIS REST `/rest/services` roots and ArcGIS Hub
 * portal leads from `bulk_gis_hub` portals and verified ArcGIS polygon layer entries.
 */
export function extractArcGisServiceRoots(input: {
  readonly portals: readonly DiscoveredMeetingPortal[];
  readonly polygonLayers: readonly DiscoveredArcGisBoundary[];
  readonly refusedHosts?: ReadonlySet<string> | readonly string[];
}): ExtractedArcGisRoots {
  const refused = new Set<string>(
    input.refusedHosts === undefined
      ? []
      : [...input.refusedHosts].map((host) => host.toLowerCase()),
  );
  const byNormalizedRoot = new Map<
    string,
    { rootUrl: string; host: string; state: string | null; origins: Set<ArcGisRootOrigin> }
  >();
  const hubsByHost = new Map<string, ArcGisHubPortalLead>();
  let skippedForbiddenOrRefused = 0;

  const registerRoot = (
    url: string,
    host: string,
    state: string | null,
    origin: ArcGisRootOrigin,
  ) => {
    const rootUrl = extractRestServicesRootUrl(url);
    if (rootUrl === null) return;
    const key = rootUrl.toLowerCase();
    const existing = byNormalizedRoot.get(key);
    if (existing !== undefined) {
      existing.origins.add(origin);
      if (existing.state === null && state !== null) existing.state = state;
      return;
    }
    byNormalizedRoot.set(key, {
      rootUrl,
      host: host.toLowerCase(),
      state,
      origins: new Set([origin]),
    });
  };

  for (const portal of input.portals) {
    if (portal.bucket !== 'bulk_gis_hub') continue;
    const host = portal.host.toLowerCase();
    if (
      !isOfficialDiscoveredEntry(portal) ||
      isForbiddenDiscoveredHost(host) ||
      refused.has(host)
    ) {
      skippedForbiddenOrRefused += 1;
      continue;
    }
    if (extractRestServicesRootUrl(portal.url) !== null) {
      registerRoot(portal.url, host, portal.state, 'bulk_gis_hub');
    } else if (ARCGIS_HUB_HOST_RE.test(host) && !hubsByHost.has(host)) {
      hubsByHost.set(host, {
        url: `https://${host}/`,
        host,
        state: portal.state,
      });
    }
  }

  for (const layer of input.polygonLayers) {
    const host = layer.host.toLowerCase();
    if (!isOfficialDiscoveredEntry(layer) || isForbiddenDiscoveredHost(host) || refused.has(host)) {
      skippedForbiddenOrRefused += 1;
      continue;
    }
    registerRoot(layer.url, host, layer.state, 'arcgis_polygon_layers');
  }

  const serviceRoots: ArcGisServiceRoot[] = [...byNormalizedRoot.values()]
    .map((entry) => ({
      rootUrl: entry.rootUrl,
      host: entry.host,
      state: entry.state,
      origins: [...entry.origins].sort(),
    }))
    .sort((a, b) => a.rootUrl.localeCompare(b.rootUrl));

  const hubPortals = [...hubsByHost.values()].sort((a, b) => a.host.localeCompare(b.host));
  return { serviceRoots, hubPortals, skippedForbiddenOrRefused };
}

/** Loads all official ArcGIS REST service roots directly from committed `data/discovered/` files. */
export async function loadOfficialArcGisServiceRoots(options?: {
  readonly discoveredDirectory?: string;
  readonly refusedHosts?: ReadonlySet<string> | readonly string[];
}): Promise<ExtractedArcGisRoots> {
  const dir = options?.discoveredDirectory ?? discoveredDir();
  const [portals, polygonLayers] = await Promise.all([
    loadDiscoveredMeetingPortals(dir),
    loadDiscoveredArcGisBoundaries(dir),
  ]);
  return extractArcGisServiceRoots({
    portals,
    polygonLayers,
    ...(options?.refusedHosts === undefined ? {} : { refusedHosts: options.refusedHosts }),
  });
}

// ---------------------------------------------------------------------------------------------
// Strict Zod schemas for ArcGIS REST `?f=pjson` responses

const ArcGisErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
  }),
});

const ArcGisDirectorySchema = z.object({
  folders: z.array(z.string().min(1).max(200)).optional(),
  services: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        type: z.string().min(1).max(60),
      }),
    )
    .optional(),
});

const ArcGisServiceInfoSchema = z.object({
  layers: z
    .array(
      z.object({
        id: z.int().min(0),
        name: z.string().min(1).max(200),
        geometryType: z.string().nullish(),
        subLayerIds: z.array(z.int()).nullish(),
      }),
    )
    .optional(),
});

const ArcGisLayerMetaSchema = z.object({
  id: z.int().min(0).optional(),
  name: z.string().min(1).max(200),
  type: z.string().nullish(),
  geometryType: z.string().nullish(),
  fields: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        type: z.string().nullish(),
      }),
    )
    .optional(),
});

class FetchStoppedError extends Error {
  override readonly name = 'FetchStoppedError';
  readonly reason: string;

  constructor(reason: string) {
    super(`arcgis root walk stopped: ${reason}`);
    this.reason = reason;
  }
}

async function readStreamBounded(body: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) throw new FetchStoppedError('too_large');
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function fetchPjson(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
  maxBytes: number,
): Promise<unknown> {
  const out: { bytes: Buffer | null } = { bytes: null };
  const result = await ctx.fetcher.stream(
    { url, class: 'api', headers: { Accept: 'application/json' }, maxBytes },
    async (body) => {
      out.bytes = await readStreamBounded(body, maxBytes);
      return 'done';
    },
  );
  if (result.kind === 'disallowed') {
    throw new FetchStoppedError(result.reason);
  }
  if (result.kind !== 'streamed') {
    throw new FetchStoppedError(result.kind === 'error' ? result.reason : result.kind);
  }
  if (result.status === 403 || result.status === 429) {
    throw new FetchStoppedError(`http_${String(result.status)}`);
  }
  if (result.status !== 200 || out.bytes === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(out.bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
  if (ArcGisErrorSchema.safeParse(parsed).success) {
    return null;
  }
  return parsed;
}

/** True when an ArcGIS folder or service name is plausible for electoral boundary layers. */
export function isRelevantArcGisDirectoryName(name: string): boolean {
  if (IRRELEVANT_FOLDER_OR_SERVICE_RE.test(name)) return false;
  return RELEVANT_FOLDER_OR_SERVICE_RE.test(name);
}

function encodeArcGisPath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function bucketForOfficeType(
  officeType: 'city-council' | 'county-commission' | 'school-board',
): string {
  if (officeType === 'county-commission') return 'county-gis';
  if (officeType === 'school-board') return 'school-board';
  return 'city-council';
}

export type WalkArcGisRootOptions = {
  readonly state?: string | null;
  readonly knownLayerUrls?: ReadonlySet<string>;
  readonly maxFolders?: number;
  readonly maxServices?: number;
  readonly maxLayers?: number;
  readonly maxBytes?: number;
};

export type WalkArcGisRootResult = {
  readonly rootUrl: string;
  readonly host: string;
  readonly discovered: readonly DiscoveredArcGisBoundary[];
  readonly foldersWalked: number;
  readonly servicesWalked: number;
  readonly layersInspected: number;
  readonly skippedKnown: number;
  readonly rejectedByReason: Readonly<Record<string, number>>;
  readonly stoppedReason: string | null;
};

/**
 * Inspects one official ArcGIS REST `/rest/services` root via free `?f=pjson` queries,
 * returning net-new verified electoral polygon layers validated against
 * `DiscoveredArcGisBoundarySchema`. Stops immediately on daily cap, 403, 429, or policy refusal.
 */
export async function walkArcGisServiceRoot(
  ctx: Pick<RunContext, 'fetcher'>,
  root: Pick<ArcGisServiceRoot, 'rootUrl' | 'host' | 'state'>,
  options: WalkArcGisRootOptions = {},
): Promise<WalkArcGisRootResult> {
  const host = root.host.toLowerCase();
  const state = options.state ?? root.state;
  const maxFolders = options.maxFolders ?? DEFAULT_ROOT_MAX_FOLDERS;
  const maxServices = options.maxServices ?? DEFAULT_ROOT_MAX_SERVICES;
  const maxLayers = options.maxLayers ?? DEFAULT_ROOT_MAX_LAYERS;
  const maxBytes = options.maxBytes ?? DEFAULT_ROOT_MAX_BYTES;
  const known = new Set(
    [...(options.knownLayerUrls ?? [])].map((url) => normalizeArcGisLayerUrl(url)),
  );

  const discovered: DiscoveredArcGisBoundary[] = [];
  const rejectedByReason: Record<string, number> = {};
  const recordReject = (reason: string) => {
    rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
  };
  let foldersWalked = 0;
  let servicesWalked = 0;
  let layersInspected = 0;
  let skippedKnown = 0;
  let stoppedReason: string | null = null;

  if (state === null || isForbiddenDiscoveredHost(host)) {
    return {
      rootUrl: root.rootUrl,
      host,
      discovered,
      foldersWalked,
      servicesWalked,
      layersInspected,
      skippedKnown,
      rejectedByReason,
      stoppedReason: state === null ? 'missing_state' : 'forbidden_host',
    };
  }

  const candidateServices: {
    readonly name: string;
    readonly type: 'FeatureServer' | 'MapServer';
  }[] = [];
  const seenServices = new Set<string>();

  const collectServices = (
    services: readonly { readonly name: string; readonly type: string }[] | undefined,
    fromRelevantFolder: boolean,
  ) => {
    for (const svc of services ?? []) {
      if (svc.type !== 'FeatureServer' && svc.type !== 'MapServer') continue;
      if (IRRELEVANT_FOLDER_OR_SERVICE_RE.test(svc.name)) continue;
      if (!fromRelevantFolder && !RELEVANT_FOLDER_OR_SERVICE_RE.test(svc.name)) continue;
      const key = `${svc.name.toLowerCase()}|${svc.type}`;
      if (seenServices.has(key)) continue;
      seenServices.add(key);
      candidateServices.push({ name: svc.name, type: svc.type });
    }
  };

  try {
    const rootJson = await fetchPjson(ctx, `${root.rootUrl}?f=pjson`, maxBytes);
    const rootParsed = ArcGisDirectorySchema.safeParse(rootJson);
    if (!rootParsed.success) {
      return {
        rootUrl: root.rootUrl,
        host,
        discovered,
        foldersWalked,
        servicesWalked,
        layersInspected,
        skippedKnown,
        rejectedByReason,
        stoppedReason: 'unreadable_root',
      };
    }

    collectServices(rootParsed.data.services, false);

    const folders = (rootParsed.data.folders ?? []).filter(isRelevantArcGisDirectoryName);
    for (const folder of folders.slice(0, maxFolders)) {
      const folderUrl = `${root.rootUrl}/${encodeArcGisPath(folder)}?f=pjson`;
      const folderJson = await fetchPjson(ctx, folderUrl, maxBytes);
      foldersWalked += 1;
      const folderParsed = ArcGisDirectorySchema.safeParse(folderJson);
      if (folderParsed.success) {
        collectServices(folderParsed.data.services, true);
      }
    }

    // Prefer FeatureServer over MapServer for identical service names.
    candidateServices.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'FeatureServer' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const svc of candidateServices.slice(0, maxServices)) {
      if (layersInspected >= maxLayers) break;
      const serviceUrl = `${root.rootUrl}/${encodeArcGisPath(svc.name)}/${svc.type}`;
      const svcJson = await fetchPjson(ctx, `${serviceUrl}?f=pjson`, maxBytes);
      servicesWalked += 1;
      const svcParsed = ArcGisServiceInfoSchema.safeParse(svcJson);
      if (!svcParsed.success) continue;

      for (const layer of svcParsed.data.layers ?? []) {
        if (layersInspected >= maxLayers) break;
        // Skip group layers (`subLayerIds` non-empty) and non-polygon layers when advertised.
        if (layer.subLayerIds != null && layer.subLayerIds.length > 0) continue;
        if (layer.geometryType != null && layer.geometryType !== 'esriGeometryPolygon') continue;

        const layerUrl = `${serviceUrl}/${String(layer.id)}`;
        const normUrl = normalizeArcGisLayerUrl(layerUrl);
        if (known.has(normUrl)) {
          skippedKnown += 1;
          continue;
        }
        if (IRRELEVANT_FOLDER_OR_SERVICE_RE.test(layer.name)) {
          recordReject('non_electoral_or_conditioned_vote');
          continue;
        }

        const layerJson = await fetchPjson(ctx, `${layerUrl}?f=pjson`, maxBytes);
        layersInspected += 1;
        const layerParsed = ArcGisLayerMetaSchema.safeParse(layerJson);
        if (!layerParsed.success) {
          recordReject('unreadable_layer');
          continue;
        }
        if (layerParsed.data.geometryType !== 'esriGeometryPolygon') {
          recordReject('not_polygon');
          continue;
        }

        const fieldNames = (layerParsed.data.fields ?? []).map((field) => field.name).slice(0, 50);
        const probeRow: DiscoveredArcGisBoundary = {
          state,
          bucket: 'city-council',
          url: layerUrl,
          host,
          layerName: layerParsed.data.name,
          labelField: null,
          fields: fieldNames,
          geometryType: 'esriGeometryPolygon',
        };
        const classified = classifyDiscoveredArcGisLayer(probeRow);
        if (!classified.ok) {
          recordReject(classified.reason);
          continue;
        }
        const validated = DiscoveredArcGisBoundarySchema.safeParse({
          state,
          bucket: bucketForOfficeType(classified.candidate.officeType),
          url: layerUrl,
          host,
          layerName: classified.candidate.layerName,
          labelField: classified.candidate.labelField,
          fields: fieldNames,
          geometryType: 'esriGeometryPolygon',
        });
        if (!validated.success) {
          recordReject('schema_invalid');
          continue;
        }
        known.add(normUrl);
        discovered.push(validated.data);
      }
    }
  } catch (error) {
    if (error instanceof FetchStoppedError) {
      stoppedReason = error.reason;
    } else {
      throw error;
    }
  }

  return {
    rootUrl: root.rootUrl,
    host,
    discovered,
    foldersWalked,
    servicesWalked,
    layersInspected,
    skippedKnown,
    rejectedByReason,
    stoppedReason,
  };
}

export type DiscoverArcGisRootsBatchResult = {
  readonly rootsAttempted: number;
  readonly discovered: readonly DiscoveredArcGisBoundary[];
  readonly results: readonly WalkArcGisRootResult[];
  readonly stoppedByDeadline: boolean;
};

/** Walks a bounded batch of official ArcGIS REST roots with optional state filter and deadline. */
export async function discoverArcGisRootsBatch(
  ctx: Pick<RunContext, 'fetcher'>,
  roots: readonly ArcGisServiceRoot[],
  options: {
    readonly state?: string;
    readonly knownLayerUrls?: ReadonlySet<string>;
    readonly maxRoots?: number;
    readonly maxFoldersPerRoot?: number;
    readonly maxServicesPerRoot?: number;
    readonly maxLayersPerRoot?: number;
    readonly deadlineMs?: number | null;
    readonly clock?: () => number;
  } = {},
): Promise<DiscoverArcGisRootsBatchResult> {
  const clock = options.clock ?? Date.now;
  const deadline = options.deadlineMs ?? null;
  const known = new Set(
    [...(options.knownLayerUrls ?? [])].map((url) => normalizeArcGisLayerUrl(url)),
  );
  const filtered =
    options.state === undefined
      ? roots
      : roots.filter((root) => root.state === options.state?.toUpperCase());
  const limited = options.maxRoots === undefined ? filtered : filtered.slice(0, options.maxRoots);

  const results: WalkArcGisRootResult[] = [];
  const discovered: DiscoveredArcGisBoundary[] = [];
  let stoppedByDeadline = false;

  for (const root of limited) {
    if (deadline !== null && clock() >= deadline) {
      stoppedByDeadline = true;
      break;
    }
    const result = await walkArcGisServiceRoot(ctx, root, {
      knownLayerUrls: known,
      ...(options.maxFoldersPerRoot === undefined ? {} : { maxFolders: options.maxFoldersPerRoot }),
      ...(options.maxServicesPerRoot === undefined
        ? {}
        : { maxServices: options.maxServicesPerRoot }),
      ...(options.maxLayersPerRoot === undefined ? {} : { maxLayers: options.maxLayersPerRoot }),
    });
    results.push(result);
    for (const row of result.discovered) {
      known.add(normalizeArcGisLayerUrl(row.url));
      discovered.push(row);
    }
  }

  return {
    rootsAttempted: results.length,
    discovered,
    results,
    stoppedByDeadline,
  };
}

/**
 * Deterministically selects a rotating slice of official ArcGIS service roots for the given
 * calendar day so recurring runs walk every portal across consecutive cycles without exceeding
 * runner timeouts.
 */
export function selectRotatingArcGisRoots(
  roots: readonly ArcGisServiceRoot[],
  options: {
    readonly state?: string;
    readonly today: string;
    readonly maxRoots?: number;
  },
): readonly ArcGisServiceRoot[] {
  const maxRoots = options.maxRoots ?? DEFAULT_ROTATING_MAX_ROOTS;
  if (maxRoots <= 0) return [];
  const state = options.state?.toUpperCase();
  const filtered = state === undefined ? [...roots] : roots.filter((root) => root.state === state);
  if (filtered.length <= maxRoots) return filtered;
  const parsedDay = Date.parse(`${options.today.slice(0, 10)}T00:00:00Z`);
  const dayIndex = Number.isFinite(parsedDay) ? Math.floor(parsedDay / 86_400_000) : 0;
  const start = (((dayIndex * maxRoots) % filtered.length) + filtered.length) % filtered.length;
  const out: ArcGisServiceRoot[] = [];
  for (let i = 0; i < maxRoots; i += 1) {
    const item = filtered[(start + i) % filtered.length];
    if (item !== undefined) out.push(item);
  }
  return out;
}

export type StateArcGisRootDiscoveryResult = {
  readonly candidates: readonly DiscoveredArcGisCandidate[];
  readonly rootsAvailable: number;
  readonly rootsAttempted: number;
  readonly hubPortalsCount: number;
  readonly stoppedByDeadline: boolean;
};

/**
 * Runs one bounded, rotating `?f=pjson` discovery pass over a state's official ArcGIS REST
 * service roots (extracted from `bulk_gis_hub` portals and verified polygon layers) and classifies
 * net-new electoral polygon layers into `DiscoveredArcGisCandidate` rows ready for ward resolution.
 */
export async function discoverStateArcGisRootsForWards(
  ctx: Pick<RunContext, 'fetcher'>,
  options: {
    readonly state: string;
    readonly today: string;
    readonly knownLayerUrls?: ReadonlySet<string>;
    readonly extractedRoots?: ExtractedArcGisRoots;
    readonly discoveredDirectory?: string;
    readonly refusedHosts?: ReadonlySet<string> | readonly string[];
    readonly maxRoots?: number;
    readonly deadlineMs?: number | null;
    readonly clock?: () => number;
  },
): Promise<StateArcGisRootDiscoveryResult> {
  const extracted =
    options.extractedRoots ??
    (await loadOfficialArcGisServiceRoots({
      ...(options.discoveredDirectory === undefined
        ? {}
        : { discoveredDirectory: options.discoveredDirectory }),
      ...(options.refusedHosts === undefined ? {} : { refusedHosts: options.refusedHosts }),
    }));
  const state = options.state.toUpperCase();
  const stateRoots = extracted.serviceRoots.filter((root) => root.state === state);
  const stateHubCount = extracted.hubPortals.filter((hub) => hub.state === state).length;
  if (stateRoots.length === 0) {
    return {
      candidates: [],
      rootsAvailable: 0,
      rootsAttempted: 0,
      hubPortalsCount: stateHubCount,
      stoppedByDeadline: false,
    };
  }
  const clock = options.clock ?? Date.now;
  const maxRoots = options.maxRoots ?? DEFAULT_ROTATING_MAX_ROOTS;
  const deadlineMs =
    options.deadlineMs === undefined ? clock() + DEFAULT_ROTATING_DEADLINE_MS : options.deadlineMs;
  const slice = selectRotatingArcGisRoots(stateRoots, {
    state,
    today: options.today,
    maxRoots,
  });
  const batch = await discoverArcGisRootsBatch(ctx, slice, {
    state,
    ...(options.knownLayerUrls === undefined ? {} : { knownLayerUrls: options.knownLayerUrls }),
    maxRoots,
    deadlineMs,
    clock,
  });
  const candidates: DiscoveredArcGisCandidate[] = [];
  for (const row of batch.discovered) {
    const classified = classifyDiscoveredArcGisLayer(row);
    if (classified.ok) candidates.push(classified.candidate);
  }
  return {
    candidates,
    rootsAvailable: stateRoots.length,
    rootsAttempted: batch.rootsAttempted,
    hubPortalsCount: stateHubCount,
    stoppedByDeadline: batch.stoppedByDeadline,
  };
}
