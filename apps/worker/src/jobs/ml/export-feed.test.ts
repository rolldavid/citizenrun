import { FEED_FEATURE_NAMES } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { servedFeatures } from './export-feed.ts';

// The feed file's queries run against Postgres in export.int.test.ts; this file covers the filter
// that keeps every value but the known numeric features out of a line.

describe('the served features of a feed line', () => {
  it('keeps the known names with finite numbers, in FEED_FEATURE_NAMES order', () => {
    const names = [...FEED_FEATURE_NAMES];
    const stored = Object.fromEntries([...names].reverse().map((name, index) => [name, index]));
    const served = servedFeatures(stored);
    expect(Object.keys(served)).toEqual(names);
    for (const name of names) {
      expect(served[name]).toBe(stored[name]);
    }
  });

  it('drops unknown keys, text, null, NaN and infinities', () => {
    const [first, second, third, fourth] = FEED_FEATURE_NAMES;
    const stored: Record<string, unknown> = {
      caption: 'a stray text value',
      user_id: 42,
      [first]: 'not a number',
      [second]: null,
      [third]: Number.NaN,
      [fourth]: Number.POSITIVE_INFINITY,
    };
    expect(servedFeatures(stored)).toEqual({});
  });

  it('anything that is not an object gives no features', () => {
    for (const stored of [null, undefined, 3, 'text', [1, 2]]) {
      expect(servedFeatures(stored)).toEqual({});
    }
  });
});
