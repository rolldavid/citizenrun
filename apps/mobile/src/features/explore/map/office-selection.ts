import { mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { MAP_LEVELS } from './layer-ids';
import type { MapLevel } from './layers';
import { SELECT_MAX_ZOOM } from './map-constants';
import type { MapCameraRequest, MapSelection } from './office-map.types';

function isMapLevel(level: string): level is MapLevel {
  return (MAP_LEVELS as readonly string[]).includes(level);
}

/** The selection, camera request and level that open the map on an office's district (MAP-mini-map). */
export function selectionForOffice(
  office: OfficeSummary,
  seq: number,
): { selection: MapSelection; cameraRequest: MapCameraRequest | null; level: MapLevel | null } {
  const { district, outline } = office;
  // A special district's tiles start at a high zoom: its outline is drawn from the office's own.
  const drawnByTiles = district.geometryQuality === 'exact' && district.level !== 'special';
  const selection: MapSelection = {
    kind: 'district',
    districtId: district.id,
    tileId: district.tileId,
    level: district.level,
    districtKind: null,
    name: district.name,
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
  return {
    selection,
    cameraRequest,
    level: isMapLevel(district.level) ? district.level : null,
  };
}
