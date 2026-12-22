import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  UT_COUNTY_WEBSITES,
  UT_COUNTY_WEBSITES_URL,
  officialUtCountyLinks,
  parseUtahCountyWebsites,
  readUtahCountyWebsites,
} from './ut-websites.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

describe('officialUtCountyLinks', () => {
  it('accepts county portals, county acronym domains, and separates dedicated election hosts', () => {
    expect(
      officialUtCountyLinks('https://www.beaver.utah.gov/87/Elections', 'Beaver County'),
    ).toEqual({
      unitSite: 'https://www.beaver.utah.gov/',
      officePage: 'https://www.beaver.utah.gov/87/Elections',
    });
    expect(officialUtCountyLinks('https://slco.org/clerk/elections/', 'Salt Lake County')).toEqual({
      unitSite: 'https://slco.org/',
      officePage: 'https://slco.org/clerk/elections/',
    });
    expect(officialUtCountyLinks('https://vote.utahcounty.gov/home', 'Utah County')).toEqual({
      unitSite: null,
      officePage: 'https://vote.utahcounty.gov/home',
    });
    expect(officialUtCountyLinks('https://www.weberelections.gov/', 'Weber County')).toEqual({
      unitSite: null,
      officePage: 'https://www.weberelections.gov/',
    });
  });

  it('rejects state portal subdomains, social media, and unrelated domains', () => {
    for (const [raw, county] of [
      ['https://vote.utah.gov/', 'Beaver County'],
      ['https://tax.utah.gov/', 'Beaver County'],
      ['https://www.facebook.com/utah', 'Beaver County'],
      ['https://unrelated.example.org/', 'Beaver County'],
    ] as const) {
      expect(officialUtCountyLinks(raw, county), raw).toEqual({
        unitSite: null,
        officePage: null,
      });
    }
  });
});

describe('parseUtahCountyWebsites', () => {
  it('reads only County and Website columns and ignores contact phone, email, and address columns', () => {
    const html = `
      <table>
        <thead>
          <tr><th>County</th><th>Contact</th><th>Location</th><th>Website</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Beaver</td>
            <td>435-555-0100 clerk@beaver.utah.gov</td>
            <td>PO BOX 392; Beaver, UT 84713</td>
            <td><a href="https://www.beaver.utah.gov/87/Elections">Visit Site</a></td>
          </tr>
          <tr>
            <td>Salt Lake</td>
            <td>385-555-0101</td>
            <td>2001 S State St</td>
            <td><a href="https://slco.org/clerk/elections/">Visit Site</a></td>
          </tr>
          <tr>
            <td>Weber</td>
            <td>801-555-0102</td>
            <td>2380 Washington Blvd</td>
            <td><a href="https://www.weberelections.gov/">Visit Site</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const parsed = parseUtahCountyWebsites(html, TODAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.counts).toEqual({
      documents: 1,
      rows: 3,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.unitSite, r.officePage])).toEqual([
      ['Beaver County', 'https://www.beaver.utah.gov/', 'https://www.beaver.utah.gov/87/Elections'],
      ['Salt Lake County', 'https://slco.org/', 'https://slco.org/clerk/elections/'],
      ['Weber County', null, 'https://www.weberelections.gov/'],
    ]);
    for (const row of parsed.rows) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('PO BOX');
    }
  });

  it('registers county websites as discovery candidates in placeDirectoryRows', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: UT_COUNTY_WEBSITES.key,
          unit_name: 'Salt Lake County',
          unit_kind: 'county',
          county: null,
          office_title: null,
          body_name: null,
          seat: null,
          name: null,
          first: null,
          last: null,
          suffix: null,
          role: null,
          term_start: null,
          term_end: null,
          term_years: null,
          body_size: null,
          meeting_schedule: null,
          unit_site: 'https://slco.org/',
          body_page: null,
          source_url: UT_COUNTY_WEBSITES_URL,
          quote: 'Salt Lake County — https://slco.org/',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:490035',
          kind: 'county',
          name: 'Salt Lake County',
          state: 'UT',
          website: null,
        } as never,
      ],
      offices: [],
      outcomes: { [UT_COUNTY_WEBSITES.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.candidates['census:490035']).toEqual([
      { url: 'https://slco.org/', found_via: 'state_directory' },
    ]);
  });
});

describe('readUtahCountyWebsites', () => {
  it('fetches the table via adapter class and returns format on missing table', async () => {
    const bucket = createMemoryBucket();
    const html = `
      <table>
        <thead><tr><th>County</th><th>Contact</th><th>Location</th><th>Website</th></tr></thead>
        <tbody><tr><td>Cache</td><td>435-555-0100</td><td>Logan, UT</td><td><a href="https://www.cachecounty.org/elections/">Visit</a></td></tr></tbody>
      </table>
    `;
    const fetcher = fakeFetcher(bucket, {
      [UT_COUNTY_WEBSITES_URL]: { body: Buffer.from(html, 'utf8'), contentType: 'text/html' },
    });
    const read = await readUtahCountyWebsites(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [UT_COUNTY_WEBSITES_URL, 'adapter', 'UT'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: UT_COUNTY_WEBSITES.key,
      counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [UT_COUNTY_WEBSITES_URL]: {
        body: Buffer.from('<p>No table</p>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(
      await readUtahCountyWebsites(fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW })),
    ).toEqual({
      kind: 'format',
      directory: UT_COUNTY_WEBSITES.key,
      url: UT_COUNTY_WEBSITES_URL,
    });
  });
});
