import { describe, expect, it } from 'vitest';
import { SEARCH_LEVEL_RANK, SEARCH_MAX_OFFICES } from './offices.ts';

describe('search office constants', () => {
  it('orders the levels local, county, special, state, federal', () => {
    const ordered = Object.entries(SEARCH_LEVEL_RANK)
      .sort(([, a], [, b]) => a - b)
      .map(([level]) => level);
    expect(ordered).toEqual(['local', 'county', 'special', 'state', 'federal']);
    expect(SEARCH_LEVEL_RANK).toEqual({ local: 0, county: 1, special: 2, state: 3, federal: 4 });
  });

  it('caps the power branch at 50 offices', () => {
    expect(SEARCH_MAX_OFFICES).toBe(50);
  });
});
