// The uncached tile budget's measuring tool (TEST-perf-tiles, BUD-tile-uncached, D-100):
//   tsx scripts/perf/tiles.ts --base-url <url> --out <file> [--version <v>] [--prewarm-log <file>]
//     [--require-fresh-version] [--added-layers]
//   tsx scripts/perf/tiles.ts --base-url http://localhost:8080 --new-version [--admin-url <url>]
// Zooms 9 to 14 are measured over HTTP as the server time of 200 tiles never requested for the
// version, one at a time; zooms 3 to 8 are read from J-tiles.prewarm's done line (D-710). A record
// holds durations, sizes, tile numbers, counts and labels only.
// --added-layers measures the name, special-district and precinct tiles (D-1087) in place of the 200.
// On the local stand-in only, --require-fresh-version refuses a version that already has a cached
// tile at zoom 9 or above, and --new-version samples nothing: it reloads the newest loaded full
// bundle on the local admin server (E-ADM-03, D-801) and waits for the new tile version.
// Exit codes: 0 done, 2 arguments or a run that cannot measure, 3 a version already sampled, 4 a
// reload with no new version within 3 hours. Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arch, cpus, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { TILE_LAYERS, TILE_VERSION_PATTERN } from '@citizenrun/db';
import type { TileLayer } from '@citizenrun/db';
import {
  COVERAGE_AREAS,
  REGIONS,
  splitAtAntimeridian,
  tileOf,
  tilesInBox,
} from '@citizenrun/shared';
import type { LngLat, MapArea, TileXY } from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { z } from 'zod';
import { repoRoot } from '../lib/repo-root.ts';
import {
  PerfArgsError,
  STANDIN_BASE_URL,
  nearestRankP95 as nearestRank,
  serverTimingMs,
} from './api.ts';
import { PerfAccountError, signIn } from './perf-account.ts';
import type { ApiCall } from './perf-account.ts';
import { PERF_POINTS } from './points.ts';

export type TilesArgs = {
  baseUrl: string;
  /** Null only with `--new-version`, which writes no record. */
  out: string | null;
  version: string | null;
  prewarmLog: string | null;
  /** `--require-fresh-version`: exit 3 when the version already has a tile at zoom 9 or above. */
  requireFreshVersion: boolean;
  /** `--new-version`: reload the newest full bundle, wait for its tile version and exit. */
  newVersion: boolean;
  /** `--added-layers`: measure ADDED_LAYER_GROUPS in place of TILE_PERF_GROUPS. */
  addedLayers: boolean;
  /** `--admin-url <url>`: the admin server of a `--new-version` run. */
  adminUrl: string;
};

export type ZoomBand = 0 | 1 | 2 | 3 | 'p';
export type PerfGroup = {
  layer: TileLayer;
  band: ZoomBand;
  zooms: readonly number[];
  size: number;
  /** Where the group's tiles start, for a layer the measurement points hardly meet. */
  around?: readonly LngLat[];
};

/** The target of BUD-tile-uncached: p95 under 150 ms. */
export const TILE_TARGET_MS = 150;
/** The seed of the mask's draw (TEST-perf-tiles). */
export const MASK_SEED = 20270101;
export const PERF_TILE_CLIENT = 'web';

/** The 12 HTTP groups in their order: eight of 17 tiles, then four of 16, 200 in all. */
export const TILE_PERF_GROUPS: readonly PerfGroup[] = [
  { layer: 'offices', band: 2, zooms: [9, 10], size: 17 },
  { layer: 'offices', band: 3, zooms: [11, 12], size: 17 },
  { layer: 'offices', band: 'p', zooms: [13, 14], size: 17 },
  { layer: 'districts-federal', band: 2, zooms: [9, 10], size: 17 },
  { layer: 'districts-federal', band: 3, zooms: [11, 12], size: 17 },
  { layer: 'districts-state', band: 2, zooms: [9, 10], size: 17 },
  { layer: 'districts-state', band: 3, zooms: [11, 12], size: 17 },
  { layer: 'districts-county', band: 2, zooms: [9, 10], size: 17 },
  { layer: 'districts-county', band: 3, zooms: [11, 12], size: 16 },
  { layer: 'districts-local', band: 2, zooms: [9, 10], size: 16 },
  { layer: 'districts-local', band: 3, zooms: [11, 12], size: 16 },
  { layer: 'mask', band: 2, zooms: [9, 10], size: 16 },
];

// The middle of Denver and of Chicago: most special districts with a shape are in Colorado, and
// Illinois has the most precincts.
const DENVER: LngLat = [-104.99, 39.74];
const CHICAGO: LngLat = [-87.65, 41.85];

/** The groups of the layers D-1087 added, apart from the 200 tiles of the contract. */
export const ADDED_LAYER_GROUPS: readonly PerfGroup[] = [
  { layer: 'labels', band: 2, zooms: [9, 10], size: 17 },
  { layer: 'labels', band: 3, zooms: [11, 12], size: 17 },
  { layer: 'labels', band: 'p', zooms: [13], size: 17 },
  { layer: 'districts-special', band: 2, zooms: [9, 10], size: 17, around: [DENVER] },
  { layer: 'districts-special', band: 3, zooms: [11, 12], size: 17, around: [DENVER] },
  { layer: 'precincts', band: 3, zooms: [12], size: 17, around: [CHICAGO] },
];

