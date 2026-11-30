import { describe, expect, it } from 'vitest';
import {
  TILE_LRU_MAX_BYTES,
  TILE_LRU_MAX_ENTRIES,
  createSingleFlight,
  createTileLru,
} from './tile-cache.ts';

function bytes(length: number): Uint8Array {
  return new Uint8Array(length).fill(1);
}

describe('the tile LRU', () => {
  it('evicts the least recent by count', () => {
    const lru = createTileLru({ maxEntries: 3, maxBytes: 1_000 });
    lru.set('a', bytes(1));
    lru.set('b', bytes(1));
    lru.set('c', bytes(1));
    expect(lru.get('a')).toBeDefined();
    lru.set('d', bytes(1));
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('a')).toBeDefined();
    expect(lru.get('c')).toBeDefined();
    expect(lru.get('d')).toBeDefined();
    expect(lru.size()).toEqual({ entries: 3, bytes: 3 });
  });

  it('evicts by bytes', () => {
    const lru = createTileLru({ maxEntries: 100, maxBytes: 10 });
    lru.set('first', bytes(6));
    lru.set('second', bytes(6));
    expect(lru.get('first')).toBeUndefined();
    expect(lru.get('second')).toHaveLength(6);
    expect(lru.size()).toEqual({ entries: 1, bytes: 6 });
  });

  it('an empty tile is an entry of 0 bytes', () => {
    const lru = createTileLru({ maxEntries: 10, maxBytes: 10 });
    lru.set('empty', new Uint8Array(0));
    expect(lru.get('empty')).toHaveLength(0);
    expect(lru.size()).toEqual({ entries: 1, bytes: 0 });
  });

  it('an entry over the byte limit is not stored', () => {
    const lru = createTileLru({ maxEntries: 10, maxBytes: 10 });
    lru.set('kept', bytes(4));
    lru.set('large', bytes(11));
    expect(lru.get('large')).toBeUndefined();
    expect(lru.get('kept')).toHaveLength(4);
    expect(lru.size()).toEqual({ entries: 1, bytes: 4 });
  });

  it('replacing a key counts its bytes once', () => {
    const lru = createTileLru({ maxEntries: 10, maxBytes: 10 });
    lru.set('k', bytes(4));
    lru.set('k', bytes(5));
    expect(lru.size()).toEqual({ entries: 1, bytes: 5 });
    lru.clear();
    expect(lru.size()).toEqual({ entries: 0, bytes: 0 });
  });

  it('the default limits are 4,000 entries and 64 MB', () => {
    expect(TILE_LRU_MAX_ENTRIES).toBe(4_000);
    expect(TILE_LRU_MAX_BYTES).toBe(64_000_000);
    const lru = createTileLru();
    for (let n = 0; n <= TILE_LRU_MAX_ENTRIES; n += 1) {
      lru.set(`k${String(n)}`, bytes(1));
    }
    expect(lru.size().entries).toBe(TILE_LRU_MAX_ENTRIES);
    expect(lru.get('k0')).toBeUndefined();
  });
});

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: Error): void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe('the single flight', () => {
  it('single flight shares one call', async () => {
    const flight = createSingleFlight();
    const gate = deferred<string>();
    let calls = 0;
    const fn = (): Promise<string> => {
      calls += 1;
      return gate.promise;
    };
    const first = flight.run('k', fn);
    const second = flight.run('k', fn);
    gate.resolve('value');
    expect(await first).toBe('value');
    expect(await second).toBe('value');
    expect(calls).toBe(1);
    expect(await flight.run('k', () => Promise.resolve('later'))).toBe('later');
    // Another key runs at once beside it.
    expect(await flight.run('other', () => Promise.resolve('other'))).toBe('other');
  });

  it('a rejection is shared and frees the key', async () => {
    const flight = createSingleFlight();
    const gate = deferred<string>();
    let calls = 0;
    const fn = (): Promise<string> => {
      calls += 1;
      return gate.promise;
    };
    const first = flight.run('k', fn);
    const second = flight.run('k', fn);
    gate.reject(new Error('fixture failure'));
    await expect(first).rejects.toThrow('fixture failure');
    await expect(second).rejects.toThrow('fixture failure');
    expect(calls).toBe(1);
    expect(await flight.run('k', () => Promise.resolve('again'))).toBe('again');
  });
});
