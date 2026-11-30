import { describe, expect, it } from 'vitest';
import { SMALLEST_PASSING, wilsonInterval } from './wilson.ts';

const MS = Array.from({ length: 26 }, (_, index) => index + 5);

function smallestFor(m: number): number {
  const entry = SMALLEST_PASSING[m - 5];
  if (entry?.of !== m) {
    throw new Error(`no table entry for ${String(m)}`);
  }
  return entry.for;
}

describe('wilsonInterval', () => {
  it('lists m from 5 to 30 in order', () => {
    expect(SMALLEST_PASSING.map((entry) => entry.of)).toEqual(MS);
  });

  it.each(MS)('the table entry for %i is the smallest count whose lower bound passes', (m) => {
    const n = smallestFor(m);
    expect(wilsonInterval(n, m).lower).toBeGreaterThan(0.5);
    expect(wilsonInterval(n - 1, m).lower).toBeLessThanOrEqual(0.5);
  });

  it.each(MS)('the mirror for %i: upper < 0.5 exactly when k <= m - n', (m) => {
    const n = smallestFor(m);
    for (let k = 0; k <= m; k += 1) {
      expect(wilsonInterval(k, m).upper < 0.5).toBe(k <= m - n);
    }
  });

  it('gives the hand-worked bounds to 4 places', () => {
    expect(wilsonInterval(4, 4).lower.toFixed(4)).toBe('0.5101');
    expect(wilsonInterval(8, 10).lower.toFixed(4)).toBe('0.4902');
    expect(wilsonInterval(0, 5).upper.toFixed(4)).toBe('0.4345');
  });

  it.each([
    [0, 0],
    [6, 5],
    [-1, 5],
    [1.5, 5],
    [1, 2.5],
  ])('refuses k %d of m %d', (k, m) => {
    expect(() => wilsonInterval(k, m)).toThrow(RangeError);
  });
});
