// The geometry products of PIPE-geometry (D-056, D-208): lookup geometry with its hash, land-clipped
// display geometry, the outline and the label point, the fallback and county-union forms, and the
// nation's union of the 50 states and DC (D-943).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { BGeometrySchema } from '@citizenrun/shared';
import type { BGeometry, Logger } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import mapshaper from 'mapshaper';
import { assertScratchDbName, createScratchDb, dropScratchDb } from '../../lib/scratch-db.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { listZip, openZipEntry } from '../../lib/zip.ts';
import { outlineFor } from './outline.ts';
import { multiPolygonFromWkbHex } from './zip-centroids.ts';

/** The TIGER layers a district key names. */
export type LayerId =
  | 'state'
  | 'county'
  | 'place'
  | 'cousub'
  | 'cd'
  | 'sldu'
  | 'sldl'
  | 'unsd'
  | 'elsd'
  | 'scsd'
  | 'concity';

export type MultiPolygonCoords = readonly (readonly (readonly (readonly [number, number])[])[])[];

export type LayerFeature = {
  readonly geoid: string;
  readonly namelsad: string;
  readonly properties: Readonly<Record<string, string | number | null>>;
  readonly coords: MultiPolygonCoords;
};

export type GeometryRow = BGeometry;

export type GeometryCheck = { name: 'geometry_valid'; passed: boolean; detail: string };

/** A layer whose features lack the id or name field the reader needs: a table error. */
export class LayerFieldError extends Error {
  override readonly name = 'LayerFieldError';

  constructor(layer: string, field: string) {
    super(`a feature of the ${layer} layer has no ${field} field`);
  }
}

/** A layer archive without the shapefile parts the reader needs. */
export class LayerArchiveError extends Error {
  override readonly name = 'LayerArchiveError';
}

/**
 * The seven-place grid a layer's coordinates are rounded to as it is read, before `-clean` (step 2),
 * so the shape cleaning makes valid is the shape that is written. Rounding a cleaned shape instead
 * can collapse a notch narrower than the step into a zero-width spike, or lay two parts of one
 * feature along a shared edge, and PostGIS then finds the written shape invalid. TIGER's
 * coordinates already lie on the grid, so for them the rounding changes nothing.
 */
export const INPUT_PRECISION = 'precision=0.0000001';
/**
 * The output geometry mapshaper writes: GeoJSON coordinates as decimal degrees, rounded to seven
 * places. Only the vertices `-clean` adds where it splits crossing edges lie off the grid;
 * `fix-geometry` gives back its unrounded coordinates to any of them whose rounding makes two
 * segments cross.
 */
export const OUTPUT_PRECISION = 'precision=0.0000001 fix-geometry';
const SHAPEFILE_PARTS = ['shp', 'shx', 'dbf', 'prj', 'cpg'] as const;
const REQUIRED_PARTS: ReadonlySet<string> = new Set(['shp', 'shx', 'dbf']);
const FIPS = /^\d{2}$/;
const ALASKA_FIPS = '02';
const LABEL_DECIMALS = 6;
const INVALID_DETAIL_KEYS = 20;
/** The property that carries a feature's id through a mapshaper run. */
const ID_FIELD = 'GEOID';

type Position = readonly [number, number];
type Ring = readonly Position[];
type Polygon = readonly Ring[];

// ---------------------------------------------------------------------------------------------
// GeoJSON in and out

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toPosition(value: unknown): Position {
  if (!Array.isArray(value)) {
    return [Number.NaN, Number.NaN];
  }
  const [x, y] = value as unknown[];
  return [typeof x === 'number' ? x : Number.NaN, typeof y === 'number' ? y : Number.NaN];
}

function toPolygon(value: unknown): Polygon {
  if (!Array.isArray(value)) {
    return [];
  }
  return (value as unknown[]).map((ring) =>
    Array.isArray(ring) ? (ring as unknown[]).map(toPosition) : [],
  );
}

/** A GeoJSON geometry as MultiPolygon coordinates; null for a null, empty or non-polygon geometry. */
function toCoords(geometry: unknown): MultiPolygonCoords | null {
  if (!isRecord(geometry)) {
    return null;
  }
  const coordinates = geometry['coordinates'];
  let polygons: Polygon[] = [];
  switch (geometry['type']) {
    case 'Polygon':
      polygons = [toPolygon(coordinates)];
      break;
    case 'MultiPolygon':
      polygons = Array.isArray(coordinates) ? (coordinates as unknown[]).map(toPolygon) : [];
      break;
    case 'GeometryCollection': {
      const members = geometry['geometries'];
      polygons = Array.isArray(members)
        ? (members as unknown[]).flatMap((member) => toCoords(member) ?? [])
        : [];
      break;
    }
    default:
      return null;
  }
  const kept = polygons.filter((polygon) => polygon.length > 0);
  return kept.length === 0 ? null : kept;
}

