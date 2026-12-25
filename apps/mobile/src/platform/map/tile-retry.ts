// Asking again for a tile that failed for a moment (PM-map, web only): GL JS keeps an errored tile
// empty until the map moves. The phone library asks again by itself.

/** The pause before each new try of one tile, in milliseconds. */
export const TILE_RETRY_PAUSES = [2_000, 6_000, 18_000] as const;
/** Up to this share is added to a pause, so tiles that failed together do not come back together. */
export const TILE_RETRY_SPREAD = 0.5;

/** No answer at all (0), too many requests, and a server that cannot answer now. */
const TEMPORARY: ReadonlySet<unknown> = new Set([0, 429, 502, 503, 504]);

export type TileId = { z: number; x: number; y: number };

export type TileRetries = {
  /** Reads an `error` event of the library; true when the tile will be asked for again. */
  failed: (event: unknown) => boolean;
  /** Drops every pause and count: the style or the map is gone. */
  clear: () => void;
};

/** The tile and the source of an error event that is a temporary failure of a tile, else null. */
function temporaryFailure(event: unknown): { sourceId: string; tile: TileId } | null {
  const { error, sourceId, tile } = event as {
    error?: { status?: unknown };
    sourceId?: unknown;
    tile?: { tileID?: { canonical?: TileId } };
  };
  const id = tile?.tileID?.canonical;
  if (typeof sourceId !== 'string' || id === undefined || !TEMPORARY.has(error?.status)) {
    return null;
  }
  return { sourceId, tile: { z: id.z, x: id.x, y: id.y } };
}

/** `refresh` asks for one tile of a source again; a tile out of view is the library's to leave alone. */
export function createTileRetries(
  refresh: (sourceId: string, tile: TileId) => void,
  random: () => number = Math.random,
): TileRetries {
  const tries = new Map<string, number>();
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();

  return {
    failed(event) {
      const failure = temporaryFailure(event);
      if (failure === null) return false;
      const { sourceId, tile } = failure;
      const key = [sourceId, tile.z, tile.x, tile.y].join('/');
      if (waiting.has(key)) return true;
      const done = tries.get(key) ?? 0;
      const pause = TILE_RETRY_PAUSES[done];
      if (pause === undefined) {
        // The last try failed. A later request is the library's own, after a move, and starts anew.
        tries.delete(key);
        return false;
      }
      tries.set(key, done + 1);
      waiting.set(
        key,
        setTimeout(
          () => {
            waiting.delete(key);
            refresh(sourceId, tile);
          },
          Math.round(pause * (1 + TILE_RETRY_SPREAD * random())),
        ),
      );
      return true;
    },
    clear() {
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
      tries.clear();
    },
  };
}
