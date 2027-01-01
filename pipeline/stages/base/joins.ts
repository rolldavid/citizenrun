// The joins of listing units to TIGER features (D-311, P8-08): by codes, never by names.
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import type { Check, UnitKind } from './listing.ts';

export type JoinLayer = 'county' | 'place' | 'cousub' | 'concity' | 'unsd' | 'elsd' | 'scsd';

/** The GEOIDs of each layer's features in the state (the attribute tables). */
export type TigerGeoids = Readonly<Record<JoinLayer, ReadonlySet<string>>>;

export type JoinUnit = Pick<
  ParsedListingRow,
  'pid6' | 'tab' | 'fips_state' | 'fips_county' | 'fips_place'
> & {
  readonly kind: UnitKind;
  /**
   * True for units added via `unit-overrides.yaml` without a `fips_place` code (which intentionally
   * fall back to county-approximate geometry and must not skew the Census-to-TIGER `join_rate`).
   */
  readonly excludeFromJoinRate?: boolean;
};

export type FeatureRef = { readonly layer: JoinLayer; readonly geoid: string };

/** The kinds whose join rate is counted: the three general-purpose kinds and school districts. */
export type JoinKind = 'county' | 'city' | 'township' | 'school_district';
export const JOIN_KINDS: readonly JoinKind[] = ['county', 'city', 'township', 'school_district'];

export type JoinResult = {
  /** Each joined unit's feature, by PID6. */
  readonly joins: ReadonlyMap<string, FeatureRef>;
  /** The unit that owns each joined feature (`<layer>:<GEOID>`): the smallest PID6 that joins it. */
  readonly owners: ReadonlyMap<string, string>;
  /** The PID6s that joined a feature a unit with a smaller PID6 owns. */
  readonly shared: readonly string[];
  readonly counts: Readonly<Record<JoinKind, { units: number; matched: number }>>;
};

export const featureId = (ref: FeatureRef): string => `${ref.layer}:${ref.geoid}`;

const SCHOOL_LAYERS: readonly JoinLayer[] = ['unsd', 'elsd', 'scsd'];

function findFeature(
  unit: JoinUnit,
  tiger: TigerGeoids,
  ncesByPid6: ReadonlyMap<string, string>,
): FeatureRef | null {
  const { fips_state: st, fips_county: county, fips_place: place } = unit;
  switch (unit.kind) {
    case 'county': {
      // FIPS_PLACE on a county row is a placeholder, so counties join through the county code only.
      if (county === null) return null;
      const geoid = `${st}${county}`;
      return tiger.county.has(geoid) ? { layer: 'county', geoid } : null;
    }
    case 'city': {
      if (place === null) return null;
      const geoid = `${st}${place}`;
      if (tiger.place.has(geoid)) return { layer: 'place', geoid };
      return tiger.concity.has(geoid) ? { layer: 'concity', geoid } : null;
    }
    case 'township': {
      if (county === null || place === null) return null;
      const geoid = `${st}${county}${place}`;
      return tiger.cousub.has(geoid) ? { layer: 'cousub', geoid } : null;
    }
    case 'school_district': {
      const nces = ncesByPid6.get(unit.pid6);
      if (nces === undefined) return null;
      for (const layer of SCHOOL_LAYERS) {
        if (tiger[layer].has(nces)) return { layer, geoid: nces };
      }
      return null;
    }
    case 'special_district':
      return null;
  }
}

/**
 * Joins each unit to at most one feature: counties by `FIPS_STATE + FIPS_COUNTY`; municipalities
 * by `FIPS_STATE + FIPS_PLACE` in PLACE, else CONCITY; townships by `FIPS_STATE + FIPS_COUNTY +
 * FIPS_PLACE` in COUSUB; school districts by PID6 to NCESID in UNSD, then ELSD, then SCSD. When
 * two units join one feature the smaller PID6 owns it.
 */
