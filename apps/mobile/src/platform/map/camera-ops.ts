import type { LngLat, LngLatBounds, MapPadding } from './types';

// PM-map: the camera arithmetic both index files share. Pure.

/** A move with no duration is a jump (D-201: reduced motion uses jumps and zero durations). */
export function isJump(durationMs: number): boolean {
  return durationMs <= 0;
}

/** The size, in points, of the square both libraries draw the whole world in at zoom 0. */
export const TILE_SIZE = 512;

const QUARTER_TURN = Math.PI / 4;
const FULL_TURN_DEGREES = 360;
const HALF_TURN_DEGREES = 180;

/** Web Mercator x in world units: 0 at -180 degrees, 1 at 180; a longitude beyond either is projected as it is. */
function mercatorX(lng: number): number {
  return (lng + HALF_TURN_DEGREES) / FULL_TURN_DEGREES;
}

/** Web Mercator y in world units: 0 at the north edge of the world, 1 at the south edge. */
function mercatorY(lat: number): number {
  return (1 - Math.log(Math.tan(QUARTER_TURN + (lat * Math.PI) / FULL_TURN_DEGREES)) / Math.PI) / 2;
}

function longitudeOf(x: number): number {
  return x * FULL_TURN_DEGREES - HALF_TURN_DEGREES;
}

function latitudeOf(y: number): number {
  return (
    ((Math.atan(Math.exp(Math.PI * (1 - 2 * y))) - QUARTER_TURN) * FULL_TURN_DEGREES) / Math.PI
  );
}

/**
 * The centre and zoom that fit `bounds` in a view of `size` points with `padding` kept clear, at most
 * `maxZoom`: the Web Mercator fit of both libraries, for a camera with no padding of its own. Null when the free
 * area has no width or no height, or the bounds have neither width nor height. A west edge greater than the
 * east edge crosses the antimeridian.
 */
export function cameraForBounds(
  bounds: LngLatBounds,
  size: { width: number; height: number },
  padding: MapPadding,
  maxZoom: number,
): { center: LngLat; zoom: number } | null {
  const [west, south, givenEast, north] = bounds;
  const east = west > givenEast ? givenEast + FULL_TURN_DEGREES : givenEast;
  const w = size.width - padding.left - padding.right;
  const h = size.height - padding.top - padding.bottom;
  if (!(w > 0) || !(h > 0)) return null;

  const x1 = mercatorX(west);
  const x2 = mercatorX(east);
  const y1 = mercatorY(north);
  const y2 = mercatorY(south);
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  if (dx === 0 && dy === 0) return null;

  const zoom = Math.min(
    dx === 0 ? Infinity : Math.log2(w / (TILE_SIZE * dx)),
    dy === 0 ? Infinity : Math.log2(h / (TILE_SIZE * dy)),
    maxZoom,
  );
  if (!Number.isFinite(zoom)) return null;

  // The free area's centre lies half the padding difference away from the view's centre; the camera's centre
  // moves the other way by that many points at the new zoom, so the bounds' midpoint lands in the free area.
  const worldSize = TILE_SIZE * 2 ** zoom;
  const x = (x1 + x2) / 2 - (padding.left - padding.right) / 2 / worldSize;
  const y = (y1 + y2) / 2 - (padding.top - padding.bottom) / 2 / worldSize;
  return { center: [longitudeOf(x), latitudeOf(y)], zoom };
}
