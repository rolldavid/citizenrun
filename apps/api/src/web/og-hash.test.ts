import { describe, expect, it } from 'vitest';
import { defaultPreviewDataHash, ogDataHash, previewLink } from './og-hash.ts';
import type { OgHashParts } from './og-hash.ts';

// L-og-input's dataHash: the image route's ETag and the `v` a page writes are this one function.

const FIXED: OgHashParts = {
  type: 'default',
  format: 'preview',
  theme: 'light',
  locale: 'en',
  asOf: null,
  data: { link: { host: 'app.example.test', path: '/' } },
};
// Computed outside the code with:
// printf '%s' '{"asOf":null,"data":{"link":{"host":"app.example.test","path":"/"}},"format":"preview","locale":"en","theme":"light","type":"default"}' | shasum -a 256 | cut -c1-16
const FIXED_HASH = '44542861a5d3dd9c';

const OFFICE: OgHashParts = {
  type: 'office',
  format: 'preview',
  theme: 'light',
  locale: 'en',
  asOf: '2026-11-16',
  data: { a: 1, b: { c: 2, d: [3, 4] } },
};

describe('ogDataHash', () => {
  it('the hash is 16 lower-case hex characters', () => {
    expect(ogDataHash(OFFICE)).toMatch(/^[0-9a-f]{16}$/);
    expect(ogDataHash(FIXED)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('key order does not change the hash', () => {
    expect(ogDataHash({ ...OFFICE, data: { a: 1, b: { c: 2, d: 3 } } })).toBe(
      ogDataHash({ ...OFFICE, data: { b: { d: 3, c: 2 }, a: 1 } }),
    );
  });

  it('the hash of a fixed input', () => {
    expect(ogDataHash(FIXED)).toBe(FIXED_HASH);
  });

  it('each part changes the hash', () => {
    const base = ogDataHash(OFFICE);
    const changed: OgHashParts[] = [
      { ...OFFICE, asOf: '2026-11-17' },
      { ...OFFICE, asOf: null },
      { ...OFFICE, theme: 'dark' },
      { ...OFFICE, locale: 'es' },
      { ...OFFICE, format: 'share' },
      { ...OFFICE, type: 'person' },
      { ...OFFICE, data: { a: 1, b: { c: 5, d: [3, 4] } } },
      // Arrays keep their order.
      { ...OFFICE, data: { a: 1, b: { c: 2, d: [4, 3] } } },
    ];
    const hashes = changed.map((parts) => ogDataHash(parts));
    for (const hash of hashes) {
      expect(hash).not.toBe(base);
    }
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('undefined is refused', () => {
    expect(() => ogDataHash({ ...OFFICE, data: { a: undefined } })).toThrow();
    expect(() => ogDataHash({ ...OFFICE, data: { a: [1, undefined] } })).toThrow();
  });
});

describe('the default preview', () => {
  it('the default preview hash', () => {
    expect(defaultPreviewDataHash('https://app.example.test', 'en')).toBe(ogDataHash(FIXED));
    expect(defaultPreviewDataHash('https://app.example.test', 'en')).toBe(FIXED_HASH);
    expect(defaultPreviewDataHash('https://other.example.test', 'en')).not.toBe(FIXED_HASH);
  });

  it('the preview link keeps the port', () => {
    expect(previewLink('http://localhost:8080', '/u/test_a')).toEqual({
      host: 'localhost:8080',
      path: '/u/test_a',
    });
    expect(previewLink('https://app.example.test', '/')).toEqual({
      host: 'app.example.test',
      path: '/',
    });
  });
});
