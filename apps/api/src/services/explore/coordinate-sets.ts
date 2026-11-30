import { BBOX_MAX_HEIGHT_DEG, BBOX_MAX_WIDTH_DEG } from '@citizenrun/shared';
import type { BboxFilter } from '@citizenrun/shared';

// The boxes of L-office-list's `near` and `bbox` sets, in degrees. Every function is pure; a
// coordinate is never logged, stored or put in an error.

export const KM_PER_DEGREE_LAT = 110.57; // L-office-list
export const KM_PER_DEGREE_LNG_EQUATOR = 111.32; // L-office-list
export const MIN_COS_LAT = 1e-6; // L-office-list: keeps the longitude span finite at the poles
const FULL_TURN_DEG = 360;
const HALF_TURN_DEG = 180;
const MAX_LAT_DEG = 90;

export type LngRange = { west: number; east: number };
export type CoordinateBox = { south: number; north: number; lngRanges: readonly LngRange[] };

/** east - west, or east - west + 360 when west > east (PB-09). */
export function bboxWidthDeg(b: BboxFilter): number {
  return b.west > b.east ? b.east - b.west + FULL_TURN_DEG : b.east - b.west;
}

export function bboxHeightDeg(b: BboxFilter): number {
  return b.north - b.south;
}

/** True when the box is wider than 12 or taller than 8 degrees (PB-31). */
export function bboxTooLarge(b: BboxFilter): boolean {
  return bboxWidthDeg(b) > BBOX_MAX_WIDTH_DEG || bboxHeightDeg(b) > BBOX_MAX_HEIGHT_DEG;
}

/** One longitude range, or two when the box crosses the antimeridian (PB-09). */
export function bboxBox(b: BboxFilter): CoordinateBox {
  const lngRanges: LngRange[] =
    b.west > b.east
      ? [
          { west: b.west, east: HALF_TURN_DEG },
          { west: -HALF_TURN_DEG, east: b.east },
        ]
      : [{ west: b.west, east: b.east }];
  return { south: b.south, north: b.north, lngRanges };
}

/** The degrees to expand a `near` point by: the larger of the latitude and longitude spans of L-office-list, at most 180. */
export function nearDegrees(near: { lat: number; radiusKm: number }): number {
  const cosLat = Math.max(Math.cos((near.lat * Math.PI) / HALF_TURN_DEG), MIN_COS_LAT);
  const latSpan = near.radiusKm / KM_PER_DEGREE_LAT;
  const lngSpan = near.radiusKm / (KM_PER_DEGREE_LNG_EQUATOR * cosLat);
  return Math.min(HALF_TURN_DEG, Math.max(latSpan, lngSpan));
}

/** The search box around a `near` point, split at ±180 degrees. */
export function nearBox(near: { lat: number; lng: number; radiusKm: number }): CoordinateBox {
  const deg = nearDegrees(near);
  const south = Math.max(-MAX_LAT_DEG, near.lat - deg);
  const north = Math.min(MAX_LAT_DEG, near.lat + deg);
  if (deg >= HALF_TURN_DEG) {
    return { south, north, lngRanges: [{ west: -HALF_TURN_DEG, east: HALF_TURN_DEG }] };
  }
  const west = near.lng - deg;
  const east = near.lng + deg;
  let lngRanges: LngRange[];
  if (east > HALF_TURN_DEG) {
    lngRanges = [
      { west, east: HALF_TURN_DEG },
      { west: -HALF_TURN_DEG, east: east - FULL_TURN_DEG },
    ];
  } else if (west < -HALF_TURN_DEG) {
    lngRanges = [
      { west: west + FULL_TURN_DEG, east: HALF_TURN_DEG },
      { west: -HALF_TURN_DEG, east },
    ];
  } else {
    lngRanges = [{ west, east }];
  }
  return { south, north, lngRanges };
}
