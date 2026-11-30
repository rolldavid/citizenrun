// MAP-district-reveal: which of a person's districts the reveal draws, and in what order. Pure
// but for the hook; the districts stay in memory and nothing here is stored or logged.
import { outlineBoxArea } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { useMemo } from 'react';

import type { MapViewerDistrict } from './office-map.types';

export type DistrictReveal = {
  /** The districts to draw, smallest first. */
  order: readonly MapViewerDistrict[];
  /** How many of them are drawn: 0 to order.length. */
  shown: number;
  /** True when shown === order.length. */
  done: boolean;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
};

/** Where two districts of the same size fall: the level closest to home first. */
const LEVEL_ORDER: readonly Level[] = ['local', 'county', 'special', 'state', 'federal'];

/** Code-unit order, so the result is the same in every locale. */
function compareNames(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Exact districts with an outline, smallest first (outlineBoxArea); ties by level local, county, special, state, federal, then name. */
export function revealOrder(districts: readonly MapViewerDistrict[]): MapViewerDistrict[] {
  return districts
    .flatMap((district) =>
      // An approximate district is never drawn as a person's own.
      district.exact && district.outline !== null
        ? [{ district, area: outlineBoxArea(district.outline.bbox) }]
        : [],
    )
    .sort(
      (a, b) =>
        a.area - b.area ||
        LEVEL_ORDER.indexOf(a.district.level) - LEVEL_ORDER.indexOf(b.district.level) ||
        compareNames(a.district.name, b.district.name),
    )
    .map(({ district }) => district);
}

/** MAP-district-reveal: every district at once, no camera step. */
export function revealState(districts: readonly MapViewerDistrict[]): DistrictReveal {
  const order = revealOrder(districts);
  return { order, shown: order.length, done: true, stepMs: 0 };
}

/** sequence and ready are reserved for the stepped form (MAP-district-reveal-sequence). */
export function useDistrictReveal(
  districts: readonly MapViewerDistrict[],
  sequence: boolean,
  ready: boolean,
): DistrictReveal {
  return useMemo(() => revealState(districts), [districts]);
}
