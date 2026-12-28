// MAP-selection: what a press selects, the ring of neighbouring places, and the selection that opens
// the map on an office's district. Pure: hits and features in, plain values out.
import { lngLatToMercator } from '@citizenrun/shared';
import type { MapThemeTokens } from '@citizenrun/shared';

import { districtTitle } from '@/lib/view-models/district-title';
import type { LngLat, MapFeature, MapHit } from '@/platform/map';

import { boundsCentre, pointsBetween, unionBounds } from './camera';
import { isBesideDisc, pinLevelOf, pinSizeFor, pinTypeOf } from './expressions';
import type { PinLevel, PinOfficeTypes } from './expressions';
import { LEVEL_ORDER, NUMBER_LAYER, fillLayersOf, fillLevelOf, isLabelLayer } from './layer-ids';
import type { MapLevel } from './layers';
import { NEIGHBOR_LIMIT } from './map-constants';
import type { MapSelection } from './office-map.types';

/** What a pin's selection is read with: the office types, what the pins say of the chosen level and the filters' count. */
export type PinContext = {
  officeTypes: PinOfficeTypes;
  pins: PinLevel;
  /** The offices of a feature that pass the filters; null with no filter set. */
  matchOf: (properties: MapFeature['properties']) => number | null;
};

export type PressState = PinContext & { selection: MapSelection | null };

export type PressOutcome =
  | { kind: 'none' }
  | { kind: 'expand'; point: LngLat; zoom: number }
  // leastZoom: how close a number says the camera has to come, for a place whose shape is not on the map.
  | { kind: 'select'; selection: MapSelection; feature: MapFeature; leastZoom: number | null }
  | { kind: 'clear' };

export type NeighbourRing = {
  kind: 'place' | 'district';
  items: readonly MapFeature[];
  index: number;
};

/** The tile kinds a person lives in and whose offices are listed by level (D-1087): a state, a county, a city, a township. */
export const PLACE_KINDS: readonly string[] = ['state', 'county', 'city', 'township'];

const PIN_HIT_LAYERS: readonly string[] = ['cr-pins-hit', NUMBER_LAYER];

type Properties = MapFeature['properties'];

function numberAt(properties: Properties, key: string): number | null {
  const value = properties[key];
  return typeof value === 'number' ? value : null;
}

function stringAt(properties: Properties, key: string): string | null {
  const value = properties[key];
  return typeof value === 'string' ? value : null;
}

/** The name of the district a feature stands for, as the app draws it; null when it has none. */
export function districtNameOf(feature: MapFeature): string | null {
  const name = stringAt(feature.properties, 'name');
  return name === null ? null : districtTitle(name);
}

function isCluster(feature: MapFeature): boolean {
  return feature.properties.cluster === true;
}

/** Squared distance in Web Mercator metres, which is proportional to distance on screen. */
function squaredDistance(a: LngLat, b: LngLat): number {
  const [ax, ay] = lngLatToMercator(a);
  const [bx, by] = lngLatToMercator(b);
  return (ax - bx) ** 2 + (ay - by) ** 2;
}

/** A place selection from a pin feature; null when it lacks an id, a point, district_id, top_type or count. */
export function placeSelectionFrom(feature: MapFeature, context: PinContext): MapSelection | null {
  const { id, point, properties } = feature;
  const districtId = stringAt(properties, 'district_id');
  const topType = stringAt(properties, 'top_type');
  const count = numberAt(properties, 'count');
  if (id === null || point === null || districtId === null || topType === null || count === null) {
    return null;
  }
  const { officeTypes, pins } = context;
  return {
    kind: 'place',
    districtId,
    tileId: id,
    point,
    officeCount: count,
    matchCount: context.matchOf(properties),
    officeSlug: count === 1 ? stringAt(properties, 'slug') : null,
    glyphType: pinTypeOf(topType, officeTypes, pins),
    level: pinLevelOf(properties, officeTypes, pins),
    sizeBucket: pinSizeFor(properties, officeTypes, pins),
  };
}

/** A district selection from a feature of a fill layer; null when it lacks an id or district_id. */
export function fillSelectionFrom(feature: MapFeature): MapSelection | null {
  const level = fillLevelOf(feature.layerId);
  return level === null ? null : districtSelectionFrom(feature, level);
}

/** The postal code of a state, which every place in it carries: what lies in a chosen state is known by it. */
function stateCode(properties: Properties): { state?: string } {
  const code = stringAt(properties, 'st');
  return code === null || stringAt(properties, 'kind') !== 'state' ? {} : { state: code };
}

