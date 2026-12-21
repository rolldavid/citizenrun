import {
  MULTNOMAH,
  completeMultnomah,
  multnomahCodes,
  multnomahCount,
} from '../sources/or-precincts.ts';
import type { Assembled } from './assemble.ts';

// Guard both the initial cutover and future editions. S01 and S04 can
// finish on different days. Do not silently fall back after publication.
export function checkMultnomahRamp(input: Assembled, previous: boolean) {
  const state = input.states.find((s) => s.state === 'OR');
  if (!state) return false;
  const districts = state.rows.districts.filter((d) => d.source_key.startsWith(MULTNOMAH.prefix));
  const geometry = (input.geometry.get('OR') ?? []).filter((g) =>
    g.source_key.startsWith(MULTNOMAH.prefix),
  );
  const offices = state.rows.offices.filter(
    (o) =>
      o.office_type_id === 'party-precinct-committee' &&
      o.jurisdiction_key.startsWith('party:OR:41051:'),
  );
  const targets = new Map<string, number | null>();
  const county = new Set<string>();
  for (const party of ['democratic', 'republican']) {
    const unit = 'party:OR:41051:' + party;
    county.add(unit);
    for (const code of multnomahCodes)
      targets.set(unit + '|' + MULTNOMAH.prefix + code, multnomahCount(code));
  }
  // S01 can be ready before the first S04 run. Hold that new layer
  // without blocking the ordinary bundle. Never drop it once admitted.
  if (!previous && !offices.some((o) => o.district_key.startsWith(MULTNOMAH.prefix))) return false;
  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  if (
    !completeMultnomah(districts) ||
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
