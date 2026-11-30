// Web Mercator tile arithmetic of L-tile-offices and the covered-tile rule (D-480), shared by the
// pre-warm, the perf script and the tests. Tiles are numbered as ST_TileEnvelope numbers them.
import type { LngLat, LngLatBounds } from './regions.ts';

/** W of L-tile-offices: the width of the Web Mercator world in metres. */
export const WEB_MERCATOR_WORLD_M = 40075016.68557849;
/** H of L-tile-offices: half the world's width in metres. */
export const WEB_MERCATOR_HALF_M = WEB_MERCATOR_WORLD_M / 2;
/** The latitude in degrees at which the Web Mercator world is square. */
export const MERCATOR_MAX_LAT = 85.0511287798066;
/** Grid cells per tile side (D-205). */
export const TILE_CLUSTER_CELLS = 8;
/** The highest zoom a tile route accepts (PB-49). */
export const MAX_TILE_ZOOM = 22;

export type TileXY = { z: number; x: number; y: number };

const CLUSTER_PLACE_ZOOM = 13;

function clampLat(lat: number): number {
  return Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat));
}

function clampIndex(value: number, n: number): number {
  return Math.max(0, Math.min(n - 1, value));
}

/** Degrees to EPSG:3857 metres; the latitude is clamped to MERCATOR_MAX_LAT. */
export function lngLatToMercator(p: LngLat): readonly [x: number, y: number] {
  const [lng, lat] = p;
  const x = (lng / 180) * WEB_MERCATOR_HALF_M;
  const y =
    (Math.log(Math.tan(((90 + clampLat(lat)) * Math.PI) / 360)) * WEB_MERCATOR_HALF_M) / Math.PI;
  return [x, y];
}

/** EPSG:3857 metres to degrees. */
export function mercatorToLngLat(m: readonly [x: number, y: number]): LngLat {
  const [x, y] = m;
  const lng = (x / WEB_MERCATOR_HALF_M) * 180;
  const lat = (360 / Math.PI) * Math.atan(Math.exp((y * Math.PI) / WEB_MERCATOR_HALF_M)) - 90;
  return [lng, lat];
}

/** The tile holding a point in degrees at zoom z (x from the west, y from the north); latitudes clamped to MERCATOR_MAX_LAT. */
export function tileOf(p: LngLat, z: number): TileXY {
  const [lng, lat] = p;
  const n = 2 ** z;
  const phi = (clampLat(lat) * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n);
  return { z, x: clampIndex(x, n), y: clampIndex(y, n) };
}

/** Every tile whose envelope intersects the box, edges included, row by row from the north-west; RangeError for a box that crosses the antimeridian (split it first) or has west above east. */
export function tilesInBox(box: LngLatBounds, z: number): TileXY[] {
  const [west, south, east, north] = box;
  if (west < -180 || west > east) throw new RangeError('The box must not cross the antimeridian.');
  // floor at both ends: an edge exactly on a tile boundary also takes the tile beyond it, as ST_Intersects does.
  const northWest = tileOf([west, north], z);
  const southEast = tileOf([east, south], z);
  const tiles: TileXY[] = [];
  for (let y = northWest.y; y <= southEast.y; y += 1) {
    for (let x = northWest.x; x <= southEast.x; x += 1) {
      tiles.push({ z, x, y });
    }
  }
  return tiles;
}

/** True when z is an integer from 0 to MAX_TILE_ZOOM and x, y are integers from 0 to 2^z - 1. */
export function isValidTile(z: number, x: number, y: number): boolean {
  if (!Number.isInteger(z) || z < 0 || z > MAX_TILE_ZOOM) return false;
  const n = 2 ** z;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < n && y >= 0 && y < n;
}

/** The global grid cell of a point in degrees at zoom z: cx from the west, cy from the north, cells W / 2^(z + 3) metres wide. */
export function cellOf(p: LngLat, z: number): { cx: number; cy: number } {
  const [x, y] = lngLatToMercator(p);
  const cell = WEB_MERCATOR_WORLD_M / (TILE_CLUSTER_CELLS * 2 ** z);
  return {
    cx: Math.floor((x + WEB_MERCATOR_HALF_M) / cell),
    cy: Math.floor((WEB_MERCATOR_HALF_M - y) / cell),
  };
}

/** The feature id of a grid cell, 2^50 + z * 2^40 + cy * 2^20 + cx, above every district tile id and exact below 2^53 (PB-21). */
export function clusterFeatureId(z: number, cx: number, cy: number): number {
  return 2 ** 50 + z * 2 ** 40 + cy * 2 ** 20 + cx;
}

/** The zoom a press on a cell moves the camera to: 13 when the cell holds one place, else min(13, z + 2) (PB-21). */
export function clusterExpandZoom(z: number, places: number): number {
  return places === 1 ? CLUSTER_PLACE_ZOOM : Math.min(CLUSTER_PLACE_ZOOM, z + 2);
}
