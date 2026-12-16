import { describe, expect, it } from 'vitest';
import { seededRandom } from '../testing/random.ts';
import { fnv1a32 } from './fnv1a32.ts';

const TWO_TO_32 = 2 ** 32;

describe('fnv1a32', () => {
  it('matches the published vectors', () => {
    expect(fnv1a32('')).toBe(2166136261);
    expect(fnv1a32('a')).toBe(3826002220);
    expect(fnv1a32('foobar')).toBe(3214735720);
  });

  it('encodes non-ASCII as UTF-8', () => {
    // C3 A9
    expect(fnv1a32('é')).toBe(513665217);
    // F0 9F 98 80
    expect(fnv1a32('😀')).toBe(866293256);
  });

  it('encodes a lone surrogate as U+FFFD', () => {
    // EF BF BD
    expect(fnv1a32('\uD800')).toBe(55024714);
    expect(fnv1a32('\uDC00')).toBe(55024714);
    expect(fnv1a32('�')).toBe(55024714);
  });

  it('returns an unsigned 32-bit integer', () => {
    const rng = seededRandom(20270101);
    for (let n = 0; n < 200; n += 1) {
      const length = Math.floor(rng() * 24);
      const text = Array.from({ length }, () =>
        String.fromCodePoint(Math.floor(rng() * 0x110000)),
      ).join('');
      const h = fnv1a32(text);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(TWO_TO_32);
    }
  });
});
