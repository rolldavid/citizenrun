import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_COUNTY_CLERKS_URL,
  NJ_DOS_COUNTY_CLERKS,
  njCountyClerkTitle,
  parseNjCountyClerks,
  readNjCountyClerks,
} from './nj-county-clerks.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
  <body>
    <div id="accordion">
      <div class="card">
        <div class="card-header"><a class="card-link" href="#c1">Atlantic County</a></div>
        <div class="card-body"><div class="row">
          <div class="col-sm-4"><p><strong>Superintendent of Elections</strong><br />Morgan Hale<br />Address: 100 Main St<br /><strong>555-100-2000</strong></p></div>
          <div class="col-sm-4"><p><strong>County Clerk</strong><br />Avery Mercer<br />Address: 200 Main St, Mays Landing, NJ 08330<br />Office Hours: 8:30am-4:00pm<br /><strong>555-100-2001</strong><br />(FAX) 555-100-2002<br />Website: <a href="//www.atlanticcountyclerk.org/">www.atlanticcountyclerk.org</a></p></div>
          <div class="col-sm-4"><p><strong>Board of Elections</strong><br />Address: 300 Main St</p></div>
        </div></div>
      </div>
      <div class="card">
        <div class="card-header"><a class="card-link" href="#c2">Bergen County</a></div>
        <div class="card-body"><div class="row">
          <div class="col-sm-4"><p><strong>County Clerk<br /></strong>Jordan S. Vance<br />Address: 100 Plaza<br />Website: <a href="https://www.bergencountyclerk.gov/">bergencountyclerk.gov</a></p></div>
        </div></div>
      </div>
      <div class="card">
        <div class="card-header"><a class="card-link" href="#c3">Ocean County</a></div>
        <div class="card-body"><div class="row">
          <div class="col-sm-4"><p><strong>County Clerk</strong><br />Quinn Caldwell, Acting County Clerk<br />Website: <a href="http://www.oceancountyclerk.com/">oceancountyclerk.com</a></p></div>
        </div></div>
      </div>
      <div class="card">
        <div class="card-header"><a class="card-link" href="#c4">Warren County</a></div>
        <div class="card-body"><div class="row">
          <div class="col-sm-4"><p><strong>County Clerk</strong><br />Vacant<br />Address: 400 Main St</p></div>
        </div></div>
      </div>
    </div>
  </body>
</html>`;

describe('nj-county-clerks', () => {
  it('maps NJ County Clerk rows to exact template titles', () => {
    expect(njCountyClerkTitle('Atlantic County', 'County Clerk')).toBe('Atlantic County Clerk');
    expect(njCountyClerkTitle('Cape May County', 'County Clerk')).toBe('Cape May County Clerk');
    expect(njCountyClerkTitle('Atlantic County', 'Sheriff')).toBeNull();
    expect(njCountyClerkTitle('Atlantic', 'County Clerk')).toBeNull();
  });

  it('extracts sitting elected County Clerks, excludes Acting/Vacant and drops all contact PII', () => {
    const parsed = parseNjCountyClerks(SAMPLE_HTML, {
      sourceUrl: NJ_COUNTY_CLERKS_URL,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.unread).toEqual([]);

    expect(parsed?.rows[0]).toMatchObject({
      directory: NJ_DOS_COUNTY_CLERKS.key,
      unit: { state: 'NJ', name: 'Atlantic County', kind: 'county', county: null },
      officeTitle: 'County Clerk',
      selection: 'elected',
      officePage: 'https://www.atlanticcountyclerk.org/',
      holder: { full: 'Avery Mercer', first: 'Avery', middle: null, last: 'Mercer' },
    });
    expect(parsed?.rows[0]?.quote).not.toMatch(/555|Main St|08330/u);

    expect(parsed?.rows[1]).toMatchObject({
      unit: { state: 'NJ', name: 'Bergen County', kind: 'county', county: null },
      officePage: 'https://www.bergencountyclerk.gov/',
      holder: { full: 'Jordan S. Vance', first: 'Jordan', middle: 'S.', last: 'Vance' },
    });
  });

  it('reads through the fetcher with zero droppedContact', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NJ_COUNTY_CLERKS_URL]: {
        body: SAMPLE_HTML,
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-22T12:00:00.000Z') });

    const result = await readNjCountyClerks(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts).toEqual({
      documents: 1,
      rows: 2,
      holders: 2,
      droppedContact: 0,
      unread: 0,
    });
  });
});
