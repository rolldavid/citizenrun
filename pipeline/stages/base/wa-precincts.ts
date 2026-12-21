import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { RunContext } from '../../lib/runner.ts';
import { datasetTempFile, ensureDatasetFile } from '../../sources/dataset.ts';
import {
  completeWashington,
  WA_MAP,
  washingtonName,
  washingtonPrecinct,
} from '../../sources/wa-precincts.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { exactDistrictRow } from './districts.ts';
import { readWashingtonPrecinctShape, lookupProducts } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdGeometryRows } from './vtd.ts';

export function washingtonIdentifier(properties: Readonly<Record<string, string | number | null>>) {
  const code = properties['St_Code'];
  const county = properties['County'];
  const number = properties['PrecinctNu'];
  const label = properties['PrecinctNa'];
  if (
    typeof county !== 'string' ||
    typeof code !== 'string' ||
    typeof label !== 'string' ||
    !label.trim() ||
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    code.slice(2) !== String(number).padStart(8, '0')
  )
    return null;
  const key = WA_MAP.prefix + county + ':' + code;
  if (!washingtonPrecinct(key)) return null;
  return { key, county, label: label.trim().replace(/\s+/gu, ' ') };
}

export async function washingtonLayer(
  path: string,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer);
  if (digest.digest('hex') !== WA_MAP.archiveHash)
    throw Error('Washington precinct archive changed. Review before switching maps.');
  const raw = await readWashingtonPrecinctShape(path);
  if (raw.invalid.length || raw.features.length !== WA_MAP.count)
    throw Error('Invalid Washington precinct inventory');
  const districts = [],
    inputs = [];
  const counts = new Map<string, number>();
  for (const f of raw.features.sort((a, b) =>
    a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0,
  )) {
    const seat = washingtonIdentifier(f.properties);
    if (!seat) throw Error('Inconsistent Washington precinct identifiers');
    const { key, county, label } = seat;
    const { lookup_wkb, geom_hash } = lookupProducts(f);
    districts.push(
      exactDistrictRow(
        { key, name: washingtonName(label), jurisdictionKey: 'state:WA', level: 'special' },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key, lookupWkbHex: lookup_wkb });
    counts.set(county, (counts.get(county) ?? 0) + 1);
  }
  if (!completeWashington(districts))
    throw Error('Washington precinct identity or geometry mismatch');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '53', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    shaped.rows.size !== districts.length ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  )
    throw Error('Washington precinct map failed validation');
  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [...counts]
      .sort()
      .map(([county_geoid, actual]) => ({ county_geoid, actual, pseudo: 0 })),
    counters: { 'precinct:wa-sos': districts.length, 'precinct:wa-counties': counts.size },
    check,
    used: [[WA_MAP.dataset, WA_MAP.edition]],
  };
}

export async function readWashingtonLayer(ctx: RunContext, mask: MultiPolygonCoords) {
  const file = await ensureDatasetFile(ctx, {
    dataset: WA_MAP.dataset,
    edition: WA_MAP.edition,
    url: WA_MAP.url,
    sourceUrl: WA_MAP.publication,
    file: 'wa-2026-precincts.zip',
    maxBytes: 40_000_000,
    expectContentType: /^application\/(zip|x-zip-compressed|octet-stream)\b/i,
  });
  if (!('key' in file)) throw Error('Washington precinct map unavailable');
  const tmp = await datasetTempFile(ctx, file.key, '.zip');
  try {
    return await washingtonLayer(tmp.path, mask);
  } finally {
    await tmp.remove();
  }
}
