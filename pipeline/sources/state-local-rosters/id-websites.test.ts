import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  ID_COUNTY_WEBSITES,
  ID_TAX_WEBSITES_URL,
  officialIdCountyUrl,
  parseIdCountyWebsites,
  readIdCountyWebsites,
} from './id-websites.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table>
  <thead>
    <tr><th>County</th><th>Assessor</th><th>Treasurer</th></tr>
  </thead>
  <tbody>
    <tr>
      <td>Cedar</td>
      <td><a href="https://cedarcounty.id.gov/assessor/">Cedar County Assessor</a></td>
      <td><a href="https://cedarcounty.id.gov/treasurer/">Cedar County Treasurer</a></td>
    </tr>
    <tr>
      <td>Meadow</td>
      <td><a href="http://www.meadowcounty.org/assessor">Meadow Assessor</a></td>
      <td><a href="https://facebook.com/meadowtreasurer">Social</a></td>
    </tr>
  </tbody>
</table>
</body></html>`;

describe('Idaho State Tax Commission county websites', () => {
  it('emits root county websites plus validated assessor and treasurer pages while rejecting social links', () => {
    const res = parseIdCountyWebsites(SAMPLE_HTML, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.unitSite, r.officePage])).toEqual([
      ['Cedar County', null, 'https://cedarcounty.id.gov/', null],
      ['Cedar County', 'County Assessor', null, 'https://cedarcounty.id.gov/assessor/'],
      ['Cedar County', 'County Treasurer', null, 'https://cedarcounty.id.gov/treasurer/'],
      ['Meadow County', null, 'https://www.meadowcounty.org/', null],
      ['Meadow County', 'County Assessor', null, 'https://www.meadowcounty.org/assessor'],
    ]);
  });

  it('rejects state portal, social, and unrelated commercial domains', () => {
    expect(officialIdCountyUrl('https://tax.idaho.gov/foo', 'Cedar County')).toBeNull();
    expect(officialIdCountyUrl('https://unrelated.com/tax', 'Cedar County')).toBeNull();
    expect(officialIdCountyUrl('https://cedarcounty.id.gov/tax', 'Cedar County')).toEqual({
      unitSite: 'https://cedarcounty.id.gov/',
      officePage: 'https://cedarcounty.id.gov/tax',
    });
  });

  it('fetches via RunContext and returns format on missing table', async () => {
    expect(parseIdCountyWebsites('<html><body>None</body></html>', '2026-12-22')).toEqual({
      kind: 'format',
      directory: ID_COUNTY_WEBSITES.key,
      url: ID_TAX_WEBSITES_URL,
    });
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [ID_TAX_WEBSITES_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-22T12:00:00Z'),
    });
    const res = await readIdCountyWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') expect(res.rows).toHaveLength(5);
  });
});
