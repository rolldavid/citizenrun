import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DE_COUNTIES_URL,
  DE_LOCAL_WEBSITES,
  DE_MUNICIPALITIES_URL,
  officialDeLocalUrl,
  parseDeLocalWebsites,
  readDelawareLocalWebsites,
} from './de-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('officialDeLocalUrl', () => {
  it('accepts dedicated *.delaware.gov municipal hosts, .gov/.us hosts, locality domains, and county acronym domains', () => {
    expect(officialDeLocalUrl('http://sampleton.delaware.gov/', 'Sampleton', 'municipality')).toBe(
      'https://sampleton.delaware.gov/',
    );
    expect(officialDeLocalUrl('https://www.kentcountyde.gov/Home', 'Kent', 'county')).toBe(
      'https://www.kentcountyde.gov/',
    );
    expect(officialDeLocalUrl('https://nccde.org/', 'New Castle', 'county')).toBe(
      'https://nccde.org/',
    );
    expect(officialDeLocalUrl('https://www.cityofmapleton.com/', 'Mapleton', 'municipality')).toBe(
      'https://www.cityofmapleton.com/',
    );
  });

  it('rejects Delaware state portal subdomains, social media, associations, and unrelated hosts', () => {
    for (const [raw, name, kind] of [
      ['https://delaware.gov/guides/municipalities/', 'Sampleton', 'municipality'],
      ['https://news.delaware.gov/', 'Sampleton', 'municipality'],
      ['https://governor.delaware.gov/', 'Sampleton', 'municipality'],
      ['https://www.dllg.us/', 'Sampleton', 'municipality'],
      ['https://www.udel.edu/ipa/', 'Kent', 'county'],
      ['https://www.facebook.com/delaware.gov', 'Sampleton', 'municipality'],
      ['https://unrelated.example.org/', 'Sampleton', 'municipality'],
    ] as const) {
      expect(officialDeLocalUrl(raw, name, kind), `${raw} (${name}, ${kind})`).toBeNull();
    }
  });
});

describe('parseDeLocalWebsites', () => {
  it('parses all county sections, ignores HTML comments, deduplicates multi-county units, and adds counties', () => {
    const muniHtml = `
      <main>
        <h3>New Castle County</h3>
        <div><ul>
          <li><a href="https://arden.delaware.gov/">Arden</a></li>
          <li><a href="http://clayton.delaware.gov/">Clayton</a> *</li>
        </ul></div>
        <h3>Kent County</h3>
        <div><ul>
          <li><a href="http://clayton.delaware.gov/">Clayton</a> *</li>
          <li><a href="https://www.cityofdover.com/">Dover</a></li>
        </ul></div>
        <h3>Sussex County</h3>
        <!-- <h3>Sussex County</h3> -->
        <div><ul>
          <li><a href="https://www.oceanviewde.gov/">Ocean View</a></li>
        </ul></div>
      </main>
    `;
    const countyHtml = `
      <main>
        <h4 id="local">Local Government</h4>
        <div class="row">
          <p>
            <a href="https://nccde.org/">New Castle County</a>
            <a href="https://www.kentcountyde.gov/Home">Kent County</a>
            <a href="https://sussexcountyde.gov/">Sussex County</a>
          </p>
        </div>
        <h3>Next Section</h3>
      </main>
    `;
    const parsed = parseDeLocalWebsites(muniHtml, countyHtml, {
      municipalitiesUrl: DE_MUNICIPALITIES_URL,
      countiesUrl: DE_COUNTIES_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedInvalid).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.localities.map((l) => [l.kind, l.name, l.county, l.website])).toEqual([
      ['county', 'Kent', null, 'https://www.kentcountyde.gov/'],
      ['county', 'New Castle', null, 'https://nccde.org/'],
      ['county', 'Sussex', null, 'https://sussexcountyde.gov/'],
      ['municipality', 'Arden', 'New Castle', 'https://arden.delaware.gov/'],
      ['municipality', 'Clayton', null, 'https://clayton.delaware.gov/'],
      ['municipality', 'Dover', 'Kent', 'https://www.cityofdover.com/'],
      ['municipality', 'Ocean View', 'Sussex', 'https://www.oceanviewde.gov/'],
    ]);
  });

  it('returns null when county headings are missing from the municipalities guide', () => {
    expect(
      parseDeLocalWebsites('<html><body><p>Empty</p></body></html>', null, {
        municipalitiesUrl: DE_MUNICIPALITIES_URL,
        countiesUrl: DE_COUNTIES_URL,
        readOn: TODAY,
      }),
    ).toBeNull();
  });
});

describe('readDelawareLocalWebsites', () => {
  it('fetches both guides via adapter class and returns combined clean DirectoryRows', async () => {
    const bucket = createMemoryBucket();
    const muniHtml = `
      <h3>New Castle County</h3>
      <div><ul><li><a href="https://arden.delaware.gov/">Arden</a></li></ul></div>
    `;
    const countyHtml = `
      <h4 id="local">Local Government</h4>
      <div><a href="https://nccde.org/">New Castle County</a></div>
    `;
    const fetcher = fakeFetcher(bucket, {
      [DE_MUNICIPALITIES_URL]: { body: Buffer.from(muniHtml, 'utf8'), contentType: 'text/html' },
      [DE_COUNTIES_URL]: { body: Buffer.from(countyHtml, 'utf8'), contentType: 'text/html' },
    });
    const read = await readDelawareLocalWebsites(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [DE_MUNICIPALITIES_URL, 'adapter', 'DE'],
      [DE_COUNTIES_URL, 'adapter', 'DE'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: DE_LOCAL_WEBSITES.key,
      counts: { documents: 2, rows: 2, holders: 0, droppedContact: 0, unread: 0 },
    });
  });

  it('returns format on unexpected layout', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [DE_MUNICIPALITIES_URL]: {
        body: Buffer.from('<html><body>No headings</body></html>', 'utf8'),
        contentType: 'text/html',
      },
      [DE_COUNTIES_URL]: {
        body: Buffer.from('<html><body>No headings</body></html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(await readDelawareLocalWebsites(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'format',
      directory: DE_LOCAL_WEBSITES.key,
      url: DE_MUNICIPALITIES_URL,
    });
  });
});