export function joinUnits(
  units: readonly JoinUnit[],
  tiger: TigerGeoids,
  ncesByPid6: ReadonlyMap<string, string>,
): JoinResult {
  const joins = new Map<string, FeatureRef>();
  const owners = new Map<string, string>();
  const counts: Record<JoinKind, { units: number; matched: number }> = {
    county: { units: 0, matched: 0 },
    city: { units: 0, matched: 0 },
    township: { units: 0, matched: 0 },
    school_district: { units: 0, matched: 0 },
  };
  for (const unit of units) {
    const ref = findFeature(unit, tiger, ncesByPid6);
    if (unit.kind !== 'special_district' && unit.excludeFromJoinRate !== true) {
      counts[unit.kind].units += 1;
      if (ref !== null) counts[unit.kind].matched += 1;
    }
    if (ref === null) continue;
    joins.set(unit.pid6, ref);
    const id = featureId(ref);
    const owner = owners.get(id);
    if (owner === undefined || unit.pid6 < owner) {
      owners.set(id, unit.pid6);
    }
  }
  const shared = [...joins]
    .filter(([pid6, ref]) => owners.get(featureId(ref)) !== pid6)
    .map(([pid6]) => pid6)
    .sort();
  return { joins, owners, shared, counts };
}

/**
 * States whose city PLACE codes also identify their county subdivisions for county sets.
 */
export const COUSUB_MUNICIPALITY_STATES: ReadonlySet<string> = new Set(['25']);

/**
 * The county subdivision of each city that is one (D-997 item 1). A city joins PLACE; in a New
 * England state its COUSUB feature, `FIPS_STATE + FIPS_COUNTY + FIPS_PLACE` as a township's, is
 * drawn as well so a county set of named towns can name a city. A feature a joined unit already
 * owns is left to it, and when two cities name one feature the smaller PID6 has it. By codes only:
 * a city whose place code is not its county subdivision code has none.
 */
