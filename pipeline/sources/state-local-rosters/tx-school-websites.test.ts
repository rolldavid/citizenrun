import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_ASKTED_SCHOOL_WEBSITES,
  TX_SCHOOL_WEBSITES_API_URL,
  TX_SCHOOL_WEBSITES_PAGE_URL,
  officialTxSchoolUrl,
  parseTxSchoolWebsitesJson,
  readTxSchoolWebsites,
} from './tx-school-websites.ts';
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
        if (body === null || req.url !== TX_SCHOOL_WEBSITES_API_URL) {
          return Promise.resolve({ kind: 'error', status: 404 });
        }
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

describe('Texas TEA AskTED Public School Districts Websites adapter', () => {
  it('validates official ISD domains and rejects blocked social/state hosts', () => {
    expect(officialTxSchoolUrl('www.sampleisd.org/home')).toBe('https://www.sampleisd.org/');
    expect(officialTxSchoolUrl('https://tea.texas.gov/districts')).toBeNull();
    expect(officialTxSchoolUrl('https://www.facebook.com/sampleisd')).toBeNull();
  });

  it('parses grouped INDEPENDENT district rows and excludes charter rows', () => {
    const payload = [
      {
        district_name: 'CEDAR GROVE ISD',
        county_name: 'HILL COUNTY',
        district_type: 'INDEPENDENT',
        district_web_page_address: 'www.cedargroveisd.org',
      },
      {
        district_name: 'RIVER-VALLEY CISD',
        county_name: 'TRAVIS COUNTY',
        district_type: 'INDEPENDENT',
        district_web_page_address: 'http://www.rivervalleycisd.net/index.html',
      },
      {
        district_name: 'EXAMPLE CHARTER ACADEMY',
        county_name: 'TRAVIS COUNTY',
        district_type: 'CHARTER',
        district_web_page_address: 'www.examplecharter.org',
      },
    ];
    const parsed = parseTxSchoolWebsitesJson(payload, {
      sourceUrl: TX_SCHOOL_WEBSITES_PAGE_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      ['Cedar Grove ISD', 'Hill County', 'https://www.cedargroveisd.org/'],
      ['River-Valley CISD', 'Travis County', 'https://www.rivervalleycisd.net/'],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads through the fetcher cleanly', async () => {
    const payload = [
      {
        district_name: 'CEDAR GROVE ISD',
        county_name: 'HILL COUNTY',
        district_type: 'INDEPENDENT',
        district_web_page_address: 'www.cedargroveisd.org',
      },
    ];
    const res = await readTxSchoolWebsites(mockContext(JSON.stringify(payload)));
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(TX_ASKTED_SCHOOL_WEBSITES.key);
      expect(res.counts).toEqual({
        documents: 1,
        rows: 1,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
    }
  });
});
