// The lean of a district that is not exact (PIPE-lean; D-323): the 2020-population-weighted
// average of its counties' value (m2020 + m2024) / 2, in points, with the counties and their 2020
// P1 taken from the district's fallback vias.
import { roundHalfAwayFromZero } from '@citizenrun/shared';
import type { Margins } from '../sources/medsl-county.ts';

const POINTS_PER_RATIO = 100;
const LEAN_DECIMALS = 2;
const VALUES_AVERAGED = 2;
const COUNTY_VIA = /^tiger:county:(\d{5})$/;

/** The county value of a district that is not exact: 2020-population-weighted average of (m2020 + m2024) / 2 in points, roundHalfAwayFromZero(x, 2). */
export function countyValue(
  counties: readonly { p1: number; m2020: number; m2024: number }[],
): number | null {
  let total = 0;
  let weighted = 0;
  for (const county of counties) {
    total += county.p1;
    weighted += county.p1 * ((county.m2020 + county.m2024) / VALUES_AVERAGED) * POINTS_PER_RATIO;
  }
  return total > 0 ? roundHalfAwayFromZero(weighted / total, LEAN_DECIMALS) : null;
}

/** A county's 2020 P1: a count, null when no block of the state lies in it, `missing` when its state's block table is not cached yet. */
export type CountyP1 = (county: string) => number | null | 'missing';

/**
 * The counties of a district that is not exact, with their 2020 P1: a `tiger:county:` via gives
 * that county; any other via (the exact district a `parent_fallback` district stands in through)
 * gives that district's P1 per county. A county reached through two vias counts once. A via county
 * of a state whose block table is not cached yet is `via_cache`; a via that gives no county is
 * `via_unknown`.
 */
export function viaCounties(
  via: readonly string[],
  input: {
    readonly countyP1: CountyP1;
    readonly weights: ReadonlyMap<string, readonly { county: string; p1: number }[]>;
  },
): { counties: { county: string; p1: number }[] } | { missing: 'via_cache' | 'via_unknown' } {
  const counties = new Map<string, number>();
  let viaCache = false;
  for (const key of via) {
    const county = COUNTY_VIA.exec(key)?.[1];
    if (county !== undefined) {
      const p1 = input.countyP1(county);
      if (p1 === 'missing') {
        viaCache = true;
        continue;
      }
      if (p1 === null) {
        return { missing: 'via_unknown' };
      }
      if (!counties.has(county)) {
        counties.set(county, p1);
      }
      continue;
    }
    const weights = input.weights.get(key);
    if (weights === undefined) {
      return { missing: 'via_unknown' };
    }
    for (const weight of weights) {
      if (!counties.has(weight.county)) {
        counties.set(weight.county, weight.p1);
      }
    }
  }
  if (viaCache) {
    return { missing: 'via_cache' };
  }
  if (counties.size === 0) {
    return { missing: 'via_unknown' };
  }
  return { counties: [...counties].map(([county, p1]) => ({ county, p1 })) };
}

/** The county value of the counties, each with its margins; null when a county has none. */
export function countyBasisLean(
  counties: readonly { county: string; p1: number }[],
  marginsOf: (county: string) => Margins | null,
): number | null {
  const rows: { p1: number; m2020: number; m2024: number }[] = [];
  for (const { county, p1 } of counties) {
    const margins = marginsOf(county);
    if (margins === null) {
      return null;
    }
    rows.push({ p1, m2020: margins.m2020, m2024: margins.m2024 });
  }
  return countyValue(rows);
}
