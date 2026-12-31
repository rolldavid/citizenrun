import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_FIRE_DISTRICT_SITES,
  NJ_FIRE_DISTRICT_SITES_KEY,
  SOURCE_IDS,
  dropCrossDistrictContaminatedRosters,
  isNjFirePlaceholderUrl,
  loadNjFireDistrictSites,
  pageMatchesNjFireDistrict,
  parseNjFireDirectoryPage,
  parseNjFireDistrictPage,
  readNjFireDistrictSites,
  type NjFireDistrictSiteEntry,
} from './nj-fire-district-sites.ts';

function makeFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  pages: Readonly<Record<string, { readonly body: string; readonly finalUrl?: string }>>,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const hit = pages[req.url];
      if (!hit) {
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 404,
          contentType: 'text/html',
          bytes: 0,
          aborted: false,
        };
      }
      const bytes = Buffer.from(hit.body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: hit.finalUrl ?? req.url,
        status: 200,
        contentType: 'text/html',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('nj-fire-district-sites free directory and commissioner page reader', () => {
  it('loads the verified NJ fire district site list with zero ContactUs.aspx placeholders', async () => {
    expect(SOURCE_IDS).toEqual(['nj-fire-district-sites']);
    expect(NJ_FIRE_DISTRICT_SITES.key).toBe(NJ_FIRE_DISTRICT_SITES_KEY);

    const districts = await loadNjFireDistrictSites();
    expect(districts.length).toBeGreaterThanOrEqual(95);
    expect(districts.every((d) => !isNjFirePlaceholderUrl(d.url))).toBe(true);
    expect(districts.some((d) => d.sourceOrigin === 'free_directory')).toBe(true);
  });

  it('rejects ContactUs.aspx placeholders while allowing district-specific njfiredistricts.org pages', () => {
    expect(isNjFirePlaceholderUrl('https://www.njfiredistricts.org/ContactUs.aspx')).toBe(true);
    expect(isNjFirePlaceholderUrl('http://njfiredistricts.org/contactus.aspx')).toBe(true);
    expect(isNjFirePlaceholderUrl('https://www.njfiredistricts.org/')).toBe(true);
    expect(
      isNjFirePlaceholderUrl('http://www.njfiredistricts.org/HowellFireDistrict3/Home.aspx'),
    ).toBe(false);
    expect(isNjFirePlaceholderUrl('https://bbzone2commissioners.org/commissioners/')).toBe(false);

    const dirHtml = `
      <table>
        <tr>
          <td>Pine Hill Borough Fire District 1</td>
          <td>Camden County</td>
          <td><a href="https://www.njfiredistricts.org/ContactUs.aspx">Website</a></td>
        </tr>
        <tr>
          <td>Howell Township Fire District 3</td>
          <td>Monmouth County</td>
          <td><a href="http://www.njfiredistricts.org/HowellFireDistrict3/Home.aspx">Website</a></td>
        </tr>
      </table>
    `;
    const listings = parseNjFireDirectoryPage(dirHtml);
    expect(listings).toHaveLength(2);
    expect(listings[0]?.rejectedPlaceholder).toBe(true);
    expect(listings[0]?.websiteUrl).toBeNull();
    expect(listings[1]?.rejectedPlaceholder).toBe(false);
    expect(listings[1]?.websiteUrl).toBe(
      'http://www.njfiredistricts.org/HowellFireDistrict3/Home.aspx',
    );
  });

  it('verifies district identity, excludes fire chiefs/staff, strips PII, and enforces the 5-seat cap', () => {
    const district: NjFireDistrictSiteEntry = {
      unitKey: 'census:152286',
      officeSlug: 'nj-berlin-township-fire-district-1-board-of-fire-commissioners',
      board: 'Berlin Township Fire District 1',
      county: 'Camden County',
      seats: 5,
      url: 'https://berlintwpfd1.example.org/commissioners',
      sourceOrigin: 'free_directory',
    };

    const wrongDistrictHtml = `
      <html><body>
        <h1>Franklin Township Fire District 2 — Board of Fire Commissioners</h1>
        <p>Chairman: Avery Vance</p>
        <p>Vice Chairman: Jordan Mercer</p>
        <p>Secretary: Elena Brooks</p>
        <p>Treasurer: Devon Caldwell</p>
        <p>Commissioner: Nadia Okafor</p>
      </body></html>
    `;
    expect(pageMatchesNjFireDistrict('Franklin Township Fire District 2', district)).toBe(false);
    expect(
      parseNjFireDistrictPage(wrongDistrictHtml, district, district.url, '2026-12-30').status,
    ).toBe('wrong_district');

    const validHtml = `
      <html><body>
        <h1>Berlin Township Fire District 1 — Board of Fire Commissioners</h1>
        <p>Welcome to the official Board of Fire Commissioners page for Berlin Township Fire District No. 1.</p>
        <ul>
          <li>Chairman: Avery Vance (board@example.org, 555-0144)</li>
          <li>Vice Chairman: Jordan Mercer</li>
          <li>Secretary: Elena Brooks</li>
          <li>Treasurer: Devon Caldwell</li>
          <li>Commissioner: Nadia Okafor</li>
          <li>Fire Chief: Liam Hargrove</li>
          <li>Solicitor: Tessa Whitfield</li>
        </ul>
      </body></html>
    `;
    const parsed = parseNjFireDistrictPage(validHtml, district, district.url, '2026-12-30');
    expect(parsed.status).toBe('ok');
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.some((r) => r.holder?.full === 'Liam Hargrove')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Tessa Whitfield')).toBe(false);
    expect(parsed.rows.every((r) => !r.quote.includes('555-0144'))).toBe(true);
  });

  it('drops identical commissioner rosters replicated across unrelated districts', async () => {
    const bucket = createMemoryBucket();
    const d1: NjFireDistrictSiteEntry = {
      unitKey: 'census:152286',
      officeSlug: 'nj-alpha-fire-district-1',
      board: 'Alpha Township Fire District 1',
      county: 'Camden County',
      seats: 5,
      url: 'https://alpha-fd1.example.org/commissioners',
      sourceOrigin: 'free_directory',
    };
    const d2: NjFireDistrictSiteEntry = {
      unitKey: 'census:152287',
      officeSlug: 'nj-beta-fire-district-2',
      board: 'Beta Township Fire District 2',
      county: 'Gloucester County',
      seats: 5,
      url: 'https://beta-fd2.example.org/commissioners',
      sourceOrigin: 'free_directory',
    };

    const sharedNames = `
      <p>Chairman: Avery Vance</p>
      <p>Vice Chairman: Jordan Mercer</p>
      <p>Secretary: Elena Brooks</p>
      <p>Treasurer: Devon Caldwell</p>
      <p>Commissioner: Nadia Okafor</p>
    `;
    const fetcher = makeFetcher(bucket, {
      [d1.url]: {
        body: `<html><body><h1>Alpha Township Fire District 1 Board of Fire Commissioners</h1>${sharedNames}</body></html>`,
      },
      [d2.url]: {
        body: `<html><body><h1>Beta Township Fire District 2 Board of Fire Commissioners</h1>${sharedNames}</body></html>`,
      },
    });

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const read = await readNjFireDistrictSites(ctx, { districts: [d1, d2], paceMs: 0 });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(0);
      expect(
        read.unreadLines.some((l) => l.includes('dropped duplicated cross-district roster')),
      ).toBe(true);
    }

    // Sanity check pure helper directly.
    const singleParsed = parseNjFireDistrictPage(
      `<html><body><h1>Alpha Township Fire District 1 Board of Fire Commissioners</h1>${sharedNames}</body></html>`,
      d1,
      d1.url,
      '2026-12-30',
    );
    const guardClean = dropCrossDistrictContaminatedRosters(singleParsed.rows);
    expect(guardClean.contaminatedUnits).toEqual([]);
    expect(guardClean.rows).toHaveLength(5);
  });
});
