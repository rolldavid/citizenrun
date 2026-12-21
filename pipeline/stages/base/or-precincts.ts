import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import {
  MULTNOMAH,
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
