import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MI_MAC_COUNTY_WEBSITES,
  MI_MAC_COUNTY_WEBSITES_URL,
  parseMiMacCountyWebsitesHtml,
  readMiMacCountyWebsites,
} from './mi-mac-county-websites.ts';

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

describe('Michigan MAC County Websites adapter', () => {
  it('parses official Michigan county links and ignores self/social links', async () => {
    const html = `
      <p>
        <a href="http://www.alconacountymi.com/">Alcona County</a>
        <a href="https://www.baycounty-mi.gov/home">Bay County</a>
        <a href="https://micounties.org/about">About County</a>
      </p>
    `;
    const parsed = parseMiMacCountyWebsitesHtml(html, {
      sourceUrl: MI_MAC_COUNTY_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Alcona County', 'https://www.alconacountymi.com/'],
      ['Bay County', 'https://www.baycounty-mi.gov/'],
    ]);

    const read = await readMiMacCountyWebsites(mockContext(html));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(MI_MAC_COUNTY_WEBSITES.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
