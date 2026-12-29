// MAP-camera, MAP-coverage-bounds: where the camera may go and how it moves. Pure: no clock, no
// surface. Longitudes are never folded into -180 to 180, because Alaska's max box is written with a
// west edge of -188 (D-208).
import {
  ALASKA_MAX_CLAMPED,
  REGIONS,
  WEB_MERCATOR_WORLD_M,
  coveredRegions,
  lngLatToMercator,
  mercatorToLngLat,
  regionOf,
} from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';

import type { LngLat, LngLatBounds, MapPadding } from '@/platform/map';
import { mapStyle, size, space } from '@/ui/tokens';

import {
  MAX_ZOOM,
  MIN_ZOOM,
  NEXT_NUMBERS_REACH,
  NEXT_NUMBERS_ZOOM,
  SELECT_MAX_ZOOM,
} from './map-constants';
import type { MapCameraRequest, MapViewport } from './office-map.types';

/** The measured controls over the map, and what the sheet covers. */
export type MapLayout = {
  insets: MapPadding;
  topRowHeight: number;
  legendHeight: number;
  /** How high the bar of controls stands over the credit, with it; 0 on a phone, which has none. */
  controlsHeight: number;
};

const FULL_TURN = 360;
/** MapLibre Native does not hold a box that runs west of the date line. */
const WEST_END = -180;
const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
/** Web Mercator's tile size in pixels, which the map libraries' zoom is measured against. */
export const TILE_SIZE = 512;

/** The east edge of a box on the same turn as its west edge: a box whose west edge lies east of its east edge crosses the antimeridian. */
function eastOf(bounds: LngLatBounds): number {
  const [west, , east] = bounds;
  return west > east ? east + FULL_TURN : east;
}

/**
 * MAP-coverage-bounds: the box the surface holds the camera in. Alaska's is cut at 180 degrees west on
 * every platform, because MapLibre Native does not hold a box that crosses the antimeridian (PC7B-29, D-823).
 * The library zooms in until the map is inside the box, so where the map is taller than the box at the
 * zoom the region opens at, the box is made as tall: the opening view then shows the region's width. The
 * lower 48 open at the least zoom, `least`. Where that is under MIN_ZOOM, and in every other region, which
 * opens where its own box fits, the box holds the whole view about the region's middle, so that the map
 * comes back to where it opened.
 * `controls` is the room the controls take. The box is taller at both ends by as much as the middle
 * of what they leave free lies from the map's own middle, so a region can stand clear of them.
 */
export function regionMaxBounds(
  area: MapArea,
  map: { width: number; height: number } | null = null,
  controls: ControlsRoom = NO_CONTROLS,
  least: number = MIN_ZOOM,
): LngLatBounds {
  const max = area === 'alaska' ? ALASKA_MAX_CLAMPED : REGIONS[area].max;
  if (map === null) return max;
  const side = mapStyle.controlInset;
  const height = map.height + 2 * controls.offCentre;
  if (area === 'lower48' && least >= MIN_ZOOM) return asTallAs(max, height, MIN_ZOOM);
  const { fit } = REGIONS[area];
  const free = { top: controls.taken, right: side, bottom: 0, left: side };
  const opens = Math.max(least, fittedZoom(fit, map, free, MAX_ZOOM) ?? least);
  const view = viewAround(drawnCentre(fit), opens, { width: map.width, height }, NO_PADDING);
  const west = Math.max(Math.min(max[0], view[0]), WEST_END);
  return [
    west,
    Math.min(max[1], view[1]),
    // Where the date line stops the box at the west, it is as wide as the map all the same.
    Math.max(max[2], view[2], west + view[2] - view[0]),
    Math.max(max[3], view[3]),
  ];
}

/** The room the controls over a map take, in points. */
export type ControlsRoom = {
  /** How far the middle of what they leave free lies from the middle of the map. */
  offCentre: number;
  /** The height they take at the top and at the bottom together. */
  taken: number;
};

export const NO_CONTROLS: ControlsRoom = { offCentre: 0, taken: 0 };

