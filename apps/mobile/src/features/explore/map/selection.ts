// MAP-selection: what a press selects, the ring of neighbouring places, and the selection that opens
// the map on an office's district. Pure: hits and features in, plain values out.
import { countKey, lngLatToMercator, mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';

import type { LngLat, MapFeature, MapHit } from '@/platform/map';

import { boundsCentre, unionBounds } from './camera';
import { pinSizeFor } from './expressions';
import { MAP_LEVELS } from './layers';
import type { MapColorMode, MapLevel } from './layers';
import { NEIGHBOR_LIMIT, SELECT_MAX_ZOOM } from './map-constants';
import type { MapCameraRequest, MapSelection } from './office-map.types';

export type PressState = {
  level: MapLevel;
  activeSlot: 'a' | 'b';
  selection: MapSelection | null;
  mode: MapColorMode;
};

export type PressOutcome =
  | { kind: 'none' }
  | { kind: 'expand'; point: LngLat; zoom: number }
  | { kind: 'select'; selection: MapSelection; feature: MapFeature }
  | { kind: 'clear' };

export type NeighbourRing = {
  kind: 'place' | 'district';
  items: readonly MapFeature[];
  index: number;
};

const PIN_HIT_LAYERS: readonly string[] = ['cr-pins-hit', 'cr-bubbles-hit'];

type Properties = MapFeature['properties'];

function numberAt(properties: Properties, key: string): number | null {
  const value = properties[key];
  return typeof value === 'number' ? value : null;
}

function stringAt(properties: Properties, key: string): string | null {
  const value = properties[key];
  return typeof value === 'string' ? value : null;
}

function isCluster(feature: MapFeature): boolean {
  return feature.properties.cluster === true;
}

function isMapLevel(level: string): level is MapLevel {
  return (MAP_LEVELS as readonly string[]).includes(level);
}

/** Squared distance in Web Mercator metres, which is proportional to distance on screen. */
function squaredDistance(a: LngLat, b: LngLat): number {
  const [ax, ay] = lngLatToMercator(a);
  const [bx, by] = lngLatToMercator(b);
  return (ax - bx) ** 2 + (ay - by) ** 2;
}

/** A place selection from a pin feature; null when it lacks an id, a point, district_id, top_type or count. */
export function placeSelectionFrom(feature: MapFeature, mode: MapColorMode): MapSelection | null {
  const { id, point, properties } = feature;
  const districtId = stringAt(properties, 'district_id');
  const topType = stringAt(properties, 'top_type');
  const count = numberAt(properties, 'count');
  if (id === null || point === null || districtId === null || topType === null || count === null) {
    return null;
  }
  return {
    kind: 'place',
    districtId,
    tileId: id,
    point,
    officeCount: count,
    // MAP-tiles-offices: n:<issue> is absent when it is 0.
    issueOfficeCount:
      mode.kind === 'issue' ? (numberAt(properties, countKey(mode.issueId)) ?? 0) : null,
    officeSlug: count === 1 ? stringAt(properties, 'slug') : null,
    topType,
    sizeBucket: pinSizeFor(properties, mode),
  };
}

/** A district selection from a fill feature; null when it lacks an id or district_id. */
export function districtSelectionFrom(feature: MapFeature, level: MapLevel): MapSelection | null {
  const districtId = stringAt(feature.properties, 'district_id');
  if (feature.id === null || districtId === null) return null;
  return {
    kind: 'district',
    districtId,
    tileId: feature.id,
    level,
    name: stringAt(feature.properties, 'name'),
    officeCount: numberAt(feature.properties, 'n'),
    outline: null,
  };
}

/** MAP-selection, in its order: the nearest pin or bubble, then the active fill's district, else clear. */
export function resolvePress(hit: MapHit, state: PressState): PressOutcome {
  let nearest: { feature: MapFeature; point: LngLat; distance: number } | null = null;
  for (const feature of hit.features) {
    if (!PIN_HIT_LAYERS.includes(feature.layerId) || feature.point === null) continue;
    // A pin whose selection cannot be built is skipped as if absent.
    if (!isCluster(feature) && placeSelectionFrom(feature, state.mode) === null) continue;
    const distance = squaredDistance(feature.point, hit.lngLat);
    // A tie keeps the earlier, topmost feature.
    if (nearest === null || distance < nearest.distance) {
      nearest = { feature, point: feature.point, distance };
    }
  }
  if (nearest !== null) {
    const { feature, point } = nearest;
    if (isCluster(feature)) {
      const zoom = numberAt(feature.properties, 'expand_zoom');
      return zoom === null ? { kind: 'none' } : { kind: 'expand', point, zoom };
    }
    const { selection } = state;
    if (selection !== null && selection.kind === 'place' && selection.tileId === feature.id) {
      return { kind: 'none' };
    }
    const place = placeSelectionFrom(feature, state.mode);
    if (place !== null) return { kind: 'select', selection: place, feature };
  }
  const fillLayer = `cr-${state.level}-fill-${state.activeSlot}`;
  for (const feature of hit.features) {
    if (feature.layerId !== fillLayer) continue;
    const district = districtSelectionFrom(feature, state.level);
    if (district !== null) return { kind: 'select', selection: district, feature };
  }
  return { kind: 'clear' };
}

/** The feature's own point, else the centre of its bounds, else null. */
export function featureCentre(feature: MapFeature): LngLat | null {
  if (feature.point !== null) return feature.point;
  return feature.bounds === null ? null : boundsCentre(feature.bounds);
}

/** Pieces of one feature (a district cut by tile edges) as one, whose bounds are the union of theirs. */
function mergeById(features: readonly MapFeature[]): Map<number, MapFeature> {
  const merged = new Map<number, MapFeature>();
  for (const feature of features) {
    if (feature.id === null || featureCentre(feature) === null) continue;
    const seen = merged.get(feature.id);
    if (seen === undefined) {
      merged.set(feature.id, feature);
      continue;
    }
    const bounds = unionBounds(
      [seen.bounds, feature.bounds].filter((box): box is NonNullable<typeof box> => box !== null),
    );
    merged.set(feature.id, { ...seen, point: seen.point ?? feature.point, bounds });
  }
  return merged;
}

/** The pressed feature at index 0, then up to NEIGHBOR_LIMIT others in view, nearest first (PC7B-23). */
export function buildNeighbourRing(
  pressed: MapFeature,
  inView: readonly MapFeature[],
  kind: 'place' | 'district',
): NeighbourRing {
  const merged = mergeById([pressed, ...inView]);
  const head = (pressed.id === null ? undefined : merged.get(pressed.id)) ?? pressed;
  const origin = featureCentre(head);
  const others = [...merged.values()]
    .filter((feature) => feature.id !== pressed.id)
    .map((feature) => {
      const centre = featureCentre(feature);
      const distance = origin === null || centre === null ? 0 : squaredDistance(origin, centre);
      return { feature, distance, id: feature.id ?? 0 };
    })
    .sort((a, b) => a.distance - b.distance || a.id - b.id)
    .slice(0, NEIGHBOR_LIMIT)
    .map((entry) => entry.feature);
  return { kind, items: [head, ...others], index: 0 };
}

/** One step along the ring; null past either end (no wrap). */
export function stepRing(
  ring: NeighbourRing,
  direction: 'next' | 'previous',
): { ring: NeighbourRing; feature: MapFeature } | null {
  const index = ring.index + (direction === 'next' ? 1 : -1);
  const feature = ring.items[index];
  if (index < 0 || feature === undefined) return null;
  return { ring: { ...ring, index }, feature };
}

/** The selection, camera request and level that open the map on an office's district (MAP-mini-map). */
export function selectionForOffice(
  office: OfficeSummary,
  seq: number,
): { selection: MapSelection; cameraRequest: MapCameraRequest | null; level: MapLevel | null } {
  const { district, outline } = office;
  const drawnByTiles = district.geometryQuality === 'exact' && district.level !== 'special';
  const selection: MapSelection = {
    kind: 'district',
    districtId: district.id,
    tileId: district.tileId,
    level: district.level,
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
