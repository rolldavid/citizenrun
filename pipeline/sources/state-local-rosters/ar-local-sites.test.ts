import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AR_LOCAL_SITES,
  AR_LOCAL_SITES_KEY,
  AR_PRE_2027_TERM_END,
  SOURCE_IDS,
  discoverArCouncilLink,
  isBlockedArStatePortalUrl,
  loadArLocalOfficialSites,
  parseArCityCouncilPage,
  parseArCountyQuorumCourtPage,
  readArLocalSites,
  type ArCitySiteEntry,
  type ArCountySiteEntry,
} from './ar-local-sites.ts';

function makeFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  pages: Readonly<Record<string, string>>,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const body = pages[req.url];
      if (body === undefined) {
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 404,
          contentType: 'text/html',
          bytes: 0,
          aborted: false,
        };
      }
      const bytes = Buffer.from(body, 'utf8');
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
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('ar-local-sites Arkansas five county pages and open municipal council sites', () => {
  it('loads the 5 county Quorum Court pages (51 JPs) and verified open city sites with zero state portal URLs', async () => {
    expect(SOURCE_IDS).toEqual(['ar-local-sites']);
    expect(AR_LOCAL_SITES.key).toBe(AR_LOCAL_SITES_KEY);

    const reg = await loadArLocalOfficialSites();
    expect(reg.counties).toHaveLength(5);
    expect(reg.counties.reduce((acc, c) => acc + c.expectedJustices, 0)).toBe(51);
    expect(reg.counties.map((c) => c.county).sort()).toEqual([
      'Cleburne County',
      'Franklin County',
      'Greene County',
      'Logan County',
      'Sevier County',
    ]);
    expect(reg.cities.length).toBeGreaterThanOrEqual(65);
    expect(reg.counties.every((c) => !isBlockedArStatePortalUrl(c.url))).toBe(true);
    expect(reg.cities.every((c) => !isBlockedArStatePortalUrl(c.url))).toBe(true);
    expect(isBlockedArStatePortalUrl('https://portal.arkansas.gov/counties/greene')).toBe(true);
  });

  it('parses Quorum Court justices with pre-2027 termEnd before Jan 4 and current read date after Jan 4', () => {
    const county: ArCountySiteEntry = {
      county: 'Greene County',
      geoid: '05055',
      url: 'https://greenecounty.arkansas.gov/elected-officials/',
      fallbackUrl: 'https://greenecounty.arkansas.gov/directory/',
      expectedJustices: 11,
    };

    const html = `
      <html><body>
        <h1>Greene County Quorum Court — Justices of the Peace</h1>
        <p>Official directory of elected Justices of the Peace representing Districts 1 through 11.</p>
        <table>
          <tr><td>District 1</td><td>JP Avery Vance (jp1@example.org, 555-0101)</td></tr>
          <tr><td>District 2</td><td>Jordan Mercer</td></tr>
          <tr><td>District 3</td><td>Elena Brooks</td></tr>
          <tr><td>District 4</td><td>Devon Caldwell</td></tr>
          <tr><td>District 5</td><td>Nadia Okafor</td></tr>
          <tr><td>District 6</td><td>Liam Hargrove</td></tr>
          <tr><td>District 7</td><td>Tessa Whitfield</td></tr>
          <tr><td>District 8</td><td>Caleb Morales</td></tr>
          <tr><td>District 9</td><td>Hannah Lindholm</td></tr>
          <tr><td>District 10</td><td>Samira Patel</td></tr>
          <tr><td>District 11</td><td>Owen Gallagher</td></tr>
        </table>
      </body></html>
    `;

    // Refuses portal.arkansas.gov even if passed directly.
    expect(
      parseArCountyQuorumCourtPage(
        html,
        county,
        'https://portal.arkansas.gov/counties/greene',
        '2027-01-04',
      ).status,
    ).toBe('blocked_portal');

    const beforeTurnover = parseArCountyQuorumCourtPage(html, county, county.url, '2026-12-30');
    expect(beforeTurnover.status).toBe('ok');
    expect(beforeTurnover.rows).toHaveLength(11);
    expect(beforeTurnover.isPre2027Court).toBe(true);
    expect(beforeTurnover.rows.every((r) => r.termEnd === AR_PRE_2027_TERM_END)).toBe(true);
    expect(beforeTurnover.rows.find((r) => r.seat === 'District 1')?.holder?.full).toBe(
      'Avery Vance',
    );
    expect(beforeTurnover.rows.every((r) => !r.quote.includes('555-0101'))).toBe(true);

    const afterTurnover = parseArCountyQuorumCourtPage(html, county, county.url, '2027-01-04');
    expect(afterTurnover.isPre2027Court).toBe(false);
    expect(afterTurnover.rows.every((r) => r.termEnd === null && r.asOf === '2027-01-04')).toBe(
      true,
    );
  });

  it('discovers municipal council pages, leaves unfiled seats open (never "vacant"), and rejects 114-byte stubs', async () => {
    const city: ArCitySiteEntry = {
      city: 'Sampletown city',
      county: 'Greene County',
      officeSlug: 'ar-sampletown-city-city-council',
      seats: 6,
      url: 'https://sampletownar.example.org/',
    };

    const homeHtml = `
      <html><body>
        <h1>Welcome to Sampletown, Arkansas</h1>
        <nav><a href="/government/city-council/">City Council</a></nav>
        <p>Official municipal portal for residents and businesses in Sampletown, Arkansas.</p>
      </body></html>
    `;
    const councilUrl = discoverArCouncilLink(homeHtml, city.url);
    expect(councilUrl).toBe('https://sampletownar.example.org/government/city-council/');

    const councilHtml = `
      <html><body>
        <h1>Sampletown City Council</h1>
        <p>Official elected City Council members for Sampletown, Arkansas.</p>
        <ul>
          <li>Mayor: Avery Vance</li>
          <li>Ward 1, Position 1: Jordan Mercer</li>
          <li>Ward 1, Position 2: Elena Brooks</li>
          <li>Ward 2, Position 1: Devon Caldwell</li>
          <li>Ward 2, Position 2: No Candidate Filed</li>
          <li>City Clerk: Samira Patel</li>
        </ul>
      </body></html>
    `;

    const parsed = parseArCityCouncilPage(councilHtml, city, councilUrl ?? city.url, '2027-01-05');
    expect(parsed.status).toBe('ok');
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.some((r) => r.holder?.full === 'Samira Patel')).toBe(false);
    expect(parsed.rows.some((r) => /vacant/iu.test(r.holder?.full ?? ''))).toBe(false);
    expect(parsed.unfiledSeats).toHaveLength(1);

    // 114-byte stub page must be refused cleanly.
    expect(
      parseArCityCouncilPage(
        '<html><body>Under construction</body></html>',
        city,
        city.url,
        '2027-01-05',
      ).status,
    ).toBe('stub_or_suspicious');

    // End-to-end reader follows homepage -> discovered council page.
    const bucket = createMemoryBucket();
    const fetcher = makeFetcher(bucket, {
      [city.url]: homeHtml,
      [councilUrl ?? '']: councilHtml,
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00Z') });
    const read = await readArLocalSites(ctx, { counties: [], cities: [city], paceMs: 0 });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(4);
      expect(
        read.unreadLines.some((l) => l.includes('unfiled seat (holder left open, not vacant)')),
      ).toBe(true);
    }
  });
});
