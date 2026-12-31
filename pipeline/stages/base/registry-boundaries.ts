// Special-district boundaries from state registries (PIPE-registry-boundaries, D-321): each layer a
// data/registries.yaml row names in its `boundary` block is downloaded through the fetcher, kept by
// type, matched to the state's special-district units of the listing by name key and county, and
// a matched unit's own district becomes exact through the geometry steps 2 to 8. A layer is used
// only by these rules (D-310: the listing is the unit list, so no district is created).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { BGeometrySchema } from '@citizenrun/shared';
import type { BDistrict } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import mapshaper from 'mapshaper';
import { z } from 'zod';
import type { RegistryBoundary, RegistryEntry } from '../../lib/data-files.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  assertScratchDbName,
  createScratchDb,
  dropScratchDb,
  scratchServerUrl,
} from '../../lib/scratch-db.ts';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { listZip, openZipEntry } from '../../lib/zip.ts';
import { datasetTempFile, ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import type { BlockSum } from './block-sums.ts';
import { exactDistrictRow } from './districts.ts';
import type { ApproxDistrict } from './districts.ts';
import {
  INPUT_PRECISION,
  OUTPUT_PRECISION,
  displayLayer,
  featuresFromGeoJson,
  labelPoint,
  readGeoJsonLayer,
  shiftForAlaska,
} from './geometry.ts';
import type { GeometryRow, LayerFeature, MultiPolygonCoords } from './geometry.ts';
import { outlineFor } from './outline.ts';
import type { DistrictPopulation } from './population.ts';
import { GEOJSON } from './wards.ts';
import { multiPolygonFromWkbHex } from './zip-centroids.ts';

export const REGISTRY_DATASET = 'registry-layers';
export const REGISTRY_REPORTS_PREFIX = 'reports/registries/';
/** A page of an ArcGIS layer, or a whole GeoJSON layer, larger than this is refused. */
const PAGE_MAX_BYTES = 100_000_000;
/** A shapefile archive larger than this is refused. */
const ARCHIVE_MAX_BYTES = 500_000_000;
/** More pages than this is a layer the query does not end. */
const MAX_PAGES = 1_000;
const ZIP = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;
const ARCGIS_LAYER = /\/(FeatureServer|MapServer)\/\d+\/?$/;
/** The properties a feature keeps after reading: its run id, name, layer id and type. */
const RID = '__rid';
const NAME = '__name';
const FID = '__fid';
const STDERR_CHARS = 300;

// ---------------------------------------------------------------------------------------------
// Name keys

/** The district words a name key drops, longest first so a phrase goes before its last word. */
const DISTRICT_PHRASES: readonly string[] = [
  'municipal utility district',
  'fire protection district',
  'metropolitan district',
  'special district',
  'water district',
  'district',
  'number',
  'the',
];
const ROMAN: readonly string[] = [
  'i',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'vii',
  'viii',
  'ix',
  'x',
  'xi',
  'xii',
  'xiii',
  'xiv',
  'xv',
  'xvi',
  'xvii',
  'xviii',
  'xix',
  'xx',
];
const ROMAN_VALUE: ReadonlyMap<string, string> = new Map(
  ROMAN.map((numeral, i) => [numeral, String(i + 1)]),
);
const PHRASE_PATTERNS: readonly RegExp[] = DISTRICT_PHRASES.map(
  (phrase) => new RegExp(`\\b${phrase.replaceAll(' ', ' +')}\\b`, 'g'),
);

/**
 * A district's name key (PIPE-registry-boundaries): lower case, `&` to `and`, the district words
 * and `no.`, `number` and `the` removed, every character outside a-z, 0-9 and space removed, spaces
 * collapsed, and the Roman numerals I to XX written as digits. Two names match only when their keys
 * are equal: there is no fuzzy match.
 *
 * When `expandAbbreviations` is true (e.g., Colorado DOLA `dlall.zip`), expands `Metro.`, `Dist.`,
 * `Vly.`, `Cen.`, and `Sw` and strips `#` and `No` before removing district words.
 */
export function districtNameKey(
  name: string,
  options?: { readonly expandAbbreviations?: boolean },
): string {
  let key = name.toLowerCase().replace(/\s+/g, ' ').replaceAll('&', ' and ');
  if (options?.expandAbbreviations === true) {
    key = key
      .replace(/\bmetro\.?(?=\s|$)/gu, 'metropolitan')
      .replace(/\bdist\.?(?=\s|$)/gu, 'district')
      .replace(/\bvly\.?(?=\s|$)/gu, 'valley')
      .replace(/\bcen\.?(?=\s|$)/gu, 'central')
      .replace(/\bsw\.?(?=\s|$)/gu, 'southwest')
      .replace(/#/gu, ' ')
      .replace(/\bno\.?(?=\s|\d|$)/gu, ' ');
  } else {
    key = key.replace(/\bno\./g, ' ');
  }
  for (const pattern of PHRASE_PATTERNS) {
    key = key.replace(pattern, ' ');
  }
  return key
    .replace(/[^a-z0-9 ]/g, '')
    .split(' ')
    .filter((word) => word !== '')
    .map((word) => ROMAN_VALUE.get(word) ?? word)
    .join(' ');
}

/** True when the feature's type value is one of `wanted`: equal as text, or equal as numbers. */
export function typeMatches(
  value: string | number | null | undefined,
  wanted: readonly string[],
): boolean {
  if (value === null || value === undefined) return false;
  const text = String(value).trim();
  if (text === '') return false;
  const number = Number(text);
  return wanted.some((item) => {
    if (item === text) return true;
    const other = item.trim();
    return other !== '' && Number.isFinite(number) && Number(other) === number;
  });
}

// ---------------------------------------------------------------------------------------------
// Matching

/** A special-district unit of the listing, with the county district it stands in through. */
export type RegistryUnit = {
  readonly pid6: string;
  readonly name: string;
  /** The unit's county GEOID (FIPS_STATE + FIPS_COUNTY). */
  readonly countyGeoid: string;
  /** The unit's district key, kept when the district becomes exact. */
  readonly districtKey: string;
  readonly jurisdictionKey: string;
};

/** One feature of a registry layer, by the id this run gives it. */
export type RegistryFeature = {
  readonly rid: string;
  readonly name: string;
  /** Optional previous district name (e.g., Colorado DOLA `prev_name`) for renamed districts. */
  readonly prevName?: string | null;
  /** The layer's own id of the feature, when it has one. */
  readonly featureId: string | null;
  /** Optional unit-key prefix (e.g., `co_dola:`) so `featureId` can match `unit.jurisdictionKey` directly. */
  readonly unitIdPrefix?: string | null;
  /** The registry row's name. */
  readonly layer: string;
};

export type RegistryProblemDetail =
  | 'no_name'
  | 'invalid_geometry'
  | 'no_unit'
  | 'other_county'
  | 'several_units'
  | 'several_features';

export type RegistryProblem = {
  readonly feature: RegistryFeature;
  readonly reason: 'registry_unmatched' | 'registry_ambiguous';
  readonly detail: RegistryProblemDetail;
};

/**
 * Matches features to units in deterministic priority order:
 * 1. Direct unit ID (`unitIdPrefix + featureId` matching `unit.jurisdictionKey`, e.g. CO `lgid`).
 * 2. Normalized primary name (`districtNameKey(feature.name)`) + county polygon intersection.
 * 3. Normalized previous name (`districtNameKey(feature.prevName)`, e.g. CO `prev_name`) + county intersection.
 *
 * A feature with exactly one matching unit, where that unit has exactly one claiming feature,
 * is matched. Features with no unit are unmatched; features with several units, and every feature
 * of a unit that several features claim, are ambiguous.
 */
export function matchRegistryFeatures<F extends RegistryFeature>(
  features: readonly F[],
  units: readonly RegistryUnit[],
  countyOf: (unit: RegistryUnit, feature: F) => boolean,
): {
  matched: Map<string, F>;
  unmatched: number;
  ambiguous: number;
  problems: RegistryProblem[];
} {
  const unitsByKey = new Map<string, RegistryUnit[]>();
  const unitsByExpandedKey = new Map<string, RegistryUnit[]>();
  const unitsByJurisdiction = new Map<string, RegistryUnit>();
  for (const unit of units) {
    unitsByJurisdiction.set(unit.jurisdictionKey.toLowerCase(), unit);
    const key = districtNameKey(unit.name);
    if (key !== '') {
      const list = unitsByKey.get(key) ?? [];
      list.push(unit);
      unitsByKey.set(key, list);
    }
    const expandedKey = districtNameKey(unit.name, { expandAbbreviations: true });
    if (expandedKey !== '') {
      const list = unitsByExpandedKey.get(expandedKey) ?? [];
      list.push(unit);
      unitsByExpandedKey.set(expandedKey, list);
    }
  }
  const problems: RegistryProblem[] = [];
  const claims = new Map<string, F[]>();

  const claimByName = (
    feature: F,
    candidateName: string,
    expand: boolean,
  ): 'matched' | 'other_county' | 'several' | 'none' => {
    const key = districtNameKey(candidateName, { expandAbbreviations: expand });
    const table = expand ? unitsByExpandedKey : unitsByKey;
    const named = key === '' ? [] : (table.get(key) ?? []);
    if (named.length === 0) return 'none';
    const placed = named.filter((unit) => countyOf(unit, feature));
    const [only] = placed;
    if (only === undefined) return 'other_county';
    if (placed.length > 1) return 'several';
    const list = claims.get(only.pid6) ?? [];
    list.push(feature);
    claims.set(only.pid6, list);
    return 'matched';
  };

  for (const feature of features) {
    const useExpanded = feature.unitIdPrefix !== undefined || feature.prevName !== undefined;
    // 1. Direct registry ID match (e.g., Colorado DOLA `co_dola:<lgid>`).
    if (feature.unitIdPrefix && feature.featureId) {
      const directUnit = unitsByJurisdiction.get(
        `${feature.unitIdPrefix}${feature.featureId}`.toLowerCase(),
      );
      if (directUnit !== undefined) {
        const list = claims.get(directUnit.pid6) ?? [];
        list.push(feature);
        claims.set(directUnit.pid6, list);
        continue;
      }
    }

    // 2. Primary name (`lgname` / `name_field`).
    const primary = claimByName(feature, feature.name, useExpanded);
    if (primary === 'matched') continue;
    if (primary === 'several') {
      problems.push({ feature, reason: 'registry_ambiguous', detail: 'several_units' });
      continue;
    }

    // 3. Previous name (`prev_name`, e.g. renamed Colorado districts like Rendezvous 4 -> Trailside 4).
    if (feature.prevName) {
      const fallback = claimByName(feature, feature.prevName, true);
      if (fallback === 'matched') continue;
      if (fallback === 'several') {
        problems.push({ feature, reason: 'registry_ambiguous', detail: 'several_units' });
        continue;
      }
      if (fallback === 'other_county') {
        problems.push({ feature, reason: 'registry_unmatched', detail: 'other_county' });
        continue;
      }
    }

    problems.push({
      feature,
      reason: 'registry_unmatched',
      detail: primary === 'other_county' ? 'other_county' : 'no_unit',
    });
  }
  const matched = new Map<string, F>();
  for (const pid6 of [...claims.keys()].sort()) {
    const list = claims.get(pid6) ?? [];
    const [first] = list;
    if (first !== undefined && list.length === 1) {
      matched.set(pid6, first);
      continue;
    }
    for (const feature of list) {
      problems.push({ feature, reason: 'registry_ambiguous', detail: 'several_features' });
    }
  }
  return {
    matched,
    unmatched: problems.filter((problem) => problem.reason === 'registry_unmatched').length,
    ambiguous: problems.filter((problem) => problem.reason === 'registry_ambiguous').length,
    problems,
  };
}

/**
 * The units a registry layer may draw: the special districts standing in through their county
 * (`county_approx`, level `special`), from the planned stand-in districts of stage 1.
 */
export function registryUnits(approx: readonly ApproxDistrict[]): RegistryUnit[] {
  const units: RegistryUnit[] = [];
  for (const district of approx) {
    if (district.quality !== 'county_approx' || district.level !== 'special') continue;
    const pid6 = /^(?:census|co_dola):([a-z0-9_-]+)$/iu.exec(district.jurisdictionKey)?.[1];
    const county = /^tiger:county:(\d{5})$/.exec(district.via)?.[1];
    if (pid6 === undefined || county === undefined) continue;
    units.push({
      pid6,
      name: district.name,
      countyGeoid: county,
      districtKey: district.key,
      jurisdictionKey: district.jurisdictionKey,
    });
  }
  return units;
}

// ---------------------------------------------------------------------------------------------
// Reading a layer

type RawFeature = { properties: Record<string, unknown>; geometry: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rawFeatures(json: unknown): RawFeature[] {
  if (!isRecord(json) || !Array.isArray(json['features'])) return [];
  return (json['features'] as unknown[]).flatMap((feature) =>
    isRecord(feature)
      ? [
          {
            properties: isRecord(feature['properties']) ? feature['properties'] : {},
            geometry: feature['geometry'],
          },
        ]
      : [],
  );
}

/** True when an ArcGIS GeoJSON page says more features follow it. */
function exceedsTransferLimit(json: unknown): boolean {
  if (!isRecord(json)) return false;
  const properties = json['properties'];
  return (
    json['exceededTransferLimit'] === true ||
    (isRecord(properties) && properties['exceededTransferLimit'] === true)
  );
}

function boundaryFields(boundary: RegistryBoundary): string[] {
  const fields = [boundary.name_field, boundary.id_field];
  if (boundary.prev_name_field) fields.push(boundary.prev_name_field);
  if (boundary.type_field !== null) fields.push(boundary.type_field);
  return [...new Set(fields)];
}

/**
 * The query of one page of an ArcGIS layer: every feature, only the name, id and type fields (no
 * other column is requested, D-084), as GeoJSON, from `offset`.
 */
export function arcgisPageUrl(boundary: RegistryBoundary, offset: number): string {
  const url = new URL(`${boundary.url.replace(/\/+$/, '')}/query`);
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', boundaryFields(boundary).join(','));
  url.searchParams.set('f', 'geojson');
  url.searchParams.set('resultOffset', String(offset));
  return url.href;
}

/** The stem of a layer's dataset files: the state and the first 12 hex digits of the URL's hash. */
function fileStem(state: string, boundary: RegistryBoundary): string {
  const hash = createHash('sha256').update(boundary.url).digest('hex').slice(0, 12);
  return `${state.toLowerCase()}-${hash}`;
}

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

type LayerRead = { features: RawFeature[] } | { failed: string };

async function downloadGeoJson(
  ctx: RunContext,
  state: string,
  boundary: RegistryBoundary,
): Promise<LayerRead> {
  const paged = ARCGIS_LAYER.test(new URL(boundary.url).pathname);
  const features: RawFeature[] = [];
  let offset = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const file = await ensureDatasetFile(ctx, {
      dataset: REGISTRY_DATASET,
      edition: boundary.retrieved_on,
      url: paged ? arcgisPageUrl(boundary, offset) : boundary.url,
      file: `${fileStem(state, boundary)}-p${String(page)}.geojson`,
      class: 'dataset',
      maxBytes: PAGE_MAX_BYTES,
      expectContentType: GEOJSON,
      sourceUrl: boundary.url,
    });
    if (!('key' in file)) return { failed: 'needsSeed' in file ? 'needs_seed' : file.failed };
    let json: unknown;
    try {
      json = JSON.parse((await readAll(await openDatasetFile(ctx, file.key))).toString('utf8'));
    } catch {
      return { failed: 'the layer is not JSON' };
    }
    if (isRecord(json) && isRecord(json['error'])) return { failed: 'the layer answered an error' };
    const pageFeatures = rawFeatures(json);
    for (const feature of pageFeatures) features.push(feature);
    if (!paged || !exceedsTransferLimit(json) || pageFeatures.length === 0) {
      return { features };
    }
    offset += pageFeatures.length;
  }
  return { failed: 'the layer has more pages than the reader reads' };
}

/**
 * A shapefile archive as GeoJSON features in EPSG:4326: projected from its `.prj` when it has one
 * (otherwise its coordinates are taken as longitude and latitude), keeping only `fields`.
 */
export async function readShapefileArchive(
  zipPath: string,
  fields: readonly string[],
): Promise<RawFeature[]> {
  const names = (await listZip(zipPath)).map((entry) => entry.name);
  const shp = names.filter((name) => name.toLowerCase().endsWith('.shp'));
  const [only] = shp;
  if (only === undefined || shp.length !== 1) {
    throw new RegistryLayerError(`the archive holds ${String(shp.length)} .shp files, not one`);
  }
  const base = only.slice(0, -'.shp'.length).toLowerCase();
  const inputs: Record<string, Uint8Array> = {};
  for (const part of ['shp', 'shx', 'dbf', 'prj', 'cpg']) {
    const name = names.find((entry) => entry.toLowerCase() === `${base}.${part}`);
    if (name === undefined) {
      if (part === 'shp' || part === 'shx' || part === 'dbf') {
        throw new RegistryLayerError(`the archive has no .${part} file`);
      }
      continue;
    }
    inputs[`in.${part}`] = await readAll(await openZipEntry(zipPath, name));
  }
  if (fields.some((field) => !/^[A-Za-z0-9_]+$/.test(field))) {
    throw new RegistryLayerError('a field name holds a character outside letters, digits and _');
  }
  const encoding = 'in.cpg' in inputs ? '' : ' encoding=utf8';
  const proj = 'in.prj' in inputs ? ' -proj wgs84' : '';
  const output = await mapshaper.applyCommands(
    `-i in.shp${encoding}${proj} -filter-fields ${fields.join(',')} -o out.json format=geojson`,
    inputs,
  );
  return rawFeatures(parseOutput(output));
}

async function downloadShapefile(
  ctx: RunContext,
  state: string,
  boundary: RegistryBoundary,
): Promise<LayerRead> {
  const file = await ensureDatasetFile(ctx, {
    dataset: REGISTRY_DATASET,
    edition: boundary.retrieved_on,
    url: boundary.url,
    file: `${fileStem(state, boundary)}.zip`,
    class: 'dataset',
    maxBytes: ARCHIVE_MAX_BYTES,
    expectContentType: ZIP,
  });
  if (!('key' in file)) return { failed: 'needsSeed' in file ? 'needs_seed' : file.failed };
  const temp = await datasetTempFile(ctx, file.key, '.zip');
  try {
    return { features: await readShapefileArchive(temp.path, boundaryFields(boundary)) };
  } catch (error) {
    if (error instanceof RegistryLayerError) return { failed: error.message };
    throw error;
  } finally {
    await temp.remove();
  }
}

/** A registry layer the reader cannot use. */
export class RegistryLayerError extends Error {
  override readonly name = 'RegistryLayerError';
}

function parseOutput(output: Record<string, unknown>): unknown {
  const file = output['out.json'];
  if (file === undefined) throw new RegistryLayerError('mapshaper wrote no out.json');
  const text = typeof file === 'string' ? file : Buffer.from(file as Uint8Array).toString('utf8');
  return JSON.parse(text) as unknown;
}

function propertyText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' ? null : text;
}

type LayerFeatures = {
  /** The features with a name and a valid polygon, cleaned (steps 1 and 2). */
  features: (RegistryFeature & { coords: MultiPolygonCoords })[];
  problems: RegistryProblem[];
};

/**
 * Steps 1 and 2 for one layer's raw features: those of a kept type, each with only its run id,
 * name and layer id, rounded to the seven-place grid as they are read and cleaned once on it with
 * overlaps allowed (special districts overlap each other), as stage 1 reads every layer.
 * A feature with no name, or with no valid polygon after cleaning, is reported unmatched.
 */
export async function layerFeatures(
  raw: readonly RawFeature[],
  boundary: RegistryBoundary,
  layer: string,
  ridPrefix: string,
): Promise<LayerFeatures> {
  const problems: RegistryProblem[] = [];
  const excluded = new Set((boundary.exclude_names ?? []).map((n) => districtNameKey(n)));
  const kept: {
    rid: string;
    name: string;
    prevName: string | null;
    featureId: string | null;
    geometry: unknown;
  }[] = [];
  raw.forEach((feature, i) => {
    const properties = feature.properties;
    if (
      boundary.type_field !== null &&
      boundary.type_values !== null &&
      !typeMatches(propertyText(properties[boundary.type_field]), boundary.type_values)
    ) {
      return;
    }
    const rid = `${ridPrefix}f${String(i)}`;
    const name = propertyText(properties[boundary.name_field]);
    const prevName = boundary.prev_name_field
      ? propertyText(properties[boundary.prev_name_field])
      : null;
    const featureId = propertyText(properties[boundary.id_field]);
    if (name === null) {
      problems.push({
        feature: { rid, name: '', featureId, layer },
        reason: 'registry_unmatched',
        detail: 'no_name',
      });
      return;
    }
    if (excluded.size > 0 && excluded.has(districtNameKey(name))) {
      return;
    }
    kept.push({ rid, name, prevName, featureId, geometry: feature.geometry });
  });
  if (kept.length === 0) return { features: [], problems };
  const collection = {
    type: 'FeatureCollection',
    features: kept.map((feature) => ({
      type: 'Feature',
      properties: { [RID]: feature.rid, [NAME]: feature.name, [FID]: feature.featureId },
      geometry: feature.geometry ?? null,
    })),
  };
  const cleaned = parseOutput(
    await mapshaper.applyCommands(
      `-i layer.json ${INPUT_PRECISION} -clean allow-overlaps -o out.json format=geojson ${OUTPUT_PRECISION}`,
      { 'layer.json': collection },
    ),
  );
  const read = featuresFromGeoJson(cleaned, { layer, fields: { id: RID, name: NAME } });
  const byRid = new Map<string, LayerFeature>(read.features.map((f) => [f.geoid, f]));
  const rawBuilt: LayerFeatures['features'] = [];
  for (const feature of kept) {
    const found = byRid.get(feature.rid);
    const base: RegistryFeature = {
      rid: feature.rid,
      name: feature.name,
      ...(feature.prevName !== null ? { prevName: feature.prevName } : {}),
      featureId: feature.featureId,
      ...(boundary.unit_id_prefix ? { unitIdPrefix: boundary.unit_id_prefix } : {}),
      layer,
    };
    if (found === undefined) {
      // Invalid after cleaning, or dropped by the clean as an empty geometry.
      problems.push({ feature: base, reason: 'registry_unmatched', detail: 'invalid_geometry' });
      continue;
    }
    rawBuilt.push({ ...base, coords: found.coords });
  }
  if (!boundary.dissolve_by_name) {
    return { features: rawBuilt, problems };
  }
  // Dissolve multi-parcel layers (e.g., Peoria and Woodford IL tax code parcels) by district name key.
  const merged = new Map<string, LayerFeatures['features'][number]>();
  for (const feat of rawBuilt) {
    const k = districtNameKey(feat.name);
    const existing = merged.get(k);
    if (existing === undefined) {
      merged.set(k, feat);
    } else {
      merged.set(k, {
        ...existing,
        coords: [...existing.coords, ...feat.coords],
      });
    }
  }
  return { features: [...merged.values()], problems };
}

// ---------------------------------------------------------------------------------------------
// The county test in the scratch database

/** A scratch database name for the county test of one state's run. */
export function registryScratchName(state: string, runId: string): string {
  if (!/^[A-Z]{2}$/.test(state)) {
    throw new RangeError('a state is a two-letter code');
  }
  const head = `pipeline_scratch_g${state.toLowerCase()}_`;
  const tail = runId.replace(/[^a-z0-9_]/g, '_');
  const name =
    Buffer.byteLength(head + tail, 'utf8') <= 63
      ? head + tail
      : head + createHash('sha256').update(runId).digest('hex').slice(0, 16);
  assertScratchDbName(name);
  return name;
}

function databaseUrl(server: string, name: string): string {
  const url = new URL(server);
  url.pathname = `/${encodeURIComponent(name)}`;
  url.search = '';
  return url.href;
}

/**
 * psql with an argument array, never a shell: each of `commands` is one `-c` (an SQL string or one
 * backslash command, all in one session), and `input` is its standard input, read by the
 * `\copy ... from pstdin` commands. Resolves to its standard output.
 */
function psql(
  database: string,
  commands: readonly string[],
  input: Iterable<string>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'ON_ERROR_STOP=1', '-X', '-q', '-d', database];
    for (const command of commands) args.push('-c', command);
    const child = spawn('psql', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    // A psql that stops early closes its input; the exit code then says why.
    child.stdin.on('error', () => undefined);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8'));
        return;
      }
      // The first line only: a later line may quote a row.
      const first = Buffer.concat(err).toString('utf8').split('\n', 1)[0] ?? '';
      reject(
        new RegistryLayerError(
          `psql exited with code ${String(code)}: ${first.slice(0, STDERR_CHARS)}`,
        ),
      );
    });
    Readable.from(input).pipe(child.stdin);
  });
}

