import { describe, expect, it } from 'vitest';
import {
  DISTRICT_LEVELS,
  PREWARM_ZOOMS,
  TILE_LAYERS,
  TILE_LAYER_ZOOMS,
  TILE_PLACE_MIN_ZOOM,
  UNDRAWN_DISTRICT_KEY_PREFIX,
  UNDRAWN_OFFICE_STATE,
  districtBandForZoom,
  districtLayer,
  layerShowsZoom,
  maskBandForZoom,
  neverInTile,
  tileObjectKey,
  tileVersionFromId,
  tileVersionPrefix,
} from './tiles-layers.ts';

describe('the tile layer table', () => {
  it("zoom gates are D-204's, with districts-state from zoom 3", () => {
    expect(TILE_LAYER_ZOOMS).toEqual({
      offices: { minzoom: 3, maxzoom: 14 },
      'districts-federal': { minzoom: 3, maxzoom: 12 },
      'districts-state': { minzoom: 3, maxzoom: 12 },
      'districts-county': { minzoom: 5, maxzoom: 12 },
      'districts-local': { minzoom: 8, maxzoom: 12 },
      mask: { minzoom: 3, maxzoom: 10 },
      'districts-special': { minzoom: 9, maxzoom: 12 },
      precincts: { minzoom: 12, maxzoom: 12 },
      labels: { minzoom: 3, maxzoom: 13 },
    });
    expect(Object.keys(TILE_LAYER_ZOOMS).sort()).toEqual([...TILE_LAYERS].sort());
    expect(layerShowsZoom('districts-local', 7)).toBe(false);
    expect(layerShowsZoom('districts-local', 8)).toBe(true);
    expect(layerShowsZoom('mask', 10)).toBe(true);
    expect(layerShowsZoom('mask', 11)).toBe(false);
    expect(layerShowsZoom('offices', 14)).toBe(true);
    expect(layerShowsZoom('offices', 15)).toBe(false);
    expect(layerShowsZoom('offices', 2)).toBe(false);
    expect(layerShowsZoom('districts-federal', 3)).toBe(true);
    expect(layerShowsZoom('districts-state', 3)).toBe(true);
    expect(layerShowsZoom('districts-county', 5)).toBe(true);
    expect(layerShowsZoom('districts-county', 12)).toBe(true);
    expect(layerShowsZoom('districts-county', 13)).toBe(false);
    expect(layerShowsZoom('offices', 3.5)).toBe(false);
  });

  it('names a layer for each district level', () => {
    expect(DISTRICT_LEVELS.map(districtLayer)).toEqual([
      'districts-federal',
      'districts-state',
      'districts-county',
      'districts-local',
    ]);
  });

  it('places start at zoom 13 and the pre-warm builds zooms 3 to 8', () => {
    expect(TILE_PLACE_MIN_ZOOM).toBe(13);
    expect(PREWARM_ZOOMS).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('bands', () => {
    expect([3, 4, 5, 7, 8, 10, 11, 12, 13].map((z) => districtBandForZoom(z))).toEqual([
      0,
      0,
      1,
      1,
      2,
      2,
      3,
      3,
      null,
    ]);
    expect(districtBandForZoom(2)).toBeNull();
    // The states have no band 0; their outline at zooms 3 and 4 is made from band 1.
    expect([3, 4, 7, 8].map((z) => districtBandForZoom(z, 'state'))).toEqual([1, 1, 1, 2]);
    expect([3, 4, 5, 7, 8, 10, 11].map(maskBandForZoom)).toEqual([0, 0, 1, 1, 2, 2, null]);
    expect(maskBandForZoom(2)).toBeNull();
  });

  it('bucket keys', () => {
    expect(tileObjectKey('0195d2c47a1e', 'districts-local', 9, 120, 190)).toBe(
      'tiles/0195d2c47a1e/districts-local/9/120/190',
    );
    expect(tileVersionPrefix('0195d2c47a1e')).toBe('tiles/0195d2c47a1e/');
    expect(() => tileObjectKey('none', 'offices', 3, 1, 1)).toThrow(RangeError);
    expect(() => tileObjectKey('ABC123', 'offices', 3, 1, 1)).toThrow(RangeError);
    expect(() => tileVersionPrefix('none')).toThrow(RangeError);
    expect(() => tileVersionPrefix('ABC123')).toThrow(RangeError);
    expect(() => tileObjectKey('0195d2c47a1e', 'offices', 3, 8, 0)).toThrow(RangeError);
    expect(() => tileObjectKey('0195d2c47a1e', 'offices', 23, 0, 0)).toThrow(RangeError);
  });

  it('version from id', () => {
    expect(tileVersionFromId('0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60')).toBe('0195d2c47a1e');
    expect(() => tileVersionFromId('not-a-uuid')).toThrow(RangeError);
  });
});

describe('the nation is never drawn', () => {
  it('no feature for nation:US or a US office', () => {
    expect(UNDRAWN_DISTRICT_KEY_PREFIX).toBe('nation:');
    expect(UNDRAWN_OFFICE_STATE).toBe('US');
    expect(neverInTile({ sourceKey: 'nation:US', state: 'US' })).toBe(true);
    expect(neverInTile({ sourceKey: 'fixture:office:1', state: 'US' })).toBe(true);
    expect(neverInTile({ sourceKey: 'tiger:state:37', state: 'NC' })).toBe(false);
    expect(neverInTile({ sourceKey: 'tiger:cd:3701', state: 'NC' })).toBe(false);
    // A key that merely contains the word is drawn.
    expect(neverInTile({ sourceKey: 'ocd:nation-park', state: 'WA' })).toBe(false);
  });
});
