import { BRAND, MAP_FONTS } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAP_GLYPHS_URL } from '../apps/api/src/services/map/hosts.ts';
import { GLYPH_RANGE, glyphUrls, main } from './map-glyphs.ts';

type Answer = { status: number; bytes: number } | Error;

/** A fetch that answers in order and records each request's URL and User-Agent. */
function fakeFetch(answers: readonly Answer[]) {
  const requests: { url: string; userAgent: string | null }[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, userAgent: new Headers(init?.headers).get('User-Agent') });
    const answer = answers[requests.length - 1] ?? { status: 200, bytes: 10 };
    if (answer instanceof Error) {
      return Promise.reject(answer);
    }
    const body = answer.bytes === 0 ? null : new Uint8Array(answer.bytes);
    return Promise.resolve(new Response(body, { status: answer.status }));
  };
  return { impl, requests };
}

const OK: Answer = { status: 200, bytes: 10 };

describe('map-glyphs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const quiet = (): void => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  };

  it('builds one URL per stack with the range 0-255', () => {
    expect(GLYPH_RANGE).toBe('0-255');
    const urls = glyphUrls(DEFAULT_MAP_GLYPHS_URL, Object.values(MAP_FONTS));
    expect(urls).toHaveLength(3);
    expect(urls[0]).toMatch(/\/fonts\/Noto%20Sans%20Regular\/0-255\.pbf$/);
    expect(urls[1]).toMatch(/\/fonts\/Noto%20Sans%20Bold\/0-255\.pbf$/);
    expect(urls[2]).toMatch(/\/fonts\/Noto%20Sans%20Italic\/0-255\.pbf$/);
  });

  it('passes when every stack answers 200 with a body, with the brand-derived User-Agent', async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const fake = fakeFetch([OK, OK, OK]);
    expect(await main([], fake.impl)).toBe(0);
    expect(fake.requests.map((request) => request.url)).toEqual(
      glyphUrls(DEFAULT_MAP_GLYPHS_URL, Object.values(MAP_FONTS)),
    );
    for (const request of fake.requests) {
      expect(request.userAgent).toBe(`${BRAND.slug}-nightly/map-glyphs`);
    }
    expect(written.join('')).toBe(
      Object.values(MAP_FONTS)
        .map((font) => `map-glyphs ${font} 200 10\n`)
        .join(''),
    );
  });

  it('fails on a 404', async () => {
    quiet();
    expect(await main([], fakeFetch([OK, { status: 404, bytes: 9 }, OK]).impl)).toBe(1);
  });

  it('fails on an empty 200 body', async () => {
    quiet();
    expect(await main([], fakeFetch([OK, OK, { status: 200, bytes: 0 }]).impl)).toBe(1);
  });

  it('fails when a request throws, and still requests every stack', async () => {
    quiet();
    const fake = fakeFetch([new TypeError('fetch failed'), OK, OK]);
    expect(await main([], fake.impl)).toBe(1);
    expect(fake.requests).toHaveLength(3);
  });

  it('a template without both tokens is a usage error', async () => {
    quiet();
    const fake = fakeFetch([]);
    expect(await main(['--url', 'https://x.test/a.pbf'], fake.impl)).toBe(2);
    expect(await main(['--url', 'https://x.test/{fontstack}.pbf'], fake.impl)).toBe(2);
    expect(await main(['--other'], fake.impl)).toBe(2);
    expect(fake.requests).toHaveLength(0);
  });

  it('requests the given template', async () => {
    quiet();
    const fake = fakeFetch([OK, OK, OK]);
    expect(await main(['--url', 'https://x.test/{fontstack}/{range}.pbf'], fake.impl)).toBe(0);
    expect(fake.requests[0]?.url).toBe('https://x.test/Noto%20Sans%20Regular/0-255.pbf');
  });
});
