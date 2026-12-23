import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VT_MUNICIPAL_WEBSITES,
  VT_MUNICIPAL_WEBSITES_URL,
  parseVtMunicipalWebsitesJson,
  readVtMunicipalWebsites,
} from './vt-websites.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Vermont municipal websites Socrata adapter', () => {
  it('parses valid town and city websites, allows town.vermont.gov, and skips NULL/social/gores', () => {
    const json = JSON.stringify([
      {
        town_name: 'Montpelier',
        county: 'Washington',
        type: 'City',
        url: 'http://montpelier-vt.org/',
      },
      {
        town_name: 'Landgrove',
        county: 'Bennington',
        type: 'Town',
        url: 'http://landgrove.vermont.gov',
      },
      { town_name: 'Ferdinand', county: 'Essex', type: 'Town', url: 'NULL' },
      { town_name: "Avery's Gore", county: 'Essex', type: 'NULL', url: 'https://example.org/' },
      {
        town_name: 'Barton',
        county: 'Orleans',
        type: 'Town',
        url: 'http://sites.google.com/site/barton/',
      },
      {
        town_name: 'State Portal',
        county: 'Washington',
        type: 'Town',
        url: 'https://www.vermont.gov/',
      },
    ]);

    const parsed = parseVtMunicipalWebsitesJson(
      json,
      { sourceUrl: VT_MUNICIPAL_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.unitSite])).toEqual([
      ['Landgrove', 'town', 'Bennington County', 'https://landgrove.vermont.gov'],
      ['Montpelier', 'city', 'Washington County', 'https://montpelier-vt.org/'],
    ]);
    expect(parsed?.unread).toEqual([
      'Barton (Town) -> http://sites.google.com/site/barton/',
      'State Portal (Town) -> https://www.vermont.gov/',
    ]);
  });

  it('fails closed when JSON is malformed or below the minimum website count', async () => {
    const ctx = mockContext({
      [VT_MUNICIPAL_WEBSITES_URL]: {
        status: 200,
        body: JSON.stringify([
          { town_name: 'Derby', county: 'Orleans', type: 'Town', url: 'http://derbyvt.org/' },
        ]),
      },
    });
    expect(await readVtMunicipalWebsites(ctx)).toEqual({
      kind: 'format',
      directory: VT_MUNICIPAL_WEBSITES.key,
      url: VT_MUNICIPAL_WEBSITES_URL,
    });
  });
});
