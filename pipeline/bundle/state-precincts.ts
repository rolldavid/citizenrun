// Bundle-level guards for states using `data/precinct-maps.yaml` (e.g. Michigan 2026 now, and
// Indiana, Idaho, Ohio, Florida next). Prevents partial cutovers, silent fallback to 2020 Census
// VTDs once admitted, and mixed 2020/current keys within any county.
import type { PrecinctMapEntry } from '../lib/data-files-precinct-maps.ts';
import {
  AZ_MAP,
  completeStatePrecinctMap,
  FL_BROWARD_MAP,
  ID_MAP,
  IN_MAP,
  KS_SEDGWICK_MAP,
  MI_MAP,
  MT_MAP,
  NJ_MAP,
  OH_MAP,
  parseStatePrecinctKey,
  precinctMapLabel,
  STATE_PRECINCT_PREFIX,
} from '../sources/precinct-keys.ts';
import { vtdCounty } from '../stages/expand/precincts.ts';
import type { Assembled } from './assemble.ts';

/** Built-in default specs for Michigan, Indiana, and Broward County FL when callers omit an explicit precinct-maps register. */
export type StatePrecinctMapCheckSpec = Pick<
  PrecinctMapEntry,
  | 'state'
  | 'state_fips'
  | 'expected_count'
  | 'expected_counties'
  | 'counties'
  | 'replaces_2020_vtd'
  | 'lookup_hash'
> & {
  /** Parties expanded per precinct in this state's template; defaults to democratic and republican. */
  readonly parties?: readonly string[] | undefined;
  /** Counties whose template keeps county-level central committee offices rather than per-precinct seats. */
  readonly excludePerPrecinctCounties?: readonly string[] | undefined;
  /** Number of per-precinct offices per party (defaults to 1; 2 for states with separate male/female seats). */
  readonly officesPerPrecinct?: number | undefined;
};

/** Built-in default specs for Michigan, Indiana, Idaho, Ohio, and Montana when callers omit an explicit register. */
export const DEFAULT_STATE_PRECINCT_MAPS: readonly StatePrecinctMapCheckSpec[] = [
  {
    state: MI_MAP.state,
    state_fips: MI_MAP.stateFips,
    expected_count: MI_MAP.count,
    expected_counties: MI_MAP.counties,
    replaces_2020_vtd: true,
  },
  {
    state: IN_MAP.state,
    state_fips: IN_MAP.stateFips,
    expected_count: IN_MAP.count,
    expected_counties: IN_MAP.counties,
    replaces_2020_vtd: true,
  },
  {
    state: FL_BROWARD_MAP.state,
    state_fips: FL_BROWARD_MAP.stateFips,
    expected_count: FL_BROWARD_MAP.count,
    expected_counties: FL_BROWARD_MAP.counties.length,
    counties: [...FL_BROWARD_MAP.counties],
    replaces_2020_vtd: true,
  },
  {
    state: ID_MAP.state,
    state_fips: ID_MAP.stateFips,
    expected_count: ID_MAP.count,
    expected_counties: ID_MAP.counties,
    replaces_2020_vtd: true,
    parties: ID_MAP.parties,
  },
  {
    state: OH_MAP.state,
    state_fips: OH_MAP.stateFips,
    expected_count: OH_MAP.count,
    expected_counties: OH_MAP.counties,
    replaces_2020_vtd: true,
    excludePerPrecinctCounties: OH_MAP.excludePerPrecinctCounties,
  },
  {
    state: MT_MAP.state,
    state_fips: MT_MAP.stateFips,
    expected_count: MT_MAP.count,
    expected_counties: MT_MAP.counties,
    replaces_2020_vtd: true,
    officesPerPrecinct: MT_MAP.officesPerPrecinct,
  },
  {
    state: KS_SEDGWICK_MAP.state,
    state_fips: KS_SEDGWICK_MAP.stateFips,
    expected_count: KS_SEDGWICK_MAP.count,
    expected_counties: KS_SEDGWICK_MAP.expectedCounties,
    counties: [...KS_SEDGWICK_MAP.counties],
    replaces_2020_vtd: true,
  },
  {
    state: AZ_MAP.state,
    state_fips: AZ_MAP.stateFips,
    expected_count: AZ_MAP.count,
    expected_counties: AZ_MAP.counties,
    replaces_2020_vtd: true,
    parties: AZ_MAP.parties,
  },
  {
    state: NJ_MAP.state,
    state_fips: NJ_MAP.stateFips,
    expected_count: NJ_MAP.count,
    expected_counties: NJ_MAP.expectedCounties,
    counties: [...NJ_MAP.counties],
    replaces_2020_vtd: true,
  },
];

/**
 * Verifies one state's official/reviewed precinct map in an assembled bundle:
 * - Before first admission (no previous map and no `precinct:<ST>:` districts, geometry, or
 *   offices), allows the legacy 2020 VTD or county-level edition unchanged.
 * - Once present or previously admitted:
 *   1. Forbids any county covered by the map from retaining legacy `tiger:vtd:` districts or
 *      offices (and forbids any `tiger:vtd:<stateFips>` anywhere in a full-state replacement).
 *   2. Requires the complete district set, matching non-null `lookup_wkb` geometry, and exact
 *      `geom_hash` equality for every precinct.
 *   3. Requires both parties' precinct offices (`ramp: 'precinct'`, `partisan: true`, matching
 *      title label) and county stand-ins (`ramp: 'county'`) for every covered county.
 */
