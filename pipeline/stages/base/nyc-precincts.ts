// Only the five NYC counties are replaced. VEST and block joins on the
// historical Census districts are never carried over to current EDs.
import type { RunContext } from '../../lib/runner.ts';
import { multiPolygonToWkb, geomHash } from '../../lib/wkb.ts';
import { NYC_ED, cityEdName, completeCityMap, legacyCityVtd } from '../../sources/nyc-precincts.ts';
import { readNycDistrictInventory } from '../../sources/state-local-rosters/nyc-election-districts.ts';
import { readNycAuthorityMap } from '../../sources/state-local-rosters/nyc-authority-review.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { approxDistrictRow, exactDistrictRow, type ApproxDistrict } from './districts.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdGeometryRows } from './vtd.ts';

export async function withNycPrecincts(
  ctx: RunContext,
  base: VotingDistrictLayer,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const inventory = await readNycDistrictInventory(ctx);
  const reviewed = await readNycAuthorityMap(ctx, inventory);
  if (reviewed.kind !== 'review_only' || reviewed.districts.length !== NYC_ED.count)
    throw Error('Review NYC election district geography before changing the existing layer');
  const districts = base.districts.filter((d) => !legacyCityVtd(d.source_key));
  const geometry = base.geometry.filter((g) => !legacyCityVtd(g.source_key));
  const counties = base.counties.filter((c) => !NYC_ED.counties.has(c.county_geoid));
  const counts = new Map<string, number>();
  const inputs: { key: string; lookupWkbHex: string }[] = [];
  const unmapped: ApproxDistrict[] = [];
  for (const ed of reviewed.districts) {
    const code = ed.ad + ed.ed;
    const key = NYC_ED.prefix + ed.county + ':' + code;
    const identity = {
      key,
      name: cityEdName(code),
      jurisdictionKey: 'state:NY',
      level: 'special',
    } as const;
    counts.set(ed.county, (counts.get(ed.county) ?? 0) + 1);
    if (!ed.polygon) {
      if (ed.on_map) throw Error('Missing NYC election district');
      // The county is known but the reporting unit is absent from DCP's
      // polygon inventory. Never borrow a neighboring district's shape.
      unmapped.push({ ...identity, quality: 'county_approx', via: 'tiger:county:' + ed.county });
      continue;
    }
    const wkb = multiPolygonToWkb(ed.polygon.coords);
    if (!ed.on_map || geomHash(wkb) !== ed.polygon.geom_hash)
      throw Error('Incorrect NYC lookup shape');
    inputs.push({ key, lookupWkbHex: Buffer.from(wkb).toString('hex') });
    districts.push(exactDistrictRow(identity, ed.polygon.geom_hash, null));
  }
  if (
    inputs.length !== NYC_ED.polygons ||
    !completeCityMap([...districts, ...unmapped.map(approxDistrictRow)])
  )
    throw Error('NYC lookup identities or geometry have changed');
  const shaped = await vtdGeometryRows(inputs, { stateFips: '36', mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    shaped.rows.size !== inputs.length ||
    districts.some(
      (d) =>
        d.source_key.startsWith(NYC_ED.prefix) &&
        shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash,
    )
  )
    throw Error('NYC precinct geometry failed validation');
  for (const [county_geoid, actual] of counts) counties.push({ county_geoid, actual, pseudo: 0 });
  counties.sort((a, b) =>
    a.county_geoid < b.county_geoid ? -1 : a.county_geoid > b.county_geoid ? 1 : 0,
  );
  return {
    districts,
    geometry: [...geometry, ...shaped.rows.values()],
    counties,
    unmapped,
    counters: {
      ...base.counters,
      'precinct:nyc-ed': NYC_ED.count,
      'precinct:nyc-polygons': inputs.length,
      'precinct:nyc-unlocated': unmapped.length,
    },
    check: {
      passed: base.check.passed && check.passed,
      detail: base.check.detail + '; NYC election districts: ' + check.detail,
    },
    used: [
      ...base.used,
      ['ny-nyc-dcp-ed-2026', NYC_ED.edition],
      ['ny-nyc-ed-november-2026', NYC_ED.election],
    ],
  };
}