/** The room of `padding` where it is more than `before`: the box a map is held in never shrinks under it. */
export function controlsRoom(
  padding: MapPadding,
  before: ControlsRoom = NO_CONTROLS,
): ControlsRoom {
  const offCentre = Math.abs(padding.top - padding.bottom) / 2;
  const taken = padding.top + padding.bottom;
  if (offCentre <= before.offCentre && taken <= before.taken) return before;
  return {
    offCentre: Math.max(offCentre, before.offCentre),
    taken: Math.max(taken, before.taken),
  };
}

/** The box made as tall as a map of this height at `zoom`, about its own middle; its sides stay. */
function asTallAs(box: LngLatBounds, height: number, zoom: number): LngLatBounds {
  const [west, south, east, north] = box;
  const [, bottom] = lngLatToMercator([west, south]);
  const [, top] = lngLatToMercator([west, north]);
  const half = ((height / (TILE_SIZE * 2 ** zoom)) * WEB_MERCATOR_WORLD_M) / 2;
  const middle = (top + bottom) / 2;
  if (half <= (top - bottom) / 2) return box;
  const [, lower] = mercatorToLngLat([0, middle - half]);
  const [, upper] = mercatorToLngLat([0, middle + half]);
  return [west, lower, east, upper];
}

/** MAP-camera's padding: every camera move keeps the selected place clear of the controls. */
export function cameraPadding(layout: MapLayout): MapPadding {
  const inset = mapStyle.controlInset;
  return {
    top: layout.insets.top + inset + layout.topRowHeight + inset,
    right: layout.insets.right + inset,
    bottom:
      layout.insets.bottom + inset + Math.max(layout.legendHeight, layout.controlsHeight) + inset,
    left: layout.insets.left + inset,
  };
}

/** The least height a place is shown whole in. */
const LEAST_FREE = 2 * size.target;

/**
 * The padding on a map this high. Where the controls leave a very low one no room, as a phone on its
 * side does, a place is shown whole behind them: cut at the map's edges it would say less.
 */
export function paddingOn(height: number | null, padding: MapPadding): MapPadding {
  if (height === null || height - padding.top - padding.bottom >= LEAST_FREE) return padding;
  return { ...padding, top: mapStyle.controlInset, bottom: mapStyle.controlInset };
}

/**
 * MAP-states: the room the map's notice is centred in. On a map too narrow for the widest notice
 * between two columns as wide as the controls at the right, it keeps clear of that column.
 */
export function noticeRoom(
  padding: MapPadding,
  mapWidth: number,
  controlsWidth: number,
): MapPadding {
  if (controlsWidth === 0) return padding;
  const column = mapStyle.controlInset + controlsWidth + space.x2;
  return mapWidth - 2 * column >= mapStyle.noticeMaxWidth
    ? padding
    : { ...padding, right: Math.max(padding.right, column) };
}

/**
 * MAP-legend, MAP-attribution: how far the legend stands above its corner so it never covers the
 * credit, nor the bar of controls that stands on the credit's line where there is one. Beside what
 * it has no room for it moves up over it; otherwise 0.
 */
export function legendLift(
  mapWidth: number,
  legend: { width: number; height: number },
  credit: { width: number; height: number },
  bar: { width: number; height: number } | null = null,
): number {
  const inset = mapStyle.controlInset;
  const beside = (width: number): boolean =>
    mapWidth >= inset + legend.width + space.x2 + width + inset;
  if (bar === null) return beside(credit.width) ? 0 : credit.height + space.x2;
  // As tall as the credit it stands under the bar, taller beside it.
  const low = legend.height <= credit.height + space.x1;
  if (low ? beside(credit.width) : beside(Math.max(bar.width, credit.width))) return 0;
  return credit.height + space.x2 + (beside(bar.width) ? 0 : bar.height + space.x2);
}

/** A zoom within the map's limits; `least` is under MIN_ZOOM on a map too small for the whole country there. */
export function clampZoom(zoom: number, least: number = MIN_ZOOM): number {
  return Math.min(MAX_ZOOM, Math.max(least, zoom));
}

/** A motion token's duration, or 0 under reduced motion, which PM-map turns into a jump. */
export function durationOf(tokenMs: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : tokenMs;
}

/** The part of a view its edges may shift by and still show the same: a few points of a phone's map. */
const SAME_VIEW_SHARE = 0.01;

type View = Pick<MapViewport, 'bounds' | 'zoom'>;

