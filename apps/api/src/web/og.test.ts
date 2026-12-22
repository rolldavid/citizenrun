import { PREVIEW_TEMPLATE_VERSION } from '@citizenrun/cards/server';
import type { RunAgainstData } from '@citizenrun/cards';
import { describe, expect, it } from 'vitest';
import { ogCacheKey, ogDataHash, ogPreviewInput, parseOgRequest } from './og.ts';
import type { OgParams, OgSource } from './og.ts';

// L-og-input and E-WEB-14: the request's parts, the hash, the key and the element input.

const ID = '018f5e3a-7c2d-7b10-9a3e-5b6c7d8e9f01';
const FILE = `${ID}.png`;

describe('parseOgRequest', () => {
  it('parses an office share', () => {
    expect(parseOgRequest('office', FILE, { format: 'share' })).toEqual({
      kind: 'ok',
      params: { type: 'office', id: ID, format: 'share', theme: 'light', locale: 'en' },
      v: null,
      encoding: 'png',
    });
    expect(
      parseOgRequest('office', FILE, {
        format: 'share',
        theme: 'dark',
        locale: 'en',
        v: '0123456789abcdef',
      }),
    ).toEqual({
      kind: 'ok',
      params: { type: 'office', id: ID, format: 'share', theme: 'dark', locale: 'en' },
      v: '0123456789abcdef',
      encoding: 'png',
    });
  });

  it('bad requests', () => {
    const bad: [string, string, Record<string, string | undefined>][] = [
      ['nope', FILE, { format: 'share' }],
      ['office', 'not-a-uuid.png', { format: 'share' }],
      ['office', `${ID}.jpg`, { format: 'share' }],
      ['office', `${ID.toUpperCase()}.png`, { format: 'share' }],
      ['office', FILE, { format: 'wide' }],
      ['office', FILE, { format: 'share', theme: 'blue' }],
      ['office', FILE, { format: 'share', locale: 'xx' }],
      ['office', FILE, { format: 'share', v: 'XYZ' }],
      ['office', FILE, { format: 'share', v: '0123456789abcde' }],
      ['office', FILE, { format: 'share', v: '0123456789ABCDEF' }],
      ['person', FILE, { format: 'share' }],
      ['post', FILE, { format: 'share' }],
      // A WebP is the office share alone.
      ['office', `${ID}.webp`, {}],
      ['office', `${ID}.webp`, { format: 'preview' }],
      ['person', `${ID}.webp`, {}],
      ['office', `${ID}.WEBP`, { format: 'share' }],
    ];
    for (const [type, file, query] of bad) {
      expect(parseOgRequest(type, file, query), `${type} ${file} ${JSON.stringify(query)}`).toEqual(
        { kind: 'bad' },
      );
    }
  });

  it("parses the office share's WebP", () => {
    expect(parseOgRequest('office', `${ID}.webp`, { format: 'share', theme: 'dark' })).toEqual({
      kind: 'ok',
      params: { type: 'office', id: ID, format: 'share', theme: 'dark', locale: 'en' },
      v: null,
      encoding: 'webp',
    });
    expect(parseOgRequest('default', 'site.webp', {})).toEqual({ kind: 'notServed' });
  });

  it('every type is served', () => {
    expect(parseOgRequest('office', FILE, {})).toEqual({
      kind: 'ok',
      params: { type: 'office', id: ID, format: 'preview', theme: 'light', locale: 'en' },
      v: null,
      encoding: 'png',
    });
    expect(parseOgRequest('person', FILE, {})).toEqual({
      kind: 'ok',
      params: { type: 'person', id: ID, format: 'preview', theme: 'light', locale: 'en' },
      v: null,
      encoding: 'png',
    });
    expect(parseOgRequest('default', 'site.png', {})).toEqual({
      kind: 'ok',
      params: { type: 'default', id: 'site', format: 'preview', theme: 'light', locale: 'en' },
      v: null,
      encoding: 'png',
    });
  });
});

