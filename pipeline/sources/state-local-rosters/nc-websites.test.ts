import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NC_COUNTY_WEBSITES,
  NC_COUNTY_WEBSITES_URL,
  officialNcCountyUrl,
  parseNorthCarolinaCountyWebsites,
  readNorthCarolinaCountyWebsites,
} from './nc-websites.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

describe('officialNcCountyUrl', () => {
  it('accepts .gov/.us hosts, county-named domains, and official NC acronym domains', () => {
    expect(officialNcCountyUrl('https://alamancecountync.gov/home', 'Alamance County')).toBe(
      'https://alamancecountync.gov/',
    );
    expect(officialNcCountyUrl('http://www.co.anson.nc.us/portal', 'Anson County')).toBe(
      'https://www.co.anson.nc.us/',
    );
    expect(officialNcCountyUrl('https://www.nhcgov.com/', 'New Hanover County')).toBe(
      'https://www.nhcgov.com/',
    );
    expect(officialNcCountyUrl('https://www.washconc.org/', 'Washington County')).toBe(
      'https://www.washconc.org/',
    );
  });

  it('rejects nc.gov portal links, social media, and unrelated domains', () => {
    for (const [raw, county] of [
      ['https://www.nc.gov/your-government', 'Wake County'],
      ['https://www.facebook.com/wakecounty', 'Wake County'],
      ['https://www.ncacc.org/counties', 'Wake County'],
      ['https://unrelated.example.org/', 'Wake County'],
    ] as const) {
      expect(officialNcCountyUrl(raw, county), raw).toBeNull();
    }
  });
});

describe('parseNorthCarolinaCountyWebsites', () => {
  it('parses county website rows, deduplicates, and rejects invalid links', () => {
    const html = `
      <main>
        <ul>
          <li><a href="https://www.wake.gov/">Wake County</a></li>
          <li><a href="https://www.nhcgov.com/departments">New Hanover County</a></li>
          <li><a href="https://www.facebook.com/badcounty">Chatham County</a></li>
          <li><a href="https://www.wake.gov/dup">Wake County</a></li>
        </ul>
      </main>
    `;
    const parsed = parseNorthCarolinaCountyWebsites(html, TODAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.counts).toEqual({
      documents: 1,
      rows: 2,
      holders: 0,
      droppedContact: 0,
      unread: 1,
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['New Hanover County', 'https://www.nhcgov.com/'],
      ['Wake County', 'https://www.wake.gov/'],
    ]);
  });

  it('registers county websites as discovery candidates in placeDirectoryRows', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: NC_COUNTY_WEBSITES.key,
          unit_name: 'Wake County',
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
          unit_site: 'https://www.wake.gov/',
          body_page: null,
          source_url: NC_COUNTY_WEBSITES_URL,
          quote: 'Wake County — https://www.wake.gov/',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:370183',
          kind: 'county',
          name: 'Wake County',
          state: 'NC',
          website: null,
        } as never,
      ],
      offices: [],
      outcomes: { [NC_COUNTY_WEBSITES.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.candidates['census:370183']).toEqual([
      { url: 'https://www.wake.gov/', found_via: 'state_directory' },
    ]);
  });
});

describe('readNorthCarolinaCountyWebsites', () => {
  it('fetches the NC.gov directory via adapter class and handles malformed layout', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NC_COUNTY_WEBSITES_URL]: {
        body: Buffer.from('<main><a href="https://www.wake.gov/">Wake County</a></main>', 'utf8'),
        contentType: 'text/html',
      },
    });
    const read = await readNorthCarolinaCountyWebsites(
      fixtureContext({ bucket, fetcher, now: NOW }),
    );
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [NC_COUNTY_WEBSITES_URL, 'adapter', 'NC'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: NC_COUNTY_WEBSITES.key,
      counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [NC_COUNTY_WEBSITES_URL]: {
        body: Buffer.from('<main><p>Empty</p></main>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(
      await readNorthCarolinaCountyWebsites(
        fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW }),
      ),
    ).toEqual({
      kind: 'format',
      directory: NC_COUNTY_WEBSITES.key,
      url: NC_COUNTY_WEBSITES_URL,
    });
  });
});
