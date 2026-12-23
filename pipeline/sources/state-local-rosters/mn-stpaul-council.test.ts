import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_STPAUL_COUNCIL,
  MN_STPAUL_COUNCIL_URL,
  parseStPaulCouncilHtml,
  readStPaulCouncil,
} from './mn-stpaul-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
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

describe('Saint Paul City Council adapter', () => {
  it('parses Ward 1-7 navigation links including custom slugs and skips vacant seats and staff PII', () => {
    const html = `
      <html><body>
        <ul class="page-nav-child">
          <li><a class="page-nav-child__link" href="/department/city-council/ward-1"><span class="page-nav-child__text">Ward 1 - Jordan K. Mercer</span></a></li>
          <li><a class="page-nav-child__link" href="/department/city-council/ward-7-casey-vance"><span class="page-nav-child__text">Ward 7 - Casey R. Vance</span></a></li>
          <li><a class="page-nav-child__link" href="/department/city-council/ward-2"><span class="page-nav-child__text">Ward 2 - Vacant</span></a></li>
        </ul>
        <main><p>Jordan K. Mercer, Councilmember; Morgan Quinn, Legislative Aide; Phone: 651-555-0100; ward1@example.gov</p></main>
      </body></html>
    `;

    const parsed = parseStPaulCouncilHtml(
      html,
      { sourceUrl: MN_STPAUL_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.selection])).toEqual([
      ['Saint Paul', 'Ward 1', 'Jordan K. Mercer', 'elected'],
      ['Saint Paul', 'Ward 7', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Aide');
    }
  });

  it('fails closed when the page does not contain all 7 wards', async () => {
    const html = `<a class="page-nav-child__link" href="/department/city-council/ward-1"><span class="page-nav-child__text">Ward 1 - Jordan K. Mercer</span></a>`;
    const ctx = mockContext({ [MN_STPAUL_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readStPaulCouncil(ctx)).toEqual({
      kind: 'format',
      directory: MN_STPAUL_COUNCIL.key,
      url: MN_STPAUL_COUNCIL_URL,
    });
  });
});
