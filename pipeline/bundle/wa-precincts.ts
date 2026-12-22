import {
  completeWashington,
  WA_MAP,
  washingtonPrecinct,
  washingtonLabel,
} from '../sources/wa-precincts.ts';
import type { Assembled } from './assemble.ts';

// S01, S04 and the prior publication are independently versioned. A new map
// must arrive with the complete set of current offices and both parties. An
// older stage can never silently reintroduce the pre-2026 county/VTD setup.
export function checkWashingtonMap(input: Assembled, previous: boolean) {
  const state = input.states.find((s) => s.state === 'WA');
  if (!state) return;
  const districts = state.rows.districts.filter((d) => d.source_key.startsWith(WA_MAP.prefix));
  const geometry = (input.geometry.get('WA') ?? []).filter((g) =>
    g.source_key.startsWith(WA_MAP.prefix),
  );
  const offices = state.rows.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
  if (
    !previous &&
    !districts.length &&
    !geometry.length &&
    !offices.some((o) => o.district_key.startsWith(WA_MAP.prefix))
  )
    return;
  if (
    !completeWashington(districts) ||
    geometry.length !== districts.length ||
    state.rows.districts.some((d) => d.source_key.startsWith('tiger:vtd:53'))
  )
    throw Error('Incomplete or mixed Washington precinct map');
  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  const wanted = new Map<string, string>();
  const alternatives = new Set<string>();
  for (const district of districts) {
    const key = washingtonPrecinct(district.source_key);
    const label = washingtonLabel(district.name);
    const shape = shapes.get(district.source_key);
    if (!key || !label || !shape?.lookup_wkb || shape.geom_hash !== district.geom_hash)
      throw Error('Mismatched Washington precinct shape');
    for (const party of ['democratic', 'republican']) {
      const unit = 'party:WA:' + key.county + ':' + party;
      alternatives.add(unit);
      wanted.set(unit + '|' + district.source_key, label);
    }
  }
  for (const office of offices) {
    const ref = input.officeRefs.get(office.slug);
    const unit = office.jurisdiction_key;
    if (
      office.district_key === 'county_approx:' + unit &&
      ref?.ramp === 'county' &&
      alternatives.delete(unit)
    )
      continue;
    const id = unit + '|' + office.district_key;
    const label = wanted.get(id);
    if (
      !label ||
      !office.title.endsWith(', Precinct ' + label) ||
      ref?.ramp !== 'precinct' ||
      ref.jurisdiction_key !== unit ||
      ref.district_key !== office.district_key ||
      ref.template_key !== 'precinct-committee-officer' ||
      ref.template_seats !== 1 ||
      ref.seats !== 1 ||
      office.seats !== 1 ||
      !office.partisan ||
      office.placeholder
    )
      throw Error('Unexpected Washington precinct office');
    wanted.delete(id);
  }
  if (wanted.size || alternatives.size) throw Error('Missing Washington precinct office');
}
