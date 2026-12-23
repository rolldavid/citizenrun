import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ME_MRDA_DEEDS_WEBSITES,
  ME_MRDA_PORTAL_URL,
  parseMeMrdaDeedsHtml,
  readMeMrdaDeedsWebsites,
} from './me-mrda-deeds-websites.ts';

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

describe('Maine MRDA county registries of deeds websites adapter', () => {
  it('parses county registry portal links including Aroostook North and South while skipping fraud alert links', () => {
    const html = `
      <a href="https://www.lincolncountymaine.me/deeds">Lincoln</a>
      <a href="https://www.searchiqs.com/mearn/">Aroostook North</a>
      <a href="https://www.searchiqs.com/mears/">Aroostook South</a>
      <a href="https://searchiqs.com/fraudalert/?CC=MEYOR">York</a>
      <a href="https://www.searchiqs.com/MEYOR/Login.aspx">York</a>
    `;
    const parsed = parseMeMrdaDeedsHtml(
      html,
      { sourceUrl: ME_MRDA_PORTAL_URL, readOn: '2026-12-23' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.officePage])).toEqual([
      ['Aroostook County', 'Northern District', 'https://www.searchiqs.com/mearn/'],
      ['Aroostook County', 'Southern District', 'https://www.searchiqs.com/mears/'],
      ['Lincoln County', null, 'https://www.lincolncountymaine.me/deeds'],
      ['York County', null, 'https://www.searchiqs.com/MEYOR/Login.aspx'],
    ]);
  });

  it('fails closed when fewer than the minimum expected registries are found', async () => {
    const html = `<a href="https://www.lincolncountymaine.me/deeds">Lincoln</a>`;
    const ctx = mockContext({ [ME_MRDA_PORTAL_URL]: { status: 200, body: html } });
    expect(await readMeMrdaDeedsWebsites(ctx)).toEqual({
      kind: 'format',
      directory: ME_MRDA_DEEDS_WEBSITES.key,
      url: ME_MRDA_PORTAL_URL,
    });
  });
});
