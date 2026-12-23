import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  KS_KSA_MAP_URL,
  KS_KSA_SHERIFFS,
  ksKsaSheriffTitle,
  parseKsKsaCountyHtml,
  parseKsKsaIndexLinks,
  readKsKsaSheriffs,
} from './ks-ksa-sheriffs.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Kansas KSA county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical KS county template title', () => {
    expect(ksKsaSheriffTitle('Allen County', 'Sheriff')).toBe('Allen County Sheriff');
    expect(ksKsaSheriffTitle('Allen County', 'Clerk')).toBeNull();
  });

  it('extracts county detail links from the county map index page', () => {
    const html = `<a href="county/889">Allen</a><a href="county/890">Anderson</a><a href="/about">About</a>`;
    expect(parseKsKsaIndexLinks(html)).toEqual([
      'https://www.kansassheriffs.org/county_map/county/889',
      'https://www.kansassheriffs.org/county_map/county/890',
    ]);
  });

  it('parses a county detail page while discarding addresses, phones, and jail staff', () => {
    const html = `
      <main>
        <h1 class="ptitles">Allen County, Kansas</h1>
        <p><strong>Jordan K. Mercer &bull; Allen County Sheriff</strong></p>
        <p><strong>Office Address:</strong> 100 Main St, Iola, KS 66748</p>
        <p><strong>Office Phone:</strong> (620) 555-0100</p>
        <p><strong>Visit Us At:</strong> <a href="http://www.allencosheriff.org/">www.allencosheriff.org</a></p>
        <p>Jail Administrator: Taylor Brooks</p>
      </main>
    `;
    const parsed = parseKsKsaCountyHtml(html, {
      sourceUrl: 'https://www.kansassheriffs.org/county_map/county/889',
      readOn: '2026-12-23',
    });
    expect(parsed.unread).toBeNull();
    expect(parsed.row?.unit.name).toBe('Allen County');
    expect(parsed.row?.holder?.full).toBe('Jordan K. Mercer');
    expect(parsed.row?.officePage).toBe('https://www.allencosheriff.org/');
    expect(parsed.row?.quote).toBe('Jordan K. Mercer | Allen County Sheriff');
  });

  it('fails closed when fewer than the minimum expected county links are on the index page', async () => {
    const html = `<a href="county/889">Allen</a>`;
    const ctx = mockContext({ [KS_KSA_MAP_URL]: { status: 200, body: html } });
    expect(await readKsKsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: KS_KSA_SHERIFFS.key,
      url: KS_KSA_MAP_URL,
    });
  });
});
