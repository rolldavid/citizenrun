import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MS_BILOXI_COUNCIL,
  MS_BILOXI_COUNCIL_URL,
  parseMsBiloxiCouncilHtml,
  readMsBiloxiCouncil,
} from './ms-biloxi-council.ts';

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

describe('Biloxi, MS City Council adapter', () => {
  it('parses Ward 1-7 members from CityCouncilTable and skips vacant seats', () => {
    const html = `
      <div class="CityCouncilTable">
        <div>
          <div><img src="/w1.jpg"><br>Ward 1<br><a href="/w1">Jordan K. Mercer</a></div>
          <div><img src="/w2.jpg"><br>Ward 2<br><a href="/w2">Casey R. Vance</a></div>
        </div>
        <div>
          <div><br>Ward 3<br>Vacant</div>
        </div>
      </div>
    `;
    const parsed = parseMsBiloxiCouncilHtml(
      html,
      { sourceUrl: MS_BILOXI_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Ward 1', 'Jordan K. Mercer'],
      ['Ward 2', 'Casey R. Vance'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 3 | Ward 3 Vacant']);
  });

  it('fails closed when fewer than the minimum expected wards parse', async () => {
    const html = `<div class="CityCouncilTable"><div><div>Ward 1<br>Jordan K. Mercer</div></div></div>`;
    const ctx = mockContext({ [MS_BILOXI_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readMsBiloxiCouncil(ctx)).toEqual({
      kind: 'format',
      directory: MS_BILOXI_COUNCIL.key,
      url: MS_BILOXI_COUNCIL_URL,
    });
  });
});
