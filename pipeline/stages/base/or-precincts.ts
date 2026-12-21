import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import {
  MULTNOMAH,
  LANE,
  MARION,
  marionTitle,
  completeOregonCounty,
  laneTitle,
  completeMultnomah,
  multnomahCodes,
  multnomahTitle,
} from '../../sources/or-precincts.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { exactDistrictRow } from './districts.ts';
import { dissolvePrecincts, featuresFromGeoJson, lookupProducts } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdGeometryRows } from './vtd.ts';
import { GEOJSON } from './wards.ts';

export const MULTNOMAH_QUERY =
  MULTNOMAH.layer +
  '/query?where=1%3D1&outFields=OBJECTID%2CPrecinct%2CSplit&orderByFields=OBJECTID&returnGeometry=true&outSR=4326&f=geojson';

// Pin both the reviewed input and the actual per-code lookup shapes. A
// changed or partial layer must not replace a previously published map.
export async function multnomahLayer(
  bytes: Buffer,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  if (createHash('sha256').update(bytes).digest('hex') !== MULTNOMAH.sha256)
    throw Error('Multnomah precinct map requires review');
  const layer: unknown = JSON.parse(bytes.toString('utf8'));
  if (!layer || typeof layer !== 'object') throw Error('Missing Multnomah precinct map');
  const raw = featuresFromGeoJson(layer, {
    layer: 'Multnomah',
    fields: { id: 'OBJECTID', name: 'Precinct' },
  });
  if (
    raw.invalid.length ||
    raw.features.length !== 300 ||
    new Set(raw.features.map((f) => f.geoid)).size !== 300 ||
    raw.features.some((f) => !multnomahCodes.includes(f.namelsad))
  )
    throw Error('Invalid Multnomah split');
  const result = await dissolvePrecincts(layer);
  if (result.invalid.length) throw Error('Invalid Multnomah district');
  const districts = [],
    inputs = [];
  for (const f of result.features.sort((a, b) =>
    a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0,
  )) {
    const key = MULTNOMAH.prefix + f.geoid;
    const { lookup_wkb, geom_hash } = lookupProducts(f);
    districts.push(
      exactDistrictRow(
        { key, name: multnomahTitle(f.geoid), jurisdictionKey: 'state:OR', level: 'special' },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key, lookupWkbHex: lookup_wkb });
  }
  if (!completeMultnomah(districts)) throw Error('Incomplete Multnomah precinct map');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '41', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  )
    throw Error('Multnomah geometry failed validation');
  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [{ county_geoid: MULTNOMAH.county, actual: districts.length, pseudo: 0 }],
    counters: { 'precinct:county': districts.length, 'precinct:splits': raw.features.length },
    check,
    used: [[MULTNOMAH.dataset, MULTNOMAH.edition]],
  };
}

export async function readMultnomahLayer(ctx: RunContext, mask: MultiPolygonCoords) {
  const file = await ensureDatasetFile(ctx, {
    dataset: MULTNOMAH.dataset,
    edition: MULTNOMAH.edition,
    url: MULTNOMAH_QUERY,
    sourceUrl: MULTNOMAH.mapPage,
    file: 'precinct-splits.geojson',
    maxBytes: 4000000,
    class: 'api',
    expectContentType: GEOJSON,
  });
  if (!('key' in file)) throw Error('Multnomah precinct map unavailable');
  const chunks: Buffer[] = [];
  for await (const chunk of await openDatasetFile(ctx, file.key))
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return multnomahLayer(Buffer.concat(chunks), mask);
}

export const LANE_QUERY =
  LANE.layer +
  '/query?where=1%3D1&outFields=OBJECTID%2Cprecntnum&orderByFields=OBJECTID&returnGeometry=true&outSR=4326&f=geojson';

export const MARION_QUERY =
  MARION.layer +
  '/query?where=1%3D1&outFields=OBJECTID%2CPrecinct&orderByFields=OBJECTID&returnGeometry=true&outSR=4326&f=geojson';

