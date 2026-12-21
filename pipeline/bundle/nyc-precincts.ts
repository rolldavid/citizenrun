import { MANHATTAN, manhattanPositions } from '../sources/ny-manhattan.ts';
import {
  cityEd,
  cityEdName,
  completeCityMap,
  legacyCityVtd,
  NYC_ED,
} from '../sources/nyc-precincts.ts';
import type { Assembled } from './assemble.ts';

// New York contains both NYC board districts and non-city Census VTDs.
// The map transition is atomic for all five boroughs, including the small
// set of BOE counters for which DCP does not draw a lookup polygon.
export function checkCityMap(input: Assembled, previous: boolean) {
  const state = input.states.find((s) => s.state === 'NY');
  if (!state) return;
  const prefix = 'precinct:NY:';
  const districts = state.rows.districts.filter((d) => d.source_key.startsWith(prefix));
  const geometry = (input.geometry.get('NY') ?? []).filter((g) => g.source_key.startsWith(prefix));
  const offices = state.rows.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
  const fallback = state.rows.district_fallbacks.filter((f) => f.district_key.startsWith(prefix));
  if (
    !previous &&
    !districts.length &&
    !geometry.length &&
    !fallback.length &&
    !offices.some((o) => o.district_key.startsWith(prefix))
  )
    return;
  if (
    !completeCityMap(state.rows.districts) ||
    geometry.length !== NYC_ED.count ||
    districts.length !== NYC_ED.count ||
    fallback.length !== NYC_ED.count - NYC_ED.polygons ||
    (input.geometry.get('NY') ?? []).some((g) => legacyCityVtd(g.source_key))
  )
    throw Error('Incomplete or mixed NYC precinct map');
  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  const via = new Map(fallback.map((f) => [f.district_key, f.via_district_key]));
  const wanted = new Set<string>();
  const units = new Set<string>();
  for (const d of districts) {
    const k = cityEd(d.source_key);
    const shape = shapes.get(d.source_key);
    if (
      !k ||
      !shape ||
      shape.geom_hash !== d.geom_hash ||
      (d.geometry_quality === 'exact'
        ? !shape.lookup_wkb || via.has(d.source_key)
        : shape.lookup_wkb !== null || via.get(d.source_key) !== 'tiger:county:' + k.county)
    )
      throw Error('Mismatched NYC precinct shape');
    for (const party of NYC_ED.parties) {
      const unit = 'party:NY:' + k.county + ':' + party;
      units.add(unit);
      wanted.add(unit + '|' + d.source_key);
    }
  }
  const alternatives = new Set(units);
  let assigned = 0;
  for (const o of offices) {
    const unit = o.jurisdiction_key;
    const ref = input.officeRefs.get(o.slug);
    if (!units.has(unit) && !o.district_key.startsWith(prefix) && !legacyCityVtd(o.district_key))
      continue;
    if (
      o.district_key === 'county_approx:' + unit &&
      ref?.ramp === 'county' &&
      alternatives.delete(unit)
    )
      continue;
    const id = cityEd(o.district_key);
    if (
      !id ||
      !wanted.delete(unit + '|' + o.district_key) ||
      !o.title.endsWith(', Precinct ' + cityEdName(id.code)) ||
      !o.partisan ||
      ref?.ramp !== 'precinct' ||
      ref.jurisdiction_key !== unit ||
      ref.district_key !== o.district_key ||
      ref.template_key !== 'county-committee-member' ||
      ref.seats !== o.seats
    )
      throw Error('Unexpected NYC precinct office');
    if (o.placeholder) {
      if (ref.template_seats !== null || o.seats !== 1) throw Error('Unverified NYC seat count');
      continue;
    }
    const count = manhattanPositions(id.code);
    const meta = o.field_meta.seats;
    if (
      unit !== 'party:NY:' + MANHATTAN.county + ':democratic' ||
      !count ||
      o.seats !== count ||
      ref.template_seats !== count ||
      meta?.source_url !== MANHATTAN.published ||
      meta.checked_at !== MANHATTAN.checkedAt
    )
      throw Error('Incorrect New York County allocation');
    assigned++;
  }
  if (wanted.size || alternatives.size || (assigned !== 0 && assigned !== 825))
    throw Error('Partial NYC precinct transition');
}