/** The features of a FeatureCollection, a GeometryCollection, a Feature or a bare geometry. */
function features(json: unknown): { properties: Record<string, unknown>; geometry: unknown }[] {
  if (!isRecord(json)) {
    return [];
  }
  switch (json['type']) {
    case 'FeatureCollection': {
      const list = json['features'];
      return Array.isArray(list) ? (list as unknown[]).flatMap(features) : [];
    }
    case 'Feature':
      return [
        {
          properties: isRecord(json['properties']) ? json['properties'] : {},
          geometry: json['geometry'],
        },
      ];
    case 'GeometryCollection': {
      const list = json['geometries'];
      return Array.isArray(list)
        ? (list as unknown[]).map((geometry) => ({ properties: {}, geometry }))
        : [];
    }
    default:
      return [{ properties: {}, geometry: json }];
  }
}

function propertyValue(value: unknown): string | number | null {
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function featureCollection(
  items: readonly { id: string; coords: MultiPolygonCoords }[],
): Record<string, unknown> {
  return {
    type: 'FeatureCollection',
    features: items.map((item) => ({
      type: 'Feature',
      properties: { [ID_FIELD]: item.id },
      geometry: { type: 'MultiPolygon', coordinates: item.coords },
    })),
  };
}

async function runMapshaper(
  commands: string,
  inputs: Readonly<Record<string, string | Uint8Array | object>>,
): Promise<unknown> {
  const output = await mapshaper.applyCommands(commands, inputs);
  const file = output['out.json'];
  if (file === undefined) {
    throw new Error('mapshaper wrote no out.json');
  }
  const text = typeof file === 'string' ? file : Buffer.from(file).toString('utf8');
  return JSON.parse(text) as unknown;
}

/** The output of one run keyed by the id property, each its MultiPolygon or null. */
function coordsById(json: unknown): Map<string, MultiPolygonCoords | null> {
  const out = new Map<string, MultiPolygonCoords | null>();
  for (const feature of features(json)) {
    const id = feature.properties[ID_FIELD];
    if (typeof id === 'string') {
      out.set(id, toCoords(feature.geometry));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Step 1 and 2: reading and cleaning

/**
 * Why the coordinates are not a structurally valid MultiPolygon, or null when they are: at least
 * one polygon; every ring at least 4 positions, closed, finite, longitudes within -180 to 180 and
 * latitudes within -90 to 90.
 */
export function structureProblem(coords: MultiPolygonCoords): string | null {
  if (coords.length === 0) {
    return 'no polygon';
  }
  for (const polygon of coords) {
    if (polygon.length === 0) {
      return 'a polygon without rings';
    }
    for (const ring of polygon) {
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (ring.length < 4 || first === undefined || last === undefined) {
        return 'a ring of fewer than 4 positions';
      }
      if (first[0] !== last[0] || first[1] !== last[1]) {
        return 'an unclosed ring';
      }
      for (const [lng, lat] of ring) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return 'a coordinate that is not finite';
        }
        if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
          return 'a coordinate out of range';
        }
      }
    }
  }
  return null;
}

/**
 * A GeoJSON layer as features: the id and name from `fields` (GEOID and NAMELSAD by default); a
 * feature whose geometry is not a structurally valid MultiPolygon is listed in `invalid` by its id
 * and left out of `features`.
 */
export function featuresFromGeoJson(
  json: unknown,
  opts: { layer: string; fields?: { id: string; name: string } },
): { features: LayerFeature[]; invalid: string[] } {
  const fields = opts.fields ?? { id: 'GEOID', name: 'NAMELSAD' };
  const out: LayerFeature[] = [];
  const invalid: string[] = [];
  for (const feature of features(json)) {
    const id = feature.properties[fields.id];
    const name = feature.properties[fields.name];
    if (typeof id !== 'string' && typeof id !== 'number') {
      throw new LayerFieldError(opts.layer, fields.id);
    }
    if (typeof name !== 'string' && typeof name !== 'number') {
      throw new LayerFieldError(opts.layer, fields.name);
    }
    const properties: Record<string, string | number | null> = {};
    for (const [key, value] of Object.entries(feature.properties)) {
      properties[key] = propertyValue(value);
    }
    const coords = toCoords(feature.geometry);
    if (coords === null || structureProblem(coords) !== null) {
      invalid.push(String(id));
      continue;
    }
    out.push({ geoid: String(id), namelsad: String(name), properties, coords });
  }
  return { features: out, invalid };
}

async function readStream(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** The shapefile parts of the archive as mapshaper inputs `in.shp`, `in.shx`, `in.dbf`, ... */
async function shapefileInputs(zipPath: string): Promise<Record<string, Uint8Array>> {
  const names = (await listZip(zipPath)).map((entry) => entry.name);
  const shp = names.filter((name) => name.toLowerCase().endsWith('.shp'));
  const [only] = shp;
  if (only === undefined || shp.length !== 1) {
    throw new LayerArchiveError(`the archive holds ${String(shp.length)} .shp files, not one`);
  }
  const base = only.slice(0, -'.shp'.length);
  const inputs: Record<string, Uint8Array> = {};
  for (const part of SHAPEFILE_PARTS) {
    const name = names.find((entry) => entry.toLowerCase() === `${base}.${part}`.toLowerCase());
    if (name === undefined) {
      if (REQUIRED_PARTS.has(part)) {
        throw new LayerArchiveError(`the archive has no .${part} file`);
      }
      continue;
    }
    inputs[`in.${part}`] = await readStream(await openZipEntry(zipPath, name));
  }
  return inputs;
}

function stateFilter(stateFips: string | null, field = 'STATEFP'): string {
  if (stateFips === null) {
    return '';
  }
  if (!FIPS.test(stateFips)) {
    throw new TypeError('a state FIPS code is two digits');
  }
  return ` -filter "${field}=='${stateFips}'"`;
}

/**
 * PIPE-geometry steps 1 and 2: the layer's shapefile from its archive, filtered to the state when
 * `stateFips` is given (a national file), cleaned once, as features in EPSG:4326 (NAD83 taken as
 * WGS84 with no datum shift, P8-12). `fields` names the id, name and state fields of a layer that
 * writes them with a year suffix.
 */
export async function readLayer(
  zipPath: string,
  layer: LayerId,
  opts: { stateFips: string | null; fields?: { id: string; name: string; state: string } },
): Promise<{ features: LayerFeature[]; invalid: string[] }> {
  const inputs = await shapefileInputs(zipPath);
  const json = await runMapshaper(
    `-i in.shp encoding=utf8 ${INPUT_PRECISION}${stateFilter(opts.stateFips, opts.fields?.state)} -clean -o out.json format=geojson ${OUTPUT_PRECISION}`,
    inputs,
  );
  return featuresFromGeoJson(json, {
    layer,
    ...(opts.fields === undefined ? {} : { fields: opts.fields }),
  });
}

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/**
 * Steps 1 and 2 for a layer that arrives as GeoJSON (a registered ward layer): cleaned once,
 * optionally dissolved by `dissolveFields`, and the id and name read from the fields given.
 */
export async function readGeoJsonLayer(
  json: object,
  opts: {
    layer: string;
    fields: { id: string; name: string };
    dissolveFields?: readonly string[];
  },
): Promise<{ features: LayerFeature[]; invalid: string[] }> {
  const dissolve = opts.dissolveFields?.filter((field) => field.length > 0) ?? [];
  let dissolveCmd = '';
  if (dissolve.length > 0) {
    for (const field of dissolve) {
      if (!FIELD_NAME.test(field)) {
        throw new LayerFieldError(opts.layer, field);
      }
    }
    dissolveCmd = ` -dissolve fields=${dissolve.join(',')}`;
  }
  const cleaned = await runMapshaper(
    `-i layer.json ${INPUT_PRECISION} -clean${dissolveCmd} -o out.json format=geojson ${OUTPUT_PRECISION}`,
    { 'layer.json': json },
  );
  return featuresFromGeoJson(cleaned, opts);
}

// ---------------------------------------------------------------------------------------------
// Steps 3 to 8

/** Precinct splits may have disconnected parts and repeated split labels.
 * Clean once, then dissolve by the publisher's precinct field, keeping all parts. */
export async function dissolvePrecincts(json: object) {
  const layer = await runMapshaper(
    `-i layer.json ${INPUT_PRECISION} -clean -dissolve Precinct -o out.json format=geojson ${OUTPUT_PRECISION}`,
    { 'layer.json': json },
  );
  return featuresFromGeoJson(layer, {
    layer: 'precincts',
    fields: { id: 'Precinct', name: 'Precinct' },
  });
}

/** The Council's 26P shapefile uses NAD83 Lambert Conformal Conic in
 * meters. Reproject with its own .prj before precision rounding. */
export async function readTexasPrecinctShape(zipPath: string, counties: readonly string[]) {
  if (!counties.length || counties.some((c) => !/^48\d{3}$/u.test(c)))
    throw Error('Invalid Texas county');
  const numbers = counties.map((c) => Number(c.slice(2))).join(',');
  const layer = await runMapshaper(
    `-i in.shp encoding=utf8 -filter "[${numbers}].indexOf(CNTY)>=0" -proj wgs84 -clean rewind allow-overlaps -o out.json format=geojson ${OUTPUT_PRECISION}`,
    await shapefileInputs(zipPath),
  );
  return featuresFromGeoJson(layer, {
    layer: 'Texas primary precincts',
    fields: { id: 'PCTKEY', name: 'PREC' },
  });
}

/** The statewide precinct archive has multiple polygon records for a single
 * Whatcom precinct. Use the state's unique code across county lines. The
 * source and the post-dissolve identifier/name set are pinned by the reader. */
export async function readWashingtonPrecinctShape(zipPath: string) {
  const inputs = await shapefileInputs(zipPath);
  // Repair winding before rounding coordinates. One Pierce polygon is
  // reversed in the source. Dissolving the entire state drops valid features.
  const layer = await runMapshaper(
    `-i in.shp encoding=utf8 -clean rewind allow-overlaps -o out.json format=geojson fix-geometry`,
    inputs,
  );
  const entries = features(layer);
  const shared = entries.filter((f) => f.properties['St_Code'] === 'WM00000239');
  if (
    shared.length !== 2 ||
    shared.some(
      (f) =>
        f.properties['County'] !== '53073' ||
        String(f.properties['PrecinctNa']) !== '239' ||
        Number(f.properties['PrecinctNu']) !== 239,
    )
  )
    throw Error('Unrecognized Whatcom precinct parts');
  const merged = await runMapshaper(
    `-i split.json ${INPUT_PRECISION} -dissolve St_Code copy-fields=County,PrecinctNu,PrecinctNa -o out.json format=geojson ${OUTPUT_PRECISION}`,
    {
      'split.json': {
        type: 'FeatureCollection',
        features: shared.map((f) => ({ type: 'Feature', ...f })),
      },
    },
  );
  const combined = features(merged);
  if (combined.length !== 1) throw Error('Whatcom precinct not assembled');
  return featuresFromGeoJson(
    {
      type: 'FeatureCollection',
      features: entries
        .filter((f) => f.properties['St_Code'] !== 'WM00000239')
        .concat(combined)
        .map((f) => ({ type: 'Feature', ...f })),
    },
    { layer: 'Washington precincts', fields: { id: 'St_Code', name: 'PrecinctNa' } },
  );
}

/** Step 3: the published shape as hex WKB and the SHA-256 of its bytes (02 T-districts). */
export function lookupProducts(f: LayerFeature): { lookup_wkb: string; geom_hash: string } {
  const wkb = multiPolygonToWkb(f.coords);
  return { lookup_wkb: toHex(wkb), geom_hash: geomHash(wkb) };
}

/** Step 4: the state's land, from `cb_2025_us_state_500k`, dissolved into one shape. */
export async function buildLandMask(
  maskZipPath: string,
  stateFips: string,
): Promise<MultiPolygonCoords> {
  const inputs = await shapefileInputs(maskZipPath);
  const json = await runMapshaper(
    `-i in.shp encoding=utf8${stateFilter(stateFips)} -dissolve -o out.json format=geojson`,
    inputs,
  );
  return features(json).flatMap((feature) => toCoords(feature.geometry) ?? []);
}

/**
 * Step 5: the whole layer clipped to the land mask and simplified at about 10 m in one run, so a
 * boundary two features share is simplified once (D-208). Null for a feature whose clipped shape
 * is empty.
 */
export async function displayLayer(
  layerFeatures: readonly LayerFeature[],
  mask: MultiPolygonCoords,
): Promise<ReadonlyMap<string, MultiPolygonCoords | null>> {
  const out = new Map<string, MultiPolygonCoords | null>();
  for (const f of layerFeatures) {
    out.set(f.geoid, null);
  }
  if (layerFeatures.length === 0 || mask.length === 0) {
    return out;
  }
  const json = await runMapshaper(
    '-i layer.json -clip mask.json -simplify interval=10 keep-shapes -o out.json format=geojson',
    {
      'layer.json': featureCollection(
        layerFeatures.map((f) => ({ id: f.geoid, coords: f.coords })),
      ),
      'mask.json': featureCollection([{ id: 'mask', coords: mask }]),
    },
  );
  for (const [id, coords] of coordsById(json)) {
    if (out.has(id)) {
      out.set(id, coords);
    }
  }
  return out;
}

/** Step 5's second run: features simplified the same way with no clip. */
async function simplifyUnclipped(
  items: readonly { id: string; coords: MultiPolygonCoords }[],
): Promise<Map<string, MultiPolygonCoords | null>> {
  if (items.length === 0) {
    return new Map();
  }
  return coordsById(
    await runMapshaper(
      '-i layer.json -simplify interval=10 keep-shapes -o out.json format=geojson',
      {
        'layer.json': featureCollection(items),
      },
    ),
  );
}

/**
 * Step 6: in Alaska (`02`) every longitude east of 0 becomes longitude minus 360, so the Aleutians
 * sit beside the mainland; other states are unchanged. Used for the outline and the label point
 * only, never for the WKB.
 */
export function shiftForAlaska(coords: MultiPolygonCoords, stateFips: string): MultiPolygonCoords {
  if (stateFips !== ALASKA_FIPS) {
    return coords;
  }
  return coords.map((polygon) =>
    polygon.map((ring) =>
      ring.map(([lng, lat]): [number, number] => [lng > 0 ? lng - 360 : lng, lat]),
    ),
  );
}

/** Rounds half away from zero to `places` decimals; -0 becomes 0. */
function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  const rounded = (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
  return rounded === 0 ? 0 : rounded;
}

/** Step 8 for many shapes in one run: `-points inner`, back into -180 to 180, 6 decimals. */
async function labelPoints(
  items: readonly { id: string; coords: MultiPolygonCoords }[],
): Promise<Map<string, [number, number] | null>> {
  const out = new Map<string, [number, number] | null>();
  if (items.length === 0) {
    return out;
  }
  const json = await runMapshaper('-i layer.json -points inner -o out.json format=geojson', {
    'layer.json': featureCollection(items),
  });
  for (const feature of features(json)) {
    const id = feature.properties[ID_FIELD];
    const geometry = feature.geometry;
    if (typeof id !== 'string') {
      continue;
    }
    if (!isRecord(geometry) || geometry['type'] !== 'Point') {
      out.set(id, null);
      continue;
    }
    const [lng, lat] = toPosition(geometry['coordinates']);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      out.set(id, null);
      continue;
    }
    out.set(id, [
      roundTo(lng < -180 ? lng + 360 : lng, LABEL_DECIMALS),
      roundTo(lat, LABEL_DECIMALS),
    ]);
  }
  return out;
}

/** Step 8: an interior point of the shape as `[lng, lat]`, within -180 to 180. */
export async function labelPoint(coords: MultiPolygonCoords): Promise<[number, number]> {
  const point = (await labelPoints([{ id: 'label', coords }])).get('label');
  if (point === undefined || point === null) {
    throw new Error('mapshaper found no interior point');
  }
  return point;
}

async function dissolve(shapes: readonly MultiPolygonCoords[]): Promise<MultiPolygonCoords> {
  const json = await runMapshaper('-i layer.json -dissolve -o out.json format=geojson', {
    'layer.json': featureCollection(shapes.map((coords, i) => ({ id: String(i), coords }))),
  });
  return features(json).flatMap((feature) => toCoords(feature.geometry) ?? []);
}

// ---------------------------------------------------------------------------------------------
// Steps 9 and 10

/**
 * Step 9 (P8-12): the SHA-256 hex of `fallback:` and the via keys sorted in byte order, joined by
 * a comma, so a changed stand-in set marks the district changed.
 */
export function fallbackGeomHash(viaKeys: readonly string[]): string {
  const sorted = [...viaKeys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return createHash('sha256')
    .update(`fallback:${sorted.join(',')}`, 'utf8')
    .digest('hex');
}

/**
 * Step 9: an approximate or fallback district has the outline and label point of its stand-in
 * area: the one via district's own, or those of the dissolve of all the via districts' display
 * geometry. It has no WKB of its own.
 */
export async function fallbackGeometry(
  viaRows: readonly GeometryRow[],
  viaDisplay: readonly MultiPolygonCoords[],
): Promise<Pick<GeometryRow, 'outline_svg' | 'outline_bbox' | 'label_point'>> {
  const [only] = viaRows;
  if (only === undefined) {
    throw new TypeError('a fallback district stands in through at least one via district');
  }
  if (viaRows.length === 1) {
    return {
      outline_svg: only.outline_svg,
      outline_bbox: only.outline_bbox,
      label_point: only.label_point,
    };
  }
  const area = await dissolve(viaDisplay);
  if (area.length === 0) {
    return { outline_svg: null, outline_bbox: null, label_point: null };
  }
  const outline = outlineFor(area);
  return {
    outline_svg: outline?.outline_svg ?? null,
    outline_bbox: outline?.outline_bbox ?? null,
    label_point: await labelPoint(area),
  };
}

/**
 * Step 10: the dissolve of the counties' lookup geometry for the lookup WKB and hash, and
 * of their display geometry for the display WKB (a county with no display geometry takes its
 * lookup geometry), then the outline and label point. The caller writes `geometry_quality: 'exact'`.
 */
export async function countyUnion(
  key: string,
  counties: readonly { lookup: MultiPolygonCoords; display: MultiPolygonCoords | null }[],
  stateFips: string,
): Promise<GeometryRow> {
  if (counties.length === 0) {
    throw new TypeError('a county union names at least one county');
  }
  const lookup = await dissolve(counties.map((county) => county.lookup));
  const display = await dissolve(counties.map((county) => county.display ?? county.lookup));
  const lookupWkb = multiPolygonToWkb(lookup);
  const shifted = shiftForAlaska(display, stateFips);
  const outline = outlineFor(shifted);
  return BGeometrySchema.parse({
    source_key: key,
    lookup_wkb: toHex(lookupWkb),
    display_wkb: toHex(multiPolygonToWkb(display)),
    label_point: await labelPoint(shifted),
    outline_svg: outline?.outline_svg ?? null,
    outline_bbox: outline?.outline_bbox ?? null,
    geom_hash: geomHash(lookupWkb),
  });
}

// ---------------------------------------------------------------------------------------------
// Step 11: the state driver

/**
 * Every wanted exact district's geometry row (steps 3 to 8), layer by layer. `display` holds each
 * wanted key's display geometry (null for a key whose feature is missing or invalid); `checks`
 * carries `geometry_valid`; `droppedOutlines` the keys whose outline was null; `unclippedDisplay`
 * the keys whose display geometry was simplified without the land clip, because their clipped
 * shape was empty.
 */
export async function buildGeometryRows(input: {
  stateFips: string;
  layers: ReadonlyMap<LayerId, readonly LayerFeature[]>;
  mask: MultiPolygonCoords;
  wanted: ReadonlyMap<string, { layer: LayerId; geoid: string }>;
}): Promise<{
  rows: Map<string, GeometryRow>;
  display: Map<string, MultiPolygonCoords | null>;
  checks: GeometryCheck[];
  droppedOutlines: string[];
  unclippedDisplay: string[];
}> {
  const byLayer = new Map<LayerId, { key: string; geoid: string }[]>();
  for (const [key, { layer, geoid }] of [...input.wanted].sort(([a], [b]) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)),
  )) {
    const list = byLayer.get(layer) ?? [];
    list.push({ key, geoid });
    byLayer.set(layer, list);
  }

  const rows = new Map<string, GeometryRow>();
  const display = new Map<string, MultiPolygonCoords | null>();
  const invalid: string[] = [];
  const droppedOutlines: string[] = [];
  const unclippedDisplay: string[] = [];

  for (const [layer, wanted] of byLayer) {
    const layerFeatures = (input.layers.get(layer) ?? []).filter(
      (f) => structureProblem(f.coords) === null,
    );
    const byGeoid = new Map(layerFeatures.map((f) => [f.geoid, f]));
    const found: { key: string; feature: LayerFeature }[] = [];
    for (const { key, geoid } of wanted) {
      const feature = byGeoid.get(geoid);
      if (feature === undefined) {
        invalid.push(key);
        display.set(key, null);
      } else {
        found.push({ key, feature });
      }
    }
    if (found.length === 0) {
      continue;
    }

    const clipped = await displayLayer(layerFeatures, input.mask);
    const shapes = new Map<string, MultiPolygonCoords>();
    const empty: { id: string; coords: MultiPolygonCoords }[] = [];
    for (const { key, feature } of found) {
      const shape = clipped.get(feature.geoid) ?? null;
      if (shape === null) {
        empty.push({ id: key, coords: feature.coords });
      } else {
        shapes.set(key, shape);
      }
    }
    for (const [key, shape] of await simplifyUnclipped(empty)) {
      if (shape === null) {
        throw new Error(`no display geometry for ${key}`);
      }
      shapes.set(key, shape);
      unclippedDisplay.push(key);
    }

    const shifted = found.map(({ key }) => {
      const shape = shapes.get(key);
      if (shape === undefined) {
        throw new Error(`no display geometry for ${key}`);
      }
      return { id: key, coords: shiftForAlaska(shape, input.stateFips) };
    });
    const labels = await labelPoints(shifted);
    for (const [i, { key, feature }] of found.entries()) {
      const shape = shapes.get(key);
      const forOutline = shifted[i];
      if (shape === undefined || forOutline === undefined) {
        throw new Error(`no display geometry for ${key}`);
      }
      const { lookup_wkb, geom_hash } = lookupProducts(feature);
      const outline = outlineFor(forOutline.coords);
      if (outline === null) {
        droppedOutlines.push(key);
      }
      rows.set(
        key,
        BGeometrySchema.parse({
          source_key: key,
          lookup_wkb,
          display_wkb: toHex(multiPolygonToWkb(shape)),
          label_point: labels.get(key) ?? null,
          outline_svg: outline?.outline_svg ?? null,
          outline_bbox: outline?.outline_bbox ?? null,
          geom_hash,
        }),
      );
      display.set(key, shape);
    }
  }

  const passed = invalid.length === 0;
  const detail = passed
    ? `${String(rows.size)} wanted features valid`
    : `${String(invalid.length)} wanted features missing or invalid: ${invalid
        .slice(0, INVALID_DETAIL_KEYS)
        .join(', ')}`;
  return {
    rows,
    display,
    checks: [{ name: 'geometry_valid', passed, detail }],
    droppedOutlines,
    unclippedDisplay: unclippedDisplay.sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// The nation (PIPE-base-load's national step, D-943)

/** The FIPS codes of the 50 states and DC, whose union is the nation; no territory. */
export const NATION_STATE_FIPS: readonly string[] = PIPELINE_STATES.map((row) => row.fips);

/** A union the scratch database could not make, or output the reader does not define. */
export class NationUnionError extends Error {
  override readonly name = 'NationUnionError';
}

/**
 * The cartographic boundary file's features (`cb_2025_us_state_500k`, the land mask), every
 * state and territory, cleaned once (steps 1 and 2); the id is GEOID, the name NAME.
 */
export async function readMaskStates(
  maskZipPath: string,
): Promise<{ features: LayerFeature[]; invalid: string[] }> {
  const inputs = await shapefileInputs(maskZipPath);
  const json = await runMapshaper(
    `-i in.shp encoding=utf8 -clean -o out.json format=geojson ${OUTPUT_PRECISION}`,
    inputs,
  );
  return featuresFromGeoJson(json, { layer: 'cb-state', fields: { id: 'GEOID', name: 'NAME' } });
}

function sqlLiteral(value: string): string {
  if (!/^\d{2}$/.test(value)) {
    throw new TypeError('a state FIPS code is two digits');
  }
  return `'${value}'`;
}

/**
 * The SQL that unions the listed states' features of the `states` table into one MultiPolygon and
 * writes `<states unioned>,<valid>,<hex WKB>` as one CSV line: `ST_Union` over the features whose
 * GEOID is one of `stateFips` (the 50 states and DC by default), so a territory never joins it.
 */
export function nationUnionSql(stateFips: readonly string[] = NATION_STATE_FIPS): string {
  const list = stateFips.map(sqlLiteral).join(', ');
  return [
    `create table nation as select count(*)::int as n, st_multi(st_collectionextract(st_union(st_makevalid(geom)), 3)) as geom from states where geoid in (${list});`,
    "\\copy (select n, st_isvalid(geom), encode(st_asbinary(geom, 'NDR'), 'hex') from nation) to stdout with (format csv)",
    '',
  ].join('\n');
}

function csvField(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

/** The whole psql script: the table, the features as CSV lines read by `\copy ... from stdin`, the union. */
export function nationUnionScript(
  features: readonly LayerFeature[],
  stateFips: readonly string[] = NATION_STATE_FIPS,
): string {
  const lines = [
    'create table states (geoid text primary key, wkb text not null);',
    '\\copy states (geoid, wkb) from stdin with (format csv)',
    ...features.map((f) => `${csvField(f.geoid)},${csvField(toHex(multiPolygonToWkb(f.coords)))}`),
    '\\.',
    'alter table states add column geom geometry(MultiPolygon, 4326);',
    "update states set geom = st_multi(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326));",
  ];
  return `${lines.join('\n')}\n${nationUnionSql(stateFips)}`;
}

/** Reads the union's one CSV line: how many states it joined, whether PostGIS finds it valid, the shape. */
export function parseNationUnion(stdout: string): {
  states: number;
  valid: boolean;
  coords: MultiPolygonCoords;
} {
  const records: string[][] = parse(stdout, { relax_column_count: true });
  const [record] = records;
  const [n, valid, hex] = record ?? [];
  if (
    records.length !== 1 ||
    n === undefined ||
    !/^\d+$/.test(n) ||
    (valid !== 't' && valid !== 'f') ||
    hex === undefined ||
    !/^[0-9a-f]+$/.test(hex)
  ) {
    throw new NationUnionError('psql wrote no union the nation step defines');
  }
  return { states: Number(n), valid: valid === 't', coords: multiPolygonFromWkbHex(hex) };
}

const STDERR_DETAIL_CHARS = 300;

/** Runs a psql script given on standard input against `database`; resolves to its standard output. */
function psqlScript(database: string, script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', ['-v', 'ON_ERROR_STOP=1', '-X', '-q', '-d', database], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.stdin.on('error', () => undefined);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8'));
        return;
      }
      // The first line only, and never a COPY context line, which quotes data.
      const first = Buffer.concat(err).toString('utf8').split('\n', 1)[0] ?? '';
      reject(
        new NationUnionError(
          `psql exited with code ${String(code)}: ${(/\bCOPY\b/.test(first) ? '' : first).slice(0, STDERR_DETAIL_CHARS)}`,
        ),
      );
    });
    child.stdin.end(script);
  });
}

