import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VA_VASWCD_WEBSITES,
  VA_VASWCD_WEBSITES_URL,
  officialVaSwcdUrl,
  parseVaVaswcdWebsitesHtml,
  readVaVaswcdWebsites,
} from './va-conservation-websites.ts';
import { rowCarriesContact } from './types.ts';

function mockContext(body: string | null): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (body === null) return Promise.resolve({ kind: 'error', status: 500 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

const SAMPLE_HTML = `<!doctype html><html><body>
<table>
  <tr><th>County/City</th><th>Corresponding SWCD</th></tr>
  <tr><td>Cedar Co.</td><td><a href="http://www.cedarswcd.org/">Cedar Valley SWCD</a></td></tr>
  <tr><td>Oak Co.</td><td><a href="https://www.riverswcd.org/">River Basin SWCD</a></td></tr>
  <tr><td>Pine Co.</td><td><a href="https://www.riverswcd.org/">River Basin SWCD</a></td></tr>
  <tr><td>Maple Co.</td><td><a href="https://www.facebook.com/mapleswcd">Maple SWCD</a></td></tr>
</table>
</body></html>`;

describe('Virginia VASWCD Soil and Water Conservation District Websites adapter', () => {
  it('validates official SWCD websites and rejects Facebook pages', () => {
    expect(officialVaSwcdUrl('http://www.cedarswcd.org/')).toBe('https://www.cedarswcd.org/');
    expect(officialVaSwcdUrl('https://www.facebook.com/mapleswcd')).toBeNull();
    expect(officialVaSwcdUrl('https://vaswcd.org/about')).toBeNull();
  });

  it('deduplicates multi-county SWCDs, preserves single-county names, and drops social media links', () => {
    const parsed = parseVaVaswcdWebsitesHtml(SAMPLE_HTML, {
      sourceUrl: VA_VASWCD_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual(['Maple SWCD | https://www.facebook.com/mapleswcd']);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      [
        'Cedar Valley Soil and Water Conservation District',
        'Cedar County',
        'https://www.cedarswcd.org/',
      ],
      ['River Basin Soil and Water Conservation District', null, 'https://www.riverswcd.org/'],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads through the fetcher cleanly', async () => {
    const res = await readVaVaswcdWebsites(mockContext(SAMPLE_HTML));
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(VA_VASWCD_WEBSITES.key);
      expect(res.counts).toEqual({
        documents: 1,
        rows: 2,
        holders: 0,
        droppedContact: 0,
        unread: 1,
      });
    }
  });
});
