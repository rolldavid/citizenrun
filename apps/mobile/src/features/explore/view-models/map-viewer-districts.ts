// MAP-your-districts: the viewer's districts as the map takes them.
import { districtTitle } from '@citizenrun/shared';
import type { ViewerDistrict } from '@citizenrun/shared';

import type { MapViewerDistrict } from '../map/office-map.types';

/** One district of E-ME-18 as the map draws it; exact only when the geometry is and the match is not approximate. */
export function toMapViewerDistrict(item: ViewerDistrict): MapViewerDistrict {
  const { district } = item;
  return {
    districtId: district.id,
    tileId: district.tileId,
    name: districtTitle(district.name),
    level: district.level,
    exact: district.geometryQuality === 'exact' && !item.approximate,
    outline: item.outline,
    // [lng, lat], the order of LngLat
    labelPoint: item.labelPoint,
  };
}

/** Every district, in the order given. */
export function toMapViewerDistricts(items: readonly ViewerDistrict[]): MapViewerDistrict[] {
  return items.map(toMapViewerDistrict);
}

/**
 * The districts the map opens on. Of an approximate place (a ZIP code) often no district close to home
 * is certain; the first local one in the list then says where to look, or the first county: of a
 * measured ZIP code that is the one with the largest part of it (D-1233).
 */
export function toHomeDistricts(
  items: readonly ViewerDistrict[],
  precision: 'exact' | 'approx' | null,
): MapViewerDistrict[] {
  const districts = toMapViewerDistricts(items);
  if (precision !== 'approx') return districts;
  for (const level of ['local', 'county'] as const) {
    const drawn = items.filter(
      (item) =>
        item.district.level === level &&
        item.district.geometryQuality === 'exact' &&
        item.outline !== null,
    );
    if (drawn.some((item) => !item.approximate)) return districts;
    const first = drawn[0];
    if (first !== undefined) return [toMapViewerDistrict({ ...first, approximate: false })];
  }
  return districts;
}
