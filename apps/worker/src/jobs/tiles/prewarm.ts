import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  PREWARM_ZOOMS,
  districtBandForZoom,
  districtTileSql,
  dropGoneSpecialShapes,
  labelTileSql,
  maskBandForZoom,
  maskTileSql,
  maskUnionFillSql,
  officeTileSql,
  refreshDistrictLabels,
  matchToday,
  refreshDistrictOfficeCounts,
  refreshPlaceLabels,
  refreshSpecialShapes,
  selectCoveredDistrictTiles,
  selectCoveredLabelTiles,
  selectCoveredOfficeTiles,
  selectCoveredSpecialTiles,
  selectCoveredStates,
  selectTileFilterKeys,
  selectTileIssueIds,
  specialTileSql,
  tileObjectKey,
  tileVersionFromId,
  tileVersionPrefix,
} from '@citizenrun/db';
import type { CensusPlace, DistrictLevel, TileLayer } from '@citizenrun/db';
import { MAP_LEGEND, coverageAreas, maskStatesFor, newId } from '@citizenrun/shared';
import type { MapArea, MapLegend } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { listKeys } from '../../lib/bucket-ops.ts';
import { MEDIA_DELETE_BATCH, deleteMediaObjects } from '../../lib/media-delete.ts';
import { OUTBOUND_TIMEOUT_MS } from '../../lib/outbound-fetch.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { createBuildStats } from './build-stats.ts';
import type { BuildStats } from './build-stats.ts';
import { censusPlaces } from './census-places.ts';
import { coveredMaskTiles, layersAtZoom } from './prewarm-plan.ts';

// J-tiles.prewarm (D-055, D-204 rules 6 to 8, D-480, D-548): builds every covered tile of the
// pre-warm zooms into a new `warming` version, switches `current` to it only once every object is
// in the bucket, then deletes the retired version's prefix. It reads civic tables only and never
// takes the civic lock. Builds run one at a time and are never counted in `tiles.build.day`.

/** The bucket objects' cache header (D-204 rule 6). */
export const TILE_OBJECT_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const TILE_CONTENT_TYPE = 'application/vnd.mapbox-vector-tile';

export type TilesPrewarmOptions = {
  zooms?: readonly number[];
  /** Replaces a tile's build statement (tests); by default the builder its tile route uses. */
  buildSql?: (layer: TileLayer, z: number, tile: { x: number; y: number }) => SQL;
  /** Replaces the places with no government of their own (tests). */
  places?: readonly CensusPlace[];
};

// Tiles between two heartbeats (J-tiles.prewarm step 2).
const TOUCH_EVERY_TILES = 100;
// Special districts' shapes stored per statement.
const SHAPES_PER_STATEMENT = 2000;

const gzip = promisify(gzipCallback);

/** What every tile of one run is built from, read once. */
type RunInputs = {
  version: string;
  issues: readonly string[];
  /** The moment the open seats of every tile of the run are judged at: when its version was made. */
  now: Date;
  legend: MapLegend;
  areas: readonly MapArea[];
  maskStates: readonly string[];
};

type TileAt = { x: number; y: number };

const DISTRICT_LEVEL_OF: Readonly<Partial<Record<TileLayer, DistrictLevel>>> = {
  'districts-federal': 'federal',
  'districts-state': 'state',
  'districts-county': 'county',
  'districts-local': 'local',
};

/** Retires a leftover `warming` row and inserts the new `warming` version on the newest loaded full bundle. */
async function startVersion(
  ctx: JobContext,
  madeAt: Date,
): Promise<{ id: string; version: string }> {
  return ctx.db.transaction(async (tx) => {
    // index: none, tile_versions holds a few rows (N14 deletes retired ones after 30 days)
    await tx.execute(
      sql`update tile_versions set status = 'retired', retired_at = now() where status = 'warming'`,
    );
    const [bundle] = await tx.execute<{ id: string }>(
      // index: data_bundles_loaded
      sql`select id from data_bundles where kind = 'full' and status = 'loaded'
          order by loaded_at desc limit 1`,
      'objects',
    );
    const id = newId();
    const version = tileVersionFromId(id);
    await tx.execute(
      sql`insert into tile_versions (id, version, status, bundle_id, created_at)
          values (${id}::uuid, ${version}, 'warming', ${bundle?.id ?? null}::uuid,
                  ${madeAt.toISOString()}::timestamptz)`,
    );
    return { id, version };
  });
}

