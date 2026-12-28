import { describe, expect, it } from 'vitest';
import {
  TILE_KEYS_READ,
  TILE_METRIC_KEYS,
  countKey,
  issueKey,
  tileKeysReadFor,
} from './tile-keys.ts';

describe('tile keys', () => {
  it('issue keys', () => {
    expect(issueKey('o', 'rent-housing')).toBe('o:rent-housing');
    expect(issueKey('d', 'climate')).toBe('d:climate');
    expect(countKey('climate')).toBe('n:climate');
    expect(() => issueKey('o', 'Rent Housing')).toThrow(RangeError);
    expect(() => issueKey('o', 'rent--housing')).toThrow(RangeError);
    expect(() => countKey('')).toThrow(RangeError);
  });

  it('the keys the client reads', () => {
    expect(TILE_KEYS_READ.plain).toEqual([
      'cluster',
      'count',
      'top_type',
      'expand_zoom',
      'district_id',
      'name',
      'n',
      'd',
      'kind',
      'level',
      'rank',
      'slug',
      'st',
      'title',
    ]);
    expect(TILE_KEYS_READ.perIssue).toEqual(['n', 'd']);
    expect(TILE_KEYS_READ.filterPrefixes).toEqual(['c:', 'l:', 't:', 'u:', 'v:']);
    expect(TILE_METRIC_KEYS).toEqual(['o', 'e', 'p', 'd']);
  });

  it('concrete names for two issues', () => {
    const names = tileKeysReadFor(['climate', 'schools']);
    expect(names).toHaveLength(14 + 4);
    expect(names.slice(0, 14)).toEqual(TILE_KEYS_READ.plain);
    expect(names).toContain('d:schools');
    expect(names).toContain('n:climate');
    expect(new Set(names).size).toBe(18);
    expect(() => tileKeysReadFor(['Climate'])).toThrow(RangeError);
  });
});