/** The 20 measurement points of TEST-perf-api as [lng, lat], in their order. */
export const TILE_PERF_POINTS: readonly LngLat[] = PERF_POINTS.map((point): LngLat => [
  point.lng,
  point.lat,
]);

/** A bad argument; its message names the flag and never repeats a value. */
export class TilesArgsError extends PerfArgsError {}

/** The admin stack attached to the stand-in's database (D-801), the only one a run may call. */
export const STANDIN_ADMIN_URL = 'http://localhost:8070';

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--out',
  '--version',
  '--prewarm-log',
  '--admin-url',
]);
const SWITCH_FLAGS: ReadonlySet<string> = new Set([
  '--require-fresh-version',
  '--new-version',
  '--added-layers',
]);

/** PerfArgsError unless the URL is exactly the local stand-in's, http://localhost:8080. */
export function assertLocalBaseUrl(url: string): void {
  if (url !== STANDIN_BASE_URL) {
    throw new TilesArgsError(
      `--base-url must be ${STANDIN_BASE_URL} with --require-fresh-version or --new-version`,
    );
  }
}

/**
 * Parses the run's arguments: --base-url and --out are required, --version, --prewarm-log and
 * --require-fresh-version optional; --new-version is a mode of its own that takes only --base-url
 * and --admin-url.
 */
