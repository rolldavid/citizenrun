import { describe, expect, it } from 'vitest';
import { seededRandom } from '../testing/random.ts';
import { shouldLogFeatures } from './log-features.ts';

const LOGGED_ID = '01960000-0000-7000-8000-000000000007';
const UNLOGGED_ID = '01960000-0000-7000-8000-000000000001';

/** `count` lower-case hex digits drawn from `rng`. */
function hex(rng: () => number, count: number): string {
  let out = '';
  for (let i = 0; i < count; i += 1) {
    out += Math.floor(rng() * 16).toString(16);
  }
  return out;
}

describe('shouldLogFeatures', () => {
  it('the hash fixtures', () => {
    expect(shouldLogFeatures(LOGGED_ID, true, true)).toBe(true);
    expect(shouldLogFeatures(UNLOGGED_ID, true, true)).toBe(false);
    expect(shouldLogFeatures(LOGGED_ID.toUpperCase(), true, true)).toBe(true);
  });

  it('personalisation off never logs', () => {
    expect(shouldLogFeatures(LOGGED_ID, false, true)).toBe(false);
  });

  it('the flag off never logs', () => {
    expect(shouldLogFeatures(LOGGED_ID, true, false)).toBe(false);
  });

  it('about one in five (seed 20270101)', () => {
    const rng = seededRandom(20270101);
    let logged = 0;
    for (let i = 0; i < 10_000; i += 1) {
      const id = `${hex(rng, 8)}-${hex(rng, 4)}-7${hex(rng, 3)}-8${hex(rng, 3)}-${hex(rng, 12)}`;
      if (shouldLogFeatures(id, true, true)) {
        logged += 1;
      }
    }
    expect(logged).toBeGreaterThanOrEqual(1800);
    expect(logged).toBeLessThanOrEqual(2200);
  });
});