/** Whether two views show the same but for a sliver at the edges, as when the map's box grew by a pixel. */
export function isSameView(before: View, after: View): boolean {
  const [west, south, east, north] = before.bounds;
  const [nextWest, nextSouth, nextEast, nextNorth] = after.bounds;
  const across = Math.max(Math.abs(nextWest - west), Math.abs(nextEast - east));
  const up = Math.max(Math.abs(nextSouth - south), Math.abs(nextNorth - north));
  return (
    Math.abs(after.zoom - before.zoom) <= SAME_VIEW_SHARE &&
    across <= Math.abs(east - west) * SAME_VIEW_SHARE &&
    up <= Math.abs(north - south) * SAME_VIEW_SHARE
  );
}

export function boundsCentre(bounds: LngLatBounds): LngLat {
  const [west, south, , north] = bounds;
  return [(west + eastOf(bounds)) / 2, (south + north) / 2];
}

/** The middle of a box as it is drawn, which is where a camera fitted to it stands. */
export function drawnCentre(bounds: LngLatBounds): LngLat {
  const [left, bottom] = lngLatToMercator([bounds[0], bounds[1]]);
  const [right, top] = lngLatToMercator([eastOf(bounds), bounds[3]]);
  return mercatorToLngLat([(left + right) / 2, (bottom + top) / 2]);
}

export function unionBounds(list: readonly LngLatBounds[]): LngLatBounds | null {
  const [first, ...rest] = list;
  if (first === undefined) return null;
  let [west, south, , north] = first;
  let east = eastOf(first);
  for (const bounds of rest) {
    west = Math.min(west, bounds[0]);
    south = Math.min(south, bounds[1]);
    east = Math.max(east, eastOf(bounds));
    north = Math.max(north, bounds[3]);
  }
  return [west, south, east, north];
}

/** What a map of `size` shows once `center` stands in the middle of what `padding` leaves free of it. */
export function viewAround(
  center: LngLat,
  zoom: number,
  size: { width: number; height: number },
  padding: MapPadding,
): LngLatBounds {
  const unit = metresPerPoint(zoom);
  const [x, y] = lngLatToMercator(center);
  const left = (size.width + padding.left - padding.right) / 2;
  const top = (size.height + padding.top - padding.bottom) / 2;
  const [west, north] = mercatorToLngLat([x - left * unit, y + top * unit]);
  const [east, south] = mercatorToLngLat([
    x + (size.width - left) * unit,
    y - (size.height - top) * unit,
  ]);
  return [west, south, east, north];
}

/** Whether `inner` lies wholly inside `outer`, edges included; `inner` is also tried one turn west and east. */
export function boundsInside(inner: LngLatBounds, outer: LngLatBounds): boolean {
  const [outerWest, outerSouth, , outerNorth] = outer;
  const outerEast = eastOf(outer);
  const [innerWest, innerSouth, , innerNorth] = inner;
  const innerEast = eastOf(inner);
  if (innerSouth < outerSouth || innerNorth > outerNorth) return false;
  return [0, -FULL_TURN, FULL_TURN].some(
    (shift) => innerWest + shift >= outerWest && innerEast + shift <= outerEast,
  );
}

/** MAP-coverage-bounds: the region the map opens on. */
export function regionAtOpen(
  home: LngLatBounds | null,
  coveredAreas: readonly MapArea[],
  session: MapViewport | null,
): MapArea {
  if (session !== null) return session.area;
  const covered = coveredRegions(coveredAreas);
  if (home !== null) {
    const area = regionOf(boundsCentre(home));
    if (area !== null && covered.includes(area)) return area;
  }
  return covered[0] ?? 'lower48';
}

export type RequestDecision =
  | { kind: 'ignore' }
  | { kind: 'show-chosen' }
  | { kind: 'fly-region' }
  | { kind: 'fly-point'; point: LngLat; zoom: number }
  | { kind: 'fly-bounds'; bounds: LngLatBounds; maxZoom: number }
  | { kind: 'fly-view'; bounds: LngLatBounds; zoom: number }
  | {
      kind: 'change-region';
      area: MapArea;
      target: { point: LngLat; zoom: number } | { bounds: LngLatBounds; maxZoom: number } | null;
    };

