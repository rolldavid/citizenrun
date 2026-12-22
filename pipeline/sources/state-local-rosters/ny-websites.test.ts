import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NY_LOCALITY_WEBSITES,
  NY_LOCALITY_WEBSITES_SOURCE_PAGE,
  NY_LOCALITY_WEBSITES_URL,
  nyLocalityWebsitesUrl,
  officialNyLocalityUrl,
  parseNyLocalityWebsites,
  readNewYorkLocalityWebsites,
} from './ny-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('officialNyLocalityUrl', () => {
  it('accepts official .gov, .us and locality-named domains, normalizing http to https', () => {
    expect(officialNyLocalityUrl('http://www.fixturecityny.gov/', 'Fixture City')).toBe(
      'https://www.fixturecityny.gov/',
    );
    expect(officialNyLocalityUrl('http://co.fixture.ny.us/home', 'Fixture')).toBe(
      'https://co.fixture.ny.us/home',
    );
    expect(officialNyLocalityUrl('http://www.townofsampleton.org', 'Sampleton')).toBe(
      'https://www.townofsampleton.org',
    );
    expect(officialNyLocalityUrl('villageofmapleton.com', 'Mapleton')).toBe(
      'https://villageofmapleton.com',
    );
    expect(officialNyLocalityUrl('https://northpinehurstny.org', 'North Pinehurst')).toBe(
      'https://northpinehurstny.org',
    );
  });

  it('rejects social media, wikis, state portals, unrelated domains, emails and unsafe URLs', () => {
    for (const [raw, unit] of [
      ['https://www.facebook.com/townofsampleton', 'Sampleton'],
      ['https://x.com/sampletonny', 'Sampleton'],
      ['https://en.wikipedia.org/wiki/Sampleton', 'Sampleton'],
      ['https://www.ny.gov/', 'Sampleton'],
      ['https://data.ny.gov/d/55k6-h6qq', 'Sampleton'],
      ['https://www.nysac.org/sampleton', 'Sampleton'],
      ['https://bit.ly/sampleton', 'Sampleton'],
      ['https://unrelated-portal.example.org/', 'Sampleton'],
      ['https://northcountynews.org/', 'North Pinehurst'],
      ['mailto:clerk@sampleton.gov', 'Sampleton'],
      ['clerk@sampleton.gov', 'Sampleton'],
      ['javascript:alert(1)', 'Sampleton'],
      ['http://127.0.0.1/admin', 'Sampleton'],
    ] as const) {
      expect(officialNyLocalityUrl(raw, unit), `${raw} (${unit})`).toBeNull();
    }
  });
});

