import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ND_NDACO_COUNTY_WEBSITES,
  ND_NDACO_COUNTY_WEBSITES_URL,
  parseNdNdacoCountyWebsites,
  readNdNdacoCountyWebsites,
  unwrapNdacoDocumentWrite,
} from './nd-ndaco-county-websites.ts';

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
          contentType: 'application/javascript',
        });
      },
    },
  } as unknown as RunContext;
}

describe('North Dakota NDACo County Websites adapter', () => {
  const sampleJs = `document.write('<h1 id=\\"countyName\\">Barnes County</h1><article class=\\"cdetail\\"><div class=\\"conty_info\\"><p>230 4th St NW</p><p><a href=\\"http://www.co.barnes.nd.us\\">www.co.barnes.nd.us</a></p></div></article><h1 id=\\"countyName\\">Burleigh County</h1><article class=\\"cdetail\\"><div class=\\"conty_info\\"><p><a href=\\"https://burleigh.gov/\\">burleigh.gov</a></p></div></article>');`;

  it('unwraps document.write and extracts validated official county websites', async () => {
    expect(unwrapNdacoDocumentWrite(sampleJs)).toContain('Barnes County');
    const parsed = parseNdNdacoCountyWebsites(sampleJs, {
      sourceUrl: ND_NDACO_COUNTY_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Barnes County', 'https://www.co.barnes.nd.us/'],
      ['Burleigh County', 'https://burleigh.gov/'],
    ]);

    const read = await readNdNdacoCountyWebsites(mockContext(sampleJs));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(ND_NDACO_COUNTY_WEBSITES.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