/** MAP-office-map: camera requests. A target in another covered region is a cut, never a flight across open ocean. */
export function decideCameraRequest(
  request: MapCameraRequest,
  areaInView: MapArea,
  coveredAreas: readonly MapArea[],
): RequestDecision {
  if (request.kind === 'region') {
    // The region in view, asked for again: all of it, from wherever the map stands.
    if (request.area === areaInView && coveredAreas.includes(areaInView))
      return { kind: 'fly-region' };
    return coveredAreas.includes(request.area)
      ? { kind: 'change-region', area: request.area, target: null }
      : { kind: 'ignore' };
  }
  if (request.kind === 'chosen') return { kind: 'show-chosen' };
  if (request.kind === 'view') {
    const { area, bounds, zoom } = request.view;
    if (!coveredAreas.includes(area)) return { kind: 'ignore' };
    return area === areaInView
      ? { kind: 'fly-view', bounds, zoom }
      : { kind: 'change-region', area, target: { bounds, maxZoom: MAX_ZOOM } };
  }
  const area =
    request.kind === 'point' ? regionOf(request.point) : regionOf(boundsCentre(request.bounds));
  if (area === null || !coveredAreas.includes(area)) return { kind: 'ignore' };
  if (request.kind === 'point') {
    const target = { point: request.point, zoom: request.zoom };
    return area === areaInView
      ? { kind: 'fly-point', ...target }
      : { kind: 'change-region', area, target };
  }
  const target = { bounds: request.bounds, maxZoom: request.maxZoom };
  return area === areaInView
    ? { kind: 'fly-bounds', ...target }
    : { kind: 'change-region', area, target };
}

export type SelectionMove =
  | { kind: 'fly'; center: LngLat; zoom: number }
  | { kind: 'fit'; bounds: LngLatBounds; maxZoom: number };

/** Which sides of `box` lie outside `view`, where the map may have drawn only a part of the place. */
function cutSides(
  box: LngLatBounds,
  view: LngLatBounds,
): { west: boolean; south: boolean; east: boolean; north: boolean } {
  return {
    west: box[0] < view[0],
    south: box[1] < view[1],
    east: eastOf(box) > eastOf(view),
    north: box[3] > view[3],
  };
}

/** Whether all of `box` lies in `view`, so that a place with that box is drawn whole. */
export function isWholeIn(view: LngLatBounds, box: LngLatBounds): boolean {
  return Object.values(cutSides(box, view)).every((cut) => !cut);
}

/**
 * The box of a place the map shows a part of. Its tiles hold it only as far as they reach, so a side
 * that runs out of view is set at least as far from the place's own point as the side across from it.
 */
export function wholeBox(
  box: LngLatBounds,
  view: LngLatBounds,
  point: LngLat | null,
  limit: LngLatBounds,
): LngLatBounds {
  let [west, south, , north] = box;
  let east = eastOf(box);
  const cut = cutSides(box, view);
  if (point !== null) {
    const [lng, lat] = point;
    if (cut.west && !cut.east) west = Math.min(west, 2 * lng - east);
    if (cut.east && !cut.west) east = Math.max(east, 2 * lng - box[0]);
    if (cut.south && !cut.north) south = Math.min(south, 2 * lat - north);
    if (cut.north && !cut.south) north = Math.max(north, 2 * lat - box[1]);
  }
  const inside: LngLatBounds = [
    Math.max(west, limit[0]),
    Math.max(south, limit[1]),
    Math.min(east, eastOf(limit)),
    Math.min(north, limit[3]),
  ];
  return inside[0] < inside[2] && inside[1] < inside[3] ? inside : box;
}

/**
 * MAP-selection: the one move that shows what was chosen. A pin keeps the zoom. A district is fitted
 * to its own box. One that already fills the view keeps the zoom, so nobody is taken further out than
 * they stood; and one whose shape is not drawn is flown to, as close as its number says.
 */