const csvText = (value: string): string => `"${value.replaceAll('"', '""')}"`;
const GEOM =
  "st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326)), 3))";

/** The county test's commands: the three tables arrive on standard input, then the join. */
const COUNTY_TEST: readonly string[] = [
  'create temp table counties (geoid text primary key, wkb text not null); create temp table feats (rid text primary key, wkb text not null); create temp table pairs (rid text not null, geoid text not null)',
  '\\copy counties (geoid, wkb) from pstdin with (format csv)',
  '\\copy feats (rid, wkb) from pstdin with (format csv)',
  '\\copy pairs (rid, geoid) from pstdin with (format csv)',
  `alter table counties add column geom geometry(MultiPolygon, 4326); update counties set geom = ${GEOM}; alter table feats add column geom geometry(MultiPolygon, 4326); update feats set geom = ${GEOM}`,
  '\\copy (select p.rid, p.geoid from pairs p join feats f on f.rid = p.rid join counties c on c.geoid = p.geoid where st_intersects(f.geom, c.geom) order by 1, 2) to pstdout with (format csv)',
];

/** The county test's standard input: each table's rows, each block ended by a line holding `\.`. */
function* countyTestInput(
  counties: ReadonlyMap<string, string>,
  features: ReadonlyMap<string, string>,
  pairs: readonly (readonly [string, string])[],
): Iterable<string> {
  for (const [geoid, wkb] of counties) yield `${csvText(geoid)},${wkb}\n`;
  yield '\\.\n';
  for (const [rid, wkb] of features) yield `${csvText(rid)},${wkb}\n`;
  yield '\\.\n';
  for (const [rid, geoid] of pairs) yield `${csvText(rid)},${csvText(geoid)}\n`;
  yield '\\.\n';
}

