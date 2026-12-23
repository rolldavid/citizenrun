import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_MUNICIPAL_WEBSITES,
  TX_MUNICIPAL_WEBSITES_URL,
  normalizeTxMuniName,
  normalizeTxMuniRootUrl,
  parseTxMunicipalWebsitesJson,
  readTxMunicipalWebsites,
} from './tx-city-websites.ts';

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

describe('Texas municipal websites Socrata adapter', () => {
  it('normalizes city names and root origins while rejecting third-party hosts', () => {
    expect(normalizeTxMuniName('City of City of Hallsville')).toBe('Hallsville');
    expect(normalizeTxMuniName('City of COLEMAN')).toBe('Coleman');
    expect(normalizeTxMuniName('Town of Addison')).toBe('Addison');

    expect(normalizeTxMuniRootUrl('http://abilenetx.gov/home/showdocument?id=8916')).toBe(
      'https://abilenetx.gov/',
    );
    expect(normalizeTxMuniRootUrl('https://www.dropbox.com/s/1234/report.pdf')).toBeNull();
    expect(normalizeTxMuniRootUrl('https://cms5.revize.com/revize/example/hot.php')).toBeNull();
  });

  it('parses city and town websites, deduplicates repeated years, and excludes counties', () => {
    const json = JSON.stringify([
      {
        local_government_type: 'city',
        muni_name: 'City of Forney',
        www: { url: 'https://www.forneytx.gov/588/Taxes' },
      },
      {
        local_government_type: 'city',
        muni_name: 'City of Forney',
        www: { url: 'https://www.forneytx.gov/999/Old' },
      },
      {
        local_government_type: 'town',
        muni_name: 'Town of Addison',
        www: { url: 'http://addisontexas.net/finance' },
      },
      {
        local_government_type: 'county',
        muni_name: 'Bastrop County',
        www: { url: 'https://www.co.bastrop.tx.us/page/fin' },
      },
      {
        local_government_type: 'city',
        muni_name: 'City of Eagle Lake',
        www: { url: 'https://www.dropbox.com/s/abc/hot.pdf' },
      },
    ]);

    const parsed = parseTxMunicipalWebsitesJson(
      json,
      { sourceUrl: TX_MUNICIPAL_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      ['Addison', 'town', 'https://addisontexas.net/'],
      ['Forney', 'city', 'https://www.forneytx.gov/'],
    ]);
    expect(parsed?.unread).toEqual(['Eagle Lake -> https://www.dropbox.com/s/abc/hot.pdf']);
  });

  it('fails closed when payload is below minimum expected city count', async () => {
    const ctx = mockContext({
      [TX_MUNICIPAL_WEBSITES_URL]: {
        status: 200,
        body: JSON.stringify([
          {
            local_government_type: 'city',
            muni_name: 'City of Forney',
            www: { url: 'https://www.forneytx.gov/' },
          },
        ]),
      },
    });
    expect(await readTxMunicipalWebsites(ctx)).toEqual({
      kind: 'format',
      directory: TX_MUNICIPAL_WEBSITES.key,
      url: TX_MUNICIPAL_WEBSITES_URL,
    });
  });
});
