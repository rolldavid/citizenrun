import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_COLUMBUS_COUNCIL,
  OH_COLUMBUS_COUNCIL_URL,
  parseColumbusCouncilHtml,
  readColumbusCouncil,
} from './oh-columbus-council.ts';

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

describe('Columbus City Council adapter', () => {
  it('parses district councilmember cards and leadership roles while excluding Chief of Staff', () => {
    const html = `
      <html><body>
        <div><span>Alex G. Mercer</span><span>Council President, District 9</span></div>
        <div><span>Jordan Vance</span><span>President Pro Tem, District 3</span></div>
        <div><span>Morgan Hayes</span><span>Councilmember, District 1</span></div>
        <div><span>Taylor Staff</span><span>Chief of Staff</span><p>(614) 555-0100 staff@example.gov</p></div>
      </body></html>
    `;
    const parsed = parseColumbusCouncilHtml(
      html,
      { sourceUrl: OH_COLUMBUS_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ['Morgan Hayes', 'District 1', null, 'elected'],
      ['Jordan Vance', 'District 3', 'President Pro Tem', 'elected'],
      ['Alex G. Mercer', 'District 9', 'Council President', 'elected'],
    ]);
  });

  it('fails closed when fewer than all 9 districts are present', async () => {
    const html = '<div><span>Alex Mercer</span><span>Councilmember, District 1</span></div>';
    expect(await readColumbusCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: OH_COLUMBUS_COUNCIL.key,
      url: OH_COLUMBUS_COUNCIL_URL,
    });
  });
});