/**
 * The (feature, county) pairs whose shapes intersect, from a throwaway PostGIS database on the
 * scratch server, created and dropped by this call: the pipeline never connects to an app database.
 */
export async function intersectingPairs(
  ctx: RunContext,
  state: string,
  input: {
    counties: ReadonlyMap<string, MultiPolygonCoords>;
    features: ReadonlyMap<string, MultiPolygonCoords>;
    pairs: readonly (readonly [string, string])[];
  },
): Promise<Set<string>> {
  const found = new Set<string>();
  if (input.pairs.length === 0) return found;
  const usedCounties = new Map<string, string>();
  const usedFeatures = new Map<string, string>();
  for (const [rid, geoid] of input.pairs) {
    const county = input.counties.get(geoid);
    const feature = input.features.get(rid);
    if (county === undefined || feature === undefined) continue;
    if (!usedCounties.has(geoid)) usedCounties.set(geoid, toHex(multiPolygonToWkb(county)));
    if (!usedFeatures.has(rid)) usedFeatures.set(rid, toHex(multiPolygonToWkb(feature)));
  }
  const pairs = input.pairs.filter(
    ([rid, geoid]) => usedCounties.has(geoid) && usedFeatures.has(rid),
  );
  if (pairs.length === 0) return found;
  const server = scratchServerUrl(ctx.env);
  const name = registryScratchName(state, ctx.runId);
  const started = Date.now();
  await createScratchDb(name, server);
  try {
    const database = databaseUrl(server, name);
    await psql(database, ['create extension postgis'], []);
    const stdout = await psql(
      database,
      COUNTY_TEST,
      countyTestInput(usedCounties, usedFeatures, pairs),
    );
    const records: string[][] = parse(stdout, { relax_column_count: true });
    for (const record of records) {
      const [rid, geoid] = record;
      if (record.length !== 2 || rid === undefined || geoid === undefined) {
        throw new RegistryLayerError('psql wrote a line the county test does not define');
      }
      found.add(`${rid}|${geoid}`);
    }
    ctx.log.info('registries.county_test', {
      state,
      pairs: pairs.length,
      intersecting: found.size,
      durationMs: Date.now() - started,
    });
    return found;
  } finally {
    await dropScratchDb(name, server);
  }
}