/** A district selection from a feature of a level; null when it lacks an id or district_id. */
function districtSelectionFrom(feature: MapFeature, level: MapLevel): MapSelection | null {
  const districtId = stringAt(feature.properties, 'district_id');
  if (feature.id === null || districtId === null) return null;
  return {
    kind: 'district',
    districtId,
    tileId: feature.id,
    level,
    districtKind: stringAt(feature.properties, 'kind'),
    name: districtNameOf(feature),
    officeCount: numberAt(feature.properties, 'n'),
    ...stateCode(feature.properties),
    outline: null,
  };
}

/** A district selection from a name on the map; null when it lacks an id, district_id or a level. */
export function labelSelectionFrom(feature: MapFeature): MapSelection | null {
  const level = LEVEL_ORDER.find((each) => each === feature.properties.level);
  return level === undefined ? null : districtSelectionFrom(feature, level);
}

/**
 * The place a number stands for, with the number as its list will show it; null for a number of an
 * older tile version, which stands for a cell of the map and names no place.
 */
export function numberSelectionFrom(
  feature: MapFeature,
  matchOf: PinContext['matchOf'],
): MapSelection | null {
  const { properties } = feature;
  const districtId = stringAt(properties, 'district_id');
  const level = LEVEL_ORDER.find((each) => each === properties.level);
  const count = matchOf(properties) ?? numberAt(properties, 'count');
  if (districtId === null || level === undefined || count === null) return null;
  return {
    kind: 'district',
    districtId,
    tileId: null,
    level,
    districtKind: stringAt(properties, 'kind'),
    name: districtNameOf(feature),
    officeCount: count,
    listCount: count,
    ...stateCode(properties),
    outline: null,
  };
}

/** The pieces of one district among what the map has drawn. */
export function piecesOf(
  features: readonly MapFeature[],
  districtId: string,
): readonly MapFeature[] {
  return features.filter((feature) => feature.properties.district_id === districtId);
}

/** The topmost feature of the fills a press reads: the chosen level's district, or with All the smallest place drawn. */
export function fillUnder(
  features: readonly MapFeature[],
  level: MapLevel | null,
): MapFeature | null {
  for (const layerId of fillLayersOf(level)) {
    // A district whose selection cannot be built is skipped as if absent.
    const found = features.find(
      (feature) => feature.layerId === layerId && fillSelectionFrom(feature) !== null,
    );
    if (found !== undefined) return found;
  }
  return null;
}

/** A hit without the numbers whose disc the press only passed by, in a corner of their square. */
export function reachedBy(
  hit: MapHit,
  zoom: number,
  dims: MapThemeTokens['dims'],
  matchOf: PinContext['matchOf'],
): MapHit {
  const features = hit.features.filter(({ layerId, point, properties }) => {
    if (layerId !== NUMBER_LAYER || point === null) return true;
    const count = matchOf(properties) ?? numberAt(properties, 'count') ?? 0;
    return !isBesideDisc(count, properties, pointsBetween(point, hit.lngLat, zoom), dims, zoom);
  });
  return features.length === hit.features.length ? hit : { ...hit, features };
}

/** MAP-selection, in its order: the nearest pin or number, then a name, then the district of the fills, else clear. */
export function resolvePress(hit: MapHit, state: PressState): PressOutcome {
  let nearest: { feature: MapFeature; point: LngLat; distance: number } | null = null;
  for (const feature of hit.features) {
    if (!PIN_HIT_LAYERS.includes(feature.layerId) || feature.point === null) continue;
    // A pin whose selection cannot be built is skipped as if absent.
    if (!isCluster(feature) && placeSelectionFrom(feature, state) === null) continue;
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
      const numbered = numberSelectionFrom(feature, state.matchOf);
      if (numbered !== null) {
        return { kind: 'select', selection: numbered, feature, leastZoom: zoom };
      }
      return zoom === null ? { kind: 'none' } : { kind: 'expand', point, zoom };
    }
    const { selection } = state;
    if (selection !== null && selection.kind === 'place' && selection.tileId === feature.id) {
      return { kind: 'none' };
    }
    const place = placeSelectionFrom(feature, state);
    if (place !== null) return { kind: 'select', selection: place, feature, leastZoom: null };
  }
  const fills = fillLayersOf(state.pins.chosen);
  for (const feature of hit.features) {
    if (!isLabelLayer(feature.layerId)) continue;
    const named = labelSelectionFrom(feature);
    if (named === null) continue;
    // The name of a district that is filled under it is that district: the camera and the ring take its shape.
    const shape = hit.features.find(
      (under) => fills.includes(under.layerId) && under.id !== null && under.id === feature.id,
    );
    return { kind: 'select', selection: named, feature: shape ?? feature, leastZoom: null };
  }
  const feature = fillUnder(hit.features, state.pins.chosen);
  const district = feature === null ? null : fillSelectionFrom(feature);
  return feature === null || district === null
    ? { kind: 'clear' }
    : { kind: 'select', selection: district, feature, leastZoom: null };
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

export { selectionForOffice } from './office-selection';
