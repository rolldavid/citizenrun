import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_MILWAUKEE_COUNCIL,
  WI_MILWAUKEE_COUNCIL_URL,
  parseMilwaukeeCouncilHtml,
  readMilwaukeeCouncil,
} from './wi-milwaukee-council.ts';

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

describe('Milwaukee Common Council adapter', () => {
  it('parses district alderperson links, suffixes, and Council President role', () => {
    const html = `
      <html><body>
        <a href="/commoncouncil/council-members/district1">1st District - Alex M. Mercer</a>
        <a href="/commoncouncil/council-members/district12">12th District - José G. Morales, Council President</a>
        <a href="/commoncouncil/council-members/district15">15th District - Jordan W. Vance, II</a>
      </body></html>
    `;
    const parsed = parseMilwaukeeCouncilHtml(
      html,
      { sourceUrl: WI_MILWAUKEE_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ['José G. Morales', 'District 12', 'Council President', 'elected'],
      ['Jordan W. Vance, II', 'District 15', null, 'elected'],
      ['Alex M. Mercer', 'District 1', null, 'elected'],
    ]);
  });

  it('fails closed when fewer than all 15 districts are present', async () => {
    const html =
      '<a href="/commoncouncil/council-members/district1">1st District - Alex Mercer</a>';
    expect(await readMilwaukeeCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: WI_MILWAUKEE_COUNCIL.key,
      url: WI_MILWAUKEE_COUNCIL_URL,
    });
  });
});
