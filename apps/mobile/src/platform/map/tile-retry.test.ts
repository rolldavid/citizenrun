import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTileRetries, TILE_RETRY_PAUSES } from './tile-retry';

const TILE = { z: 7, x: 35, y: 50 };

/** The library's error event for one tile. */
function failure(status: unknown, tile = TILE, sourceId = 'cr-offices'): unknown {
  return { error: { status }, sourceId, tile: { tileID: { canonical: tile } } };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tile retries', () => {
  it('asks again after a pause that grows, and gives up after the last', () => {
    const refresh = vi.fn();
    const retries = createTileRetries(refresh, () => 0);
    TILE_RETRY_PAUSES.forEach((pause, index) => {
      expect(retries.failed(failure(503))).toBe(true);
      vi.advanceTimersByTime(pause - 1);
      expect(refresh).toHaveBeenCalledTimes(index);
      vi.advanceTimersByTime(1);
      expect(refresh).toHaveBeenCalledTimes(index + 1);
    });
    expect(refresh).toHaveBeenLastCalledWith('cr-offices', TILE);
    expect([...TILE_RETRY_PAUSES]).toEqual([...TILE_RETRY_PAUSES].sort((a, b) => a - b));
    expect(retries.failed(failure(503))).toBe(false);
    vi.runAllTimers();
    expect(refresh).toHaveBeenCalledTimes(TILE_RETRY_PAUSES.length);
    // The map moved and the library asked anew.
    expect(retries.failed(failure(503))).toBe(true);
  });

  it('one pause per tile, and tiles that failed together do not come back together', () => {
    const refresh = vi.fn();
    const shares = [0, 1];
    const retries = createTileRetries(refresh, () => shares.shift() ?? 0);
    const other = { ...TILE, x: 36 };
    retries.failed(failure(503));
    retries.failed(failure(503));
    retries.failed(failure(503, other));
    vi.advanceTimersByTime(2_000);
    expect(refresh.mock.calls).toEqual([['cr-offices', TILE]]);
    vi.advanceTimersByTime(1_000);
    expect(refresh.mock.calls).toEqual([
      ['cr-offices', TILE],
      ['cr-offices', other],
    ]);
  });

  it('only a temporary failure of a tile is asked for again', () => {
    const refresh = vi.fn();
    const retries = createTileRetries(refresh, () => 0);
    for (const status of [0, 429, 502, 503, 504]) {
      expect(retries.failed(failure(status, { ...TILE, x: status })), String(status)).toBe(true);
    }
    for (const status of [400, 401, 404, 410, 500, undefined]) {
      expect(retries.failed(failure(status)), String(status)).toBe(false);
    }
    expect(retries.failed({ error: { status: 503, url: 'https://api.example.test/style' } })).toBe(
      false,
    );
    expect(retries.failed({})).toBe(false);
  });

  it('nothing is asked for once cleared', () => {
    const refresh = vi.fn();
    const retries = createTileRetries(refresh, () => 0);
    retries.failed(failure(503));
    retries.clear();
    vi.runAllTimers();
    expect(refresh).not.toHaveBeenCalled();
  });
});
