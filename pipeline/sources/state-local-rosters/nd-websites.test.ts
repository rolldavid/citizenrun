import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  ND_CITY_WEBSITES,
  ND_CITY_WEBSITES_URL,
  officialNdCityUrl,
  parseNdCityWebsites,
  readNorthDakotaCityWebsites,
} from './nd-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('officialNdCityUrl', () => {
  it('accepts official .gov, .us, and city-named domains, normalizing http to https', () => {
    expect(officialNdCityUrl('http://www.sampletonnd.gov/', 'Sampleton')).toBe(
      'https://www.sampletonnd.gov/',
    );
    expect(officialNdCityUrl('http://www.valleyfixture.us/', 'Valley Fixture')).toBe(
      'https://www.valleyfixture.us/',
    );
    expect(officialNdCityUrl('http://cityofmapleton.com/', 'Mapleton')).toBe(
      'https://cityofmapleton.com/',
    );
    expect(officialNdCityUrl('http://www.raynd.com/', 'Ray')).toBe('https://www.raynd.com/');
  });

  it('rejects social media, shared ISP/telecom pages, state portals, and unrelated domains', () => {
    for (const [raw, city] of [
      ['https://www.facebook.com/p/City-of-Sampleton-123/', 'Sampleton'],
      ['http://www.tradecorridor.com/sampleton', 'Sampleton'],
      ['http://www.wrtc.com/sampleton/', 'Sampleton'],
      ['https://www.nd.gov/government', 'Sampleton'],
      ['https://www.ndlc.org/', 'Sampleton'],
      ['https://unrelated-portal.example.org/', 'Sampleton'],
      ['mailto:city@sampleton.gov', 'Sampleton'],
      ['http://127.0.0.1/', 'Sampleton'],
    ] as const) {
      expect(officialNdCityUrl(raw, city), `${raw} (${city})`).toBeNull();
    }
  });
});

describe('parseNdCityWebsites', () => {
  it('parses the article list, deduplicates cities, and skips social/ISP links cleanly', () => {
    const html = `
      <main>
        <article>
          <div class="field--name-field-wysiwyg-text">
            <ul>
              <li><a href="http://www.sampletonnd.gov/">Sampleton</a></li>
              <li><a href="http://cityofmapleton.com/">Mapleton</a></li>
              <li><a href="https://www.facebook.com/p/City-of-Socialton/">Socialton</a></li>
              <li><a href="http://www.tradecorridor.com/berthold">Berthold</a></li>
              <li><a href="http://duplicate.mapletonnd.gov/">Mapleton</a></li>
            </ul>
          </div>
        </article>
      </main>
    `;
    const parsed = parseNdCityWebsites(html, {
      sourceUrl: ND_CITY_WEBSITES_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedInvalid).toBe(2);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.cities).toEqual([
      { name: 'Mapleton', website: 'https://cityofmapleton.com/' },
      { name: 'Sampleton', website: 'https://www.sampletonnd.gov/' },
    ]);
    expect(parsed?.rows[0]).toMatchObject({
      directory: ND_CITY_WEBSITES.key,
      unit: { state: 'ND', name: 'Mapleton', kind: 'city', county: null },
      unitSite: 'https://cityofmapleton.com/',
      sourceUrl: ND_CITY_WEBSITES_URL,
      readOn: TODAY,
    });
  });

  it('returns null when no article list exists', () => {
    expect(
      parseNdCityWebsites('<html><body><p>Empty</p></body></html>', {
        sourceUrl: ND_CITY_WEBSITES_URL,
        readOn: TODAY,
      }),
    ).toBeNull();
  });
});

describe('readNorthDakotaCityWebsites', () => {
  it('fetches via the adapter class and returns clean DirectoryRows', async () => {
    const bucket = createMemoryBucket();
    const html = `
      <article><div class="field--name-field-wysiwyg-text"><ul>
        <li><a href="http://www.sampletonnd.gov/">Sampleton</a></li>
      </ul></div></article>
    `;
    const fetcher = fakeFetcher(bucket, {
      [ND_CITY_WEBSITES_URL]: { body: Buffer.from(html, 'utf8'), contentType: 'text/html' },
    });
    const read = await readNorthDakotaCityWebsites(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [ND_CITY_WEBSITES_URL, 'adapter', 'ND'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: ND_CITY_WEBSITES.key,
      counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
    });
  });

  it('returns format when layout is missing and not_found when all links are rejected', async () => {
    const bucket = createMemoryBucket();
    const badFetcher = fakeFetcher(bucket, {
      [ND_CITY_WEBSITES_URL]: {
        body: Buffer.from('<html><body>No article</body></html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(
      await readNorthDakotaCityWebsites(fixtureContext({ bucket, fetcher: badFetcher, now: NOW })),
    ).toEqual({
      kind: 'format',
      directory: ND_CITY_WEBSITES.key,
      url: ND_CITY_WEBSITES_URL,
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [ND_CITY_WEBSITES_URL]: {
        body: Buffer.from(
          '<article><ul><li><a href="https://www.facebook.com/sample">Sample</a></li></ul></article>',
          'utf8',
        ),
        contentType: 'text/html',
      },
    });
    expect(
      await readNorthDakotaCityWebsites(
        fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW }),
      ),
    ).toEqual({
      kind: 'not_found',
      directory: ND_CITY_WEBSITES.key,
      url: ND_CITY_WEBSITES_URL,
    });
  });
});
