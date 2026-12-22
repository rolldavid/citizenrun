import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  RI_MUNICIPAL_WEBSITES,
  RI_MUNICIPAL_WEBSITES_URL,
  officialRiMunicipalUrl,
  parseRiMunicipalWebsites,
  readRhodeIslandMunicipalWebsites,
} from './ri-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('officialRiMunicipalUrl', () => {
  it('accepts official .gov, .us, locality-named, and acronym municipal domains', () => {
    expect(officialRiMunicipalUrl('http://www.sampleton.ri.gov/', 'Sampleton')).toBe(
      'https://www.sampleton.ri.gov/',
    );
    expect(officialRiMunicipalUrl('http://www.town.cedar.ri.us/', 'Cedar')).toBe(
      'https://www.town.cedar.ri.us/',
    );
    expect(officialRiMunicipalUrl('http://www.nmapletonri.org/', 'North Mapleton')).toBe(
      'https://www.nmapletonri.org/',
    );
    expect(officialRiMunicipalUrl('http://www.wgtownri.org/', 'West Greenwich')).toBe(
      'https://www.wgtownri.org/',
    );
  });

  it('rejects state portal hosts, social media, unrelated domains, and unsafe URLs', () => {
    for (const [raw, unit] of [
      ['https://www.ri.gov/towns/', 'Sampleton'],
      ['https://sos.ri.gov/', 'Sampleton'],
      ['https://www.facebook.com/sampletonri', 'Sampleton'],
      ['https://unrelated.example.org/', 'Sampleton'],
      ['mailto:clerk@sampleton.ri.gov', 'Sampleton'],
      ['http://127.0.0.1/', 'Sampleton'],
    ] as const) {
      expect(officialRiMunicipalUrl(raw, unit), `${raw} (${unit})`).toBeNull();
    }
  });
});

describe('parseRiMunicipalWebsites', () => {
  it('parses City and Town cards and ignores phone numbers completely', () => {
    const html = `
      <div id="townlist">
        <ul class="large-block-grid-4">
          <li>
            <dl class="snippet towns" id="town1">
              <dt><a href="/towns/view/sampleton/">Sampleton</a></dt>
              <dd class="title"><a href="/towns/view/sampleton/">More info &rarr;</a></dd>
              <dd><a href="http://www.sampleton.ri.gov/" target="_blank">Town website</a></dd>
              <dd class="phonenumber">Phone: <span class="tel">401-555-0100</span></dd>
            </dl>
          </li>
          <li>
            <dl class="snippet towns" id="town2">
              <dt><a href="/towns/view/fixture_falls/">Fixture Falls</a></dt>
              <dd class="title"><a href="/towns/view/fixture_falls/">More info &rarr;</a></dd>
              <dd><a href="http://www.fixturefallsri.us/" target="_blank">City website</a></dd>
              <dd class="phonenumber">Phone: <span class="tel">401-555-0199</span></dd>
            </dl>
          </li>
        </ul>
      </div>
    `;
    const parsed = parseRiMunicipalWebsites(html, {
      sourceUrl: RI_MUNICIPAL_WEBSITES_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedInvalid).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.municipalities).toEqual([
      { kind: 'city', name: 'Fixture Falls', website: 'https://www.fixturefallsri.us/' },
      { kind: 'town', name: 'Sampleton', website: 'https://www.sampleton.ri.gov/' },
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('401-555');
    }
  });

  it('returns null when municipality cards are missing', () => {
    expect(
      parseRiMunicipalWebsites('<html><body><p>Empty</p></body></html>', {
        sourceUrl: RI_MUNICIPAL_WEBSITES_URL,
        readOn: TODAY,
      }),
    ).toBeNull();
  });
});

describe('readRhodeIslandMunicipalWebsites', () => {
  it('fetches via adapter class and returns clean DirectoryRows with zero contact data', async () => {
    const bucket = createMemoryBucket();
    const html = `
      <div id="townlist">
        <dl class="snippet towns">
          <dt><a href="/towns/view/sampleton/">Sampleton</a></dt>
          <dd><a href="http://www.sampleton.ri.gov/">Town website</a></dd>
          <dd class="phonenumber">Phone: <span class="tel">401-555-0100</span></dd>
        </dl>
      </div>
    `;
    const fetcher = fakeFetcher(bucket, {
      [RI_MUNICIPAL_WEBSITES_URL]: { body: Buffer.from(html, 'utf8'), contentType: 'text/html' },
    });
    const read = await readRhodeIslandMunicipalWebsites(
      fixtureContext({ bucket, fetcher, now: NOW }),
    );
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [RI_MUNICIPAL_WEBSITES_URL, 'adapter', 'RI'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: RI_MUNICIPAL_WEBSITES.key,
      counts: { documents: 1, rows: 1, holders: 0, droppedContact: 0, unread: 0 },
    });
  });

  it('returns format on unexpected layout and not_found when all cards fail validation', async () => {
    const bucket = createMemoryBucket();
    const badFetcher = fakeFetcher(bucket, {
      [RI_MUNICIPAL_WEBSITES_URL]: {
        body: Buffer.from('<html><body>No cards</body></html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(
      await readRhodeIslandMunicipalWebsites(
        fixtureContext({ bucket, fetcher: badFetcher, now: NOW }),
      ),
    ).toEqual({
      kind: 'format',
      directory: RI_MUNICIPAL_WEBSITES.key,
      url: RI_MUNICIPAL_WEBSITES_URL,
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [RI_MUNICIPAL_WEBSITES_URL]: {
        body: Buffer.from(
          '<div id="townlist"><dl class="snippet towns"><dt>Sampleton</dt><dd><a href="https://www.facebook.com/sample">Town website</a></dd></dl></div>',
          'utf8',
        ),
        contentType: 'text/html',
      },
    });
    expect(
      await readRhodeIslandMunicipalWebsites(
        fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW }),
      ),
    ).toEqual({
      kind: 'not_found',
      directory: RI_MUNICIPAL_WEBSITES.key,
      url: RI_MUNICIPAL_WEBSITES_URL,
    });
  });
});