export function selectionMove(input: {
  kind: 'place' | 'district';
  /** The pin's point, or the point a number or a name stands on. */
  point: LngLat | null;
  /** The box round every drawn piece of the district; null when none is drawn. */
  box: LngLatBounds | null;
  /** The box is the place's own, measured when all of it was drawn. */
  measured?: boolean;
  pressed: LngLat;
  view: LngLatBounds;
  zoom: number;
  leastZoom: number | null;
  /** The box the camera is held in. */
  limit: LngLatBounds;
  /** The place is come back to: it is shown whole, however close the map stands. */
  whole?: boolean;
}): SelectionMove {
  const { point, box, pressed, view, zoom } = input;
  if (input.kind === 'place') return { kind: 'fly', center: point ?? pressed, zoom };
  if (box === null) {
    return {
      kind: 'fly',
      center: point ?? pressed,
      zoom: Math.min(Math.max(zoom, input.leastZoom ?? zoom), SELECT_MAX_ZOOM),
    };
  }
  if (input.whole !== true && boundsInside(view, box))
    return { kind: 'fly', center: pressed, zoom };
  return {
    kind: 'fit',
    bounds: input.measured === true ? box : wholeBox(box, view, point, input.limit),
    maxZoom: SELECT_MAX_ZOOM,
  };
}

/** What one point of the screen is on a map at `zoom`, in metres of the projection. */
export function metresPerPoint(zoom: number): number {
  return WEB_MERCATOR_WORLD_M / (TILE_SIZE * 2 ** zoom);
}

/** How far one point stands from another on a map at `zoom`, in points of the screen. */
export function pointsBetween(from: LngLat, to: LngLat, zoom: number): { x: number; y: number } {
  const unit = metresPerPoint(zoom);
  const [fromX, fromY] = lngLatToMercator(from);
  const [toX, toY] = lngLatToMercator(to);
  return { x: (toX - fromX) / unit, y: (fromY - toY) / unit };
}

/** The zoom that fits `bounds` into what `padding` leaves of a map of `size`; null where it leaves nothing. */
export function fittedZoom(
  bounds: LngLatBounds,
  size: { width: number; height: number },
  padding: MapPadding,
  maxZoom: number,
): number | null {
  const width = size.width - padding.left - padding.right;
  const height = size.height - padding.top - padding.bottom;
  const { x, y } = pointsBetween([bounds[0], bounds[3]], [eastOf(bounds), bounds[1]], 0);
  if (width <= 0 || height <= 0 || x <= 0 || y <= 0) return null;
  return Math.min(Math.log2(width / x), Math.log2(height / y), maxZoom);
}

/**
 * MAP-selection: the zoom at which what a chosen place holds has its numbers, where its own box is
 * fitted too far out or too close for them; null where the box is right as it is. Nobody is taken
 * further out for them than they stand.
 */
export function numbersZoom(
  kind: string | null,
  fitted: number | null,
  zoom: number,
): number | null {
  const shown = kind === null ? undefined : NEXT_NUMBERS_ZOOM[kind];
  if (shown === undefined || fitted === null) return null;
  if (fitted < shown.from) return shown.from;
  const closest = Math.max(shown.to, zoom);
  return fitted > closest ? closest : null;
}

/** The middle of a place shown at `zoom`: of its box, or its own point where much of the box is out of the view. */
export function numbersCentre(
  bounds: LngLatBounds,
  point: LngLat | null,
  fitted: number,
  zoom: number,
): LngLat {
  return zoom - fitted > NEXT_NUMBERS_REACH && point !== null ? point : boundsCentre(bounds);
}

/**
 * The middle of a state shown at `zoom` in what a map leaves free of it: of its box along a side that
 * fits, else of its people, with no more than a little beside the state in view.
 */
export function peopleCentre(
  bounds: LngLatBounds,
  people: LngLat,
  zoom: number,
  free: { width: number; height: number },
): LngLat {
  const unit = metresPerPoint(zoom);
  const [west, south] = lngLatToMercator([bounds[0], bounds[1]]);
  const [east, north] = lngLatToMercator([bounds[2], bounds[3]]);
  const [x, y] = lngLatToMercator(people);
  const along = (at: number, from: number, to: number, points: number): number => {
    const reach = (points / 2 - mapStyle.edgeRoom) * unit;
    const [least, most] = [from + reach, to - reach];
    return least > most ? (from + to) / 2 : Math.min(Math.max(at, least), most);
  };
  return mercatorToLngLat([along(x, west, east, free.width), along(y, south, north, free.height)]);
}
