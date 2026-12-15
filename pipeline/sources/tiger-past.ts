// The TIGER congressional and state legislative layers of the vintages the 2018 to 2024 elections
// used (PIPE-results-money; `tiger-cd-past` and `tiger-sld-past`), found by listing each
// layer directory of the year and downloaded through the fetcher into `datasets/<id>/<year>/`.
import type { Readable } from 'node:stream';
import mapshaper from 'mapshaper';
import { multiPolygonToWkb, toHex } from '../lib/wkb.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import {
  LayerArchiveError,
  LayerFieldError,
  readGeoJsonLayer,
  readLayer,
} from '../stages/base/geometry.ts';
import type { LayerFeature } from '../stages/base/geometry.ts';
import { datasetTempFile, directoryLinks, ensureDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['tiger-cd-past', 'tiger-sld-past'] as const;

export type PastLayer = 'cd' | 'sldu' | 'sldl';

export type PastFeature = {
  readonly geoid: string;
  readonly code: string;
  /** The feature's NAMELSAD (or its year-suffixed field), as the layer writes it. */
  readonly name: string;
  readonly wkbHex: string;
};

export type PastLayerResult =
  | { status: 'ok'; features: readonly PastFeature[]; file: string }
  | { status: 'missing' | 'needs_seed' | 'failed'; detail: string };

const TIGER_BASE = 'https://www2.census.gov/geo/tiger/';
const LAYER_DIR: Readonly<Record<PastLayer, string>> = { cd: 'CD', sldu: 'SLDU', sldl: 'SLDL' };
const FIPS = /^\d{2}$/;
const ZIP_TYPES = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;
/** A national CD file of a whole Congress is larger than the fetcher's default limit allows for some vintages. */
const PAST_MAX_BYTES = 2_000_000_000;

/** The Congress elected in November of an even year: (year - 1786) / 2 (116 for 2018, 119 for 2024). */
export function congressForElectionYear(year: number): number {
  return (year - 1786) / 2;
}

/** The dataset id of a past layer. */
export function pastDataset(layer: PastLayer): 'tiger-cd-past' | 'tiger-sld-past' {
  return layer === 'cd' ? 'tiger-cd-past' : 'tiger-sld-past';
}

/** The directory of a year's layer. */
export function pastLayerDir(year: number, layer: PastLayer): string {
  return `${TIGER_BASE}TIGER${String(year)}/${LAYER_DIR[layer]}/`;
}

/**
 * The file of a TIGER<year> directory listing for the layer. CD: among `tl_<year>_<state
 * fips>_cd<NNN>.zip` and `tl_<year>_us_cd<NNN>.zip`, the largest NNN not above
 * congressForElectionYear(year), the state file before the national file at equal NNN. SLDU,
 * SLDL: `tl_<year>_<state fips>_<layer>.zip`. Null when the listing has none.
 */
export function pickPastFile(
  listingHtml: string,
  year: number,
  layer: PastLayer,
  stateFips: string,
): string | null {
  if (!FIPS.test(stateFips) || !/^\d{4}$/.test(String(year))) {
    throw new TypeError('a past layer is picked by a four-digit year and a two-digit FIPS code');
  }
  const names = directoryLinks(listingHtml);
  if (layer !== 'cd') {
    const wanted = `tl_${String(year)}_${stateFips}_${layer}.zip`;
    return names.includes(wanted) ? wanted : null;
  }
  const limit = congressForElectionYear(year);
  const pattern = new RegExp(`^tl_${String(year)}_(\\d{2}|us)_cd(\\d{3})\\.zip$`);
  let best: { name: string; congress: number; state: boolean } | null = null;
  for (const name of names) {
    const match = pattern.exec(name);
    const scope = match?.[1];
    const congress = Number(match?.[2]);
    if (scope === undefined || (scope !== 'us' && scope !== stateFips) || congress > limit) {
      continue;
    }
    const state = scope === stateFips;
    if (
      best === null ||
      congress > best.congress ||
      (congress === best.congress && state && !best.state)
    ) {
      best = { name, congress, state };
    }
  }
  return best?.name ?? null;
}

/** The property that holds a feature's district code in the layer's file. */
function codeField(file: string, layer: PastLayer): string {
  if (layer === 'cd') {
    const congress = /_cd(\d{3})\.zip$/.exec(file)?.[1] ?? '';
    return `CD${congress}FP`;
  }
  return layer === 'sldu' ? 'SLDUST' : 'SLDLST';
}

/** The field names a layer may give its id, name and state code, in order of preference. */
const ID_FIELDS = ['GEOID', 'GEOID20', 'GEOID10'] as const;
const NAME_FIELDS = ['NAMELSAD', 'NAMELSAD20', 'NAMELSAD10'] as const;
const STATE_FIELDS = ['STATEFP', 'STATEFP20', 'STATEFP10'] as const;
const SHAPEFILE_PARTS = ['shp', 'shx', 'dbf', 'prj', 'cpg'] as const;
const REQUIRED_PARTS: ReadonlySet<string> = new Set(['shp', 'shx', 'dbf']);
const DBF_HEADER = 32;
const DBF_FIELD = 32;
const DBF_FIELD_END = 0x0d;

export type LayerFields = {
  readonly id: string;
  readonly name: string;
  readonly state: string | null;
};

/**
 * The id, name and state fields of a layer from its field list: GEOID, else GEOID20, else GEOID10;
 * NAMELSAD, else NAMELSAD20, else NAMELSAD10; STATEFP likewise (a TIGER vintage may suffix them
 * with the census year, as the 2022 cd118 files do). A list with no id or no name field throws
 * LayerFieldError, as reading such a layer would.
 */
export function layerFields(names: readonly string[], layer: string): LayerFields {
  const present = new Set(names.map((name) => name.toUpperCase()));
  const id = ID_FIELDS.find((name) => present.has(name));
  const name = NAME_FIELDS.find((field) => present.has(field));
  if (id === undefined) {
    throw new LayerFieldError(layer, ID_FIELDS[0]);
  }
  if (name === undefined) {
    throw new LayerFieldError(layer, NAME_FIELDS[0]);
  }
  return { id, name, state: STATE_FIELDS.find((field) => present.has(field)) ?? null };
}

/** The archive's shapefile parts by extension (one `.shp` and its siblings). */
async function shapefileParts(zipPath: string): Promise<ReadonlyMap<string, string>> {
  const names = (await listZip(zipPath)).map((entry) => entry.name);
  const shp = names.filter((name) => name.toLowerCase().endsWith('.shp'));
  const [only] = shp;
  if (only === undefined || shp.length !== 1) {
    throw new LayerArchiveError(`the archive holds ${String(shp.length)} .shp files, not one`);
  }
  const base = only.slice(0, -'.shp'.length).toLowerCase();
  const parts = new Map<string, string>();
  for (const part of SHAPEFILE_PARTS) {
    const name = names.find((entry) => entry.toLowerCase() === `${base}.${part}`);
    if (name !== undefined) {
      parts.set(part, name);
    } else if (REQUIRED_PARTS.has(part)) {
      throw new LayerArchiveError(`the archive has no .${part} file`);
    }
  }
  return parts;
}

async function readAll(body: Readable, limit: number | null): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (limit !== null && size >= limit) {
      body.destroy();
      break;
    }
  }
  return Buffer.concat(chunks);
}