export function parseTilesArgs(argv: readonly string[]): TilesArgs {
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (SWITCH_FLAGS.has(arg)) {
      if (switches.has(arg)) {
        throw new TilesArgsError(`${arg} is given twice`);
      }
      switches.add(arg);
      continue;
    }
    if (!VALUE_FLAGS.has(arg)) {
      const name = arg.startsWith('--')
        ? (arg.split('=')[0] ?? arg)
        : 'an argument that is not a flag';
      throw new TilesArgsError(`unknown argument: ${name}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new TilesArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new TilesArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
    i += 1;
  }
  const baseUrl = values.get('--base-url');
  const out = values.get('--out');
  const requireFreshVersion = switches.has('--require-fresh-version');
  const adminUrl = values.get('--admin-url');
  if (switches.has('--new-version')) {
    for (const flag of [
      '--out',
      '--version',
      '--prewarm-log',
      '--require-fresh-version',
      '--added-layers',
    ]) {
      if (values.has(flag) || switches.has(flag)) {
        throw new TilesArgsError(`${flag} is not allowed with --new-version`);
      }
    }
    if (baseUrl === undefined) {
      throw new TilesArgsError('--base-url is required');
    }
    assertLocalBaseUrl(baseUrl);
    if (adminUrl !== undefined && adminUrl !== STANDIN_ADMIN_URL) {
      throw new TilesArgsError(`--admin-url must be ${STANDIN_ADMIN_URL}`);
    }
    return {
      baseUrl,
      out: null,
      version: null,
      prewarmLog: null,
      requireFreshVersion: false,
      newVersion: true,
      addedLayers: false,
      adminUrl: STANDIN_ADMIN_URL,
    };
  }
  if (adminUrl !== undefined) {
    throw new TilesArgsError('--admin-url is allowed only with --new-version');
  }
  if (baseUrl === undefined && out === undefined) {
    throw new TilesArgsError('--base-url and --out are required');
  }
  if (baseUrl === undefined) {
    throw new TilesArgsError('--base-url is required');
  }
  if (out === undefined) {
    throw new TilesArgsError('--out is required');
  }
  let protocol: string;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    throw new TilesArgsError('--base-url is not a URL');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new TilesArgsError('--base-url must be an http: or https: URL');
  }
  if (!out.endsWith('.json')) {
    throw new TilesArgsError('--out must end in .json');
  }
  const version = values.get('--version') ?? null;
  if (version !== null && !TILE_VERSION_PATTERN.test(version)) {
    throw new TilesArgsError('--version is not a tile version');
  }
  if (requireFreshVersion) {
    assertLocalBaseUrl(baseUrl);
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    out,
    version,
    prewarmLog: values.get('--prewarm-log') ?? null,
    requireFreshVersion,
    newVersion: false,
    addedLayers: switches.has('--added-layers'),
    adminUrl: STANDIN_ADMIN_URL,
  };
}

/** The zoom band of BUD-tile-uncached: T-district_display's band for zooms 3 to 12, `p` for 13 and 14. */
export function zoomBandOf(zoom: number): ZoomBand {
  if (!Number.isInteger(zoom) || zoom < 3 || zoom > 14) {
    throw new RangeError('A zoom band needs a zoom from 3 to 14.');
  }
  if (zoom <= 4) return 0;
  if (zoom <= 7) return 1;
  if (zoom <= 10) return 2;
  if (zoom <= 12) return 3;
  return 'p';
}

/** mulberry32: a small seeded generator of numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The offsets of the ring at Chebyshev distance r, clockwise from north: N, NE, E, SE, S, SW, W, NW for r = 1. */
export function ringOffsets(r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dx = 0; dx <= r; dx += 1) out.push([dx, -r]);
  for (let dy = -r + 1; dy <= r; dy += 1) out.push([r, dy]);
  for (let dx = r - 1; dx >= -r; dx -= 1) out.push([dx, r]);
  for (let dy = r - 1; dy >= -r; dy -= 1) out.push([-r, dy]);
  for (let dx = -r + 1; dx < 0; dx += 1) out.push([dx, -r]);
  return out;
}

const keyOf = (tile: TileXY): string => `${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`;

// The tiles holding the points in their order, then ring 1 around each of them in point order,
// then ring 2, and so on; tiles outside the world are left out.
function* pointCandidates(points: readonly LngLat[], zoom: number): Generator<TileXY> {
  const centres = points.map((point) => tileOf(point, zoom));
  yield* centres;
  const n = 2 ** zoom;
  for (let r = 1; r < n; r += 1) {
    for (const centre of centres) {
      for (const [dx, dy] of ringOffsets(r)) {
        const x = centre.x + dx;
        const y = centre.y + dy;
        if (x >= 0 && x < n && y >= 0 && y < n) {
          yield { z: zoom, x, y };
        }
      }
    }
  }
}

// The mask's pool at one zoom: tilesInBox of each area's max box, split at the antimeridian, once each.
function maskPool(areas: readonly MapArea[], zoom: number): TileXY[] {
  const pool = new Map<string, TileXY>();
  for (const area of areas) {
    for (const box of splitAtAntimeridian(REGIONS[area].max)) {
      for (const tile of tilesInBox(box, zoom)) {
        pool.set(keyOf(tile), tile);
      }
    }
  }
  return [...pool.values()];
}

/**
 * The group's tiles: for the mask, drawn without replacement with mulberry32(20270101) from
 * tilesInBox of the covered areas' max boxes (split at the antimeridian); for every other layer, the
 * tiles holding the measurement points in their listed order, then their neighbours ring by ring
 * (N, NE, E, SE, S, SW, W, NW), skipping any tile already taken for that layer. The zooms alternate,
 * the lower first.
 */
export function selectTiles(
  group: PerfGroup,
  points: readonly LngLat[],
  areas: readonly MapArea[],
): TileXY[] {
  if (group.zooms.length === 0) {
    throw new RangeError('A group needs a zoom.');
  }
  const tiles: TileXY[] = [];
  if (group.layer === 'mask') {
    const random = mulberry32(MASK_SEED);
    const pools = new Map(group.zooms.map((zoom) => [zoom, maskPool(areas, zoom)]));
    for (let i = 0; i < group.size; i += 1) {
      const pool = pools.get(group.zooms[i % group.zooms.length] ?? -1) ?? [];
      if (pool.length === 0) {
        throw new RangeError('The covered areas hold too few mask tiles.');
      }
      const [tile] = pool.splice(Math.floor(random() * pool.length), 1);
      if (tile !== undefined) tiles.push(tile);
    }
    return tiles;
  }
  if (points.length === 0) {
    throw new RangeError('A point layer needs a measurement point.');
  }
  const taken = new Set<string>();
  const sources = new Map(group.zooms.map((zoom) => [zoom, pointCandidates(points, zoom)]));
  for (let i = 0; i < group.size; i += 1) {
    const source = sources.get(group.zooms[i % group.zooms.length] ?? -1);
    let next = source?.next();
    while (next !== undefined && next.done !== true && taken.has(keyOf(next.value))) {
      next = source?.next();
    }
    if (next === undefined || next.done === true) {
      throw new RangeError('The world holds too few tiles at this zoom.');
    }
    taken.add(keyOf(next.value));
    tiles.push(next.value);
  }
  return tiles;
}

/** The `app` duration of a Server-Timing header: 'app;dur=42' gives 42; anything else throws. */
export function serverMsFrom(header: string | null): number {
  return serverTimingMs(header);
}

/** Nearest-rank p95: the value at rank ceil(0.95 n) of the sorted values; throws on an empty list. */
export function nearestRankP95(values: readonly number[]): number {
  return nearestRank(values);
}

const PerZoomSchema = z.record(z.string(), z.record(z.string(), z.number()));

const PrewarmLineSchema = z.object({
  event: z.literal('tiles.prewarm.done'),
  version: z.string(),
  reason: z.string().optional(),
  tiles: PerZoomSchema,
  p95Ms: PerZoomSchema,
  total: z.number(),
  durationMs: z.number().optional(),
});

/** The fields of a `tiles.prewarm.done` line (J-tiles.prewarm). */
export type PrewarmLine = {
  version: string;
  reason: string | null;
  tiles: Record<string, Record<string, number>>;
  p95Ms: Record<string, Record<string, number>>;
  total: number;
  durationMs: number | null;
};

/** The last tiles.prewarm.done object for the version among the lines (each line parsed from its first '{'); null when none. */
export function readPrewarmLine(lines: readonly string[], version: string): PrewarmLine | null {
  let found: PrewarmLine | null = null;
  for (const line of lines) {
    const start = line.indexOf('{');
    if (start < 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(line.slice(start));
    } catch {
      continue;
    }
    const parsed = PrewarmLineSchema.safeParse(value);
    if (!parsed.success || parsed.data.version !== version) continue;
    found = {
      version: parsed.data.version,
      reason: parsed.data.reason ?? null,
      tiles: parsed.data.tiles,
      p95Ms: parsed.data.p95Ms,
      total: parsed.data.total,
      durationMs: parsed.data.durationMs ?? null,
    };
  }
  return found;
}

export type TileSample = {
  z: number;
  x: number;
  y: number;
  status: number;
  serverMs: number;
  bytes: number;
};

export type GroupRecord = {
  layer: TileLayer;
  band: ZoomBand;
  zooms: number[];
  samples: TileSample[];
  p95Ms: number;
  pass: boolean;
};

export type PrewarmRow = {
  layer: TileLayer;
  band: ZoomBand;
  zooms: number[];
  p95UpperBoundMs: number;
  pass: boolean;
};

export type Environment = 'local' | 'staging';

export type TileRecord = {
  budget: 'BUD-tile-uncached';
  date: string;
  gitSha: string;
  environment: Environment;
  device: string;
  baseUrl: string;
  tileVersion: string;
  areas: MapArea[];
  method: string;
  target: { statistic: 'p95'; ms: number; rule: 'under' };
  http: { sampleSize: number; groups: GroupRecord[] };
  prewarm: {
    version: string;
    total: number;
    tiles: Record<string, Record<string, number>>;
    p95Ms: Record<string, Record<string, number>>;
    rows: PrewarmRow[];
  } | null;
  pass: boolean;
  notes: string[];
};

export type RecordInput = {
  date: string;
  gitSha: string;
  baseUrl: string;
  device: string;
  tileVersion: string;
  areas: readonly MapArea[];
  groups: readonly { group: PerfGroup; samples: readonly TileSample[] }[];
  prewarm: PrewarmLine | null;
  notes: readonly string[];
  /** TILE_METHOD when absent. */
  method?: string;
};

export const TILE_METHOD =
  "Zooms 9 to 14: server time from Server-Timing of 200 tiles never requested for this version, one at a time; zooms 3 to 8: J-tiles.prewarm's per-layer, per-zoom p95 build time";
export const ADDED_LAYERS_METHOD =
  "Names, special districts and precincts: server time from Server-Timing of 17 tiles a layer and zoom band never requested for this version, one at a time, special districts around Denver and precincts around Chicago; zooms 3 to 8: J-tiles.prewarm's per-layer, per-zoom p95 build time";

/** `local` for localhost, 127.0.0.1 or ::1, else `staging` (every deployed host). */
export function environmentFor(baseUrl: string): Environment {
  const host = new URL(baseUrl).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'
    ? 'local'
    : 'staging';
}

/** The measuring server's host: its processor, platform and architecture locally, never a host name (D-411). */
export function deviceFor(environment: Environment): string {
  if (environment === 'staging') {
    return 'railway api replica';
  }
  return `${cpus()[0]?.model ?? 'unknown processor'} (${platform()} ${arch()})`;
}

// The pre-warm's figure per layer and band: the largest per-zoom p95 in the band, which is never
// below the band's own p95; zoom 8 is its own row beside band 2's HTTP figure.
function prewarmRows(p95Ms: Readonly<Record<string, Record<string, number>>>): PrewarmRow[] {
  const rows: PrewarmRow[] = [];
  for (const layer of TILE_LAYERS) {
    const perZoom = p95Ms[layer];
    if (perZoom === undefined) continue;
    const byBand = new Map<ZoomBand, { zooms: number[]; max: number }>();
    const zooms = Object.keys(perZoom)
      .map(Number)
      .sort((a, b) => a - b);
    for (const zoom of zooms) {
      const value = perZoom[String(zoom)];
      if (value === undefined) continue;
      const band = zoomBandOf(zoom);
      const entry = byBand.get(band) ?? { zooms: [], max: Number.NEGATIVE_INFINITY };
      entry.zooms.push(zoom);
      entry.max = Math.max(entry.max, value);
      byBand.set(band, entry);
    }
    for (const [band, entry] of byBand) {
      rows.push({
        layer,
        band,
        zooms: entry.zooms,
        p95UpperBoundMs: entry.max,
        pass: entry.max < TILE_TARGET_MS,
      });
    }
  }
  return rows;
}

/** The record of one run (BUD-tile-uncached); `pass` holds when every figure is under 150 and no 503 occurred. */
export function buildRecord(input: RecordInput): TileRecord {
  const groups: GroupRecord[] = input.groups.map(({ group, samples }) => {
    const p95Ms = nearestRankP95(samples.map((sample) => sample.serverMs));
    return {
      layer: group.layer,
      band: group.band,
      zooms: [...group.zooms],
      samples: samples.map((sample) => ({ ...sample })),
      p95Ms,
      pass: p95Ms < TILE_TARGET_MS && samples.every((sample) => sample.status !== 503),
    };
  });
  const prewarm =
    input.prewarm === null
      ? null
      : {
          version: input.prewarm.version,
          total: input.prewarm.total,
          tiles: input.prewarm.tiles,
          p95Ms: input.prewarm.p95Ms,
          rows: prewarmRows(input.prewarm.p95Ms),
        };
  const pass =
    groups.every((group) => group.pass) && (prewarm?.rows ?? []).every((row) => row.pass);
  return {
    budget: 'BUD-tile-uncached',
    date: input.date,
    gitSha: input.gitSha,
    environment: environmentFor(input.baseUrl),
    device: input.device,
    baseUrl: input.baseUrl,
    tileVersion: input.tileVersion,
    areas: [...input.areas],
    method: input.method ?? TILE_METHOD,
    target: { statistic: 'p95', ms: TILE_TARGET_MS, rule: 'under' },
    http: { sampleSize: groups.reduce((n, group) => n + group.samples.length, 0), groups },
    prewarm,
    pass,
    notes: [...input.notes],
  };
}

/** One line per group and row (layer, band, n, p95) and the verdict. */
export function summaryLines(record: TileRecord): string[] {
  const lines = record.http.groups.map(
    (group) =>
      `http     ${group.layer} band ${String(group.band)} (z${group.zooms.join(',')}) n=${String(group.samples.length)} p95 ${String(group.p95Ms)} ms ${group.pass ? 'pass' : 'MISS'}`,
  );
  for (const row of record.prewarm?.rows ?? []) {
    const n = row.zooms.reduce(
      (sum, zoom) => sum + (record.prewarm?.tiles[row.layer]?.[String(zoom)] ?? 0),
      0,
    );
    lines.push(
      `prewarm  ${row.layer} band ${String(row.band)} (z${row.zooms.join(',')}) n=${String(n)} p95 ${String(row.p95UpperBoundMs)} ms ${row.pass ? 'pass' : 'MISS'}`,
    );
  }
  lines.push(
    `BUD-tile-uncached (p95 under ${String(TILE_TARGET_MS)} ms per layer and band): ${record.pass ? 'pass' : 'miss'}`,
  );
  return lines;
}

const STAND_IN_DATABASE = 'citizenrun_standin';

/** Throws unless the URL names the stand-in's database on this machine (localhost or 127.0.0.1). */
export function assertStandInDatabaseUrl(databaseUrl: string): void {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new TilesArgsError('--database-url is not a URL');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new TilesArgsError('--database-url must be a postgres: URL');
  }
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new TilesArgsError('--database-url must name localhost or 127.0.0.1');
  }
  if (decodeURIComponent(url.pathname.replace(/^\//, '')) !== STAND_IN_DATABASE) {
    throw new TilesArgsError(`--database-url must name the database ${STAND_IN_DATABASE}`);
  }
}

const GroupSchema = z.object({
  layer: z.enum(TILE_LAYERS),
  band: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal('p')]),
  zooms: z.array(z.number()),
  samples: z.array(
    z.object({
      z: z.number(),
      x: z.number(),
      y: z.number(),
      status: z.number(),
      serverMs: z.number(),
      bytes: z.number(),
    }),
  ),
  p95Ms: z.number(),
  pass: z.boolean(),
});

const TileRecordSchema = z.object({
  budget: z.literal('BUD-tile-uncached'),
  date: z.string(),
  gitSha: z.string(),
  environment: z.enum(['local', 'staging']),
  device: z.string(),
  baseUrl: z.string(),
  tileVersion: z.string(),
  areas: z.array(z.enum(COVERAGE_AREAS)),
  method: z.string(),
  target: z.object({ statistic: z.literal('p95'), ms: z.number(), rule: z.literal('under') }),
  http: z.object({ sampleSize: z.number(), groups: z.array(GroupSchema) }),
  prewarm: z
    .object({
      version: z.string(),
      total: z.number(),
      tiles: PerZoomSchema,
      p95Ms: PerZoomSchema,
      rows: z.array(
        z.object({
          layer: z.enum(TILE_LAYERS),
          band: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal('p')]),
          zooms: z.array(z.number()),
          p95UpperBoundMs: z.number(),
          pass: z.boolean(),
        }),
      ),
    })
    .nullable(),
  pass: z.boolean(),
  notes: z.array(z.string()),
});

/** A record written by this script; throws when the text is not one. */
export function parseTileRecord(text: string): TileRecord {
  return TileRecordSchema.parse(JSON.parse(text));
}

/** The path of a tile under the base URL (E-TILE-01, E-TILE-02, E-TILE-07). */
export function tilePath(version: string, layer: TileLayer, tile: TileXY): string {
  const layerPath = layer.startsWith('districts-')
    ? `districts/${layer.slice('districts-'.length)}`
    : layer;
  return `/tiles/${version}/${layerPath}/${String(tile.z)}/${String(tile.x)}/${String(tile.y)}.mvt`;
}

const TILE_KEY = /^tiles\/[^/]+\/[^/]+\/([0-9]{1,2})\/[0-9]+\/[0-9]+$/;

/** The zoom of a stored tile's key, `tiles/<version>/<layer>/<z>/<x>/<y>`; null for any other key. */
export function tileZoomOf(key: string): number | null {
  const zoom = TILE_KEY.exec(key)?.[1];
  return zoom === undefined ? null : Number(zoom);
}

export type TilesDeps = {
  fetch: typeof fetch;
  readText: (path: string) => Promise<string | null>;
  writeText: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  gitSha: () => string;
  device: (environment: Environment) => string;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  nowMs: () => number;
  /** The keys of the stand-in's media bucket under a prefix. */
  mediaKeys: (prefix: string) => AsyncIterable<string>;
  /** The app's version, for the admin server's client header. */
  appVersion: () => Promise<string>;
};

const EXIT_DONE = 0;
const EXIT_TOOL = 2;
const EXIT_STALE = 3;
const EXIT_NO_NEW_VERSION = 4;

/** The lowest zoom the run samples over HTTP. */
const LOWEST_HTTP_ZOOM = 9;

/** The run stopped; its message names a route pattern or a count, never a tile. */
class RunError extends Error {}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

async function getJson(
  deps: TilesDeps,
  baseUrl: string,
  path: string,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await deps.fetch(`${baseUrl}${path}`, {
      headers: { 'X-OS-Client': PERF_TILE_CLIENT },
      redirect: 'manual',
    });
  } catch {
    throw new RunError(`GET ${path} failed: no answer`);
  }
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function resolveVersion(deps: TilesDeps, args: TilesArgs): Promise<string> {
  if (args.version !== null && !args.requireFreshVersion) {
    return args.version;
  }
  const meta = await getJson(deps, args.baseUrl, '/v1/map/meta');
  const version = field(meta.body, 'tileVersion');
  if (meta.status !== 200 || typeof version !== 'string' || version === 'none') {
    throw new RunError('no current tile version from GET /v1/map/meta; pass --version');
  }
  if (!TILE_VERSION_PATTERN.test(version)) {
    throw new RunError('GET /v1/map/meta answered a tileVersion that is not a version');
  }
  if (args.version !== null && args.version !== version) {
    throw new RunError('--version is not the current tile version');
  }
  return version;
}

/** Whether the media bucket already holds a tile of the version at a zoom the run samples. */
async function hasSampledZoom(deps: TilesDeps, version: string): Promise<boolean> {
  try {
    for await (const key of deps.mediaKeys(`tiles/${version}/`)) {
      if ((tileZoomOf(key) ?? 0) >= LOWEST_HTTP_ZOOM) return true;
    }
  } catch {
    // The store's own error may name its endpoint or key.
    throw new RunError('the media bucket could not be listed');
  }
  return false;
}

async function isStale(deps: TilesDeps, out: string, version: string): Promise<boolean> {
  const text = await deps.readText(out);
  if (text === null) return false;
  try {
    const value: unknown = JSON.parse(text);
    const groups = field(field(value, 'http'), 'groups');
    return (
      field(value, 'tileVersion') === version &&
      Array.isArray(groups) &&
      groups.some((group) => {
        const samples = field(group, 'samples');
        return Array.isArray(samples) && samples.length > 0;
      })
    );
  } catch {
    return false;
  }
}

async function readAreas(deps: TilesDeps, baseUrl: string): Promise<MapArea[]> {
  const coverage = await getJson(deps, baseUrl, '/v1/coverage');
  const areas = z.array(z.enum(COVERAGE_AREAS)).safeParse(field(coverage.body, 'areas'));
  if (coverage.status !== 200 || !areas.success) {
    throw new RunError(`GET /v1/coverage answered ${String(coverage.status)} without areas`);
  }
  return areas.data;
}

async function requestTile(
  deps: TilesDeps,
  baseUrl: string,
  path: string,
  tile: TileXY,
): Promise<{ sample: TileSample; cacheControl: string | null }> {
  let response: Response;
  try {
    // Accept-Encoding is the only header a tile request carries (no session, no client name).
    response = await deps.fetch(`${baseUrl}${path}`, {
      headers: { 'Accept-Encoding': 'gzip' },
      redirect: 'manual',
    });
  } catch {
    throw new RunError('a tile request failed: no answer');
  }
  const bytes = (await response.arrayBuffer()).byteLength;
  let serverMs: number;
  try {
    serverMs = serverMsFrom(response.headers.get('Server-Timing'));
  } catch {
    throw new RunError('tile responses carry no Server-Timing');
  }
  if (response.status !== 200 && response.status !== 204 && response.status !== 503) {
    throw new RunError(`a tile request answered ${String(response.status)}`);
  }
  return {
    sample: { z: tile.z, x: tile.x, y: tile.y, status: response.status, serverMs, bytes },
    cacheControl: response.headers.get('Cache-Control'),
  };
}

// The account whose sign-in reaches the admin routes; the stand-in names it in ADMIN_EMAILS.
const ADMIN_EMAIL = 'admin@example.test';
const VERIFY_PATH = '/v1/auth/email/verify';
const MAILBOX_WAIT_MS = 15_000;
const MAILBOX_POLL_MS = 500;
const VERSION_POLL_MS = 30_000;
const VERSION_WAIT_MS = 3 * 60 * 60_000;

/** One web client of an origin: its headers on every request, and its cookies held in memory. */
function browserCall(deps: TilesDeps, origin: string, client: string): ApiCall {
  const cookies = new Map<string, string>();
  return async (method, path, body) => {
    const headers: Record<string, string> = { 'X-OS-Client': client, Origin: origin };
    if (cookies.size > 0) {
      headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    let text: string;
    try {
      response = await deps.fetch(`${origin}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
      });
      text = await response.text();
    } catch {
      throw new RunError(`${method} request to ${origin} failed: no answer`);
    }
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0] ?? '';
      const at = pair.indexOf('=');
      if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
    let parsed: unknown = null;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { status: response.status, body: parsed };
  };
}

