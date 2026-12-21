import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import {
  MULTNOMAH,
  LANE,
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

// Lane publishes one polygon or multipolygon per precinct. OBJECTID identifies
// the feature within this layer alone. The ballot code is the persistent key.
export async function laneLayer(
  bytes: Buffer,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  if (createHash('sha256').update(bytes).digest('hex') !== LANE.sha256)
    throw Error('Lane precinct map requires review');
  const raw = featuresFromGeoJson(JSON.parse(bytes.toString('utf8')), {
    layer: 'Lane',
    fields: { id: 'precntnum', name: 'precntnum' },
  });
  if (raw.invalid.length) throw Error('Invalid Lane district');
  const inputs = [],
    districts = [];
  for (const f of raw.features.sort((a, b) =>
    a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0,
  )) {
    const key = LANE.prefix + f.geoid;
    const { lookup_wkb, geom_hash } = lookupProducts(f);
    districts.push(
      exactDistrictRow(
        { key, name: laneTitle(f.geoid), jurisdictionKey: 'state:OR', level: 'special' },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key, lookupWkbHex: lookup_wkb });
  }
  if (!completeOregonCounty(LANE.county, districts)) throw Error('Incomplete Lane precinct map');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '41', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  )
    throw Error('Lane geometry failed validation');
  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [{ county_geoid: LANE.county, actual: districts.length, pseudo: 0 }],
    counters: { 'precinct:county': districts.length },
    check,
    used: [[LANE.dataset, LANE.edition]],
  };
}

export async function readOregonLayers(
  ctx: RunContext,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const first = await readMultnomahLayer(ctx, mask);
  const file = await ensureDatasetFile(ctx, {
    dataset: LANE.dataset,
    edition: LANE.edition,
    url: LANE_QUERY,
    sourceUrl: LANE.mapPage,
    file: 'lane-precincts.geojson',
    maxBytes: 8_000_000,
    class: 'api',
    expectContentType: GEOJSON,
  });
  if (!('key' in file)) throw Error('Lane precinct map unavailable');
  const chunks: Buffer[] = [];
  for await (const chunk of await openDatasetFile(ctx, file.key))
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  const second = await laneLayer(Buffer.concat(chunks), mask);
  return combineOregonLayers(first, second);
}
export function combineOregonLayers(
  first: VotingDistrictLayer,
  second: VotingDistrictLayer,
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
      detail: 'Multnomah ' + first.check.detail + ', Lane ' + second.check.detail,
    },
  };
}
