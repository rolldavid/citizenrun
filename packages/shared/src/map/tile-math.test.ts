import { describe, expect, it } from 'vitest';
import { REGIONS } from './regions.ts';
import {
  MAX_TILE_ZOOM,
  MERCATOR_MAX_LAT,
  TILE_CLUSTER_CELLS,
  WEB_MERCATOR_HALF_M,
  WEB_MERCATOR_WORLD_M,
  isValidTile,
  lngLatToMercator,
  mercatorToLngLat,
  tileOf,
  tilesInBox,
} from './tile-math.ts';

describe('tile math', () => {
  it("constants are the grid's", () => {
    expect(WEB_MERCATOR_WORLD_M).toBe(40075016.68557849);
    expect(WEB_MERCATOR_HALF_M).toBe(20037508.342789244);
    expect(MERCATOR_MAX_LAT).toBe(85.0511287798066);
    expect(TILE_CLUSTER_CELLS).toBe(8);
    expect(MAX_TILE_ZOOM).toBe(22);
  });

  it('tile of a point', () => {
    expect(tileOf([-78.6391, 35.7804], 8)).toEqual({ z: 8, x: 72, y: 100 });
    expect(tileOf([-78.6391, 35.7804], 0)).toEqual({ z: 0, x: 0, y: 0 });
  });

  it("tile of a point at the world's edges stays inside the grid", () => {
    expect(tileOf([180, 90], 2)).toEqual({ z: 2, x: 3, y: 0 });
    expect(tileOf([-180, -90], 2)).toEqual({ z: 2, x: 0, y: 3 });
  });

  it('tiles in a box', () => {
    expect(tilesInBox([-1, -1, 1, 1], 1)).toEqual([
      { z: 1, x: 0, y: 0 },
      { z: 1, x: 1, y: 0 },
      { z: 1, x: 0, y: 1 },
      { z: 1, x: 1, y: 1 },
    ]);
  });

  it('a box edge on a tile boundary takes both tiles, because touching counts', () => {
    expect(tilesInBox([-10, 10, 0, 20], 1)).toEqual([
      { z: 1, x: 0, y: 0 },
      { z: 1, x: 1, y: 0 },
    ]);
  });

  it('a box that crosses the antimeridian or is inverted throws', () => {
    expect(() => tilesInBox(REGIONS.alaska.max, 3)).toThrow(RangeError);
    expect(() => tilesInBox([10, 0, 5, 1], 3)).toThrow(RangeError);
  });

  it('mercator round trip', () => {
    const [x, y] = lngLatToMercator([-77.0, 38.9]);
    const [lng, lat] = mercatorToLngLat([x, y]);
    expect(lng).toBeCloseTo(-77.0, 9);
    expect(lat).toBeCloseTo(38.9, 9);
    expect(lngLatToMercator([180, 0])[0]).toBe(WEB_MERCATOR_HALF_M);
    expect(lngLatToMercator([0, 0])[1]).toBeCloseTo(0, 6);
  });

  it('latitudes beyond the square world are clamped', () => {
    expect(lngLatToMercator([0, 89])[1]).toBeCloseTo(WEB_MERCATOR_HALF_M, 3);
  });

  it('valid tiles', () => {
    expect(isValidTile(22, 0, 0)).toBe(true);
    expect(isValidTile(23, 0, 0)).toBe(false);
    expect(isValidTile(3, 8, 0)).toBe(false);
    expect(isValidTile(3, 7, 7)).toBe(true);
    expect(isValidTile(1.5, 0, 0)).toBe(false);
    expect(isValidTile(-1, 0, 0)).toBe(false);
    expect(isValidTile(3, -1, 0)).toBe(false);
    expect(isValidTile(3, 0, 0.5)).toBe(false);
  });
});
