import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IA_LOCAL_WEBSITES,
  IA_LOCAL_WEBSITES_URL,
  officialIowaLocalUrl,
  parseIowaLocalWebsites,
  readIowaLocalWebsites,
} from './ia-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('officialIowaLocalUrl', () => {
  it('accepts official .gov, .us, locality-named, and city-acronym domains and normalizes to root origin', () => {
    expect(
      officialIowaLocalUrl('https://samplecounty.iowa.gov/departments/', 'Sample', 'county'),
    ).toBe('https://samplecounty.iowa.gov/');
    expect(
      officialIowaLocalUrl('http://www.co.cedar-ridge.ia.us/9/How-Do-I', 'Cedar Ridge', 'county'),
    ).toBe('https://www.co.cedar-ridge.ia.us/');
    expect(officialIowaLocalUrl('http://www.leecounty.org/offices', 'Lee', 'county')).toBe(
      'https://www.leecounty.org/',
    );
    expect(
      officialIowaLocalUrl(
        'https://www.smgov.org/Services/Pages/default.aspx',
        'Sample Mesa',
        'city',
      ),
    ).toBe('https://www.smgov.org/');
    expect(
      officialIowaLocalUrl('http://ia-mapleton.civicplus.com/index.aspx?NID=9', 'Mapleton', 'city'),
    ).toBe('https://ia-mapleton.civicplus.com/');
  });

  it('rejects cross-kind mislinks, social media, state portals, associations, and unrelated hosts', () => {
    for (const [raw, name, kind] of [
      ['https://www.cityofmapleton.org/services', 'Mapleton', 'county'],
      ['https://www.fixturecounty-ia.gov/departments/', 'Fixture', 'city'],
      ['https://www.unrelatedtown.com/', 'Sample', 'county'],
      ['https://www.facebook.com/samplecountyia', 'Sample', 'county'],
      ['https://www.iowa.gov/local-government', 'Sample', 'county'],
      ['https://www.iowaleague.org/Pages/CitiesInIowa.aspx', 'Mapleton', 'city'],
      ['https://www.iowacounties.org/member-resources/', 'Sample', 'county'],
      ['mailto:clerk@samplecounty.iowa.gov', 'Sample', 'county'],
      ['http://127.0.0.1/admin', 'Sample', 'county'],
    ] as const) {
      expect(officialIowaLocalUrl(raw, name, kind), `${raw} (${name}, ${kind})`).toBeNull();
    }
  });
});

describe('parseIowaLocalWebsites', () => {
  it('parses County Services and City Services tables and skips cross-kind or invalid links', () => {
    const html = `
      <main>
        <h2 id="county-services">County Services</h2>
        <div class="table-expand-wrapper">
          <table class="table">
            <tbody>
              <tr><td>A</td><td><ul>
                <li><a href="https://samplecounty.iowa.gov/departments/"><strong>Sample</strong></a></li>
                <li><a href="http://www.leecounty.org/services.htm"><strong>Lee</strong></a></li>
                <li><a href="https://www.cityofmarion.org/services"><strong>Marion</strong></a></li>
                <li><a href="https://www.unrelatedchamber.com/"><strong>Cass</strong></a></li>
              </ul></td></tr>
            </tbody>
          </table>
        </div>
        <h2 id="city-services">City Services</h2>
        <div class="table-expand-wrapper">
          <table class="table">
            <tbody>
              <tr><td>M</td><td><ul>
                <li><a href="http://www.cityofmapleton.org/Resident-Services"><strong>Mapleton</strong></a></li>
                <li><a href="https://www.smgov.org/Services/default.aspx"><strong>Sample Mesa</strong></a></li>
                <li><a href="https://www.clintoncounty-ia.gov/departments/"><strong>Clinton</strong></a></li>
              </ul></td></tr>
            </tbody>
          </table>
        </div>
      </main>
    `;
    const parsed = parseIowaLocalWebsites(html, {
      sourceUrl: IA_LOCAL_WEBSITES_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedInvalid).toBe(3);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.localities).toEqual([
      { kind: 'city', name: 'Mapleton', website: 'https://www.cityofmapleton.org/' },
      { kind: 'city', name: 'Sample Mesa', website: 'https://www.smgov.org/' },
      { kind: 'county', name: 'Lee', website: 'https://www.leecounty.org/' },
      { kind: 'county', name: 'Sample', website: 'https://samplecounty.iowa.gov/' },
    ]);
    expect(parsed?.rows[0]).toMatchObject({
      directory: IA_LOCAL_WEBSITES.key,
      unit: { state: 'IA', name: 'Mapleton', kind: 'city', county: null },
      officeTitle: null,
      holder: null,
      unitSite: 'https://www.cityofmapleton.org/',
      sourceUrl: IA_LOCAL_WEBSITES_URL,
      readOn: TODAY,
    });
  });

  it('returns null when neither County Services nor City Services table exists', () => {
    expect(
      parseIowaLocalWebsites('<html><body><p>Empty</p></body></html>', {
        sourceUrl: IA_LOCAL_WEBSITES_URL,
        readOn: TODAY,
      }),
    ).toBeNull();
  });
});

describe('readIowaLocalWebsites', () => {
  it('fetches via the adapter class and returns clean DirectoryRows', async () => {
    const bucket = createMemoryBucket();
    const html = `
      <h2 id="county-services">County Services</h2>
      <div class="table-expand-wrapper"><table><tbody>
        <tr><td>S</td><td><ul><li><a href="https://samplecounty.iowa.gov/departments/">Sample</a></li></ul></td></tr>
      </tbody></table></div>
      <h2 id="city-services">City Services</h2>
      <div class="table-expand-wrapper"><table><tbody>
        <tr><td>M</td><td><ul><li><a href="https://www.mapletoniowa.gov/services">Mapleton</a></li></ul></td></tr>
      </tbody></table></div>
    `;
    const fetcher = fakeFetcher(bucket, {
      [IA_LOCAL_WEBSITES_URL]: { body: Buffer.from(html, 'utf8'), contentType: 'text/html' },
    });
    const read = await readIowaLocalWebsites(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [IA_LOCAL_WEBSITES_URL, 'adapter', 'IA'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: IA_LOCAL_WEBSITES.key,
      counts: { documents: 1, rows: 2, holders: 0, droppedContact: 0, unread: 0 },
    });
  });

  it('returns format on unexpected layout and not_found when no valid websites remain', async () => {
    const bucket = createMemoryBucket();
    const badFetcher = fakeFetcher(bucket, {
      [IA_LOCAL_WEBSITES_URL]: {
        body: Buffer.from('<html><body>No tables</body></html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(
      await readIowaLocalWebsites(fixtureContext({ bucket, fetcher: badFetcher, now: NOW })),
    ).toEqual({
      kind: 'format',
      directory: IA_LOCAL_WEBSITES.key,
      url: IA_LOCAL_WEBSITES_URL,
    });

    const emptyFetcher = fakeFetcher(bucket, {
      [IA_LOCAL_WEBSITES_URL]: {
        body: Buffer.from(
          '<h2 id="county-services">County Services</h2><table><tbody><tr><td><a href="https://www.facebook.com/sample">Sample</a></td></tr></tbody></table>',
          'utf8',
        ),
        contentType: 'text/html',
      },
    });
    expect(
      await readIowaLocalWebsites(fixtureContext({ bucket, fetcher: emptyFetcher, now: NOW })),
    ).toEqual({
      kind: 'not_found',
      directory: IA_LOCAL_WEBSITES.key,
      url: IA_LOCAL_WEBSITES_URL,
    });
  });
});