/** The newest sign-in code the server's development mailbox holds for the admin (E-AUTH-11). */
async function mailboxCode(deps: TilesDeps, call: ApiCall): Promise<string> {
  const until = deps.nowMs() + MAILBOX_WAIT_MS;
  for (;;) {
    const answer = await call('POST', '/v1/dev/mailbox', { to: ADMIN_EMAIL });
    const code = field(answer.body, 'code');
    if (answer.status === 200 && typeof code === 'string') {
      return code;
    }
    if (answer.status !== 404 || deps.nowMs() >= until) {
      throw new PerfAccountError(`POST /v1/dev/mailbox answered ${String(answer.status)}`);
    }
    await deps.sleep(MAILBOX_POLL_MS);
  }
}

/**
 * The shared sign-in with a mailed code: the code exists only once the start request has answered,
 * so it is read from the mailbox at the first verify request and put into each one.
 */
async function signInAsAdmin(deps: TilesDeps, call: ApiCall, server: string): Promise<void> {
  let code: string | null = null;
  const withCode: ApiCall = async (method, path, body) => {
    if (path !== VERIFY_PATH) return call(method, path, body);
    code ??= await mailboxCode(deps, call);
    return call(method, path, { ...(body as Record<string, unknown>), code });
  };
  try {
    await signIn(withCode, ADMIN_EMAIL, '', 'web');
  } catch (error) {
    if (error instanceof PerfAccountError) {
      throw new RunError(`${server}: ${error.message}`);
    }
    throw error;
  }
}