// ---------------------------------------------------------------------------------------------
// The state's registry districts

/** The 20 states where conservation-district boards are elected by all voters and single-county districts inherit the county border. */
export const VOTER_ELECTED_CONSERVATION_STATES: ReadonlySet<string> = new Set([
  'AR',
  'FL',
  'IA',
  'ID',
  'KS',
  'KY',
  'ME',
  'MI',
  'MN',
  'MT',
  'NC',
  'ND',
  'NM',
  'NV',
  'OH',
  'OK',
  'OR',
  'SC',
  'SD',
  'WY',
]);

/** Display label beside a conservation district that inherits its county boundary. */
export const COUNTY_BORDER_LABEL = 'Border of the county' as const;
/** Display label beside a North Dakota city park district that inherits its city boundary (N.D.C.C. 40-49-03). */
export const CITY_BORDER_LABEL = 'Border of the city' as const;
export type BorderInheritanceLabel = typeof COUNTY_BORDER_LABEL | typeof CITY_BORDER_LABEL;

const EXCLUDED_BORDER_FALLBACK_RE =
  /\b(?:fire(?:\s+protection)?|vfd|ambulance|ems|emergency\s+medical|hospital|health\s*care|medical\s+center)\b/iu;

const CONSERVATION_DISTRICT_RE =
  /\b(?:soil\s*(?:and|&)?\s*water\s*conservation|soil\s+conservation|natural\s+resources?\s+conservation|resource\s+conservation|conservation\s+district|swcd|scd)\b/iu;

