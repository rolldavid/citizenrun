import { tilesInBox } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { coveredMaskTiles, layersAtZoom } from './prewarm-plan.ts';

describe('the pre-warm plan', () => {
  it('layers per zoom', () => {
    const low = ['offices', 'districts-federal', 'mask'];
    expect(layersAtZoom(3)).toEqual(low);
    expect(layersAtZoom(4)).toEqual(low);
    const middle = ['offices', 'districts-federal', 'districts-county', 'mask'];
    for (const z of [5, 6]) {
      expect(layersAtZoom(z), String(z)).toEqual(middle);
    }
    expect(layersAtZoom(7)).toEqual([
      'offices',
      'districts-federal',
      'districts-state',
      'districts-county',
      'mask',
    ]);
    expect(layersAtZoom(8)).toEqual([
      'offices',
      'districts-federal',
      'districts-state',
      'districts-county',
      'districts-local',
      'mask',
    ]);
    expect(layersAtZoom(2)).toEqual([]);
  });

  it('mask tiles for Guam', () => {
    const tiles = coveredMaskTiles(['guam'], 8);
    // The same tiles; tilesInBox lists them row by row, the plan by column then row.
    const byColumn = tilesInBox([144.2, 12.9, 145.4, 14.0], 8).sort(
      (a, b) => a.x - b.x || a.y - b.y,
    );
    expect(tiles).toEqual(byColumn);
    expect(tiles.length).toBeGreaterThan(0);
  });

  it('mask tiles for Alaska cross the antimeridian', () => {
    const tiles = coveredMaskTiles(['alaska'], 3);
    const columns = new Set(tiles.map((tile) => tile.x));
    // East of 172 degrees east is column 7; west of -128 degrees takes columns 0 and 1.
    expect(columns).toEqual(new Set([0, 1, 7]));
    const keys = tiles.map((tile) => `${String(tile.x)}/${String(tile.y)}`);
    expect(new Set(keys).size).toBe(keys.length);
    const sorted = [...tiles].sort((a, b) => a.x - b.x || a.y - b.y);
    expect(tiles).toEqual(sorted);
    expect(tiles.every((tile) => tile.z === 3)).toBe(true);
  });

  it('two areas share no tile twice', () => {
    // Guam and the Northern Mariana Islands overlap at zoom 3.
    const tiles = coveredMaskTiles(['guam', 'northern_mariana_islands'], 3);
    const keys = tiles.map((tile) => `${String(tile.x)}/${String(tile.y)}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(tiles.length).toBeLessThan(
      coveredMaskTiles(['guam'], 3).length +
        coveredMaskTiles(['northern_mariana_islands'], 3).length,
    );
  });

  it('no covered area, no mask tile', () => {
    expect(coveredMaskTiles([], 5)).toEqual([]);
  });
});