function errorCodeOf(body: unknown): string {
  const code = field(field(body, 'error'), 'code');
  return typeof code === 'string' ? code : 'no_error_code';
}

/** The stand-in's current tile version, `none` before the first; null when it did not answer one. */
async function currentVersion(call: ApiCall): Promise<string | null> {
  const meta = await call('GET', '/v1/map/meta');
  const version = field(meta.body, 'tileVersion');
  return meta.status === 200 && typeof version === 'string' ? version : null;
}

/** Reloads the newest loaded full bundle (E-ADM-01, E-ADM-03) and waits for its tile version. */
async function makeNewVersion(deps: TilesDeps, args: TilesArgs): Promise<number> {
  const standIn = browserCall(deps, args.baseUrl, PERF_TILE_CLIENT);
  const admin = browserCall(deps, args.adminUrl, `web/${await deps.appVersion()}`);
  const before = await currentVersion(standIn);
  if (before === null) {
    throw new RunError('GET /v1/map/meta answered no tileVersion');
  }
  // The admin server signs in an existing account only, so the public sign-in makes it first.
  await signInAsAdmin(deps, standIn, 'the stand-in');
  await signInAsAdmin(deps, admin, 'the admin server');

  const bundles = await admin('GET', '/v1/admin/bundles?kind=full&status=loaded&limit=1');
  if (bundles.status !== 200) {
    throw new RunError(
      `GET /v1/admin/bundles answered ${String(bundles.status)} ${errorCodeOf(bundles.body)}`,
    );
  }
  const items = field(bundles.body, 'items');
  const bundleId = Array.isArray(items) ? field(items[0], 'id') : undefined;
  if (typeof bundleId !== 'string') {
    throw new RunError('the stand-in has no loaded full bundle');
  }
  const reload = await admin(
    'POST',
    `/v1/admin/bundles/${encodeURIComponent(bundleId)}/reload`,
    {},
  );
  if (reload.status !== 202) {
    throw new RunError(
      `POST /v1/admin/bundles/:id/reload answered ${String(reload.status)} ${errorCodeOf(reload.body)}`,
    );
  }
  deps.print(`old tile version ${before}`);

  const until = deps.nowMs() + VERSION_WAIT_MS;
  while (deps.nowMs() < until) {
    await deps.sleep(VERSION_POLL_MS);
    let version: string | null = null;
    try {
      version = await currentVersion(standIn);
    } catch (error) {
      // One poll without an answer is no verdict on a reload that takes an hour or more.
      if (!(error instanceof RunError)) throw error;
    }
    if (version !== null && version !== before && TILE_VERSION_PATTERN.test(version)) {
      deps.print(`new tile version ${version}`);
      return EXIT_DONE;
    }
  }
  deps.print('perf:tiles: no new tile version within 3 hours');
  return EXIT_NO_NEW_VERSION;
}

