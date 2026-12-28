// MAP-your-districts: the viewer's districts as the map takes them.
import type { ViewerDistrict } from '@citizenrun/shared';

import { districtTitle } from '@/lib/view-models/district-title';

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