const COUNTY_PARK_RE = /\bcounty\s+park\b|\bpark\s+(?:board|district)\s+of\s+.*county\b/iu;
const PARK_DISTRICT_RE =
  /\b(?:board\s+of\s+park\s+commissioners?|park\s+(?:district|board|commission(?:ers?)?))\b/iu;

/**
 * True for fire, ambulance/EMS, and hospital districts: these must NEVER inherit a county or city
 * boundary by name because their service territories frequently differ from county/city lines.
 */
export function isExcludedBorderFallbackDistrict(name: string): boolean {
  return EXCLUDED_BORDER_FALLBACK_RE.test(name);
}

/** True when a special district's name identifies a soil/water/natural-resource conservation district. */
export function isConservationDistrictName(name: string): boolean {
  if (isExcludedBorderFallbackDistrict(name)) return false;
  return CONSERVATION_DISTRICT_RE.test(name);
}

/**
 * True when a North Dakota district name identifies a municipal park district governed by
 * N.D.C.C. 40-49-03. Explicitly excludes county park boards and fire/ambulance/hospital districts.
 */
export function isNdCityParkDistrictName(name: string): boolean {
  if (isExcludedBorderFallbackDistrict(name)) return false;
  if (COUNTY_PARK_RE.test(name)) return false;
  return PARK_DISTRICT_RE.test(name);
}

