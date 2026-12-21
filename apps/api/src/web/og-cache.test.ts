import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLru,
  createRenderSlots,
  createSingleFlight,
  OG_LRU_ENTRIES,
  OG_LRU_MAX_ENTRY_BYTES,
  OG_RENDERS_PER_REPLICA,
  OG_SLOT_WAIT_MS,
  RenderSlotTimeoutError,
} from './og-cache.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function bytes(value: number, length = 4): Uint8Array {
  return new Uint8Array(length).fill(value % 256);
}

/** Settles every promise callback that is already queued. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('the LRU', () => {
  it('the LRU keeps the 64 newest', () => {
    expect(OG_LRU_ENTRIES).toBe(64);
    const lru = createLru(OG_LRU_ENTRIES, OG_LRU_MAX_ENTRY_BYTES);
    for (let index = 0; index <= OG_LRU_ENTRIES; index += 1) {
      lru.set(`key-${String(index)}`, bytes(index));
    }
    expect(lru.size()).toBe(OG_LRU_ENTRIES);
    expect(lru.get('key-0')).toBeUndefined();
    expect(lru.get('key-1')).toEqual(bytes(1));
    expect(lru.get(`key-${String(OG_LRU_ENTRIES)}`)).toEqual(bytes(OG_LRU_ENTRIES));

    // key-1 was just read, so key-2 is now the oldest and goes first.
    lru.set('key-new', bytes(200));
    expect(lru.get('key-2')).toBeUndefined();
    expect(lru.get('key-1')).toEqual(bytes(1));
    expect(lru.size()).toBe(OG_LRU_ENTRIES);

    // Setting a key that exists replaces it and evicts nothing.
    lru.set('key-1', bytes(7));
    expect(lru.get('key-1')).toEqual(bytes(7));
    expect(lru.size()).toBe(OG_LRU_ENTRIES);
  });

  it('big entries are not kept', () => {
    expect(OG_LRU_MAX_ENTRY_BYTES).toBe(1_000_000);
    const lru = createLru(OG_LRU_ENTRIES, OG_LRU_MAX_ENTRY_BYTES);
    lru.set('big', new Uint8Array(OG_LRU_MAX_ENTRY_BYTES + 1));
    expect(lru.get('big')).toBeUndefined();
    expect(lru.size()).toBe(0);
    lru.set('fits', new Uint8Array(OG_LRU_MAX_ENTRY_BYTES));
    expect(lru.get('fits')?.byteLength).toBe(OG_LRU_MAX_ENTRY_BYTES);
    expect(lru.size()).toBe(1);
  });
});

describe('one flight per key', () => {
  it('one flight per key', async () => {
    const flights = createSingleFlight<Uint8Array>();
    let release: (value: Uint8Array) => void = () => undefined;
    const work = vi.fn(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve;
        }),
    );
    const first = flights.run('key', work);
    const second = flights.run('key', work);
    expect(work).toHaveBeenCalledTimes(1);
    release(bytes(9));
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(a).toEqual(bytes(9));

    // A settled flight is forgotten: the next call starts the work again.
    const again = flights.run('key', work);
    expect(work).toHaveBeenCalledTimes(2);
    release(bytes(10));
    await expect(again).resolves.toEqual(bytes(10));

    // Another key never joins this key's flight.
    const other = vi.fn(() => Promise.resolve(bytes(3)));
    await expect(flights.run('other', other)).resolves.toEqual(bytes(3));
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('a rejected flight is retried by the next call', async () => {
    const flights = createSingleFlight<Uint8Array>();
    const failing = vi.fn(() => Promise.reject(new Error('render failed')));
    const joined = [flights.run('key', failing), flights.run('key', failing)];
    for (const flight of joined) {
      await expect(flight).rejects.toThrow('render failed');
    }
    expect(failing).toHaveBeenCalledTimes(1);
    const working = vi.fn(() => Promise.resolve(bytes(5)));
    await expect(flights.run('key', working)).resolves.toEqual(bytes(5));
    expect(working).toHaveBeenCalledTimes(1);
  });
});

describe('render slots', () => {
  it('two slots, then a queue', async () => {
    expect(OG_RENDERS_PER_REPLICA).toBe(2);
    const slots = createRenderSlots({ max: OG_RENDERS_PER_REPLICA, waitMs: OG_SLOT_WAIT_MS });
    const first = await slots.acquire();
    const second = await slots.acquire();

    const order: string[] = [];
    const third = slots.acquire().then((release) => {
      order.push('third');
      return release;
    });
    const fourth = slots.acquire().then((release) => {
      order.push('fourth');
      return release;
    });
    await settle();
    expect(order).toEqual([]);

    // One release hands its slot to the oldest waiter only.
    first();
    await settle();
    expect(order).toEqual(['third']);

    // A second call of the same release frees nothing more.
    first();
    await settle();
    expect(order).toEqual(['third']);

    second();
    await settle();
    expect(order).toEqual(['third', 'fourth']);

    // With both slots released, two new callers get a slot at once and a third waits.
    (await third)();
    (await fourth)();
    const fresh = [await slots.acquire(), await slots.acquire()];
    let waited = false;
    const waiting = slots.acquire().then((release) => {
      waited = true;
      return release;
    });
    await settle();
    expect(waited).toBe(false);
    fresh[0]?.();
    (await waiting)();
    expect(waited).toBe(true);
  });

  it('ten seconds then 503', async () => {
    expect(OG_SLOT_WAIT_MS).toBe(10_000);
    const slots = createRenderSlots({ max: OG_RENDERS_PER_REPLICA, waitMs: OG_SLOT_WAIT_MS });
    const held = [await slots.acquire(), await slots.acquire()];
    const late = slots.acquire();
    const outcome = late.then(
      () => 'granted',
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(OG_SLOT_WAIT_MS - 1);
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await settle();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBeInstanceOf(RenderSlotTimeoutError);

    // The refused caller left the queue: a release frees a slot for the next caller at once.
    held[0]?.();
    const next = await slots.acquire();
    expect(typeof next).toBe('function');
  });
});