/** `pipeline_scratch_nus_<run id with every character outside a-z, 0-9 and _ as _>`, checked. */
export function nationScratchName(runId: string): string {
  const name = `pipeline_scratch_nus_${runId.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
  assertScratchDbName(name);
  return name;
}

/**
 * The union of the 50 states' and DC's features in a throwaway PostGIS database on the scratch
 * server (the pipeline's one database, never an app database): created, used and dropped whether
 * the union succeeded or not.
 */
export async function runNationUnion(
  features: readonly LayerFeature[],
  opts: { readonly server: string; readonly runId: string; readonly log?: Logger },
): Promise<{ states: number; valid: boolean; coords: MultiPolygonCoords }> {
  const name = nationScratchName(opts.runId);
  const url = new URL(opts.server);
  url.pathname = `/${encodeURIComponent(name)}`;
  url.search = '';
  const started = Date.now();
  await createScratchDb(name, opts.server);
  try {
    await psqlScript(url.href, 'create extension postgis;\n');
    const result = parseNationUnion(await psqlScript(url.href, nationUnionScript(features)));
    opts.log?.info('nation.union', {
      states: result.states,
      valid: result.valid,
      durationMs: Date.now() - started,
    });
    return result;
  } finally {
    await dropScratchDb(name, opts.server);
  }
}

/**
 * The nation's geometry row (steps 3 to 8 over the union): the union as lookup geometry and hash;
 * as display geometry the union simplified at about 10 m (the land mask is the union itself, so
 * there is nothing to clip); the outline and label point with the Aleutians east of 180 shifted
 * beside the mainland (step 6's rule for Alaska, the only state with land east of 0).
 */
export async function nationGeometryRow(
  key: string,
  coords: MultiPolygonCoords,
): Promise<GeometryRow> {
  const simplified = coordsById(
    await runMapshaper(
      '-i layer.json -simplify interval=10 keep-shapes -o out.json format=geojson',
      {
        'layer.json': featureCollection([{ id: key, coords }]),
      },
    ),
  ).get(key);
  if (simplified === undefined || simplified === null) {
    throw new NationUnionError('the union has no display geometry');
  }
  const lookupWkb = multiPolygonToWkb(coords);
  const shifted = shiftForAlaska(simplified, ALASKA_FIPS);
  const outline = outlineFor(shifted);
  return BGeometrySchema.parse({
    source_key: key,
    lookup_wkb: toHex(lookupWkb),
    display_wkb: toHex(multiPolygonToWkb(simplified)),
    label_point: await labelPoint(shifted),
    outline_svg: outline?.outline_svg ?? null,
    outline_bbox: outline?.outline_bbox ?? null,
    geom_hash: geomHash(lookupWkb),
  });
}