/** The covered tiles of one layer at zoom z, in the order their source returns them (D-480). */
async function coveredTiles(
  ctx: JobContext,
  layer: TileLayer,
  z: number,
  inputs: RunInputs,
): Promise<TileAt[]> {
  if (layer === 'offices') {
    return selectCoveredOfficeTiles(ctx.db, { z });
  }
  if (layer === 'mask') {
    return coveredMaskTiles(inputs.areas, z);
  }
  if (layer === 'labels') {
    return selectCoveredLabelTiles(ctx.db, { z });
  }
  if (layer === 'districts-special' || layer === 'precincts') {
    return selectCoveredSpecialTiles(ctx.db, { z, precinct: layer === 'precincts' });
  }
  const level = DISTRICT_LEVEL_OF[layer];
  const band = districtBandForZoom(z, level);
  if (level === undefined || band === null) {
    throw new RangeError('A district layer needs a level and a band.');
  }
  return selectCoveredDistrictTiles(ctx.db, { z, level, band });
}

/** The statement that builds one tile with the builder its tile route uses. */
function tileStatement(layer: TileLayer, z: number, tile: TileAt, inputs: RunInputs): SQL {
  const { x, y } = tile;
  if (layer === 'offices') {
    return officeTileSql({
      z,
      x,
      y,
      issues: inputs.issues,
      now: inputs.now,
      legend: inputs.legend,
    });
  }
  if (layer === 'mask') {
    const band = maskBandForZoom(z);
    if (band === null) {
      throw new RangeError('The mask needs a band.');
    }
    return maskTileSql({ z, x, y, band, version: inputs.version, states: inputs.maskStates });
  }
  if (layer === 'labels') {
    return labelTileSql({ z, x, y });
  }
  if (layer === 'districts-special' || layer === 'precincts') {
    return specialTileSql({
      z,
      x,
      y,
      precinct: layer === 'precincts',
      issues: inputs.issues,
      now: inputs.now,
    });
  }
  const level = DISTRICT_LEVEL_OF[layer];
  const band = districtBandForZoom(z, level);
  if (level === undefined || band === null) {
    throw new RangeError('A district layer needs a level and a band.');
  }
  return districtTileSql({
    z,
    x,
    y,
    level,
    band,
    issues: inputs.issues,
    now: inputs.now,
    legend: inputs.legend,
  });
}

/** Stores one built tile: an empty tile as a zero-length object, any other gzipped once (D-204 rule 8). */
async function storeTile(
  ctx: JobContext,
  key: string,
  mvt: Uint8Array | null | undefined,
): Promise<void> {
  const empty = mvt === null || mvt === undefined || mvt.byteLength === 0;
  const body = empty ? new Uint8Array(0) : await gzip(mvt);
  // putObject of lib/bucket-ops.ts sets no Content-Encoding, so the call is made here as it makes it.
  await ctx.storage.media.client.send(
    new PutObjectCommand({
      Bucket: ctx.storage.media.bucket,
      Key: key,
      Body: body,
      ContentType: TILE_CONTENT_TYPE,
      CacheControl: TILE_OBJECT_CACHE_CONTROL,
      ...(empty ? {} : { ContentEncoding: 'gzip' }),
    }),
    { abortSignal: AbortSignal.any([ctx.signal, AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket)]) },
  );
}

/** Builds and stores every covered tile of the zooms; times only each build statement. */
async function walkTiles(
  ctx: JobContext,
  version: string,
  zooms: readonly number[],
  inputs: RunInputs,
  stats: BuildStats,
  buildSql: TilesPrewarmOptions['buildSql'],
): Promise<void> {
  let built = 0;
  for (const z of [...zooms].sort((a, b) => a - b)) {
    for (const layer of layersAtZoom(z)) {
      for (const tile of await coveredTiles(ctx, layer, z, inputs)) {
        if (ctx.signal.aborted) {
          throw new RetryableJobError('shutdown');
        }
        const statement = buildSql?.(layer, z, tile) ?? tileStatement(layer, z, tile, inputs);
        // One statement in a read-only transaction with JIT off, as L-tile-serve step 5 (D-928).
        const row = await ctx.db.transaction(
          async (tx) => {
            await tx.execute(sql`select set_config('jit', 'off', true)`);
            const t0 = performance.now();
            const [built] = await tx.execute<{ mvt: Uint8Array | null }>(statement, 'objects');
            stats.add(layer, z, performance.now() - t0);
            return built;
          },
          { accessMode: 'read only' },
        );
        await storeTile(ctx, tileObjectKey(version, layer, z, tile.x, tile.y), row?.mvt);
        built += 1;
        if (built % TOUCH_EVERY_TILES === 0) {
          await ctx.touch();
        }
      }
    }
  }
}

