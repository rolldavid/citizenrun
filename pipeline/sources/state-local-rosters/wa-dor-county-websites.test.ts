import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_DOR_COUNTY_WEBSITES,
  WA_DOR_COUNTY_WEBSITES_URL,
  officialWaCountyLinks,
  parseWaDorCountyWebsites,
  readWaDorCountyWebsites,
} from './wa-dor-county-websites.ts';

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

describe('Washington DOR county websites adapter', () => {
  it('separates primary county roots from dedicated tax portals', () => {
    expect(officialWaCountyLinks('http://www.examplecountywa.gov/assessor')).toEqual({
      unitSite: 'https://www.examplecountywa.gov/',
      officePage: 'https://www.examplecountywa.gov/assessor',
    });
    expect(officialWaCountyLinks('https://clark.wa.gov/assessor')).toEqual({
      unitSite: 'https://clark.wa.gov/',
      officePage: 'https://clark.wa.gov/assessor',
    });
    expect(officialWaCountyLinks('https://examplecountytax.com/')).toEqual({
      unitSite: null,
      officePage: 'https://examplecountytax.com/',
    });
  });

  it('parses county table rows into normalized Washington county website rows', () => {
    const html = `
      <table>
        <tr><th>County</th><th>Assessor</th><th>Treasurer</th></tr>
        <tr>
          <td>GRAYS HARBOR</td>
          <td><a href="https://graysharbor.us/assessor">Assessor</a></td>
          <td><a href="https://graysharbor.us/treasurer">Treasurer</a></td>
        </tr>
        <tr>
          <td>BENTON</td>
          <td><a href="https://www.bentoncountywa.gov/assessor">Assessor</a></td>
          <td><a href="https://bentoncountytax.com/">Treasurer</a></td>
        </tr>
      </table>
    `;
    const parsed = parseWaDorCountyWebsites(
      html,
      { sourceUrl: WA_DOR_COUNTY_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite, r.officePage])).toEqual([
      [
        'Benton County',
        'https://www.bentoncountywa.gov/',
        'https://www.bentoncountywa.gov/assessor',
      ],
      ['Grays Harbor County', 'https://graysharbor.us/', 'https://graysharbor.us/assessor'],
    ]);
  });

  it('fails closed when fewer than all 39 Washington counties are present', async () => {
    const html = `<table><tr><td>ADAMS</td><td><a href="https://co.adams.wa.us/assessor">Assessor</a></td></tr></table>`;
    const ctx = mockContext({ [WA_DOR_COUNTY_WEBSITES_URL]: { status: 200, body: html } });
    expect(await readWaDorCountyWebsites(ctx)).toEqual({
      kind: 'format',
      directory: WA_DOR_COUNTY_WEBSITES.key,
      url: WA_DOR_COUNTY_WEBSITES_URL,
    });
  });
});
