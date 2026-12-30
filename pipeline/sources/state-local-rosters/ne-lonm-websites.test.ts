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

  it('reads via fetcher and reports refused on 403', async () => {
    expect(NE_LONM_WEBSITES.terms.decision).toBe('allow');
    const refused = await readNeLonmWebsites(
      mockContext({ [NE_LONM_WEBSITES_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NE_LONM_WEBSITES.key,
      url: NE_LONM_WEBSITES_URL,
      status: 403,
    });

    const items = Array.from({ length: 210 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<li class="collection-item"><div class="collection-item-label"><a href="https://city${a.toLowerCase()}${b.toLowerCase()}.example.gov/">City${a}${b}</a></div></li>`;
    }).join('');
    const ok = await readNeLonmWebsites(
      mockContext({ [NE_LONM_WEBSITES_URL]: { status: 200, body: `<ul>${items}</ul>` } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.rows).toBe(210);
      expect(ok.counts.droppedContact).toBe(0);
      expect(ok.rows[0]?.unit.kind).toBe('city');
    }
  });
});