/** Brings the labels, the special shapes and the filter counts up to the data, then keeps the version's filter keys (D-1087). */
async function refreshDerived(
  ctx: JobContext,
  { version, now }: { version: string; now: Date },
  issues: readonly string[],
  states: readonly string[],
  places: readonly CensusPlace[],
): Promise<void> {
  await refreshDistrictLabels(ctx.db);
  await ctx.touch();
  await refreshPlaceLabels(ctx.db, places);
  await ctx.touch();
  await dropGoneSpecialShapes(ctx.db);
  while ((await refreshSpecialShapes(ctx.db, SHAPES_PER_STATEMENT)) > 0) {
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    await ctx.touch();
  }
  const today = matchToday(now);
  for (const state of states) {
    await refreshDistrictOfficeCounts(ctx.db, { state, issues, today });
    await ctx.touch();
  }
  const keys = await selectTileFilterKeys(ctx.db, { issues, now });
  // index: tile_versions_version_key
  await ctx.db.execute(
    sql`update tile_versions set filter_keys = ${JSON.stringify(keys)}::jsonb where version = ${version}`,
  );
}

/** Deletes a version's stored mask unions, with its prefix (D-929). */
async function deleteMaskUnions(ctx: JobContext, version: string): Promise<void> {
  // index: tile_mask_unions_pkey (version prefix)
  await ctx.db.execute(sql`delete from tile_mask_unions where version = ${version}::text`);
}

/** Retires the `current` row and makes the new version `current`; returns the retired versions. */
async function switchVersion(ctx: JobContext, id: string): Promise<string[]> {
  return ctx.db.transaction(async (tx) => {
    // The order matters: tile_versions_one_current allows one `current` row.
    // index: tile_versions_one_current; the second update by tile_versions_pkey
    const retired = await tx.execute<{ version: string }>(
      sql`update tile_versions set status = 'retired', retired_at = now()
          where status = 'current' returning version`,
      'objects',
    );
    const activated = await tx.execute<{ id: string }>(
      sql`update tile_versions set status = 'current', activated_at = now()
          where id = ${id}::uuid and status = 'warming' returning id`,
      'objects',
    );
    if (activated.length === 0) {
      throw new Error('tile version is no longer warming');
    }
    return retired.map((row) => row.version);
  });
}

/** A J-tiles.prewarm definition over `options.zooms` (default PREWARM_ZOOMS; tests pass fewer). */
// Step 4: the retired version's tiles go through the media trash (OPS-media-trash), one listed page
// of at most MEDIA_DELETE_BATCH keys at a time, so a nationwide prefix is never held in memory and
// the heartbeat holds.
async function retireTiles(ctx: JobContext, prefix: string): Promise<void> {
  const flush = async (keys: readonly string[]): Promise<void> => {
    await deleteMediaObjects(ctx.storage.media, keys, 'cleanup', {
      now: ctx.now(),
      log: ctx.log,
      signal: ctx.signal,
    });
    await ctx.touch();
  };
  let page: string[] = [];
  for await (const item of listKeys(ctx.storage.media, prefix, ctx.signal)) {
    page.push(item.key);
    if (page.length >= MEDIA_DELETE_BATCH) {
      await flush(page);
      page = [];
    }
  }
  if (page.length > 0) {
    await flush(page);
  }
}

export function createTilesPrewarmJob(
  options: TilesPrewarmOptions = {},
): JobDefinition<'tiles.prewarm'> {
  const zooms = options.zooms ?? PREWARM_ZOOMS;
  return {
    name: 'tiles.prewarm',
    queue: QUEUE_OPTIONS['tiles.prewarm'].queue,
    work: QUEUE_OPTIONS['tiles.prewarm'].work,
    async handle(payload, ctx) {
      const started = performance.now();
      const now = ctx.now();
      const { id, version } = await startVersion(ctx, now);
      const issues = await selectTileIssueIds(ctx.db);
      const states = await selectCoveredStates(ctx.db);
      await refreshDerived(ctx, { version, now }, issues, states, options.places ?? censusPlaces());
      const areas = coverageAreas(states);
      const inputs: RunInputs = {
        version,
        issues,
        now,
        legend: MAP_LEGEND,
        areas,
        maskStates: maskStatesFor(areas),
      };
      // The covered states' union per mask band, stored before any mask tile is built (D-929).
      await ctx.db.execute(maskUnionFillSql({ version, states: inputs.maskStates }));
      await ctx.touch();
      const stats = createBuildStats();
      await walkTiles(ctx, version, zooms, inputs, stats, options.buildSql);
      const retired = await switchVersion(ctx, id);
      for (const old of retired) {
        await retireTiles(ctx, tileVersionPrefix(old));
        await deleteMaskUnions(ctx, old);
      }
      // The offices of a place follow the same data; a null id is a run already queued.
      await ctx.enqueue('places.overlaps', {});
      ctx.log.info('tiles.prewarm.done', {
        version,
        reason: payload.reason,
        tiles: stats.counts(),
        p95Ms: stats.p95Ms(),
        total: stats.total(),
        durationMs: Math.round(performance.now() - started),
      });
    },
  };
}

export const tilesPrewarmJob: JobDefinition<'tiles.prewarm'> = createTilesPrewarmJob();
