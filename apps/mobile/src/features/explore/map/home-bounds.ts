// MAP-first-open, MAP-privacy: the area the map opens on, and how close an automatic camera may come
// to a home (INV-48). Pure; bounds live in memory only and are never stored or logged.
import { REGIONS, mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';

import type { LngLatBounds, MapPadding } from '@/platform/map';
import { motion } from '@/ui/motion';

import { TILE_SIZE, unionBounds } from './camera';
import { AUTO_MAX_ZOOM, MIN_ZOOM } from './map-constants';
import type { MapViewerDistrict } from './office-map.types';

const FULL_TURN = 360;
const HALF_TURN = 180;

/** Longitude to Web Mercator x, 0 to 1 across one turn starting at -180. */
function mercatorX(lng: number): number {
  return (lng + HALF_TURN) / FULL_TURN;
}

/** Latitude to Web Mercator y, 0 at the top. */
function mercatorY(lat: number): number {
  return (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / FULL_TURN)) / Math.PI) / 2;
}

function longitudeOf(x: number): number {
  return x * FULL_TURN - HALF_TURN;
}

function latitudeOf(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * HALF_TURN) / Math.PI;
}

/** The box of this width and height about a centre, all in Web Mercator units. */
function boxAround(cx: number, cy: number, width: number, height: number): LngLatBounds {
  return [
    longitudeOf(cx - width / 2),
    latitudeOf(cy + height / 2),
    longitudeOf(cx + width / 2),
    latitudeOf(cy - height / 2),
  ];
}

/** The viewer's area: their exact local districts, else their exact county district, else Me.location.bbox, else null. */
export function homeBounds(
  viewerDistricts: readonly MapViewerDistrict[],
  meBbox: LngLatBounds | null,
): LngLatBounds | null {
  // Approximate districts never count.
  const drawn = viewerDistricts.filter((district) => district.exact && district.outline !== null);
  for (const level of ['local', 'county'] as const) {
    const boxes = drawn.flatMap((district) =>
      district.level === level && district.outline !== null
        ? [mercatorBoundsToLngLat(district.outline.bbox)]
        : [],
    );
    const union = unionBounds(boxes);
    if (union !== null) return union;
  }
  return meBbox;
}

/** Widens bounds about their centre so a fit into the map's free area is at most maxZoom (512-pixel tiles, Web Mercator). */
export function boundsAtMaxZoom(
  bounds: LngLatBounds,
  size: { width: number; height: number },
  padding: MapPadding,
  maxZoom: number,
): LngLatBounds {
  const w = size.width - padding.left - padding.right;
  const h = size.height - padding.top - padding.bottom;
  // The surface is not laid out yet.
  if (w <= 0 || h <= 0) return bounds;
  const [west, south, rawEast, north] = bounds;
  const east = west > rawEast ? rawEast + FULL_TURN : rawEast;
  const x0 = mercatorX(west);
  const x1 = mercatorX(east);
  const yTop = mercatorY(north);
  const yBottom = mercatorY(south);
  const dx = x1 - x0;
  const dy = yBottom - yTop;
  const fitted = Math.min(Math.log2(w / (TILE_SIZE * dx)), Math.log2(h / (TILE_SIZE * dy)));
  if (fitted <= maxZoom) return bounds;
  const scale = TILE_SIZE * 2 ** maxZoom;
  const wideX = Math.max(dx, w / scale);
  const wideY = Math.max(dy, h / scale);
  const cx = (x0 + x1) / 2;
  const cy = (yTop + yBottom) / 2;
  return boxAround(cx, cy, wideX, wideY);
}

export type FirstOpenFlight = {
  bounds: LngLatBounds;
  opts: { durationMs: number; padding: MapPadding; maxZoom: number };
};

/** The automatic camera move of the first open: fit the home area, never above AUTO_MAX_ZOOM (INV-48). */
export function firstOpenFlight(home: LngLatBounds, padding: MapPadding): FirstOpenFlight {
  // INV-48
  return {
    bounds: home,
    opts: { durationMs: motion.duration.cameraFly, padding, maxZoom: AUTO_MAX_ZOOM },
  };
}

/** What a surface is created on: Surface.initialBounds and the padding they are fitted with. */
export type OpeningView = { bounds: LngLatBounds; padding: MapPadding };

const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The view a map was left at, for a map of this size: the same centre at the same zoom. The bounds a
 * camera reports are the whole map's, what the controls and the sheet cover included, so they are
 * fitted with no padding: with it, each new surface would open wider than the one before.
 */
export function sameView(
  view: { bounds: LngLatBounds; zoom: number },
  size: { width: number; height: number },
): OpeningView {
  // The surface is not laid out yet.
  if (size.width <= 0 || size.height <= 0) return { bounds: view.bounds, padding: NO_PADDING };
  const [west, south, rawEast, north] = view.bounds;
  const east = west > rawEast ? rawEast + FULL_TURN : rawEast;
  const cx = (mercatorX(west) + mercatorX(east)) / 2;
  const cy = (mercatorY(north) + mercatorY(south)) / 2;
  const scale = TILE_SIZE * 2 ** view.zoom;
  return {
    bounds: boxAround(cx, cy, size.width / scale, size.height / scale),
    padding: NO_PADDING,
  };
}

/** How far the width of a view may be off that of the map and still be the same map, in points. */
const SAME_WIDTH = 2;

/** What a map was left at; `country` as in MapViewport. */
type LastView = { bounds: LngLatBounds; zoom: number; country?: true };

/** Whether a map of this size shows a view of the whole country that a map of another size was left at. */
function isCountryElsewhere(view: LastView, size: { width: number; height: number }): boolean {
  if (view.zoom >= MIN_ZOOM && view.country !== true) return false;
  const across =
    (mercatorX(view.bounds[2]) - mercatorX(view.bounds[0])) * TILE_SIZE * 2 ** view.zoom;
  return Math.abs(across - size.width) > SAME_WIDTH;
}

/**
 * MAP-first-open: where a surface opens, on the last view of the session, else on the home area,
 * else on the region. The whole country is fitted to a map of another width anew. An automatic camera
 * never goes past AUTO_MAX_ZOOM (INV-48).
 */
export function openingView(input: {
  last: LastView | null;
  home: LngLatBounds | null;
  area: MapArea;
  size: { width: number; height: number };
  padding: MapPadding;
}): OpeningView {
  const { last, home, area, size, padding } = input;
  if (last !== null && !isCountryElsewhere(last, size)) return sameView(last, size);
  if (last !== null) return { bounds: REGIONS[area].fit, padding };
  if (home !== null) {
    return { bounds: boundsAtMaxZoom(home, size, padding, AUTO_MAX_ZOOM), padding };
  }
  return { bounds: REGIONS[area].fit, padding };
}