/** The field names of a dBASE file, read from its header. */
export function dbfFieldNames(header: Uint8Array): readonly string[] {
  const bytes = Buffer.from(header);
  const length = bytes.length >= 10 ? bytes.readUInt16LE(8) : 0;
  const names: string[] = [];
  for (
    let at = DBF_HEADER;
    at + DBF_FIELD <= Math.min(length, bytes.length) && bytes[at] !== DBF_FIELD_END;
    at += DBF_FIELD
  ) {
    const raw = bytes.subarray(at, at + 11);
    const end = raw.indexOf(0);
    names.push(raw.subarray(0, end === -1 ? raw.length : end).toString('latin1'));
  }
  return names;
}

/**
 * The layer's features. A layer naming its fields GEOID and NAMELSAD is read by readLayer as every
 * other TIGER layer is; one whose fields carry a year suffix is converted to GeoJSON (filtered to
 * the state when the file is national) and read with its own field names.
 */
async function readPastLayer(
  zipPath: string,
  layer: PastLayer,
  stateFips: string | null,
): Promise<{ features: LayerFeature[] }> {
  const parts = await shapefileParts(zipPath);
  const dbf = parts.get('dbf') ?? '';
  const header = await readAll(await openZipEntry(zipPath, dbf), 65_536);
  const fields = layerFields(dbfFieldNames(header), layer);
  if (
    fields.id === 'GEOID' &&
    fields.name === 'NAMELSAD' &&
    (stateFips === null || fields.state === 'STATEFP')
  ) {
    return readLayer(zipPath, layer, { stateFips });
  }
  let filter = '';
  if (stateFips !== null) {
    if (!FIPS.test(stateFips)) {
      throw new TypeError('a state FIPS code is two digits');
    }
    if (fields.state === null) {
      throw new LayerFieldError(layer, STATE_FIELDS[0]);
    }
    filter = ` -filter "${fields.state}=='${stateFips}'"`;
  }
  const inputs: Record<string, Uint8Array> = {};
  for (const [part, name] of parts) {
    inputs[`in.${part}`] = await readAll(await openZipEntry(zipPath, name), null);
  }
  const output = await mapshaper.applyCommands(
    `-i in.shp encoding=utf8${filter} -o out.json format=geojson`,
    inputs,
  );
  const file = output['out.json'];
  if (file === undefined) {
    throw new Error('mapshaper wrote no out.json');
  }
  const json = JSON.parse(
    typeof file === 'string' ? file : Buffer.from(file).toString('utf8'),
  ) as object;
  return readGeoJsonLayer(json, { layer, fields: { id: fields.id, name: fields.name } });
}

