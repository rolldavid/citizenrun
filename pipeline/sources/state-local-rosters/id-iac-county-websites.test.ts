import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ID_IAC_COUNTY_WEBSITES,
  ID_IAC_COUNTY_WEBSITES_URL,
  parseIdIacCountyWebsitesHtml,
  readIdIacCountyWebsites,
} from './id-iac-county-websites.ts';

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

describe('Idaho IAC County Websites adapter', () => {
  it('parses Idaho county headings and normalized official root URLs', async () => {
    const html = `
      <div class="ugb-block-content">
        <h4 class="ugb-expand__title">Ada</h4>
        <div class="ugb-expand__less-text"><p><a href="https://adacounty.id.gov/commissioners/">https://adacounty.id.gov/</a></p></div>
      </div>
      <div class="ugb-block-content">
        <h4 class="ugb-expand__title">Adams</h4>
        <div class="ugb-expand__less-text"><p><a href="https://co.adams.id.us/">https://co.adams.id.us/</a></p></div>
      </div>
    `;
    const parsed = parseIdIacCountyWebsitesHtml(html, {
      sourceUrl: ID_IAC_COUNTY_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Ada County', 'https://adacounty.id.gov/'],
      ['Adams County', 'https://co.adams.id.us/'],
    ]);

    const read = await readIdIacCountyWebsites(mockContext(html));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(ID_IAC_COUNTY_WEBSITES.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
