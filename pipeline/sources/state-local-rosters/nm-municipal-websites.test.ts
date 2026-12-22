import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NM_MUNICIPAL_WEBSITES,
  NM_MUNICIPAL_WEBSITES_URL,
  officialNmMunicipalUrl,
  parseNmMunicipalWebsitesHtml,
  readNmMunicipalWebsites,
} from './nm-municipal-websites.ts';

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

describe('New Mexico SOS Municipal Websites adapter', () => {
  it('validates municipal hosts and rejects county domains, phone numbers, and state portals', () => {
    expect(officialNmMunicipalUrl('https://www.gallupnm.gov/148/City-Clerk', 'Gallup')).toBe(
      'https://www.gallupnm.gov/',
    );
    expect(officialNmMunicipalUrl('https://rrnm.gov/', 'Rio Rancho')).toBe('https://rrnm.gov/');
    expect(officialNmMunicipalUrl('http://www.donaanacounty.org/clerk', 'Lovington')).toBeNull();
    expect(officialNmMunicipalUrl('575-555-0199', 'Taos Ski Valley')).toBeNull();
    expect(officialNmMunicipalUrl('https://www.sos.nm.gov/', 'Santa Fe')).toBeNull();
  });

  it('parses municipal websites with county disambiguation and drops clerk names and contact PII', async () => {
    const html = `
      <div>
        <h3>City of Gallup</h3>
        <h4>McKinley County</h4>
        <p>Clerk: Alex Mercer<br />100 Main St<br />Phone: 505-555-0100<br />Website: <a href="https://www.gallupnm.gov/148/City-Clerk">https://www.gallupnm.gov/148/City-Clerk</a><br />Email: <a href="mailto:clerk@gallupnm.gov">clerk@gallupnm.gov</a></p>
        <hr />
        <h3>Town of Taos</h3>
        <h4>Taos County</h4>
        <p>Clerk: Jordan Vance<br />Website: <a href="https://www.taosgov.com/">https://www.taosgov.com/</a></p>
        <hr />
        <h3>City of Lovington</h3>
        <h4>Lea County</h4>
        <p>Clerk: Morgan Ellis<br />Website: <a href="http://www.donaanacounty.org/clerk">http://www.donaanacounty.org/clerk</a></p>
        <hr />
        <h3>Village of Taos Ski Valley</h3>
        <h4>Taos County</h4>
        <p>Clerk: Taylor Quinn<br />Website: <a href="575-555-0199">575-555-0199</a></p>
      </div>
    `;
    const parsed = parseNmMunicipalWebsitesHtml(html, {
      sourceUrl: NM_MUNICIPAL_WEBSITES_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.unitSite, r.holder]),
    ).toEqual([
      ['Gallup', 'city', 'McKinley', 'https://www.gallupnm.gov/', null],
      ['Taos', 'town', 'Taos', 'https://www.taosgov.com/', null],
    ]);

    const ctx = mockContext({ [NM_MUNICIPAL_WEBSITES_URL]: { status: 200, body: html } });
    const read = await readNmMunicipalWebsites(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(NM_MUNICIPAL_WEBSITES.key);
      // Contact-bearing unread entries must be scrubbed before returning.
      expect(read.unreadLines.some((line) => line.includes('555-0199'))).toBe(false);
    }
  });
});
