import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_DOR_API_URL,
  FL_DOR_SOURCE_PAGE,
  FL_DOR_WEBSITES,
  officialFlCountyRoot,
  officialFlOfficeUrl,
  parseFlDorWebsites,
  readFlDorWebsites,
} from './fl-dor-websites.ts';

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

describe('Florida Department of Revenue County Officials Websites adapter', () => {
  it('validates official county roots and office URLs while blocking third-party aggregators', () => {
    expect(officialFlOfficeUrl('http://www.acpafl.org/')).toBe('https://www.acpafl.org/');
    expect(officialFlOfficeUrl('http://www.qpublic.net/calhoun/')).toBeNull();
    expect(
      officialFlCountyRoot([
        'http://alachuacounty.us/Depts/Clerk/VAB/Pages/ValueAdjustmentBoard.aspx',
      ]),
    ).toBe('https://alachuacounty.us/');
    expect(officialFlCountyRoot(['https://taxcollector.charlottecountyfl.gov/'])).toBe(
      'https://charlottecountyfl.gov/',
    );
    expect(officialFlCountyRoot(['https://claycounty.novusagenda.com/Boards.aspx'])).toBeNull();
  });

  it('parses county websites and Property Appraiser / Tax Collector office pages cleanly', () => {
    const payload = {
      d: {
        results: [
          {
            Title: 'Alachua',
            PALink: 'http://www.acpafl.org/',
            TCLink: 'http://www.alachuacollector.com/',
            VABLink: 'http://alachuacounty.us/Depts/Clerk/VAB/Pages/ValueAdjustmentBoard.aspx',
          },
          {
            Title: 'Calhoun',
            PALink: 'http://www.qpublic.net/calhoun/',
            TCLink: 'http://www.calhouncountytaxcollector.com/',
            VABLink: 'https://www.calhounclerk.com/value-adjustment-board/',
          },
          {
            Title: 'Miami-Dade',
            PALink: 'https://www.miamidade.gov/pa/',
            TCLink: 'https://www.miamidade.gov/taxcollector/',
            VABLink: 'https://www.miamidadeclerk.gov/clerk/vab.page',
          },
        ],
      },
    };
    const parsed = parseFlDorWebsites(
      payload,
      { sourceUrl: FL_DOR_SOURCE_PAGE, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.unitSite, r.officePage])).toEqual(
      [
        ['Alachua County', null, 'https://alachuacounty.us/', null],
        ['Alachua County', 'Property Appraiser', null, 'https://www.acpafl.org/'],
        ['Alachua County', 'Tax Collector', null, 'https://www.alachuacollector.com/'],
        ['Calhoun County', 'Tax Collector', null, 'https://www.calhouncountytaxcollector.com/'],
        ['Miami-Dade County', null, 'https://www.miamidade.gov/', null],
        ['Miami-Dade County', 'Property Appraiser', null, 'https://www.miamidade.gov/pa/'],
        ['Miami-Dade County', 'Tax Collector', null, 'https://www.miamidade.gov/taxcollector/'],
      ],
    );
  });

  it('fails closed when the SharePoint list does not have all 67 counties', async () => {
    const ctx = mockContext({
      [FL_DOR_API_URL]: {
        status: 200,
        body: JSON.stringify({
          d: { results: [{ Title: 'Alachua', PALink: 'https://www.acpafl.org/' }] },
        }),
      },
    });
    expect(await readFlDorWebsites(ctx)).toEqual({
      kind: 'format',
      directory: FL_DOR_WEBSITES.key,
      url: FL_DOR_SOURCE_PAGE,
    });
  });
});
