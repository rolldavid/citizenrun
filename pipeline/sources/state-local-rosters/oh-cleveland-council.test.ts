import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_CLEVELAND_COUNCIL,
  OH_CLEVELAND_COUNCIL_URL,
  parseClevelandCouncilHtml,
  readClevelandCouncil,
} from './oh-cleveland-council.ts';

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

describe('Cleveland City Council adapter', () => {
  it('parses Ward person-block cards and skips vacant wards', () => {
    const html = `
      <html><body>
        <div class="person-block">
          <a href="/council/council-members/ward-1">
            <div class="text"><h2><span>Ward 1</span></h2><p>Jordan K. Mercer</p></div>
          </a>
        </div>
        <div class="person-block">
          <a href="/council/council-members/ward-15">
            <div class="text"><h2><span>Ward 15</span></h2><p>Casey R. Vance</p></div>
          </a>
        </div>
        <div class="person-block">
          <a href="/council/council-members/ward-2">
            <div class="text"><h2><span>Ward 2</span></h2><p>Vacant</p></div>
          </a>
        </div>
      </body></html>
    `;

    const parsed = parseClevelandCouncilHtml(
      html,
      { sourceUrl: OH_CLEVELAND_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.selection])).toEqual([
      ['Cleveland', 'Ward 1', 'Jordan K. Mercer', 'elected'],
      ['Cleveland', 'Ward 15', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Vacant']);
  });

  it('fails closed when the page does not contain all 15 wards', async () => {
    const html = `<div class="person-block"><h2>Ward 1</h2><p>Jordan K. Mercer</p></div>`;
    const ctx = mockContext({ [OH_CLEVELAND_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readClevelandCouncil(ctx)).toEqual({
      kind: 'format',
      directory: OH_CLEVELAND_COUNCIL.key,
      url: OH_CLEVELAND_COUNCIL_URL,
    });
  });
});
