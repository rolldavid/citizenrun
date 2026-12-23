import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WV_WVML_MUNICIPAL_WEBSITES,
  WV_WVML_MUNICIPAL_WEBSITES_URL,
  officialWvMunicipalUrl,
  parseWvWvmlMunicipalWebsitesHtml,
  readWvWvmlMunicipalWebsites,
} from './wv-wvml-municipal-websites.ts';

function mockContext(body: string): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        const key = `mock:${req.url}`;
        store.set(key, new TextEncoder().encode(body));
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

describe('West Virginia WVML Member Cities Websites adapter', () => {
  it('filters out Wikipedia and social media links while keeping official municipal portals', async () => {
    expect(
      officialWvMunicipalUrl('https://en.wikipedia.org/wiki/Ridgeley,_West_Virginia'),
    ).toBeNull();
    expect(officialWvMunicipalUrl('http://www.aldersonwv.org/')).toBe(
      'https://www.aldersonwv.org/',
    );
    expect(officialWvMunicipalUrl('http://www.local.wv.gov/albright/Pages/default.aspx')).toBe(
      'https://www.local.wv.gov/albright/Pages/default.aspx',
    );

    const html = `
      <table>
        <tr class="tabrow">
          <td class="tabcol"><a href="http://www.aldersonwv.org/">Alderson</a></td>
          <td class="tabcol"><a href="https://en.wikipedia.org/wiki/Anawalt,_West_Virginia">Anawalt</a></td>
          <td class="tabcol"><a href="http://www.local.wv.gov/albright/Pages/default.aspx">Albright</a></td>
        </tr>
      </table>
    `;
    const parsed = parseWvWvmlMunicipalWebsitesHtml(html, {
      sourceUrl: WV_WVML_MUNICIPAL_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Albright', 'https://www.local.wv.gov/albright/Pages/default.aspx'],
      ['Alderson', 'https://www.aldersonwv.org/'],
    ]);

    const read = await readWvWvmlMunicipalWebsites(mockContext(html));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(WV_WVML_MUNICIPAL_WEBSITES.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