const lane = {
  map: LANE,
  url: LANE_QUERY,
  title: laneTitle,
  field: 'precntnum',
  label: 'Lane',
  file: 'lane-precincts.geojson',
} as const;
const marion = {
  map: MARION,
  url: MARION_QUERY,
  title: marionTitle,
  field: 'Precinct',
  label: 'Marion',
  file: 'marion-precincts.geojson',
} as const;
type County = typeof lane | typeof marion;

export const laneLayer = (bytes: Buffer, mask: MultiPolygonCoords) =>
  countyLayer(lane, bytes, mask);
export const marionLayer = (bytes: Buffer, mask: MultiPolygonCoords) =>
  countyLayer(marion, bytes, mask);

// One polygon or multipolygon per precinct. OBJECTID identifies
// the feature within this layer alone. The ballot code is the persistent key.
async function countyLayer(
  { map, title, field, label }: County,
  bytes: Buffer,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  if (createHash('sha256').update(bytes).digest('hex') !== map.sha256)
    throw Error(label + ' precinct map requires review');
  const raw = featuresFromGeoJson(JSON.parse(bytes.toString('utf8')), {
    layer: label,
    fields: { id: field, name: field },
  });
  if (raw.invalid.length) throw Error('Invalid ' + label + ' district');
  const inputs = [],
    districts = [];
  for (const f of raw.features.sort((a, b) =>
    a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0,
  )) {
    const key = map.prefix + f.geoid;
    const { lookup_wkb, geom_hash } = lookupProducts(f);
    districts.push(
      exactDistrictRow(
        { key, name: title(f.geoid), jurisdictionKey: 'state:OR', level: 'special' },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key, lookupWkbHex: lookup_wkb });
  }
  if (!completeOregonCounty(map.county, districts))
    throw Error('Incomplete ' + label + ' precinct map');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '41', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  )
    throw Error(label + ' geometry failed validation');
  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [{ county_geoid: map.county, actual: districts.length, pseudo: 0 }],
    counters: { 'precinct:county': districts.length },
    check,
    used: [[map.dataset, map.edition]],
  };
}

export async function readOregonLayers(
  ctx: RunContext,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const first = await readMultnomahLayer(ctx, mask);
  const both = combineOregonLayers(first, await readCounty(ctx, mask, lane));
  return combineOregonLayers(both, await readCounty(ctx, mask, marion), 'Marion');
}

async function readCounty(ctx: RunContext, mask: MultiPolygonCoords, county: County) {
  const { map } = county;
  const file = await ensureDatasetFile(ctx, {
    dataset: map.dataset,
    edition: map.edition,
    url: county.url,
    sourceUrl: map.mapPage,
    file: county.file,
    maxBytes: 8_000_000,
    class: 'api',
    expectContentType: GEOJSON,
  });
  if (!('key' in file)) throw Error(county.label + ' precinct map unavailable');
  const chunks: Buffer[] = [];
  for await (const chunk of await openDatasetFile(ctx, file.key))
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return countyLayer(county, Buffer.concat(chunks), mask);
}
export function combineOregonLayers(
  first: VotingDistrictLayer,
  second: VotingDistrictLayer,
  label: 'Lane' | 'Marion' = 'Lane',
): VotingDistrictLayer {
  const counters = { ...first.counters };
  for (const [key, value] of Object.entries(second.counters))
    counters[key] = (counters[key] ?? 0) + value;
  return {
    districts: [...first.districts, ...second.districts],
    geometry: [...first.geometry, ...second.geometry],
    counties: [...first.counties, ...second.counties].sort((a, b) =>
      a.county_geoid.localeCompare(b.county_geoid),
    ),
    used: [...first.used, ...second.used],
    counters,
    check: {
      passed: first.check.passed && second.check.passed,
      detail:
        (label === 'Lane' ? 'Multnomah ' : '') +
        first.check.detail +
        ', ' +
        label +
        ' ' +
        second.check.detail,
    },
  };
}
