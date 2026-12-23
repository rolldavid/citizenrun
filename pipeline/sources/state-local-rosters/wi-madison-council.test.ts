import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_MADISON_COUNCIL,
  WI_MADISON_COUNCIL_URL,
  parseMadisonCouncilHtml,
  readMadisonCouncil,
} from './wi-madison-council.ts';

function mockContext(body: string): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(bytesByKey.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

describe('Madison Common Council adapter', () => {
  it('parses district alderperson cards and leadership roles cleanly', () => {
    const html = `
      <html><body>
        <article><a href="/council/district1">Alder Alex Mercer</a><div>District 1</div></article>
        <article><a href="/council/district17">Alder Jordan V. Madison</a><div>District 17, Council President</div></article>
        <article><a href="/council/district18">Alder Morgan Quinn-Reyes</a><div>District 18, Council Vice President</div></article>
      </body></html>
    `;
    const parsed = parseMadisonCouncilHtml(
      html,
      { sourceUrl: WI_MADISON_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ['Jordan V. Madison', 'District 17', 'Council President', 'elected'],
      ['Morgan Quinn-Reyes', 'District 18', 'Council Vice President', 'elected'],
      ['Alex Mercer', 'District 1', null, 'elected'],
    ]);
  });

  it('fails closed when fewer than all 20 districts are present', async () => {
    const html =
      '<article><a href="/council/district1">Alder Alex Mercer</a><div>District 1</div></article>';
    expect(await readMadisonCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: WI_MADISON_COUNCIL.key,
      url: WI_MADISON_COUNCIL_URL,
    });
  });
});
