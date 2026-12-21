// The per-replica pieces of the image route (L-og-input, E-WEB-14): the in-process LRU in front of
// the bucket, one render per key in flight, and at most two renders at once.

/** Entries the in-process cache keeps (E-WEB-14). */
export const OG_LRU_ENTRIES = 64; // E-WEB-14
/** An entry larger than this many bytes is not kept (E-WEB-14). */
export const OG_LRU_MAX_ENTRY_BYTES = 1_000_000; // E-WEB-14
/** Renders at once on one replica (D-274). */
export const OG_RENDERS_PER_REPLICA = 2; // D-274
/** How long a request waits for a render slot before it is answered 503 (E-WEB-14). */
export const OG_SLOT_WAIT_MS = 10_000; // E-WEB-14

export type Lru = {
  get(key: string): Uint8Array | undefined;
  set(key: string, bytes: Uint8Array): void;
  size(): number;
};

/**
 * A least-recently-used map of at most `maxEntries` byte arrays: a hit becomes the newest entry, a
 * value over `maxEntryBytes` is not kept, and a set past the limit evicts the oldest entry.
 */
export function createLru(maxEntries: number, maxEntryBytes: number): Lru {
  // A Map iterates in insertion order, so its first key is the least recently used.
  const entries = new Map<string, Uint8Array>();
  return {
    get(key) {
      const bytes = entries.get(key);
      if (bytes !== undefined) {
        entries.delete(key);
        entries.set(key, bytes);
      }
      return bytes;
    },
    set(key, bytes) {
      if (bytes.byteLength > maxEntryBytes) {
        return;
      }
      entries.delete(key);
      entries.set(key, bytes);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done === true) {
          break;
        }
        entries.delete(oldest.value);
      }
    },
    size() {
      return entries.size;
    },
  };
}

/**
 * One piece of work per key at a time: a call while the key's work is pending gets the same
 * promise. The promise is forgotten once it settles, so a failed render is tried again by the next
 * request.
 */
export function createSingleFlight<T>(): { run(key: string, work: () => Promise<T>): Promise<T> } {
  const pending = new Map<string, Promise<T>>();
  return {
    run(key, work) {
      const existing = pending.get(key);
      if (existing !== undefined) {
        return existing;
      }
      const flight = (async () => {
        try {
          return await work();
        } finally {
          pending.delete(key);
        }
      })();
      pending.set(key, flight);
      return flight;
    },
  };
}

/** No render slot came free within the wait (E-WEB-14: 503). */
export class RenderSlotTimeoutError extends Error {
  override name = 'RenderSlotTimeoutError';
}

type Waiter = { grant: (release: () => void) => void; timer: ReturnType<typeof setTimeout> };

/**
 * At most `max` slots held at once. `acquire` resolves with the slot's release function at once while
 * a slot is free; otherwise the caller waits first in, first out and is refused with
 * RenderSlotTimeoutError after `waitMs`, leaving the queue. A release frees its slot exactly once and
 * hands it to the oldest waiter.
 */
export function createRenderSlots(options: { max: number; waitMs: number }): {
  acquire(): Promise<() => void>;
} {
  let held = 0;
  const queue: Waiter[] = [];

  function releaser(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const next = queue.shift();
      if (next === undefined) {
        held -= 1;
        return;
      }
      // The slot passes straight to the oldest waiter: the count of held slots does not change.
      clearTimeout(next.timer);
      next.grant(releaser());
    };
  }

  return {
    acquire() {
      if (held < options.max) {
        held += 1;
        return Promise.resolve(releaser());
      }
      return new Promise<() => void>((resolve, reject) => {
        const waiter: Waiter = {
          grant: resolve,
          timer: setTimeout(() => {
            const index = queue.indexOf(waiter);
            if (index !== -1) {
              queue.splice(index, 1);
            }
            reject(new RenderSlotTimeoutError('no render slot came free in time'));
          }, options.waitMs),
        };
        queue.push(waiter);
      });
    },
  };
}