describe('ogDataHash', () => {
  const base = {
    type: 'office' as const,
    format: 'share' as const,
    theme: 'light' as const,
    locale: 'en',
    asOf: '2026-11-15',
  };

  it('the hash is canonical', () => {
    const one = ogDataHash({
      ...base,
      data: { b: 1, a: { y: [1, 2, { q: null, p: 'x' }], x: true } },
    });
    const two = ogDataHash({
      ...base,
      data: { a: { x: true, y: [1, 2, { p: 'x', q: null }] }, b: 1 },
    });
    expect(one).toMatch(/^[0-9a-f]{16}$/);
    expect(two).toBe(one);
    // An undefined value is refused, so it can never hash as if the key were absent.
    expect(() =>
      ogDataHash({
        ...base,
        data: { b: 1, c: undefined, a: { x: true, y: [1, 2, { p: 'x', q: null }] } },
      }),
    ).toThrow();

    const data = { b: 1, a: { y: [1, 2, { q: null, p: 'x' }], x: true } };
    expect(ogDataHash({ ...base, asOf: '2026-11-16', data })).not.toBe(one);
    expect(ogDataHash({ ...base, theme: 'dark', data })).not.toBe(one);
    expect(ogDataHash({ ...base, asOf: null, data })).not.toBe(one);
    expect(
      ogDataHash({ ...base, data: { b: 1, a: { y: [1, 2, { q: null, p: 'z' }], x: true } } }),
    ).not.toBe(one);
    // Arrays keep their order.
    expect(
      ogDataHash({ ...base, data: { b: 1, a: { y: [2, 1, { q: null, p: 'x' }], x: true } } }),
    ).not.toBe(one);
  });
});

describe('ogCacheKey', () => {
  it('the key layout', () => {
    expect(
      ogCacheKey({
        type: 'office',
        id: ID,
        format: 'share',
        theme: 'light',
        locale: 'en',
        bundleVersion: 'none',
        dataHash: '0123456789abcdef',
      }),
    ).toBe(
      `og/office/${ID}/${String(PREVIEW_TEMPLATE_VERSION)}-share-light-en-none-0123456789abcdef.png`,
    );
    expect(
      ogCacheKey({
        type: 'office',
        id: ID,
        format: 'share',
        theme: 'light',
        locale: 'en',
        bundleVersion: 'none',
        dataHash: '0123456789abcdef',
        encoding: 'webp',
      }),
    ).toBe(
      `og/office/${ID}/${String(PREVIEW_TEMPLATE_VERSION)}-share-light-en-none-0123456789abcdef.webp`,
    );
  });
});

describe('ogPreviewInput', () => {
  it('the preview input', () => {
    // The input carries the source's data and link as they are; nothing in it is read here.
    const data = {
      office: { id: ID },
      featuredPerson: null,
      lastResult: null,
    } as unknown as RunAgainstData; // a stand-in the function only passes on
    const link = { host: 'app.example.test', path: '/office/fixture-office-1' };
    const source: OgSource = {
      input: {
        type: 'office',
        format: 'share',
        theme: 'light',
        data,
        photoDataUri: null,
        link,
      },
      data: { photoKey: 'people/fixture.jpg', link },
      photo: { key: 'people/fixture.jpg' },
      asOf: '2026-11-15',
      imageKey: null,
      noindex: false,
      link,
    };
    const params: OgParams = {
      type: 'office',
      id: ID,
      format: 'share',
      theme: 'dark',
      locale: 'en',
      now: new Date('2026-11-15T17:00:00Z'),
    };
    const photoDataUri = 'data:image/jpeg;base64,AAAA';
    expect(ogPreviewInput(source, params, photoDataUri)).toEqual({
      type: 'office',
      format: 'share',
      theme: 'dark',
      data,
      photoDataUri,
      link,
    });
    expect(ogPreviewInput(source, { ...params, theme: 'light' }, null)).toEqual({
      type: 'office',
      format: 'share',
      theme: 'light',
      data,
      photoDataUri: null,
      link,
    });
  });
});
