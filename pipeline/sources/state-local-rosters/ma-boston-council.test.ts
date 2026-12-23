import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_BOSTON_COUNCIL,
  MA_BOSTON_COUNCIL_URL,
  parseBostonCouncilHtml,
  readBostonCouncil,
} from './ma-boston-council.ts';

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

describe('Boston City Council adapter', () => {
  it('parses at-large, district, and president councilor links cleanly', () => {
    const html = `
      <html><body>
        <a href="/departments/city-council/alex-mercer">Alex Mercer City Council President; City Councilor, District 9</a>
        <a href="/departments/city-council/jordan-vance">Jordan M. Vance City Councilor, At-Large</a>
        <a href="/departments/city-council/morgan-hayes">Morgan J. Pepén City Councilor, District 5</a>
        <a href="/departments/city-council/who-my-boston-city-councilor">Who is my City councilor?</a>
      </body></html>
    `;
    const parsed = parseBostonCouncilHtml(
      html,
      { sourceUrl: MA_BOSTON_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ['Jordan M. Vance', 'At-Large', null, 'elected'],
      ['Morgan J. Pepén', 'District 5', null, 'elected'],
      ['Alex Mercer', 'District 9', 'City Council President', 'elected'],
    ]);
  });

  it('fails closed when fewer than all 13 councilors are present', async () => {
    const html =
      '<a href="/departments/city-council/alex-mercer">Alex Mercer City Councilor, District 1</a>';
    expect(await readBostonCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: MA_BOSTON_COUNCIL.key,
      url: MA_BOSTON_COUNCIL_URL,
    });
  });
});
