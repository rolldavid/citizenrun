import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import {
  districtBandForZoom,
  districtLayer,
  districtTileSql,
  labelTileSql,
  layerShowsZoom,
  maskBandForZoom,
  maskTileSql,
  officeTileSql,
  selectTileIssueIds,
  specialTileSql,
  tileObjectKey,
} from '@citizenrun/db';
import type { DistrictLevel, TileLayer } from '@citizenrun/db';
import { ApiError, MAP_LEGEND, maskStatesFor } from '@citizenrun/shared';
import type { MapLegend } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { getCoverage } from '../map/get-coverage.ts';
import { createSingleFlight, createTileLru } from './tile-cache.ts';
import { countTileBuild, readTileObject, writeTileObject } from './tile-store.ts';
import { resolveTileVersion } from './tile-version.ts';

// L-tile-serve (D-055, D-204, PB-26, PB-27, PB-49, PB-51): the version, the zoom gate, the
// LRU, the bucket, then one build per key under the statement timeout, counted once and stored
// after the answer. Nothing about the viewer enters it: the same bytes for everyone (INV-48).

export type TileRoute =
  | { layer: 'offices' | 'mask' | 'precincts' | 'labels' }
  | { layer: 'districts'; level: DistrictLevel | 'special' };
export type TileRequest = TileRoute & { version: string; z: number; x: number; y: number };
export type TileResult = { kind: 'tile' | 'empty'; gzipped: Uint8Array; cacheControl: string };

export const TILE_CACHE_CONTROL_CURRENT = 'public, max-age=31536000, s-maxage=31536000, immutable'; // D-204 rule 5, D-146
export const TILE_CACHE_CONTROL_RETIRED = 'public, max-age=300, s-maxage=300'; // PB-26
export const TILE_BUILD_TIMEOUT_MS = 2_000; // L-tile-serve step 5: the API role's statement timeout

/** What serve's step 6 passes to the builder; maskStates only for the mask. `version` is the version whose bytes are built: the current one. */
export type TileInputs = {
  version: string;
  issues: readonly string[];
  legend: MapLegend;
  maskStates: readonly string[] | null;
};

export type TileServerOptions = {
  /** Tests only. */
  timeoutMs?: number;
  /** Tests only: replaces the builder. */
  buildSql?: (req: TileRequest, inputs: TileInputs) => SQL;
};

export type TileServer = {
  serve(req: TileRequest): Promise<TileResult>;
  /** Resolves when every background write (bucket, counter) started so far has settled. */
  settled(): Promise<void>;
};

const gzip = promisify(gzipCallback);
const EMPTY = new Uint8Array(0);
// SQLSTATE query_canceled: the statement timeout fired.
const STATEMENT_TIMEOUT_SQLSTATE = '57014';
const MAX_CAUSE_DEPTH = 5;
const ERROR_CLASS_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

function layerOf(route: TileRoute): TileLayer {
  return route.layer === 'districts' ? districtLayer(route.level) : route.layer;
}

// The SQLSTATE of a database error, looked for through the causes the query builder wraps it in.
function sqlStateOf(error: unknown): string | null {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && typeof current === 'object' && current !== null;
    depth += 1
  ) {
    const code: unknown = (current as { code?: unknown }).code; // pg's DatabaseError carries the SQLSTATE as code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
    current = (current as { cause?: unknown }).cause; // the wrapped error, if any
  }
  return null;
}

// The class a failure is logged under; never its message.
function errorClassOf(error: unknown): string {
  try {
    const name: unknown = error instanceof Error ? error.name : null;
    return typeof name === 'string' && ERROR_CLASS_PATTERN.test(name) ? name : 'Error';
  } catch {
    return 'Error';
  }
}

/** The statement of one tile from the layer's builder (L-tile-districts, L-tile-offices, L-tile-mask). */
function defaultBuildSql(req: TileRequest, inputs: TileInputs): SQL {
  const { z, x, y } = req;
  if (req.layer === 'offices') {
    return officeTileSql({ z, x, y, issues: inputs.issues, legend: inputs.legend });
  }
  if (req.layer === 'labels') {
    return labelTileSql({ z, x, y });
  }
  if (req.layer === 'precincts') {
    return specialTileSql({ z, x, y, precinct: true, issues: inputs.issues });
  }
  if (req.layer === 'districts') {
    const { level } = req;
    if (level === 'special') {
      return specialTileSql({ z, x, y, precinct: false, issues: inputs.issues });
    }
    const band = districtBandForZoom(z, level);
    if (band === null) {
      throw new Error('A district tile was built outside its zoom range.');
    }
    return districtTileSql({
      z,
      x,
      y,
      level,
      band,
      issues: inputs.issues,
      legend: inputs.legend,
    });
  }
  const band = maskBandForZoom(z);
  if (band === null) {
    throw new Error('A mask tile was built outside its zoom range.');
  }
  return maskTileSql({ z, x, y, band, version: inputs.version, states: inputs.maskStates ?? [] });
}

