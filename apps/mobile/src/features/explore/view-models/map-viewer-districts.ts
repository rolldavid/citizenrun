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
 * The districts the map opens on. Of an approximate place (a ZIP code) hardly one is certain, so the
 * ones at its centre say where to look: the map opens there, and not on the whole state.
 */
export function toHomeDistricts(
  items: readonly ViewerDistrict[],
  precision: 'exact' | 'approx' | null,
): MapViewerDistrict[] {
  return toMapViewerDistricts(
    precision === 'approx' ? items.map((item) => ({ ...item, approximate: false })) : items,
  );
}
