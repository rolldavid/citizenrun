import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { RunContext } from '../../lib/runner.ts';
import { datasetTempFile, ensureDatasetFile } from '../../sources/dataset.ts';
import {
  completeTexas,
  TX_26P,
  texasTitle,
  texasKey,
  texasCounties,
} from '../../sources/tx-precincts.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { exactDistrictRow } from './districts.ts';
import { readTexasPrecinctShape, lookupProducts } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdGeometryRows } from './vtd.ts';

export function texasIdentifier(properties: Readonly<Record<string, string | number | null>>) {
  const countyNumber = properties['CNTY'],
    code = properties['PREC'],
    id = properties['PCTKEY'];
  if (
    typeof countyNumber !== 'number' ||
    !Number.isInteger(countyNumber) ||
    typeof code !== 'string' ||
    id !== String(countyNumber) + code
  )
    return null;
  const county = '48' + String(countyNumber).padStart(3, '0');
  const key = texasKey(county, code);
  return key ? { county, key, code } : null;
}
export async function texasLayer(
  path: string,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer);
  if (digest.digest('hex') !== TX_26P.shapeHash)
    throw Error('Texas precinct archive changed. Review before switching maps.');
  const raw = await readTexasPrecinctShape(path, [...texasCounties]);
  if (raw.invalid.length || raw.features.length !== TX_26P.count)
    throw Error('Invalid Texas precinct inventory');
  const districts = [],
    inputs = [];
  const counts = new Map<string, number>();
  for (const f of raw.features.sort((a, b) =>
    a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0,
  )) {
    const seat = texasIdentifier(f.properties);
    if (!seat) throw Error('Inconsistent Texas precinct identifiers');
    const { key, county, code } = seat;
    const { lookup_wkb, geom_hash } = lookupProducts(f);
    districts.push(
      exactDistrictRow(
        { key, name: texasTitle(code), jurisdictionKey: 'state:TX', level: 'special' },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key, lookupWkbHex: lookup_wkb });
    counts.set(county, (counts.get(county) ?? 0) + 1);
  }
  if (counts.size !== texasCounties.size || !completeTexas(districts))
    throw Error('Texas precinct identity or geometry mismatch');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '48', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    shaped.rows.size !== districts.length ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  )
    throw Error('Texas precinct map failed validation');
  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [...counts]
      .sort()
      .map(([county_geoid, actual]) => ({ county_geoid, actual, pseudo: 0 })),
    counters: { 'precinct:tx-tlc': districts.length, 'precinct:tx-counties': counts.size },
    check,
    used: [[TX_26P.dataset, TX_26P.edition]],
  };
}

export async function readTexasLayer(ctx: RunContext, mask: MultiPolygonCoords) {
  const file = await ensureDatasetFile(ctx, {
    dataset: TX_26P.dataset,
    edition: TX_26P.edition,
    url: TX_26P.shape,
    sourceUrl: TX_26P.source,
    file: 'precincts26p.zip',
    maxBytes: 50_000_000,
    expectContentType: /^application\/(zip|x-zip-compressed|octet-stream)\b/i,
  });
  if (!('key' in file)) throw Error('Texas precinct map unavailable');
  const tmp = await datasetTempFile(ctx, file.key, '.zip');
  try {
    return await texasLayer(tmp.path, mask);
  } finally {
    await tmp.remove();
  }
}
