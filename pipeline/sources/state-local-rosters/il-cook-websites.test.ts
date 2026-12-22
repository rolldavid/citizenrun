import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_COOK_WEBSITES,
  IL_COOK_WEBSITES_DATASET,
  IL_COOK_WEBSITES_METADATA_URL,
  IL_COOK_WEBSITES_RESOURCE_URL,
  IL_COOK_WEBSITES_SOURCE_PAGE,
  normalizeCookMunicipalityName,
  officialCookMunicipalUrl,
  parseCookMunicipalWebsites,
  readCookMunicipalWebsites,
} from './il-cook-websites.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-21',
    now: new Date('2026-12-21T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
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

describe('Cook County Illinois municipal websites adapter', () => {
  it('validates official municipal hosts and rejects third-party directories', () => {
    expect(officialCookMunicipalUrl('http://www.villageofalsip.org/', 'Alsip')).toBe(
      'https://www.villageofalsip.org/',
    );
    expect(officialCookMunicipalUrl('https://www.barrington-il.gov/', 'Barrington')).toBe(
      'https://www.barrington-il.gov/',
    );
    expect(officialCookMunicipalUrl('http://www.vah.com', 'Arlington Heights')).toBe(
      'https://www.vah.com',
    );
    expect(officialCookMunicipalUrl('http://www.vbg.org/', 'Buffalo Grove')).toBe(
      'https://www.vbg.org/',
    );
    expect(officialCookMunicipalUrl('http://www.hpil.org', 'Hanover Park')).toBe(
      'https://www.hpil.org',
    );
    expect(officialCookMunicipalUrl('https://www.vok.org/', 'Kenilworth')).toBe(
      'https://www.vok.org/',
    );
    expect(officialCookMunicipalUrl('http://www.cityrm.org', 'Rolling Meadows')).toBe(
      'https://www.cityrm.org',
    );
    expect(officialCookMunicipalUrl('http://www.elkgrove.com/', 'Elk Grove Village')).toBe(
      'https://www.elkgrove.com/',
    );
    expect(
      officialCookMunicipalUrl(
        'http://www.yellowpages.com/ford-heights-il/mip/123',
        'Ford Heights',
      ),
    ).toBeNull();
    expect(officialCookMunicipalUrl('https://www.facebook.com/oakpark', 'Oak Park')).toBeNull();
    expect(officialCookMunicipalUrl('https://www.cookcountyil.gov/', 'Chicago')).toBeNull();
  });

  it('normalizes known dataset spelling errors and parses deduplicated sorted rows', () => {
    expect(normalizeCookMunicipalityName('Evergreeen Park')).toBe('Evergreen Park');
    const parsed = parseCookMunicipalWebsites(
      [
        { municipality: 'Oak Park', url: { url: 'http://www.oak-park.us/' } },
        { municipality: 'Evergreeen Park', url: { url: 'http://www.evergreenpark-ill.com/' } },
        { municipality: 'Ford Heights', url: { url: 'http://www.yellowpages.com/ford-heights' } },
        { municipality: 'Forest View' },
        { municipality: 'Oak Park', url: { url: 'https://www.oak-park.us/dup' } },
      ],
      { sourceUrl: IL_COOK_WEBSITES_SOURCE_PAGE, readOn: '2026-12-21', asOf: '2025-08-12' },
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.unitSite])).toEqual([
      ['Evergreen Park', 'city', 'Cook', 'https://www.evergreenpark-ill.com/'],
      ['Oak Park', 'city', 'Cook', 'https://www.oak-park.us/'],
    ]);
    expect(parsed?.rows[0]?.asOf).toBe('2025-08-12');
    expect(parsed?.rows[0]?.holder).toBeNull();
  });

  it('fails closed on non-public-domain metadata or malformed payloads', async () => {
    const badMeta = mockContext({
      [IL_COOK_WEBSITES_METADATA_URL]: {
        status: 200,
        body: JSON.stringify({
          id: IL_COOK_WEBSITES_DATASET,
          licenseId: 'RESTRICTED',
          rowsUpdatedAt: 1755017137,
        }),
      },
    });
    expect(await readCookMunicipalWebsites(badMeta)).toEqual({
      kind: 'format',
      directory: IL_COOK_WEBSITES.key,
      url: IL_COOK_WEBSITES_SOURCE_PAGE,
    });

    const okCtx = mockContext({
      [IL_COOK_WEBSITES_METADATA_URL]: {
        status: 200,
        body: JSON.stringify({
          id: IL_COOK_WEBSITES_DATASET,
          licenseId: 'PUBLIC_DOMAIN',
          rowsUpdatedAt: 1755017137,
        }),
      },
      [IL_COOK_WEBSITES_RESOURCE_URL]: {
        status: 200,
        body: JSON.stringify([
          { municipality: 'Evanston', url: { url: 'https://www.cityofevanston.org/' } },
        ]),
      },
    });
    const res = await readCookMunicipalWebsites(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.counts).toEqual({
        documents: 2,
        rows: 1,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
      expect(res.rows[0]?.asOf).toBe('2025-08-12');
    }
  });
});