export function cityCousubs(
  units: readonly JoinUnit[],
  tiger: TigerGeoids,
  result: Pick<JoinResult, 'owners'>,
): ReadonlyMap<string, FeatureRef> {
  const byGeoid = new Map<string, string>();
  for (const unit of units) {
    const { fips_state: st, fips_county: county, fips_place: place } = unit;
    if (unit.kind !== 'city' || !COUSUB_MUNICIPALITY_STATES.has(st)) continue;
    if (county === null || place === null) continue;
    const geoid = `${st}${county}${place}`;
    if (!tiger.cousub.has(geoid)) continue;
    if (result.owners.has(featureId({ layer: 'cousub', geoid }))) continue;
    const owner = byGeoid.get(geoid);
    if (owner === undefined || unit.pid6 < owner) byGeoid.set(geoid, unit.pid6);
  }
  return new Map(
    [...byGeoid]
      .map(([geoid, pid6]): [string, FeatureRef] => [pid6, { layer: 'cousub', geoid }])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/**
 * Connecticut probate districts use town boundaries, including towns whose city has a different
 * PLACE code or whose listing unit never joined. Keep those real TIGER features under the state
 * without assigning a town to a unit by name. COUSUBFP 00000 means subdivisions are not defined.
 */
export function unjoinedConnecticutTowns(
  state: string,
  cousubs: ReadonlySet<string>,
  owners: ReadonlyMap<string, string>,
): FeatureRef[] {
  if (state !== 'CT') return [];
  const towns: FeatureRef[] = [];
  for (const geoid of cousubs) {
    if (!/^09\d{8}$/.test(geoid) || geoid.endsWith('00000')) continue;
    const ref: FeatureRef = { layer: 'cousub', geoid };
    if (!owners.has(featureId(ref))) towns.push(ref);
  }
  return towns;
}

/**
 * Iowa civil townships are not listed in the Census of Governments (they are subordinate county
 * subdivisions), so their units and exact boundaries come from the TIGER COUSUB layer
 * (`tiger:cousub:19<county3><cousub5>`). Independent cities and undefined subdivisions (`00000`)
 * are excluded; only real civil townships (`* township`) are returned.
 */
export function iowaTownshipCousubs(
  state: string,
  cousubs: readonly { readonly geoid: string; readonly namelsad: string }[],
  owners: ReadonlyMap<string, string>,
): { readonly geoid: string; readonly namelsad: string }[] {
  if (state !== 'IA') return [];
  const townships: { readonly geoid: string; readonly namelsad: string }[] = [];
  for (const feature of cousubs) {
    if (
      !/^19\d{8}$/.test(feature.geoid) ||
      feature.geoid.endsWith('00000') ||
      !/\btownship$/iu.test(feature.namelsad)
    ) {
      continue;
    }
    if (!owners.has(featureId({ layer: 'cousub', geoid: feature.geoid }))) {
      townships.push({ geoid: feature.geoid, namelsad: feature.namelsad });
    }
  }
  return townships;
}

/**
 * Kansas civil townships omitted from the Census of Governments (such as active voting townships
 * in Lincoln, Marion, Morton, Pottawatomie, and other counties) are supplemented from the TIGER
 * COUSUB layer (`tiger:cousub:20<county3><cousub5>`). Independent cities (K.S.A. 25-1601 city
 * townships) and undefined subdivisions (`00000`) are excluded; only unjoined real civil townships
 * (`* township`) are returned.
 */
export function kansasTownshipCousubs(
  state: string,
  cousubs: readonly { readonly geoid: string; readonly namelsad: string }[],
  owners: ReadonlyMap<string, string>,
): { readonly geoid: string; readonly namelsad: string }[] {
  if (state !== 'KS') return [];
  const townships: { readonly geoid: string; readonly namelsad: string }[] = [];
  for (const feature of cousubs) {
    if (
      !/^20\d{8}$/.test(feature.geoid) ||
      feature.geoid.endsWith('00000') ||
      !/\btownship$/iu.test(feature.namelsad)
    ) {
      continue;
    }
    if (!owners.has(featureId({ layer: 'cousub', geoid: feature.geoid }))) {
      townships.push({ geoid: feature.geoid, namelsad: feature.namelsad });
    }
  }
  return townships;
}

/**
 * The PID6s whose override sets a place code (D-887) and which joined no feature with it: TIGER has
 * no such code for the unit, so the override is refused. Only the state's units are looked at.
 */
export function refusedPlaceOverrides(
  units: readonly Pick<JoinUnit, 'pid6'>[],
  overrides: readonly { readonly pid6: string; readonly fips_place?: string | undefined }[],
  result: Pick<JoinResult, 'joins'>,
): string[] {
  const present = new Set(units.map((unit) => unit.pid6));
  return overrides
    .filter((row) => row.fips_place !== undefined && present.has(row.pid6))
    .filter((row) => !result.joins.has(row.pid6))
    .map((row) => row.pid6)
    .sort();
}

/** True when `matched` is at least `permille` thousandths of `units`; a kind with no units passes. */
export function rateAtLeast(matched: number, units: number, permille: number): boolean {
  return matched * 1000 >= units * permille;
}

export const JOIN_RATE_PERMILLE = 990;
export const SCHOOL_WARN_PERMILLE = 950;

/** The school-district join rate in thousandths, or null when the state has no school units. */
export function schoolJoinPermille(result: JoinResult): number | null {
  const { units, matched } = result.counts.school_district;
  return units === 0 ? null : Math.floor((matched * 1000) / units);
}

function describe(kind: JoinKind, count: { units: number; matched: number }): string {
  return `${kind} ${String(count.matched)}/${String(count.units)}`;
}

/**
 * The blocking check `join_rate` (counties, places with CONCITY matches, county subdivisions each at
 * least 99.0%) and the reported `school_join_rate` (passed at 95.0% and above; never blocking).
 */
export function joinRateCheck(result: JoinResult): { joinRate: Check; schoolRate: Check } {
  const blocking: JoinKind[] = ['county', 'city', 'township'];
  const low = blocking.filter((kind) => {
    const { units, matched } = result.counts[kind];
    return !rateAtLeast(matched, units, JOIN_RATE_PERMILLE);
  });
  const school = result.counts.school_district;
  const schoolDetail = describe('school_district', school);
  const detail = [
    ...blocking.map((kind) => describe(kind, result.counts[kind])),
    schoolDetail,
  ].join(', ');
  return {
    joinRate: {
      name: 'join_rate',
      passed: low.length === 0,
      detail: low.length === 0 ? detail : `${detail}; below 99.0%: ${low.join(', ')}`,
    },
    schoolRate: {
      name: 'school_join_rate',
      passed: rateAtLeast(school.matched, school.units, SCHOOL_WARN_PERMILLE),
      detail: schoolDetail,
    },
  };
}
