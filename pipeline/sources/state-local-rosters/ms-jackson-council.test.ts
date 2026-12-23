import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MS_JACKSON_COUNCIL,
  MS_JACKSON_COUNCIL_URL,
  parseMsJacksonCouncilHtml,
  readMsJacksonCouncil,
} from './ms-jackson-council.ts';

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

describe('Jackson, MS City Council adapter', () => {
  it('parses Ward 1-7 council members and skips vacant seats', () => {
    const html = `
      <a href="/government/city-council/council-member-ward-1/"><span class="elementor-button-text">Jordan K. Mercer, Ward 1</span></a>
      <a href="/government/city-council/council-member-ward-2/"><span class="elementor-button-text">Casey R. Vance, Ward 2</span></a>
      <a href="/government/city-council/council-member-ward-3/"><span class="elementor-button-text">Vacant, Ward 3</span></a>
    `;
    const parsed = parseMsJacksonCouncilHtml(
      html,
      { sourceUrl: MS_JACKSON_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Ward 1', 'Jordan K. Mercer'],
      ['Ward 2', 'Casey R. Vance'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 3 | Vacant, Ward 3']);
  });

  it('fails closed when fewer than the minimum expected wards parse', async () => {
    const html = `<span class="elementor-button-text">Jordan K. Mercer, Ward 1</span>`;
    const ctx = mockContext({ [MS_JACKSON_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readMsJacksonCouncil(ctx)).toEqual({
      kind: 'format',
      directory: MS_JACKSON_COUNCIL.key,
      url: MS_JACKSON_COUNCIL_URL,
    });
  });
});
