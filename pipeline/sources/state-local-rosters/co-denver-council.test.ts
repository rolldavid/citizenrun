import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_DENVER_COUNCIL,
  CO_DENVER_COUNCIL_URL,
  parseDenverCouncilHtml,
  readDenverCouncil,
} from './co-denver-council.ts';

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

describe('Denver City Council adapter', () => {
  it('parses district and at-large council member cards cleanly', () => {
    const html = `
      <html><body>
        <a href="/Denver-City-Council/Council-Members-Websites-Info/Mercer-District-1">
          <h2 class="list-item-title">Jordan P. Mercer</h2>
          <p>Jordan P. Mercer is the elected council member for District 1.</p>
        </a>
        <a href="/Denver-City-Council/Council-Members-Websites-Info/District-8">
          <h2 class="list-item-title">Casey M. Vance</h2>
          <p>Casey Vance is the elected Denver City Council member for District 8.</p>
        </a>
        <a href="/Denver-City-Council/Council-Members-Websites-Info/QuinnReyesAtLarge">
          <h2 class="list-item-title">Morgan Quinn-Reyes</h2>
          <p>Morgan Quinn-Reyes is one of two Denver City Council members elected to serve the entire City and County of Denver.</p>
        </a>
        <a href="/Denver-City-Council/Council-Members-Websites-Info/ellis-at-large">
          <h2 class="list-item-title">Taylor Mejía</h2>
          <p>Taylor Mejía joins the Denver City Council following a special vacancy election.</p>
        </a>
      </body></html>
    `;
    const parsed = parseDenverCouncilHtml(
      html,
      { sourceUrl: CO_DENVER_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.selection])).toEqual([
      ['Morgan Quinn-Reyes', 'At-Large', 'elected'],
      ['Taylor Mejía', 'At-Large', 'elected'],
      ['Jordan P. Mercer', 'District 1', 'elected'],
      ['Casey M. Vance', 'District 8', 'elected'],
    ]);
  });

  it('fails closed when fewer than all 13 Denver council seats are present', async () => {
    const html = `
      <a href="/Denver-City-Council/Council-Members-Websites-Info/District-1">
        <h2>Jordan Mercer</h2>
        <p>Elected council member for District 1.</p>
      </a>
    `;
    const ctx = mockContext({ [CO_DENVER_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readDenverCouncil(ctx)).toEqual({
      kind: 'format',
      directory: CO_DENVER_COUNCIL.key,
      url: CO_DENVER_COUNCIL_URL,
    });
  });
});
