// L-tile-serve step 4 (PB-27): the per-replica tile LRU and the one-build-per-key flight.

export const TILE_LRU_MAX_ENTRIES = 4_000; // PB-27
export const TILE_LRU_MAX_BYTES = 64_000_000; // PB-27: 64 MB per replica

export type TileLru = {
  /** A hit moves the entry to the most recent end. */
  get(key: string): Uint8Array | undefined;
  /** Evicts the least recent entries until both limits hold. */
  set(key: string, bytes: Uint8Array): void;
  clear(): void;
  size(): { entries: number; bytes: number };
};

/** An LRU over a Map in insertion order; an entry longer than maxBytes is not stored. */
export function createTileLru(
  limits: { maxEntries: number; maxBytes: number } = {
    maxEntries: TILE_LRU_MAX_ENTRIES,
    maxBytes: TILE_LRU_MAX_BYTES,
  },
): TileLru {
  const entries = new Map<string, Uint8Array>();
  let bytes = 0;

  const remove = (key: string): void => {
    const stored = entries.get(key);
    if (stored !== undefined) {
      bytes -= stored.byteLength;
      entries.delete(key);
    }
  };

  return {
    get(key) {
      const stored = entries.get(key);
      if (stored !== undefined) {
        entries.delete(key);
        entries.set(key, stored);
      }
      return stored;
    },
    set(key, value) {
      remove(key);
      if (value.byteLength > limits.maxBytes || limits.maxEntries < 1) {
        return;
      }
      entries.set(key, value);
      bytes += value.byteLength;
      for (const oldest of entries.keys()) {
        if (entries.size <= limits.maxEntries && bytes <= limits.maxBytes) {
          break;
        }
        remove(oldest);
      }
    },
    clear() {
      entries.clear();
      bytes = 0;
    },
    size() {
      return { entries: entries.size, bytes };
    },
  };
}

export type SingleFlight = { run<T>(key: string, fn: () => Promise<T>): Promise<T> };

/** One call of fn per key at a time; concurrent callers of a key get the same promise; the key is freed when it settles. */
export function createSingleFlight(): SingleFlight {
  const flights = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const inFlight = flights.get(key);
      if (inFlight !== undefined) {
        return inFlight as Promise<T>; // stored under this key by a call with the same T
      }
      const started = (async () => fn())();
      const flight = started.finally(() => {
        flights.delete(key);
      });
      flights.set(key, flight);
      return flight;
    },
  };
}
