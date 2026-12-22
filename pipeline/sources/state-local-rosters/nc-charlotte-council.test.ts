import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_CHARLOTTE_COUNCIL,
  NC_CHARLOTTE_COUNCIL_URL,
  parseCharlotteCouncilHtml,
  readCharlotteCouncil,
} from './nc-charlotte-council.ts';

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

describe('Charlotte City Council adapter', () => {
  it('parses the Mayor, At-Large, Mayor Pro Tem, and District council member articles', () => {
    const html = `
      <html><body>
        <article>Alex Mercer Mayor</article>
        <article>Jordan Vance Jr. Mayor Pro Tem At Large</article>
        <article>Morgan Hayes At Large</article>
        <article>Casey Delgado District 1</article>
      </body></html>
    `;
    const parsed = parseCharlotteCouncilHtml(
      html,
      { sourceUrl: NC_CHARLOTTE_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role])).toEqual([
      ['City Council Member', 'At-Large', 'Jordan Vance Jr.', 'Mayor Pro Tem'],
      ['City Council Member', 'At-Large', 'Morgan Hayes', null],
      ['City Council Member', 'District 1', 'Casey Delgado', null],
      ['Mayor', null, 'Alex Mercer', null],
    ]);
  });

  it('fails closed when fewer than all 12 seats are present', async () => {
    const html = '<article>Alex Mercer Mayor</article>';
    expect(await readCharlotteCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: NC_CHARLOTTE_COUNCIL.key,
      url: NC_CHARLOTTE_COUNCIL_URL,
    });
  });
});
