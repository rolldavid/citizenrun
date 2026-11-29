// The inputs of stage 11 besides the vote sources (PIPE-lean): the state's 2020 blocks with their
// shapes, internal points and P1 and P3, and the current districts with their lookup geometry,
// read from the newest published full and geometry bundles.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import mapshaper from 'mapshaper';
import type { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { stateByCode } from '../lib/states.ts';
import { DatasetFileMissingError, datasetTempFile, readDatasetRows } from '../sources/dataset.ts';
import {
  BlockTableRowSchema,
  PL_DATASET,
  PL_EDITION,
  buildBlockTable,
} from '../sources/pl94171.ts';
import type { BlockTableRow } from '../sources/pl94171.ts';
import { TIGER_EDITION, TIGER_LAYERS, ensureLayerFile } from '../sources/tiger.ts';
import { geoJsonFeatures, geometryWkbHex, outputJson, shapefileInputs } from '../sources/vest.ts';

export type BlockInput = {
  readonly geoid: string;
  readonly p1: number;
  readonly p3: number;
  readonly lng: number;
  readonly lat: number;
  readonly wkbHex: string;
};

/** The current districts the stage reads: the newest full and geometry bundles named by the pointers (PIPE-bucket-layout). */
export type LeanDistrict = {
  readonly key: string;
  readonly quality: 'exact' | 'parent_fallback' | 'county_approx';
  readonly lookupWkbHex: string | null;
  readonly via: readonly string[];
};

/** A block file the stage needs that TIGER does not list, or that is not a shapefile. */
export class LeanInputError extends Error {
  override readonly name = 'LeanInputError';
}

/** The editions loadBlocks reads: the base load's TIGER and P.L. 94-171 editions. */
export const LEAN_TIGER_EDITION = TIGER_EDITION;
export const LEAN_PL_EDITION = PL_EDITION;

const TABBLOCK20 = TIGER_LAYERS.find((layer) => layer.token === 'tabblock20');
const GEOID20 = /^\d{15}$/;
/**
 * The block layer is split by county, so no single output file (a GeoJSON text) grows past what
 * one string can hold in the largest states.
 */
const BLOCK_COMMANDS =
  '-i in.shp encoding=utf8 -filter-fields GEOID20,INTPTLAT20,INTPTLON20,COUNTYFP20 -split COUNTYFP20 -o out.json format=geojson precision=0.0000001';

function coordinate(value: unknown, min: number, max: number): number | null {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN;
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

/** The block shapes of a mapshaper GeoJSON output, keyed by GEOID20; a feature without a usable one is left out. */
export function blockShapes(
  json: unknown,
  into: Map<string, { lng: number; lat: number; wkbHex: string }>,
): void {
  for (const feature of geoJsonFeatures(json)) {
    const geoid = feature.properties['GEOID20'];
    const lat = coordinate(feature.properties['INTPTLAT20'], -90, 90);
    const lng = coordinate(feature.properties['INTPTLON20'], -180, 180);
    if (typeof geoid !== 'string' || !GEOID20.test(geoid) || lat === null || lng === null) {
      continue;
    }
    const wkbHex = geometryWkbHex(feature.geometry);
    if (wkbHex !== '') {
      into.set(geoid, { lng, lat, wkbHex });
    }
  }
}

/**
 * Joins the P.L. 94-171 counts to the block shapes by GEOID20, sorted by GEOID; a block missing
 * from either side, or without a shape, is dropped and counted.
 */
export function joinBlocks(
  counts: Iterable<Pick<BlockTableRow, 'geoid' | 'p1' | 'p3'>>,
  shapes: ReadonlyMap<string, { lng: number; lat: number; wkbHex: string }>,
): { blocks: BlockInput[]; unjoined: number } {
  const blocks: BlockInput[] = [];
  const seen = new Set<string>();
  let unjoined = 0;
  for (const row of counts) {
    const shape = shapes.get(row.geoid);
    if (shape === undefined) {
      unjoined += 1;
      continue;
    }
    seen.add(row.geoid);
    blocks.push({ geoid: row.geoid, p1: row.p1, p3: row.p3, ...shape });
  }
  for (const geoid of shapes.keys()) {
    if (!seen.has(geoid)) {
      unjoined += 1;
    }
  }
  blocks.sort((a, b) => (a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0));
  return { blocks, unjoined };
}

async function plCounts(ctx: RunContext, state: string): Promise<BlockTableRow[]> {
  const where = { dataset: PL_DATASET, edition: PL_EDITION, file: `blocks-${state}.ndjson.gz` };
  const read = async (): Promise<BlockTableRow[]> => {
    const rows: BlockTableRow[] = [];
    for await (const row of readDatasetRows(ctx, where, BlockTableRowSchema)) {
      rows.push(row);
    }
    return rows;
  };
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof DatasetFileMissingError)) {
      throw error;
    }
  }
  await buildBlockTable(ctx, state);
  return read();
}

