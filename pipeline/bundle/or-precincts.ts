import {
  MULTNOMAH,
  completeMultnomah,
  completeOregonCounty,
  oregonMaps,
  type OregonMap,
} from '../sources/or-precincts.ts';
import type { Assembled } from './assemble.ts';

// Guard both the initial cutover and future editions. S01 and S04 can
// finish on different days. Do not silently fall back after publication.
function checkOregonCounty(input: Assembled, previous: boolean, map: OregonMap) {
  const state = input.states.find((s) => s.state === 'OR');
  if (!state) return false;
  const districts = state.rows.districts.filter((d) => d.source_key.startsWith(map.prefix));
  const geometry = (input.geometry.get('OR') ?? []).filter((g) =>
    g.source_key.startsWith(map.prefix),
  );
  const offices = state.rows.offices.filter(
    (o) =>
      o.office_type_id === 'party-precinct-committee' &&
      o.jurisdiction_key.startsWith('party:OR:' + map.county + ':'),
  );
  const targets = new Map<string, number | null>();
  const county = new Set<string>();
  for (const party of ['democratic', 'republican']) {
    const unit = 'party:OR:' + map.county + ':' + party;
    county.add(unit);
    for (const code of map.codes) targets.set(unit + '|' + map.prefix + code, map.count(code));
  }
  // S01 can be ready before the first S04 run. Hold that new layer
  // without blocking the ordinary bundle. Never drop it once admitted.
  if (!previous && !offices.some((o) => o.district_key.startsWith(map.prefix))) return false;
  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  if (
    !(map.county === MULTNOMAH.county
      ? completeMultnomah(districts)
      : completeOregonCounty(map.county, districts)) ||
    geometry.length !== districts.length ||
    districts.some((d) => {
      const g = shapes.get(d.source_key);
      return !g?.lookup_wkb || g.geom_hash !== d.geom_hash;
    })
  )
    throw Error('Incomplete Oregon precinct geography');
  for (const o of offices) {
    const ref = input.officeRefs.get(o.slug);
    if (
      o.district_key === 'county_approx:' + o.jurisdiction_key &&
      ref?.ramp === 'county' &&
      county.delete(o.jurisdiction_key)
    )
      continue;
    const id = o.jurisdiction_key + '|' + o.district_key;
    const count = targets.get(id);
    if (
      count === undefined ||
      ref?.ramp !== 'precinct' ||
      ref.district_key !== o.district_key ||
      ref.jurisdiction_key !== o.jurisdiction_key ||
      o.placeholder !== (count === null) ||
      ref.template_seats !== count ||
      o.seats !== (count ?? 1) ||
      ref.seats !== o.seats
    )
      throw Error('Unexpected Oregon precinct office');
    targets.delete(id);
  }
  if (targets.size || county.size) throw Error('Incomplete Oregon precinct offices');
  return true;
}

// Multiple counties share Oregon's state activation. A county in the previous
// publication cannot return to county approximations when another is added.
// `run` runs the check of one county, and says what a failed one gives.
export function checkedOregonCounties(
  input: Assembled,
  previous: ReadonlySet<string>,
  run: (county: string, check: () => boolean) => boolean = (_county, check) => check(),
) {
  const ready = new Set<string>();
  for (const map of oregonMaps) {
    const check = () => checkOregonCounty(input, previous.has(map.county), map);
    if (run(map.county, check)) ready.add(map.county);
  }
  return ready;
}
