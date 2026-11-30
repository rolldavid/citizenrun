import { TILE_LAYERS, layerShowsZoom } from '@citizenrun/db';
import type { TileLayer } from '@citizenrun/db';
import { REGIONS, splitAtAntimeridian, tilesInBox } from '@citizenrun/shared';
import type { MapArea, TileXY } from '@citizenrun/shared';

// The plan of one J-tiles.prewarm run: which layers a zoom shows and which mask tiles it covers.

/** The layers zoom z shows, in TILE_LAYERS order (L-tile-serve step 3). */
export function layersAtZoom(z: number): TileLayer[] {
  return TILE_LAYERS.filter((layer) => layerShowsZoom(layer, z));
}

/** The mask's covered tiles at zoom z: tilesInBox over splitAtAntimeridian(REGIONS[area].max) for each covered area, distinct, ordered by x then y (D-548). */
export function coveredMaskTiles(areas: readonly MapArea[], z: number): TileXY[] {
  const byKey = new Map<string, TileXY>();
  for (const area of areas) {
    for (const box of splitAtAntimeridian(REGIONS[area].max)) {
      for (const tile of tilesInBox(box, z)) {
        byKey.set(`${String(tile.x)}/${String(tile.y)}`, tile);
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.x - b.x || a.y - b.y);
}