function normalizeGeoStem(
  name: string,
  kind: 'county' | 'place' | 'conservation' | 'park',
): string {
  let s = name.toLowerCase().replaceAll('&', ' and ').replace(/\s+/gu, ' ').trim();
  if (kind === 'conservation') {
    s = s
      .replace(
        /\b(?:soil\s+(?:and\s+)?water\s+conservation|soil\s+conservation|natural\s+resources?\s+conservation|resource\s+conservation|soil\s+or\s+conservation|conservation)\b/gu,
        ' ',
      )
      .replace(/\b(?:swcd|scd|district|board|supervisors?|county|parish|of|the)\b/gu, ' ');
  } else if (kind === 'park') {
    s = s
      .replace(
        /\b(?:board\s+of\s+park\s+commissioners?|park\s+district|park\s+board|parks?\s+and\s+recreation)\b/gu,
        ' ',
      )
      .replace(/\b(?:city\s+of|municipality\s+of|city|town|village|district|the|of)\b/gu, ' ');
  } else if (kind === 'county') {
    s = s.replace(/\b(?:county|parish|borough|municipality)\b/gu, ' ');
  } else {
    s = s.replace(/\b(?:city|town|village|cdp|municipality)\b/gu, ' ');
  }
  return s
    .replace(/[^a-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export interface BorderFallbackMatch {
  readonly unit: RegistryUnit;
  readonly kind: 'county_border' | 'city_border';
  readonly targetGeoid: string;
  readonly borderLabel: BorderInheritanceLabel;
  readonly statute: string | null;
}

/**
 * Pure matcher for statutory county/city border fallbacks:
 * - Conservation districts matching a single county name in the 20 voter-elected conservation
 *   states (when no second conservation district lies in that county) inherit the county border
 *   with label `"Border of the county"`.
 * - North Dakota city park districts (`N.D.C.C. 40-49-03`, excluding county park boards) inherit
 *   the city border with label `"Border of the city"`.
 * - Fire, ambulance, and hospital districts are NEVER eligible.
 */
export function matchBorderFallbackUnits(input: {
  readonly state: string;
  readonly units: readonly RegistryUnit[];
  readonly alreadyMatchedPid6?: ReadonlySet<string>;
  readonly countyNames: ReadonlyMap<string, string>;
  readonly placeNames?: ReadonlyMap<string, string>;
}): {
  readonly matched: readonly BorderFallbackMatch[];
  readonly skippedMultiDistrictCounty: readonly string[];
  readonly skippedExcludedKind: readonly string[];
} {
  const alreadyMatched = input.alreadyMatchedPid6 ?? new Set<string>();
  const conservationCountByCounty = new Map<string, number>();
  for (const unit of input.units) {
    if (isConservationDistrictName(unit.name)) {
      conservationCountByCounty.set(
        unit.countyGeoid,
        (conservationCountByCounty.get(unit.countyGeoid) ?? 0) + 1,
      );
    }
  }

  const placeByStem = new Map<string, string[]>();
  if (input.placeNames !== undefined) {
    for (const [geoid, placeName] of input.placeNames) {
      const stem = normalizeGeoStem(placeName, 'place');
      if (stem === '') continue;
      const list = placeByStem.get(stem) ?? [];
      list.push(geoid);
      placeByStem.set(stem, list);
    }
  }

  const matched: BorderFallbackMatch[] = [];
  const skippedMultiDistrictCounty: string[] = [];
  const skippedExcludedKind: string[] = [];

  for (const unit of input.units) {
    if (alreadyMatched.has(unit.pid6)) continue;
    if (isExcludedBorderFallbackDistrict(unit.name)) {
      skippedExcludedKind.push(unit.pid6);
      continue;
    }

    if (
      VOTER_ELECTED_CONSERVATION_STATES.has(input.state) &&
      isConservationDistrictName(unit.name)
    ) {
      if ((conservationCountByCounty.get(unit.countyGeoid) ?? 0) > 1) {
        skippedMultiDistrictCounty.push(unit.pid6);
        continue;
      }
      const countyName = input.countyNames.get(unit.countyGeoid);
      if (countyName === undefined) continue;
      const districtStem = normalizeGeoStem(unit.name, 'conservation');
      const countyStem = normalizeGeoStem(countyName, 'county');
      if (districtStem !== '' && districtStem === countyStem) {
        matched.push({
          unit,
          kind: 'county_border',
          targetGeoid: unit.countyGeoid,
          borderLabel: COUNTY_BORDER_LABEL,
          statute: null,
        });
      }
      continue;
    }

    if (
      input.state === 'ND' &&
      isNdCityParkDistrictName(unit.name) &&
      input.placeNames !== undefined
    ) {
      const parkStem = normalizeGeoStem(unit.name, 'park');
      const placeHits = parkStem === '' ? [] : (placeByStem.get(parkStem) ?? []);
      const [onlyPlace] = placeHits;
      if (placeHits.length === 1 && onlyPlace !== undefined) {
        matched.push({
          unit,
          kind: 'city_border',
          targetGeoid: onlyPlace,
          borderLabel: CITY_BORDER_LABEL,
          statute: 'N.D.C.C. 40-49-03',
        });
      }
    }
  }

  return { matched, skippedMultiDistrictCounty, skippedExcludedKind };
}

/** A unit's district made exact from its registry feature or statutory border inheritance. */
export type RegistryDistrict = {
  /** The unit's district key, unchanged, so its offices keep their district. */
  readonly key: string;
  readonly pid6: string;
  readonly jurisdictionKey: string;
  /** The unit's district name, unchanged. */
  readonly name: string;
  /** The registry row the feature came from, or the inherited border label. */
  readonly layer: string;
  readonly publisher: string;
  /** Optional display label when geometry is inherited from a county or city border. */
  readonly borderLabel?: BorderInheritanceLabel;
  readonly geometry: GeometryRow;
  readonly lookupWkbHex: string;
  readonly display: MultiPolygonCoords;
};

export type RegistryLayerFailure = { readonly layer: string; readonly reason: string };

export const RegistryReportRowSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  layer: z.string().min(1).max(200),
  feature_id: z.string().max(300).nullable(),
  name: z.string().max(300),
  reason: z.enum(['registry_unmatched', 'registry_ambiguous', 'registry_layer_failed']),
  detail: z.string().min(1).max(200),
});
export type RegistryReportRow = z.infer<typeof RegistryReportRowSchema>;

export const registryReportKey = (state: string): string => {
  if (!/^[A-Z]{2}$/.test(state)) throw new RangeError('a state is a two-letter code');
  return `${REGISTRY_REPORTS_PREFIX}${state}.ndjson.gz`;
};

export type RegistryCounters = {
  readonly registry_matched: number;
  readonly registry_unmatched: number;
  readonly registry_ambiguous: number;
  readonly registry_layer_failed: number;
};

/** The entries of the state with a boundary block, in file order. */
export function registryEntriesForState(
  entries: readonly RegistryEntry[],
  state: string,
): (RegistryEntry & { boundary: RegistryBoundary })[] {
  return entries.filter(
    (entry): entry is RegistryEntry & { boundary: RegistryBoundary } =>
      entry.state === state && entry.boundary !== undefined,
  );
}

const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * PIPE-registry-boundaries for one state: every boundary layer of the state's registry rows,
 * downloaded through the fetcher (dataset class), kept by type, cleaned, and matched to `units`;
 * each matched unit's district gets exact geometry through the geometry steps 3 to 8 (its key and
 * name unchanged). Writes `reports/registries/<ST>.ndjson.gz` with every unmatched and ambiguous
 * feature and every failed layer, when the state has a boundary layer. A layer that fails leaves
 * the others alone.
 */
