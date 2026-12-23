import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_OSPI_SCHOOL_WEBSITES,
  WA_OSPI_SCHOOL_WEBSITES_URL,
  officialWaSchoolUrl,
  parseWaOspiSchoolPage,
  readWaOspiSchoolWebsites,
} from './wa-school-websites.ts';
import { rowCarriesContact } from './types.ts';

function mockContext(responses: Readonly<Record<string, string>>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const body = responses[req.url];
        if (body === undefined) return Promise.resolve({ kind: 'error', status: 404 });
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

const PAGE_0 = `<!doctype html><html><body>
<table>
  <thead><tr><th>District or Entity</th><th>ESD</th><th>Address</th></tr></thead>
  <tbody>
    <tr><td><a href="http://www.cedar.k12.wa.us/">Cedar Valley</a></td><td>101</td><td>100 Main St Cedar, WA 98000</td></tr>
    <tr><td><a href="https://www.charter-example.org/">Example Charter</a></td><td>Washington State Charter School Commission</td><td>200 Oak St</td></tr>
    <tr><td><a href="https://ospi.k12.wa.us/">OSPI</a></td><td>OSPI</td><td>300 State Ave</td></tr>
  </tbody>
</table>
<nav><a href="?page=1">Next</a></nav>
</body></html>`;

const PAGE_1 = `<!doctype html><html><body>
<table>
  <thead><tr><th>District or Entity</th><th>ESD</th><th>Address</th></tr></thead>
  <tbody>
    <tr><td><a href="https://www.pine.wednet.edu/">Pine Ridge</a></td><td>189</td><td>400 Pine Rd Pine, WA 98223</td></tr>
  </tbody>
</table>
</body></html>`;

describe('Washington OSPI Public School Districts Websites adapter', () => {
  it('allows district *.k12.wa.us hosts while blocking ospi.k12.wa.us and social hosts', () => {
    expect(officialWaSchoolUrl('http://www.cedar.k12.wa.us/home')).toBe(
      'https://www.cedar.k12.wa.us/',
    );
    expect(officialWaSchoolUrl('https://ospi.k12.wa.us/about')).toBeNull();
    expect(officialWaSchoolUrl('https://www.facebook.com/cedarsd')).toBeNull();
  });

  it('parses numeric ESD school districts and drops charter schools and street addresses', () => {
    const parsed = parseWaOspiSchoolPage(PAGE_0, {
      sourceUrl: `${WA_OSPI_SCHOOL_WEBSITES_URL}?page=0`,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.maxPage).toBe(1);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Cedar Valley School District', 'https://www.cedar.k12.wa.us/'],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('paginates across pages and deduplicates results with zero dropped contact', async () => {
    const ctx = mockContext({
      [`${WA_OSPI_SCHOOL_WEBSITES_URL}?page=0`]: PAGE_0,
      [`${WA_OSPI_SCHOOL_WEBSITES_URL}?page=1`]: PAGE_1,
    });
    const res = await readWaOspiSchoolWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(WA_OSPI_SCHOOL_WEBSITES.key);
      expect(res.counts).toEqual({
        documents: 2,
        rows: 2,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
      expect(res.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
        ['Cedar Valley School District', 'https://www.cedar.k12.wa.us/'],
        ['Pine Ridge School District', 'https://www.pine.wednet.edu/'],
      ]);
    }
  });
});