describe('parseNyLocalityWebsites', () => {
  it('parses NY counties, cities, towns and villages, skipping boroughs and bad URLs', () => {
    const sample = [
      {
        swis_code: '012401',
        type: 'Village',
        county: 'Sample',
        town_name: 'Cedar',
        village_name: 'Mapleton',
        municipality: 'Mapleton',
        website: { url: 'http://www.villageofmapleton.com' },
        gnis_id: '2391001',
        county_fips: '36001',
      },
      {
        swis_code: '010000',
        type: 'County',
        county: 'Sample',
        website: { url: 'http://www.samplecounty.gov' },
        gnis_id: '974001',
        county_fips: '36001',
      },
      {
        swis_code: '010100',
        type: 'City',
        county: 'Sample',
        city_name: 'Fixtureburg',
        municipality: 'Fixtureburg',
        website: 'http://www.fixtureburgny.org/',
        gnis_id: '978001',
        county_fips: '36001',
      },
      {
        swis_code: '012200',
        type: 'Town',
        county: 'Sample',
        town_name: 'Pinehurst',
        municipality: 'Pinehurst',
        website: { url: 'http://www.townofpinehurst.org' },
        gnis_id: '978002',
        county_fips: '36001',
      },
      // Borough/County is skipped (not an independent county government).
      {
        swis_code: '600000',
        type: 'Borough/County',
        county: 'FixtureBorough',
        website: { url: 'https://www.fixtureborough.nyc.gov' },
        county_fips: '36005',
      },
      // Missing website is skipped without counting as unread.
      {
        swis_code: '012400',
        type: 'Town',
        county: 'Sample',
        town_name: 'Quietville',
        municipality: 'Quietville',
        county_fips: '36001',
      },
      // Social media URL is rejected and tracked as unread.
      {
        swis_code: '012600',
        type: 'Village',
        county: 'Sample',
        village_name: 'Socialton',
        municipality: 'Socialton',
        website: { url: 'https://www.facebook.com/socialton' },
        county_fips: '36001',
      },
      // Duplicate SWIS code is deduplicated.
      {
        swis_code: '010100',
        type: 'City',
        county: 'Sample',
        city_name: 'Fixtureburg',
        municipality: 'Fixtureburg',
        website: { url: 'https://duplicate.fixtureburgny.gov/' },
        county_fips: '36001',
      },
    ];

    const parsed = parseNyLocalityWebsites(sample, {
      sourceUrl: NY_LOCALITY_WEBSITES_SOURCE_PAGE,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.localities.map((l) => [l.swisCode, l.kind, l.name, l.county, l.website]),
    ).toEqual([
      ['010000', 'county', 'Sample', null, 'https://www.samplecounty.gov'],
      ['010100', 'city', 'Fixtureburg', 'Sample', 'https://www.fixtureburgny.org/'],
      ['012200', 'town', 'Pinehurst', 'Sample', 'https://www.townofpinehurst.org'],
      ['012401', 'village', 'Mapleton', 'Sample', 'https://www.villageofmapleton.com'],
    ]);
    expect(parsed?.unread).toEqual(['012600 | village | Socialton']);
    expect(parsed?.rows[0]).toMatchObject({
      directory: NY_LOCALITY_WEBSITES.key,
      unit: { state: 'NY', name: 'Sample', kind: 'county', county: null },
      officeTitle: null,
      holder: null,
      unitSite: 'https://www.samplecounty.gov',
      sourceUrl: NY_LOCALITY_WEBSITES_SOURCE_PAGE,
      readOn: TODAY,
    });
  });

  it('rejects non-array JSON payloads', () => {
    expect(
      parseNyLocalityWebsites(
        { error: true },
        { sourceUrl: NY_LOCALITY_WEBSITES_SOURCE_PAGE, readOn: TODAY },
      ),
    ).toBeNull();
  });
});

describe('readNewYorkLocalityWebsites', () => {
  it('fetches via SoQL $select through the api fetcher class and returns clean DirectoryRows', async () => {
    const bucket = createMemoryBucket();
    const url = nyLocalityWebsitesUrl(0);
    expect(url.startsWith(`${NY_LOCALITY_WEBSITES_URL}?`)).toBe(true);
    expect(url).toContain('swis_code');
    expect(url).toContain('website');

    const payload = JSON.stringify([
      {
        swis_code: '010000',
        type: 'County',
        county: 'Sample',
        website: { url: 'http://www.samplecounty.gov' },
        gnis_id: '974001',
        county_fips: '36001',
      },
      {
        swis_code: '010100',
        type: 'City',
        county: 'Sample',
        city_name: 'Fixtureburg',
        municipality: 'Fixtureburg',
        website: { url: 'http://www.fixtureburgny.gov/' },
        gnis_id: '978001',
        county_fips: '36001',
      },
    ]);
    const fetcher = fakeFetcher(bucket, {
      [url]: { body: Buffer.from(payload, 'utf8'), contentType: 'application/json' },
    });
    const read = await readNewYorkLocalityWebsites(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [url, 'api', 'NY'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: NY_LOCALITY_WEBSITES.key,
      counts: { documents: 1, rows: 2, holders: 0, droppedContact: 0, unread: 0 },
    });
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => [r.unit.kind, r.unit.name, r.unitSite])).toEqual([
        ['county', 'Sample', 'https://www.samplecounty.gov'],
        ['city', 'Fixtureburg', 'https://www.fixtureburgny.gov/'],
      ]);
    }
  });

  it('returns format on malformed JSON and not_found on an empty dataset', async () => {
    const bucket = createMemoryBucket();
    const url = nyLocalityWebsitesUrl(0);
    const badFetcher = fakeFetcher(bucket, {
      [url]: { body: Buffer.from('{bad json', 'utf8'), contentType: 'application/json' },
    });
    expect(
      await readNewYorkLocalityWebsites(fixtureContext({ bucket, fetcher: badFetcher, now: NOW })),
    ).toEqual({
      kind: 'format',
      directory: NY_LOCALITY_WEBSITES.key,
      url,
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [url]: { body: Buffer.from('[]', 'utf8'), contentType: 'application/json' },
    });
    expect(
      await readNewYorkLocalityWebsites(
        fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW }),
      ),
    ).toEqual({
      kind: 'not_found',
      directory: NY_LOCALITY_WEBSITES.key,
      url: NY_LOCALITY_WEBSITES_URL,
    });
  });
});