/** Runs the measurement or `--new-version`; 0 once the record is written (pass or miss) or the version is new, 2 when the tool cannot measure, 3 for a version already sampled, 4 when no new version came. */
export async function main(argv: readonly string[], deps: TilesDeps): Promise<number> {
  let args: TilesArgs;
  try {
    args = parseTilesArgs(argv);
  } catch (error) {
    if (error instanceof TilesArgsError) {
      deps.print(`perf:tiles: ${error.message}`);
      deps.print(
        'usage: tsx scripts/perf/tiles.ts --base-url <url> --out <file> [--version <v>] [--prewarm-log <file>] [--require-fresh-version] [--added-layers], or --base-url <url> --new-version [--admin-url <url>]',
      );
      return EXIT_TOOL;
    }
    throw error;
  }
  const { out } = args;
  try {
    if (args.newVersion || out === null) {
      return await makeNewVersion(deps, args);
    }
    const version = await resolveVersion(deps, args);
    if (await isStale(deps, out, version)) {
      deps.print('tiles for this version were already requested; make a new version first');
      return EXIT_STALE;
    }
    if (args.requireFreshVersion && (await hasSampledZoom(deps, version))) {
      deps.print('current tile version already has tiles at zoom 9 or above');
      return EXIT_STALE;
    }
    const areas = await readAreas(deps, args.baseUrl);
    const notes: string[] = [];

    const groups: { group: PerfGroup; samples: TileSample[] }[] = [];
    let first = true;
    for (const group of args.addedLayers ? ADDED_LAYER_GROUPS : TILE_PERF_GROUPS) {
      const samples: TileSample[] = [];
      for (const tile of selectTiles(group, group.around ?? TILE_PERF_POINTS, areas)) {
        const { sample, cacheControl } = await requestTile(
          deps,
          args.baseUrl,
          tilePath(version, group.layer, tile),
          tile,
        );
        // A 503 is a timed-out build, answered no-store: the version check waits for the first tile.
        if (first && sample.status !== 503) {
          if (!(cacheControl ?? '').includes('immutable')) {
            throw new RunError('version is not current');
          }
          first = false;
        }
        samples.push(sample);
      }
      const failed = samples.filter((sample) => sample.status === 503).length;
      if (failed > 0) {
        notes.push(
          `${group.layer} band ${String(group.band)}: ${String(failed)} of ${String(samples.length)} tiles answered 503`,
        );
      }
      const empty = samples.filter((sample) => sample.status === 204).length;
      if (args.addedLayers && empty > 0) {
        notes.push(
          `${group.layer} band ${String(group.band)}: ${String(empty)} of ${String(samples.length)} tiles are empty`,
        );
      }
      groups.push({ group, samples });
      deps.print(`perf:tiles: ${group.layer} band ${String(group.band)} measured`);
    }

    let prewarm: PrewarmLine | null = null;
    if (args.prewarmLog === null) {
      notes.push('prewarm is null: no --prewarm-log was given');
    } else {
      const text = await deps.readText(args.prewarmLog);
      if (text === null) {
        notes.push('prewarm is null: the --prewarm-log file could not be read');
      } else {
        prewarm = readPrewarmLine(text.split('\n'), version);
        if (prewarm === null) {
          notes.push(
            'prewarm is null: the pre-warm log holds no tiles.prewarm.done line for this version',
          );
        }
      }
    }

    const environment = environmentFor(args.baseUrl);
    const record = buildRecord({
      date: deps.now().toISOString(),
      gitSha: deps.gitSha(),
      baseUrl: args.baseUrl,
      device: deps.device(environment),
      tileVersion: version,
      areas,
      groups,
      prewarm,
      notes,
      ...(args.addedLayers ? { method: ADDED_LAYERS_METHOD } : {}),
    });
    await deps.writeText(out, `${JSON.stringify(record, null, 2)}\n`);
    for (const line of summaryLines(record)) {
      deps.print(line);
    }
    return EXIT_DONE;
  } catch (error) {
    if (error instanceof RunError || error instanceof RangeError) {
      deps.print(`perf:tiles: ${error.message}`);
      return EXIT_TOOL;
    }
    throw error;
  }
}