export function checkStatePrecinctMap(
  input: Assembled,
  spec: StatePrecinctMapCheckSpec,
  previous: boolean,
): boolean {
  const state = input.states.find((s) => s.state === spec.state);
  if (!state) return false;
  const prefix = `${STATE_PRECINCT_PREFIX}${spec.state}:`;
  const districts = state.rows.districts.filter((d) => d.source_key.startsWith(prefix));
  const geometry = (input.geometry.get(spec.state) ?? []).filter((g) =>
    g.source_key.startsWith(prefix),
  );
  const offices = state.rows.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
  const hasCurrentOffices = offices.some((o) => o.district_key.startsWith(prefix));

  if (!previous && districts.length === 0 && geometry.length === 0 && !hasCurrentOffices) {
    return false;
  }

  const coveredCounties = spec.counties ? new Set(spec.counties) : null;
  const isForbiddenLegacyVtd = (districtKey: string): boolean => {
    if (!spec.replaces_2020_vtd || !districtKey.startsWith('tiger:vtd:')) return false;
    if (coveredCounties === null) {
      return districtKey.startsWith(`tiger:vtd:${spec.state_fips}`);
    }
    const county = vtdCounty(districtKey);
    return county !== null && coveredCounties.has(county);
  };

  if (
    state.rows.districts.some((d) => isForbiddenLegacyVtd(d.source_key)) ||
    offices.some((o) => isForbiddenLegacyVtd(o.district_key)) ||
    (input.geometry.get(spec.state) ?? []).some((g) => isForbiddenLegacyVtd(g.source_key))
  ) {
    throw new Error(`Mixed 2020 VTD and current ${spec.state} precinct map`);
  }

  if (
    !completeStatePrecinctMap(
      {
        state: spec.state,
        expectedCount: spec.expected_count,
        expectedCounties: spec.expected_counties,
        counties: spec.counties,
        lookupHash: spec.lookup_hash,
      },
      districts,
    ) ||
    geometry.length !== districts.length
  ) {
    throw new Error(`Incomplete ${spec.state} precinct map`);
  }

  const shapes = new Map(geometry.map((g) => [g.source_key, g]));
  const builtIn = DEFAULT_STATE_PRECINCT_MAPS.find((d) => d.state === spec.state);
  const officesPerPrecinct = spec.officesPerPrecinct ?? builtIn?.officesPerPrecinct ?? 1;
  const wanted = new Map<string, { label: string; remaining: number }>();
  const alternatives = new Map<string, number>();
  const activeCounties = new Set<string>();
  const parties = spec.parties ?? builtIn?.parties ?? ['democratic', 'republican'];
  const excludedCounties = new Set(
    spec.excludePerPrecinctCounties ?? builtIn?.excludePerPrecinctCounties ?? [],
  );

  for (const district of districts) {
    const parsed = parseStatePrecinctKey(district.source_key);
    const label = precinctMapLabel(district.name);
    const shape = shapes.get(district.source_key);
    if (
      !parsed ||
      parsed.state !== spec.state ||
      !label ||
      !shape?.lookup_wkb ||
      shape.geom_hash !== district.geom_hash
    ) {
      throw new Error(`Mismatched ${spec.state} precinct geometry`);
    }
    if (excludedCounties.has(parsed.county)) continue;
    activeCounties.add(parsed.county);
    for (const party of parties) {
      const unit = `party:${spec.state}:${parsed.county}:${party}`;
      alternatives.set(unit, officesPerPrecinct);
      wanted.set(`${unit}|${district.source_key}`, { label, remaining: officesPerPrecinct });
    }
  }

  for (const office of offices) {
    const unit = office.jurisdiction_key;
    const county = unit.split(':')[2] ?? '';
    if (excludedCounties.has(county)) {
      if (office.district_key !== `county_approx:${unit}`) {
        throw new Error(`Unexpected ${spec.state} precinct office`);
      }
      continue;
    }
    if (coveredCounties !== null && !activeCounties.has(county)) continue;
    const ref = input.officeRefs.get(office.slug);
    const altRemaining = alternatives.get(unit) ?? 0;
    if (
      office.district_key === `county_approx:${unit}` &&
      ref?.ramp === 'county' &&
      altRemaining > 0
    ) {
      if (altRemaining === 1) alternatives.delete(unit);
      else alternatives.set(unit, altRemaining - 1);
      continue;
    }
    const id = `${unit}|${office.district_key}`;
    const expected = wanted.get(id);
    if (
      !expected ||
      !office.title.endsWith(`, Precinct ${expected.label}`) ||
      ref?.ramp !== 'precinct' ||
      ref.jurisdiction_key !== unit ||
      ref.district_key !== office.district_key ||
      !office.partisan
    ) {
      throw new Error(`Unexpected ${spec.state} precinct office`);
    }
    if (expected.remaining === 1) wanted.delete(id);
    else expected.remaining -= 1;
  }

  if (wanted.size > 0 || alternatives.size > 0) {
    throw new Error(`Missing ${spec.state} precinct office`);
  }
  return true;
}

/** Runs `checkStatePrecinctMap` across every configured state precinct map entry; `run` runs each check. */
export function checkStatePrecinctMaps(
  input: Assembled,
  previousStates: ReadonlySet<string>,
  specs: readonly StatePrecinctMapCheckSpec[] = DEFAULT_STATE_PRECINCT_MAPS,
  run: (spec: StatePrecinctMapCheckSpec, check: () => boolean) => boolean = (_, check) => check(),
): ReadonlySet<string> {
  const ready = new Set<string>();
  for (const spec of specs) {
    const check = () => checkStatePrecinctMap(input, spec, previousStates.has(spec.state));
    if (run(spec, check)) {
      ready.add(spec.state);
    }
  }
  return ready;
}
