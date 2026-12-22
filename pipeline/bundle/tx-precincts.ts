// Only the complete reviewed cohort can replace its corresponding county
// forms. A first S01-only run waits. Once admitted, no return to stand-ins.
import { TX_26P, completeTexas, texasPrecinct, texasCounties } from '../sources/tx-precincts.ts';
import type { Assembled } from './assemble.ts';

export function checkTexasMap(input: Assembled, previous: boolean) {
  const state = input.states.find((s) => s.state === 'TX');
  if (!state) return false;
  const offices = state.rows.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
  const isTx = (k: string) => k.startsWith(TX_26P.prefix);
  if (!previous && !offices.some((o) => isTx(o.district_key))) return false;
  const districts = state.rows.districts.filter((d) => isTx(d.source_key));
  const geometry = (input.geometry.get('TX') ?? []).filter((g) => isTx(g.source_key));
  if (
    !completeTexas(districts) ||
    geometry.length !== districts.length ||
    state.rows.districts.some((d) => d.source_key.startsWith('tiger:vtd:48'))
  )
    throw Error('Incomplete or mixed Texas primary map');
  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  const expected = new Map<string, string>(),
    alternatives = new Set<string>();
  for (const district of districts) {
    const id = texasPrecinct(district.source_key),
      shape = shapes.get(district.source_key);
    if (!id || !shape?.lookup_wkb || shape.geom_hash !== district.geom_hash)
      throw Error('Mismatched Texas precinct geometry');
    for (const party of ['democratic', 'republican']) {
      const unit = 'party:TX:' + id.county + ':' + party;
      expected.set(unit + '|' + district.source_key, id.code);
      alternatives.add(unit);
    }
  }
  const held = new Set<string>();
  for (const o of offices) {
    const u = o.jurisdiction_key,
      ref = input.officeRefs.get(o.slug),
      county = u.split(':')[2] ?? '';
    if (
      Number(county) > 48507 ||
      Number(county) % 2 !== 1 ||
      !/^party:TX:48\d{3}:(democratic|republican)$/u.test(u) ||
      ref?.jurisdiction_key !== u ||
      ref.district_key !== o.district_key ||
      ref.template_key !== 'precinct-chair' ||
      ref.county_geoid !== county ||
      ref.party_selection !== 'primary_ballot' ||
      ref.party !== u.split(':')[3] ||
      ref.template_seats !== 1 ||
      ref.seats !== 1 ||
      o.seats !== 1 ||
      !o.partisan ||
      o.placeholder
    )
      throw Error('Unexpected Texas precinct office');
    if (o.district_key === 'county_approx:' + u) {
      if (texasCounties.has(county)) {
        if (ref.ramp !== 'county' || !alternatives.delete(u))
          throw Error('Unexpected Texas county alternative');
      } else {
        if (ref.ramp || held.has(u)) throw Error('Unexpected Texas retained office');
        held.add(u);
      }
      continue;
    }
    const key = u + '|' + o.district_key,
      label = expected.get(key);
    if (!label || ref.ramp !== 'precinct' || !o.title.endsWith(', Precinct ' + label))
      throw Error('Unexpected Texas precinct chair');
    expected.delete(key);
  }
  if (expected.size || alternatives.size || held.size !== (254 - texasCounties.size) * 2)
    throw Error('Missing Texas precinct chair');
  return true;
}