export async function registryDistricts(
  ctx: RunContext,
  state: string,
  entries: readonly RegistryEntry[],
  units: readonly RegistryUnit[],
  geo: {
    readonly stateFips: string;
    readonly mask: MultiPolygonCoords;
    /** The lookup geometry of the state's counties, by GEOID. */
    readonly counties: ReadonlyMap<string, MultiPolygonCoords>;
    /** Optional county names by GEOID for single-county conservation-district border inheritance. */
    readonly countyNames?: ReadonlyMap<string, string>;
    /** Optional city/place names and lookup geometries by GEOID for ND city park districts. */
    readonly places?: ReadonlyMap<
      string,
      { readonly name: string; readonly coords: MultiPolygonCoords }
    >;
  },
): Promise<{
  districts: RegistryDistrict[];
  failures: RegistryLayerFailure[];
  counters: RegistryCounters;
  report: { key: string; rows: number } | null;
}> {
  const rows = registryEntriesForState(entries, state);
  const failures: RegistryLayerFailure[] = [];
  const problems: RegistryProblem[] = [];
  const features: (RegistryFeature & { coords: MultiPolygonCoords; publisher: string })[] = [];
  for (const [index, entry] of rows.entries()) {
    const boundary = entry.boundary;
    const read =
      boundary.format === 'shapefile'
        ? await downloadShapefile(ctx, state, boundary)
        : await downloadGeoJson(ctx, state, boundary);
    if ('failed' in read) {
      failures.push({ layer: entry.name, reason: read.failed });
      ctx.log.warn('registries.layer_failed', { state, layer: entry.name, reason: read.failed });
      continue;
    }
    const layer = await layerFeatures(read.features, boundary, entry.name, `l${String(index)}`);
    for (const problem of layer.problems) problems.push(problem);
    for (const feature of layer.features) features.push({ ...feature, publisher: entry.publisher });
  }

  // The county test, for the pairs whose name keys agree (exact or expanded for CO/prev_name).
  const unitsByKey = new Map<string, RegistryUnit[]>();
  const unitsByExpandedKey = new Map<string, RegistryUnit[]>();
  for (const unit of units) {
    const key = districtNameKey(unit.name);
    if (key !== '') unitsByKey.set(key, [...(unitsByKey.get(key) ?? []), unit]);
    const exp = districtNameKey(unit.name, { expandAbbreviations: true });
    if (exp !== '') unitsByExpandedKey.set(exp, [...(unitsByExpandedKey.get(exp) ?? []), unit]);
  }
  const pairs: [string, string][] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const useExpanded = feature.unitIdPrefix !== undefined || feature.prevName !== undefined;
    const candidateNames = [feature.name, ...(feature.prevName ? [feature.prevName] : [])];
    for (const candidateName of candidateNames) {
      const matchingUnits = useExpanded
        ? (unitsByExpandedKey.get(districtNameKey(candidateName, { expandAbbreviations: true })) ??
          [])
        : (unitsByKey.get(districtNameKey(candidateName)) ?? []);
      for (const unit of matchingUnits) {
        const pair = `${feature.rid}|${unit.countyGeoid}`;
        if (seen.has(pair)) continue;
        seen.add(pair);
        pairs.push([feature.rid, unit.countyGeoid]);
      }
    }
  }
  const intersecting = await intersectingPairs(ctx, state, {
    counties: geo.counties,
    features: new Map(features.map((feature) => [feature.rid, feature.coords])),
    pairs,
  });
  const match = matchRegistryFeatures(features, units, (unit, feature) =>
    intersecting.has(`${feature.rid}|${unit.countyGeoid}`),
  );
  for (const problem of match.problems) problems.push(problem);

  // Steps 3 to 8 for the matched features, under the units' district keys.
  const unitByPid6 = new Map(units.map((unit) => [unit.pid6, unit]));
  const keyed: { unit: RegistryUnit; feature: (typeof features)[number] }[] = [];
  for (const [pid6, feature] of match.matched) {
    const unit = unitByPid6.get(pid6);
    if (unit !== undefined) keyed.push({ unit, feature });
  }
  const asLayer = (item: (typeof keyed)[number]): LayerFeature => ({
    geoid: item.unit.districtKey,
    namelsad: item.unit.name,
    properties: {},
    coords: item.feature.coords,
  });
  const clipped = await displayLayer(keyed.map(asLayer), geo.mask);
  const districts: RegistryDistrict[] = [];
  for (const item of keyed) {
    const identity = {
      key: item.unit.districtKey,
      pid6: item.unit.pid6,
      jurisdictionKey: item.unit.jurisdictionKey,
      name: item.unit.name,
      layer: item.feature.layer,
      publisher: item.feature.publisher,
    };
    const display = clipped.get(item.unit.districtKey) ?? (await unclippedDisplay(asLayer(item)));
    districts.push(await districtOf(identity, item.feature.coords, display, geo.stateFips));
  }

  // Statutory county/city border inheritance for unmatched voter-elected conservation districts
  // and North Dakota city park districts (N.D.C.C. 40-49-03).
  if (geo.countyNames !== undefined) {
    const placeNames =
      geo.places === undefined
        ? undefined
        : new Map([...geo.places.entries()].map(([geoid, p]) => [geoid, p.name]));
    const fallbackMatches = matchBorderFallbackUnits({
      state,
      units,
      alreadyMatchedPid6: new Set(match.matched.keys()),
      countyNames: geo.countyNames,
      ...(placeNames === undefined ? {} : { placeNames }),
    });
    const fallbackItems: {
      readonly match: BorderFallbackMatch;
      readonly coords: MultiPolygonCoords;
    }[] = [];
    for (const item of fallbackMatches.matched) {
      const coords =
        item.kind === 'county_border'
          ? geo.counties.get(item.targetGeoid)
          : geo.places?.get(item.targetGeoid)?.coords;
      if (coords !== undefined) {
        fallbackItems.push({ match: item, coords });
      }
    }
    if (fallbackItems.length > 0) {
      const fallbackLayerFeatures: LayerFeature[] = fallbackItems.map((item) => ({
        geoid: item.match.unit.districtKey,
        namelsad: item.match.unit.name,
        properties: {},
        coords: item.coords,
      }));
      const fallbackClipped = await displayLayer(fallbackLayerFeatures, geo.mask);
      for (const item of fallbackItems) {
        const layerFeature: LayerFeature = {
          geoid: item.match.unit.districtKey,
          namelsad: item.match.unit.name,
          properties: {},
          coords: item.coords,
        };
        const display =
          fallbackClipped.get(item.match.unit.districtKey) ??
          (await unclippedDisplay(layerFeature));
        const built = await districtOf(
          {
            key: item.match.unit.districtKey,
            pid6: item.match.unit.pid6,
            jurisdictionKey: item.match.unit.jurisdictionKey,
            name: item.match.unit.name,
            layer: item.match.borderLabel,
            publisher:
              item.match.statute !== null
                ? `Statutory border inheritance (${item.match.statute})`
                : 'County border inheritance',
          },
          item.coords,
          display,
          geo.stateFips,
        );
        districts.push({ ...built, borderLabel: item.match.borderLabel });
      }
    }
  }
  districts.sort((a, b) => byteOrder(a.key, b.key));

  const counters: RegistryCounters = {
    registry_matched: districts.length,
    registry_unmatched: problems.filter((problem) => problem.reason === 'registry_unmatched')
      .length,
    registry_ambiguous: problems.filter((problem) => problem.reason === 'registry_ambiguous')
      .length,
    registry_layer_failed: failures.length,
  };
  let report: { key: string; rows: number } | null = null;
  if (rows.length > 0) {
    const reportRows = [
      ...problems.map((problem) =>
        RegistryReportRowSchema.parse({
          state,
          layer: problem.feature.layer,
          feature_id: problem.feature.featureId?.slice(0, 300) ?? null,
          name: problem.feature.name.slice(0, 300),
          reason: problem.reason,
          detail: problem.detail,
        }),
      ),
      ...failures.map((failure) =>
        RegistryReportRowSchema.parse({
          state,
          layer: failure.layer,
          feature_id: null,
          name: '',
          reason: 'registry_layer_failed',
          detail: failure.reason.slice(0, 200),
        }),
      ),
    ].sort(
      (a, b) =>
        byteOrder(a.layer, b.layer) ||
        byteOrder(a.name, b.name) ||
        byteOrder(a.feature_id ?? '', b.feature_id ?? '') ||
        byteOrder(a.reason, b.reason),
    );
    const key = registryReportKey(state);
    await ctx.bucket.putBytes(key, encodeNdjsonGz(reportRows), 'application/gzip');
    report = { key, rows: reportRows.length };
  }
  ctx.log.info('registries.done', { state, layers: rows.length, ...counters });
  return { districts, failures, counters, report };
}

/** Step 5 for a shape the land mask does not reach: simplified alone, with no clip. */
async function unclippedDisplay(feature: LayerFeature): Promise<MultiPolygonCoords> {
  const own = await displayLayer([feature], feature.coords);
  return own.get(feature.geoid) ?? feature.coords;
}

/** Steps 3 and 6 to 8 for a registry district, from its lookup shape and its step 5 display shape. */
async function districtOf(
  identity: Pick<
    RegistryDistrict,
    'key' | 'pid6' | 'jurisdictionKey' | 'name' | 'layer' | 'publisher'
  >,
  coords: MultiPolygonCoords,
  display: MultiPolygonCoords,
  stateFips: string,
): Promise<RegistryDistrict> {
  const shifted = shiftForAlaska(display, stateFips);
  const outline = outlineFor(shifted);
  const wkb = multiPolygonToWkb(coords);
  const lookupWkbHex = toHex(wkb);
  return {
    ...identity,
    lookupWkbHex,
    display,
    geometry: BGeometrySchema.parse({
      source_key: identity.key,
      lookup_wkb: lookupWkbHex,
      display_wkb: toHex(multiPolygonToWkb(display)),
      label_point: await labelPoint(shifted),
      outline_svg: outline?.outline_svg ?? null,
      outline_bbox: outline?.outline_bbox ?? null,
      geom_hash: geomHash(wkb),
    }),
  };
}

