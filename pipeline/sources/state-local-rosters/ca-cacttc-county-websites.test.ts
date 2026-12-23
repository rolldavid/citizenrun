import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_CACTTC_COUNTY_WEBSITES,
  CA_CACTTC_URL,
  officialCaCountyUrl,
  parseCaCacttcCountyWebsitesHtml,
  readCaCacttcCountyWebsites,
} from './ca-cacttc-county-websites.ts';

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

describe('California CACTTC county websites adapter', () => {
  it('validates county root URLs and rejects tax-only subdomains', () => {
    expect(officialCaCountyUrl('https://www.buttecounty.example.gov/830/Treasurer')).toBe(
      'https://www.buttecounty.example.gov/',
    );
    expect(officialCaCountyUrl('https://ttc.lacounty.example.gov/')).toBeNull();
    expect(officialCaCountyUrl('https://www.cacttc.org/about')).toBeNull();
  });

  it('parses California county links into normalized county root origins', () => {
    const html = `
      <div>
        <a href="https://www.buttecounty.example.gov/830/Treasurer">Butte</a>,
        <a href="http://www.lakecounty.example.gov/1112/Treasurer">Lake</a>,
        <a href="https://ttc.alameda.example.gov/">Alameda</a>,
        <a href="https://www.example.org/about">About Us</a>
      </div>
    `;
    const parsed = parseCaCacttcCountyWebsitesHtml(
      html,
      { sourceUrl: CA_CACTTC_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Butte County', 'https://www.buttecounty.example.gov/'],
      ['Lake County', 'https://www.lakecounty.example.gov/'],
    ]);
    expect(parsed?.unread).toEqual(['office_subdomain:Alameda County']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `<a href="https://www.buttecounty.example.gov/">Butte</a>`;
    const ctx = mockContext({ [CA_CACTTC_URL]: { status: 200, body: html } });
    expect(await readCaCacttcCountyWebsites(ctx)).toEqual({
      kind: 'format',
      directory: CA_CACTTC_COUNTY_WEBSITES.key,
      url: CA_CACTTC_URL,
    });
  });
});