/** The one tile server of an app instance; see L-tile-serve. */
export function createTileServer(deps: Deps, options: TileServerOptions = {}): TileServer {
  const lru = createTileLru();
  const flights = createSingleFlight();
  const pending = new Set<Promise<void>>();
  const buildSql = options.buildSql ?? defaultBuildSql;
  const timeoutMs = String(options.timeoutMs ?? TILE_BUILD_TIMEOUT_MS);
  // E-TILE-01 step 2: the issue ids are frozen, so they are read once for the server's life.
  let issues: readonly string[] | null = null;

  const track = (work: Promise<void>): void => {
    pending.add(work);
    void work.finally(() => {
      pending.delete(work);
    });
  };

  const inputsFor = async (req: TileRequest, version: string): Promise<TileInputs> => {
    issues ??= await selectTileIssueIds(deps.db);
    const maskStates = req.layer === 'mask' ? maskStatesFor((await getCoverage(deps)).areas) : null;
    return { version, issues, legend: MAP_LEGEND, maskStates };
  };

  // Step 5: one statement in a read-only transaction under the statement timeout, with JIT off (D-928).
  const build = async (
    req: TileRequest,
    layer: TileLayer,
    version: string,
  ): Promise<Uint8Array | null> => {
    const statement = buildSql(req, await inputsFor(req, version));
    try {
      return await deps.db.transaction(
        async (tx) => {
          await tx.execute(sql`select set_config('statement_timeout', ${timeoutMs}::text, true)`);
          await tx.execute(sql`select set_config('jit', 'off', true)`);
          const rows = await tx.execute<{ mvt: Uint8Array | null }>(statement, 'objects');
          return rows[0]?.mvt ?? null;
        },
        { accessMode: 'read only' },
      );
    } catch (error) {
      if (sqlStateOf(error) === STATEMENT_TIMEOUT_SQLSTATE) {
        deps.logger.warn('tile.build_timeout', { layer, z: req.z });
        throw new ApiError('unavailable');
      }
      throw error;
    }
  };

  // Steps 5a and 6, after the answer: count the build and, for the current version, store it.
  const afterBuild = (
    layer: TileLayer,
    objectKey: string,
    gzipped: Uint8Array,
    store: boolean,
  ): void => {
    track(
      countTileBuild(deps).catch((error: unknown) => {
        deps.logger.warn('tile.count_failed', { errorClass: errorClassOf(error) });
      }),
    );
    if (store) {
      track(
        writeTileObject(deps, objectKey, gzipped).catch((error: unknown) => {
          deps.logger.warn('tile.store_failed', { layer, errorClass: errorClassOf(error) });
        }),
      );
    }
  };

  return {
    async serve(req) {
      const resolved = await resolveTileVersion(deps, req.version);
      const cacheControl =
        resolved.status === 'current' ? TILE_CACHE_CONTROL_CURRENT : TILE_CACHE_CONTROL_RETIRED;
      const layer = layerOf(req);
      if (!layerShowsZoom(layer, req.z)) {
        return { kind: 'empty', gzipped: EMPTY, cacheControl };
      }
      // A retired version reads and fills the current version's entries (PB-26).
      const { z, x, y } = req;
      const cacheKey = `${resolved.current}/${layer}/${String(z)}/${String(x)}/${String(y)}`;
      let gzipped = lru.get(cacheKey);
      if (gzipped === undefined) {
        gzipped = await flights.run(cacheKey, async () => {
          const objectKey = tileObjectKey(resolved.current, layer, z, x, y);
          const stored = await readTileObject(deps, objectKey);
          if (stored !== null) {
            lru.set(cacheKey, stored);
            return stored;
          }
          const mvt = await build(req, layer, resolved.current);
          const bytes =
            mvt === null || mvt.byteLength === 0 ? EMPTY : new Uint8Array(await gzip(mvt));
          lru.set(cacheKey, bytes);
          // Only a current-version initiator writes the bucket (PB-26).
          afterBuild(layer, objectKey, bytes, resolved.status === 'current');
          return bytes;
        });
      }
      return { kind: gzipped.byteLength === 0 ? 'empty' : 'tile', gzipped, cacheControl };
    },
    async settled() {
      while (pending.size > 0) {
        await Promise.allSettled([...pending]);
      }
    },
  };
}

// One server per app instance, made on first use.
const servers = new WeakMap<Deps, TileServer>();

/** The one server of an app instance (a module-level WeakMap<Deps, TileServer>), created on first use. */
export function tileServerFor(deps: Deps): TileServer {
  let server = servers.get(deps);
  if (server === undefined) {
    server = createTileServer(deps);
    servers.set(deps, server);
  }
  return server;
}

/** Tests only: makes tileServerFor(deps) return this server. */
export function setTileServerForTest(deps: Deps, server: TileServer): void {
  servers.set(deps, server);
}
