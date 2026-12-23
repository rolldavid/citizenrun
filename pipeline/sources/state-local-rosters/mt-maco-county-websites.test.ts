import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MT_MACO_COUNTY_WEBSITES,
  MT_MACO_WEBSITES_URL,
  normalizeMtCounty,
  parseMtMacoCountyWebsites,
  readMtMacoCountyWebsites,
} from './mt-maco-county-websites.ts';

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

describe('mt-maco-county-websites', () => {
  it('normalizes Montana county names including consolidated city-counties and Lewis & Clark', () => {
    expect(normalizeMtCounty('Anaconda-Deer Lodge')).toBe('Deer Lodge County');
    expect(normalizeMtCounty('Butte-Silver Bow')).toBe('Silver Bow County');
    expect(normalizeMtCounty('Lewis & Clark')).toBe('Lewis and Clark County');
    expect(normalizeMtCounty('Beaverhead')).toBe('Beaverhead County');
  });

  it('parses Montana county websites and upgrades http to https origins while skipping social links', async () => {
    const html = `
      <table><tbody>
        <tr><td><h5>County</h5></td><td><h5>Website</h5></td></tr>
        <tr><td><strong>Beaverhead</strong></td><td><a href="http://beaverheadcountymt.gov/home">www.beaverheadcountymt.gov</a></td></tr>
        <tr><td><strong>Anaconda-Deer Lodge</strong></td><td><a href="http://www.adlc.us">www.adlc.us</a></td></tr>
        <tr><td><strong>Blaine</strong></td><td><a href="https://www.facebook.com/blainecounty">Facebook</a></td></tr>
      </tbody></table>
    `;

    const parsed = parseMtMacoCountyWebsites(html, {
      sourceUrl: MT_MACO_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.unread).toBe(1);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Beaverhead County', 'https://beaverheadcountymt.gov/'],
      ['Deer Lodge County', 'https://www.adlc.us/'],
    ]);

    const ctx = mockContext({ [MT_MACO_WEBSITES_URL]: html });
    const res = await readMtMacoCountyWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(MT_MACO_COUNTY_WEBSITES.key);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
