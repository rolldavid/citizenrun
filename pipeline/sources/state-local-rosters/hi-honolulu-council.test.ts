import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  HI_HONOLULU_COUNCIL,
  HI_HONOLULU_COUNCIL_URL,
  parseHonoluluCouncilHtml,
  readHonoluluCouncil,
} from './hi-honolulu-council.ts';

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

describe('Honolulu City Council adapter', () => {
  it('parses Roman numeral districts, Hawaiian diacritics, and council leadership roles', () => {
    const html = `
      <html><body>
        <a href="/district-6-mercer">District VIChair</a>
        <a href="/district-6-mercer">Alex Santos-Mercer</a>
        <a href="/district-3-kaimana">District III</a>
        <a href="/district-3-kaimana">Vice Chair</a>
        <a href="/district-3-kaimana">Jordan Kiaʻāina</a>
        <a href="/district-5-vance">District VFloor Leader</a>
        <a href="/district-5-vance">Morgan Vance</a>
        <a href="/district-9-hayes">District IX</a>
        <a href="/district-9-hayes">Casey Hayes</a>
      </body></html>
    `;
    const parsed = parseHonoluluCouncilHtml(
      html,
      { sourceUrl: HI_HONOLULU_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role, r.selection])).toEqual([
      ['District 3', 'Jordan Kiaʻāina', 'Vice Chair', 'elected'],
      ['District 5', 'Morgan Vance', 'Floor Leader', 'elected'],
      ['District 6', 'Alex Santos-Mercer', 'Chair', 'elected'],
      ['District 9', 'Casey Hayes', null, 'elected'],
    ]);
  });

  it('fails closed when fewer than all 9 districts are present', async () => {
    const html =
      '<a href="/district-1-mercer">District I</a><a href="/district-1-mercer">Alex Mercer</a>';
    expect(await readHonoluluCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: HI_HONOLULU_COUNCIL.key,
      url: HI_HONOLULU_COUNCIL_URL,
    });
  });
});
