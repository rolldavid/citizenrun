// What of the caller's own map is not drawn now (PM-map, web only): the tiles that failed and have not
// come since, a source that failed as a whole, and errors that name neither. The library says when a
// tile fails and when one comes, never which are still missing.

import type { MapLayerSpec } from './types';

export type TileId = { z: number; x: number; y: number };

/** The view as the parts are counted in it. */
export type PartsView = {
  zoom: number;
  layers: readonly MapLayerSpec[];
  /** The tiles of a source this view is drawn from, and the closest zoom the source has tiles for. */
  wanted: (sourceId: string) => { tiles: readonly TileId[]; maxzoom: number };
};

export type MissingParts = {
  /** Reads an `error` event of the library. */
  failed: (event: unknown) => void;
  /** Something could not be put on the map: it stays missing until the style loads again. */
  broke: () => void;
  /** Reads a `sourcedata` event of the library; true when a tile that was missing has come. */
  came: (event: unknown) => boolean;
  /**
   * How many parts are missing in the view. A source that none of the caller's shown layers draws, as
   * the base map's, takes nothing of the caller's away and does not count.
   */
  count: (view: PartsView) => number;
  /**
   * The tiles of these views that failed, of every source but the caller's own (`own`): where the base
   * map has no ground. A source that failed as a whole has none anywhere.
   */
  bare: <T extends TileId>(
    own: ReadonlySet<string>,
    wanted: (sourceId: string) => { tiles: readonly T[]; maxzoom: number },
  ) => readonly T[];
  clear: () => void;
};

/** `sourceId` null: the failure named no source, so what it took away is not known. */
type Part = { sourceId: string | null; tile: TileId | null };

/** The source and the tile an event of the library is about; each null when it names none. */
export function partOf(event: unknown): Part {
  const { sourceId, tile } = event as {
    sourceId?: unknown;
    tile?: { tileID?: { canonical?: TileId } };
  };
  const id = tile?.tileID?.canonical;
  return {
    sourceId: typeof sourceId === 'string' ? sourceId : null,
    tile: id === undefined ? null : { z: id.z, x: id.x, y: id.y },
  };
}

/** One name for a tile of a source, or for the source where the event names no tile. */
export function keyOf({ sourceId, tile }: Part): string {
  return tile === null ? String(sourceId) : [String(sourceId), tile.z, tile.x, tile.y].join('/');
}

function isShown(layer: MapLayerSpec, zoom: number): boolean {
  return (
    layer.layout.visibility !== 'none' &&
    (layer.minzoom === null || zoom >= layer.minzoom) &&
    (layer.maxzoom === null || zoom < layer.maxzoom)
  );
}

/** Whether a wanted tile is this one, or holds it: past a source's last zoom the library cuts its tiles up. */
function holds(wanted: TileId, tile: TileId, maxzoom: number): boolean {
  if (tile.z !== wanted.z && tile.z <= maxzoom) return false;
  const deeper = 2 ** (tile.z - wanted.z);
  return Math.floor(tile.x / deeper) === wanted.x && Math.floor(tile.y / deeper) === wanted.y;
}

export function createMissingParts(): MissingParts {
  const parts = new Map<string, Part>();
  let broken = 0;

  return {
    failed(event) {
      const part = partOf(event);
      parts.set(keyOf(part), part);
    },
    broke() {
      broken += 1;
    },
    came(event) {
      const part = partOf(event);
      return part.tile !== null && parts.delete(keyOf(part));
    },
    count({ zoom, layers, wanted }) {
      const shown = new Set(
        layers.filter((layer) => isShown(layer, zoom)).map((layer) => layer.source),
      );
      let missing = broken;
      for (const { sourceId, tile } of parts.values()) {
        if (sourceId === null) missing += 1;
        else if (!shown.has(sourceId)) continue;
        else if (tile === null) missing += 1;
        else {
          const { tiles, maxzoom } = wanted(sourceId);
          if (tiles.some((each) => holds(each, tile, maxzoom))) missing += 1;
        }
      }
      return missing;
    },
    bare(own, wanted) {
      return [...parts.values()].flatMap(({ sourceId, tile }) => {
        if (sourceId === null || own.has(sourceId)) return [];
        const { tiles, maxzoom } = wanted(sourceId);
        return tile === null ? tiles : tiles.filter((each) => holds(each, tile, maxzoom));
      });
    },
    clear() {
      parts.clear();
      broken = 0;
    },
  };
}