/** The state's 2020 blocks: GEOID20, INTPTLON20, INTPTLAT20 and the polygon from the TABBLOCK20 file of the base load's tiger edition; P1 and P3 from the base load's pl94171 reader. */
export async function loadBlocks(
  ctx: RunContext,
  state: string,
): Promise<{
  blocks: readonly BlockInput[];
  tigerEdition: string;
  plEdition: string;
  unjoined: number;
}> {
  if (TABBLOCK20 === undefined) {
    throw new LeanInputError('the TABBLOCK20 layer is not listed');
  }
  const key = await ensureLayerFile(ctx, TABBLOCK20, stateByCode(state).fips);
  if (key === null) {
    throw new LeanInputError(`TIGER lists no block file for ${state}`);
  }
  const shapes = new Map<string, { lng: number; lat: number; wkbHex: string }>();
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const parts = await shapefileInputs(temp.path);
    if ('missing' in parts) {
      throw new LeanInputError(`the block file has no .${parts.missing} member`);
    }
    const output = await mapshaper.applyCommands(BLOCK_COMMANDS, parts.inputs);
    for (const name of Object.keys(output).sort()) {
      const file = output[name];
      if (file !== undefined) {
        blockShapes(outputJson(file), shapes);
      }
      Reflect.deleteProperty(output, name);
    }
  } finally {
    await temp.remove();
  }
  const { blocks, unjoined } = joinBlocks(await plCounts(ctx, state), shapes);
  return { blocks, tigerEdition: LEAN_TIGER_EDITION, plEdition: LEAN_PL_EDITION, unjoined };
}

// --- the published districts ---

type National = {
  readonly geometry: BundleManifest;
  readonly districts: readonly z.infer<typeof BDistrictSchema>[];
  readonly jurisdictionState: ReadonlyMap<string, string>;
  readonly vias: ReadonlyMap<string, readonly string[]>;
};

type Missing = { missing: 'pointer' | 'manifest' };

/** A manifest path resolved against its bundle folder; null when it leaves `bundles/`. */
function bundleKey(version: string, path: string): string | null {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  return key.startsWith('bundles/') && !key.split('/').includes('..') ? key : null;
}

/** The rows of one manifest file, checked against its SHA-256; null when it is absent or differs. */
async function manifestRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  entry: BundleManifest['files'][number] | undefined,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  if (entry === undefined) {
    return null;
  }
  const key = bundleKey(manifest.version, entry.path);
  const bytes = key === null ? null : await ctx.bucket.getBytes(key);
  if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    ctx.log.warn('lean.bundle_file_invalid', { version: manifest.version, file: entry.name });
    return null;
  }
  const rows: T[] = [];
  for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
    rows.push(row);
  }
  return rows;
}

async function manifestOf(
  ctx: RunContext,
  kind: 'full' | 'geometry',
): Promise<BundleManifest | Missing> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer(kind), BundlePointerSchema);
  if (pointer === null) {
    return { missing: 'pointer' };
  }
  try {
    const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
    return manifest ?? { missing: 'manifest' };
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return { missing: 'manifest' };
    }
    throw error;
  }
}

const nationals = new WeakMap<RunContext, Promise<National | Missing>>();

/** The national full files and the geometry manifest, read once per run. */
function national(ctx: RunContext): Promise<National | Missing> {
  const known = nationals.get(ctx);
  if (known !== undefined) {
    return known;
  }
  const found = (async (): Promise<National | Missing> => {
    const full = await manifestOf(ctx, 'full');
    if ('missing' in full) {
      return full;
    }
    const geometry = await manifestOf(ctx, 'geometry');
    if ('missing' in geometry) {
      return geometry;
    }
    const file = (name: string) =>
      full.files.find((entry) => entry.name === name && entry.state === null);
    const jurisdictions = await manifestRows(ctx, full, file('jurisdictions'), BJurisdictionSchema);
    const districts = await manifestRows(ctx, full, file('districts'), BDistrictSchema);
    const fallbacks = await manifestRows(
      ctx,
      full,
      file('district_fallbacks'),
      BDistrictFallbackSchema,
    );
    if (jurisdictions === null || districts === null || fallbacks === null) {
      return { missing: 'manifest' };
    }
    const vias = new Map<string, string[]>();
    for (const row of fallbacks) {
      const list = vias.get(row.district_key) ?? [];
      list.push(row.via_district_key);
      vias.set(row.district_key, list);
    }
    return {
      geometry,
      districts,
      jurisdictionState: new Map(jurisdictions.map((row) => [row.source_key, row.state] as const)),
      vias,
    };
  })();
  found.catch(() => {
    nationals.delete(ctx);
  });
  nationals.set(ctx, found);
  return found;
}

/**
 * The state's districts: those whose `jurisdiction_key` names a jurisdiction of the state, sorted
 * by key, each with its quality, its lookup geometry (exact districts) from the geometry bundle's
 * file of the state, and its fallback vias. No pointer or manifest, or a file the manifests list
 * that is absent or differs from its SHA-256, is `missing`.
 */
export async function loadLeanDistricts(
  ctx: RunContext,
  state: string,
): Promise<{ districts: readonly LeanDistrict[]; geometryVersion: string } | Missing> {
  const found = await national(ctx);
  if ('missing' in found) {
    return found;
  }
  const geometryRows = await manifestRows(
    ctx,
    found.geometry,
    found.geometry.files.find((entry) => entry.name === 'geometry' && entry.state === state),
    BGeometrySchema,
  );
  if (geometryRows === null) {
    return { missing: 'manifest' };
  }
  const lookup = new Map(geometryRows.map((row) => [row.source_key, row.lookup_wkb] as const));
  const districts: LeanDistrict[] = found.districts
    .filter((row) => found.jurisdictionState.get(row.jurisdiction_key) === state)
    .map((row) => ({
      key: row.source_key,
      quality: row.geometry_quality,
      lookupWkbHex: row.geometry_quality === 'exact' ? (lookup.get(row.source_key) ?? null) : null,
      via: [...(found.vias.get(row.source_key) ?? [])].sort(),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { districts, geometryVersion: found.geometry.version };
}
