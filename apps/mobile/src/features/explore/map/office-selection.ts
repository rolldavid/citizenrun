import { mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';

import { districtTitle } from '@/lib/view-models/district-title';

import { SELECT_MAX_ZOOM } from './map-constants';
import type { MapCameraRequest, MapSelection } from './office-map.types';

/** The selection and camera request that open the map on an office's district (MAP-mini-map). */
export function selectionForOffice(
  office: OfficeSummary,
  seq: number,
): { selection: MapSelection; cameraRequest: MapCameraRequest | null } {
  const { district, outline } = office;
  // A special district's tiles start at a high zoom: its outline is drawn from the office's own.
  const drawnByTiles = district.geometryQuality === 'exact' && district.level !== 'special';
  const selection: MapSelection = {
    kind: 'district',
    districtId: district.id,
    tileId: district.tileId,
    level: district.level,
    districtKind: null,
    name: districtTitle(district.name),
    officeCount: null,
    outline: drawnByTiles ? null : outline,
  };
  const cameraRequest: MapCameraRequest | null =
    outline === null
      ? null
      : {
          seq,
          kind: 'bounds',
          bounds: mercatorBoundsToLngLat(outline.bbox),
          maxZoom: SELECT_MAX_ZOOM,
        };
  return { selection, cameraRequest };
}
