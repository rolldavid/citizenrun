import { describe, expect, it } from 'vitest';

import { createMissingParts } from './missing-parts';
import type { PartsView, TileId } from './missing-parts';
import type { MapLayerSpec } from './types';

const TILE: TileId = { z: 9, x: 143, y: 200 };

function layer(source: string, change: Partial<MapLayerSpec> = {}): MapLayerSpec {
  return {
    id: `${source}-fill`,
    type: 'fill',
    source,
    sourceLayer: 'districts',
    before: 'anchor-fill',
    minzoom: null,
    maxzoom: null,
    filter: null,
    layout: {},
    paint: {},
    webOnly: false,
    ...change,
  };
}

/** An event of the library about one tile, or about a whole source. */
function about(sourceId: string, tile: TileId | null = TILE): unknown {
  return tile === null ? { sourceId } : { sourceId, tile: { tileID: { canonical: tile } } };
}

function view(change: Partial<PartsView> = {}, tiles: readonly TileId[] = [TILE]): PartsView {
  return {
    zoom: 9.4,
    layers: [layer('cr-special')],
    wanted: () => ({ tiles, maxzoom: 12 }),
    ...change,
  };
}

describe('missing parts', () => {
  it('counts a tile once however often it fails, until it comes', () => {
    const parts = createMissingParts();
    expect(parts.count(view())).toBe(0);
    parts.failed(about('cr-special'));
    parts.failed(about('cr-special'));
    expect(parts.count(view())).toBe(1);
    // Another tile, and the same tile of another source, are not it.
    expect(parts.came(about('cr-special', { ...TILE, x: 144 }))).toBe(false);
    expect(parts.came(about('cr-county'))).toBe(false);
    expect(parts.came(about('cr-special', null))).toBe(false);
    expect(parts.count(view())).toBe(1);
    expect(parts.came(about('cr-special'))).toBe(true);
    expect(parts.came(about('cr-special'))).toBe(false);
    expect(parts.count(view())).toBe(0);
  });

  it('counts only tiles the view is drawn from, and remembers the others', () => {
    const parts = createMissingParts();
    parts.failed(about('cr-special'));
    expect(parts.count(view({}, [{ ...TILE, x: 20 }]))).toBe(0);
    // Further out and closer in the view is drawn from other tiles.
    expect(parts.count(view({}, [{ z: 8, x: 71, y: 100 }]))).toBe(0);
    expect(parts.count(view({}, [{ z: 10, x: 286, y: 400 }]))).toBe(0);
    expect(parts.count(view())).toBe(1);
  });

  it("counts a piece of a source's last tile where that tile is in the view", () => {
    const parts = createMissingParts();
    parts.failed(about('cr-special', { z: 12, x: 143 * 8 + 3, y: 200 * 8 + 7 }));
    const wanted = (tile: TileId): PartsView =>
      view({ wanted: () => ({ tiles: [tile], maxzoom: 9 }) });
    expect(parts.count(wanted(TILE))).toBe(1);
    expect(parts.count(wanted({ ...TILE, y: 201 }))).toBe(0);
  });

  it('counts nothing of a source no shown layer draws', () => {
    const parts = createMissingParts();
    parts.failed(about('openmaptiles'));
    parts.failed(about('openmaptiles', null));
    expect(parts.count(view())).toBe(0);
    parts.failed(about('cr-special'));
    const at = (change: Partial<MapLayerSpec>): number =>
      parts.count(view({ layers: [layer('cr-special', change)] }));
    expect(at({ layout: { visibility: 'none' } })).toBe(0);
    expect(at({ minzoom: 10 })).toBe(0);
    expect(at({ maxzoom: 9 })).toBe(0);
    expect(at({ minzoom: 9, maxzoom: 10, layout: { visibility: 'visible' } })).toBe(1);
  });

  it('says which tiles the base map lacks in the view, and none of the caller’s own', () => {
    const parts = createMissingParts();
    const own = new Set(['cr-special']);
    const beside = { ...TILE, x: 144 };
    const wanted = (): { tiles: TileId[]; maxzoom: number } => ({
      tiles: [TILE, beside],
      maxzoom: 12,
    });
    parts.failed(about('cr-special'));
    parts.failed({ error: new Error('fixture') });
    expect(parts.bare(own, wanted)).toEqual([]);
    parts.failed(about('openmaptiles', beside));
    parts.failed(about('openmaptiles', { ...TILE, x: 20 }));
    expect(parts.bare(own, wanted)).toEqual([beside]);
    parts.came(about('openmaptiles', beside));
    expect(parts.bare(own, wanted)).toEqual([]);
    // With the source itself gone, no tile of it is there.
    parts.failed(about('openmaptiles', null));
    expect(parts.bare(own, wanted)).toEqual([TILE, beside]);
  });

  it('counts what no tile can bring back until all is cleared', () => {
    const parts = createMissingParts();
    parts.failed(about('cr-special', null));
    expect(parts.count(view({}, []))).toBe(1);
    // An error that names no source may have taken anything away.
    parts.failed({ error: new Error('fixture') });
    parts.broke();
    parts.broke();
    expect(parts.count(view({}, []))).toBe(4);
    parts.clear();
    expect(parts.count(view())).toBe(0);
  });
});
