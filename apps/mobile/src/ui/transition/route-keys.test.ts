import { describe, expect, it } from 'vitest';

import { heroKeyFor } from './route-keys';

describe('heroKeyFor', () => {
  it('office paths are card keys', () => {
    expect(heroKeyFor('/office/fixture-county-treasurer', 'cardToPage')).toBe(
      '/office/fixture-county-treasurer',
    );
    expect(heroKeyFor('/office/x?issue=a', 'cardToPage')).toBe('/office/x');
  });

  it('a hash, a sub-route or another feature is not a card key', () => {
    expect(heroKeyFor('/office/x#filing', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/office/x?issue=a#filing', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/office/x/run', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/office/', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/c/x', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/u/x', 'cardToPage')).toBeNull();
    expect(heroKeyFor('/p/abc', 'cardToPage')).toBeNull();
  });

  it('post paths are grid keys', () => {
    expect(heroKeyFor('/p/abc', 'gridToPost')).toBe('/p/abc');
    expect(heroKeyFor('/p/abc?from=grid', 'gridToPost')).toBe('/p/abc');
    expect(heroKeyFor('/p/abc/x', 'gridToPost')).toBeNull();
    expect(heroKeyFor('/office/x', 'gridToPost')).toBeNull();
  });

  it('outside paths are refused', () => {
    for (const kind of ['cardToPage', 'gridToPost'] as const) {
      expect(heroKeyFor('//evil.example', kind)).toBeNull();
      expect(heroKeyFor('//evil.example/office/y', kind)).toBeNull();
      expect(heroKeyFor('/\\evil', kind)).toBeNull();
      expect(heroKeyFor('https://x.example/office/y', kind)).toBeNull();
      expect(heroKeyFor('office/y', kind)).toBeNull();
      expect(heroKeyFor('', kind)).toBeNull();
      expect(heroKeyFor(null, kind)).toBeNull();
      expect(heroKeyFor(undefined, kind)).toBeNull();
    }
  });
});
