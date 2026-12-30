import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_LONM_WEBSITES,
  NE_LONM_WEBSITES_URL,
  parseNeLonmWebsitesHtml,
  readNeLonmWebsites,
} from './ne-lonm-websites.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Nebraska LONM municipal websites adapter', () => {
  it('parses member collection items, upgrades http to https, and skips social links', () => {
    const html = `
      <ul>
        <li class="collection-item"><div class="collection-item-label"><a href="http://www.ainsworth.example.gov/">Ainsworth</a></div></li>
        <li class="collection-item"><div class="collection-item-label"><a href="https://www.facebook.com/albionne">Albion</a></div></li>
        <li class="collection-item"><div class="collection-item-label"><a href="https://www.lincoln.example.gov/">Lincoln</a></div></li>
      </ul>
    `;
    const parsed = parseNeLonmWebsitesHtml(
      html,
      { sourceUrl: NE_LONM_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Ainsworth', 'https://www.ainsworth.example.gov/'],
      ['Lincoln', 'https://www.lincoln.example.gov/'],
    ]);
  });

  it('is paused pending terms review and makes zero network requests', async () => {
    let fetchCalls = 0;
    const ctx = {
      ...mockContext({ [NE_LONM_WEBSITES_URL]: { status: 200, body: '<ul></ul>' } }),
      fetcher: {
        fetch: () => {
          fetchCalls += 1;
          return Promise.resolve({ kind: 'error', status: 500 });
        },
      },
    } as unknown as RunContext;

    expect(NE_LONM_WEBSITES.terms.decision).toBe('refuse');
    const paused = await readNeLonmWebsites(ctx);
    expect(paused.kind).toBe('ok');
    if (paused.kind === 'ok') {
      expect(paused.rows).toEqual([]);
      expect(paused.counts.documents).toBe(0);
    }
    expect(fetchCalls).toBe(0);
  });
});