/**
 * A registry district cleaned again on its own by PIPE-geometry step 2 (`-clean`, with no other
 * feature of its layer beside it), with its other products rebuilt; null when the clean leaves no
 * polygon, or leaves the lookup shape as it was, so checking it again would find it invalid again.
 */
export async function cleanRegistryDistrictAlone(
  district: RegistryDistrict,
  geo: { readonly stateFips: string; readonly mask: MultiPolygonCoords },
): Promise<RegistryDistrict | null> {
  const read = await readGeoJsonLayer(
    {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { [RID]: district.key, [NAME]: district.name },
          geometry: {
            type: 'MultiPolygon',
            coordinates: multiPolygonFromWkbHex(district.lookupWkbHex),
          },
        },
      ],
    },
    { layer: district.layer, fields: { id: RID, name: NAME } },
  );
  const [feature] = read.features;
  if (feature === undefined) return null;
  const lookupWkbHex = toHex(multiPolygonToWkb(feature.coords));
  if (lookupWkbHex === district.lookupWkbHex) return null;
  const layerFeature = { ...feature, geoid: district.key };
  const clipped = await displayLayer([layerFeature], geo.mask);
  const display = clipped.get(district.key) ?? (await unclippedDisplay(layerFeature));
  const { key, pid6, jurisdictionKey, name, layer, publisher } = district;
  return districtOf(
    { key, pid6, jurisdictionKey, name, layer, publisher },
    feature.coords,
    display,
    geo.stateFips,
  );
}

/** The block sums and PostGIS validity of some lookup geometries (`runBlockSums`). */
export type ShapeCheck = (
  districts: readonly { key: string; lookupWkbHex: string }[],
) => Promise<{ sums: ReadonlyMap<string, BlockSum>; invalid: readonly string[] }>;

export type RegistryShapeCounters = {
  /** Registry districts PostGIS found invalid that are valid after cleaning alone. */
  readonly registry_recleaned: number;
  /** Registry districts still invalid after cleaning alone, held (their units keep stand-ins). */
  readonly registry_invalid_held: number;
};

/**
 * The registry districts after the PostGIS validity check (PIPE-registry-boundaries): one the
 * check finds invalid is cleaned again alone and checked again; one still invalid is held, so its
 * unit keeps its stand-in district and one bad shape in a registry layer never fails the state's
 * `geometry_valid`. `sums` gains the cleaned districts' sums and loses the held ones'; `invalid`
 * keeps every invalid key that is not a registry district's, for `geometry_valid`.
 */
export async function settleRegistryShapes(
  districts: readonly RegistryDistrict[],
  found: { readonly sums: ReadonlyMap<string, BlockSum>; readonly invalid: readonly string[] },
  geo: { readonly stateFips: string; readonly mask: MultiPolygonCoords },
  check: ShapeCheck,
): Promise<{
  districts: RegistryDistrict[];
  sums: ReadonlyMap<string, BlockSum>;
  invalid: string[];
  held: string[];
  counters: RegistryShapeCounters;
}> {
  const byKey = new Map(districts.map((district) => [district.key, district]));
  const invalid = found.invalid.filter((key) => !byKey.has(key));
  const held: string[] = [];
  const cleaned: RegistryDistrict[] = [];
  for (const key of found.invalid) {
    const district = byKey.get(key);
    if (district === undefined) continue;
    const again = await cleanRegistryDistrictAlone(district, geo);
    if (again === null) held.push(key);
    else cleaned.push(again);
  }
  const second =
    cleaned.length === 0
      ? { sums: new Map<string, BlockSum>(), invalid: [] }
      : await check(
          cleaned.map((district) => ({ key: district.key, lookupWkbHex: district.lookupWkbHex })),
        );
  const stillInvalid = new Set(second.invalid);
  const sums = new Map(found.sums);
  const replaced = new Map<string, RegistryDistrict>();
  for (const district of cleaned) {
    if (stillInvalid.has(district.key)) {
      held.push(district.key);
      continue;
    }
    replaced.set(district.key, district);
    const sum = second.sums.get(district.key);
    if (sum === undefined) sums.delete(district.key);
    else sums.set(district.key, sum);
  }
  const heldKeys = new Set(held);
  for (const key of heldKeys) sums.delete(key);
  return {
    districts: districts
      .filter((district) => !heldKeys.has(district.key))
      .map((district) => replaced.get(district.key) ?? district),
    sums,
    invalid,
    held: held.sort(byteOrder),
    counters: { registry_recleaned: replaced.size, registry_invalid_held: heldKeys.size },
  };
}

/** A registry district's row: exact, its population from block sums (PIPE-base-load step 15). */
export function registryDistrictRow(
  district: RegistryDistrict,
  population: DistrictPopulation | null,
): BDistrict {
  return exactDistrictRow(
    {
      key: district.key,
      jurisdictionKey: district.jurisdictionKey,
      name: district.name,
      level: 'special',
    },
    district.geometry.geom_hash,
    population,
  );
}

// ---------------------------------------------------------------------------------------------
// Massachusetts town housing authorities (M.G.L. c. 121B, § 5): coterminous with the town

/** Massachusetts cities & town-charter-as-city municipalities where the mayor appoints the housing authority. */
const MA_APPOINTED_CITY_HOUSING_AUTHORITIES: ReadonlySet<string> = new Set([
  'agawam',
  'amesbury',
  'amherst',
  'attleboro',
  'barnstable',
  'beverly',
  'boston',
  'braintree',
  'bridgewater',
  'brockton',
  'cambridge',
  'chelsea',
  'chicopee',
  'easthampton',
  'everett',
  'fall river',
  'fitchburg',
  'framingham',
  'franklin',
  'gardner',
  'gloucester',
  'greenfield',
  'haverhill',
  'holyoke',
  'lawrence',
  'leominster',
  'lowell',
  'lynn',
  'malden',
  'marlborough',
  'medford',
  'melrose',
  'methuen',
  'new bedford',
  'newburyport',
  'newton',
  'north adams',
  'north attleboro',
  'northampton',
  'palmer',
  'peabody',
  'pittsfield',
  'quincy',
  'randolph',
  'revere',
  'salem',
  'somerville',
  'southbridge',
  'springfield',
  'taunton',
  'waltham',
  'watertown',
  'west springfield',
  'westfield',
  'weymouth',
  'winthrop',
  'woburn',
  'worcester',
]);

/**
 * Extracts the Massachusetts town name when a special-district name is a town housing authority
 * covered by M.G.L. c. 121B, § 5 (3 elected seats, 1 appointed tenant seat, coterminous with the
 * town). Returns `null` for cities (where the mayor appoints) and regional housing authorities.
 */
export function maTownHousingAuthorityTown(unitName: string): string | null {
  const lower = unitName.trim().toLowerCase().replace(/\s+/gu, ' ');
  if (lower.includes('regional') || !lower.endsWith(' housing authority')) return null;
  const place = lower
    .slice(0, -' housing authority'.length)
    .replace(/\s+town$/u, '')
    .trim();
  if (place === '' || MA_APPOINTED_CITY_HOUSING_AUTHORITIES.has(place)) return null;
  return place;
}