const STANDIN_MEDIA_BUCKET = 'standin-media';

/** The environment's value, else the compose store's public one. */
function mediaSetting(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

async function* listMediaKeys(prefix: string): AsyncGenerator<string> {
  const client = createS3Client({
    endpoint: mediaSetting('MEDIA_ENDPOINT', 'http://localhost:8333'),
    region: mediaSetting('MEDIA_REGION', 'us-east-1'),
    accessKeyId: mediaSetting('MEDIA_ACCESS_KEY_ID', 'osdev'),
    secretAccessKey: mediaSetting('MEDIA_SECRET_ACCESS_KEY', 'osdev-secret-key'),
    forcePathStyle: mediaSetting('S3_FORCE_PATH_STYLE', 'true') === 'true',
  });
  try {
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: STANDIN_MEDIA_BUCKET,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key !== undefined) yield object.Key;
      }
      token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
  } finally {
    client.destroy();
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const deps: TilesDeps = {
    fetch: globalThis.fetch,
    readText: async (path) => {
      try {
        return await readFile(path, 'utf8');
      } catch {
        return null;
      }
    },
    writeText: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    },
    print: (line) => {
      console.log(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: deviceFor,
    now: () => new Date(),
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    nowMs: () => performance.now(),
    mediaKeys: listMediaKeys,
    appVersion: async () =>
      z
        .object({ version: z.string() })
        .parse(
          JSON.parse(await readFile(join(repoRoot(), 'apps', 'mobile', 'package.json'), 'utf8')),
        ).version,
  };
  process.exitCode = await main(process.argv.slice(2), deps);
}