/** The listing page of a year's layer, as text; throws the fetch result's reason. */
async function listing(ctx: RunContext, url: string): Promise<string> {
  const result = await ctx.fetcher.fetch({ url, class: 'dataset' });
  if (result.kind !== 'ok') {
    throw new PastLayerError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new PastLayerError('not_cached');
  }
  return Buffer.from(bytes).toString('latin1');
}

class PastLayerError extends Error {
  override readonly name = 'PastLayerError';
  readonly reason: string;

  constructor(reason: string) {
    super(`a past TIGER layer could not be read: ${reason}`);
    this.reason = reason;
  }
}

/**
 * The state's features of one past layer: GEOID, district code, name and the lookup shape as hex WKB,
 * unsimplified. A state with no file in the listing (Nebraska's SLDL; DC has no legislature) is
 * `missing`, which is not an error.
 */
export async function loadPastLayer(
  ctx: RunContext,
  year: number,
  layer: PastLayer,
  stateFips: string,
): Promise<PastLayerResult> {
  const dir = pastLayerDir(year, layer);
  let file: string | null;
  try {
    file = pickPastFile(await listing(ctx, dir), year, layer, stateFips);
  } catch (error) {
    if (error instanceof PastLayerError) {
      return { status: 'failed', detail: `listing:${error.reason}` };
    }
    throw error;
  }
  if (file === null) {
    return { status: 'missing', detail: 'no_file' };
  }
  const got = await ensureDatasetFile(ctx, {
    dataset: pastDataset(layer),
    edition: String(year),
    url: `${dir}${file}`,
    file,
    sourceUrl: dir,
    expectContentType: ZIP_TYPES,
    maxBytes: PAST_MAX_BYTES,
  });
  if (!('key' in got)) {
    return 'needsSeed' in got
      ? { status: 'needs_seed', detail: file }
      : { status: 'failed', detail: `${got.failed}:${file}` };
  }
  const national = file.includes('_us_');
  const temp = await datasetTempFile(ctx, got.key, '.zip');
  try {
    const { features } = await readPastLayer(temp.path, layer, national ? stateFips : null);
    const field = codeField(file, layer);
    return {
      status: 'ok',
      file,
      features: features.map((feature) => ({
        geoid: feature.geoid,
        code: String(feature.properties[field] ?? ''),
        name: feature.namelsad,
        wkbHex: toHex(multiPolygonToWkb(feature.coords)),
      })),
    };
  } finally {
    await temp.remove();
  }
}
