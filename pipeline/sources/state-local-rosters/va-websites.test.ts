import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  VA_GOV_WEBSITES,
  VA_WEBSITES_URL,
  parseVaLocality,
  parseVaWebsites,
  readVaWebsites,
} from './va-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const SOURCE = { sourceUrl: VA_WEBSITES_URL, readOn: '2026-12-21' };

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <main id="js-vagov-list--locality">
    <ul class="va-collection list">
      <li class="va-block va-block--row">
        <a class="va-block__link" href="https://www.co.accomack.va.us/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">Accomack County</span>
          </div>
          <span class="js-vagov-filter__data--gis-name">Accomack County</span>
          <span class="js-vagov-filter__data--type">1</span>
        </a>
      </li>
      <li class="va-block va-block--row">
        <a class="va-block__link" href="https://cumberlandcounty.virginia.gov/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">Cumberland County</span>
          </div>
          <span class="js-vagov-filter__data--type">1</span>
        </a>
      </li>
      <li class="va-block va-block--row">
        <a class="va-block__link" href="https://www.alexandriava.gov/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">Alexandria City</span>
          </div>
          <span class="js-vagov-filter__data--type">2</span>
        </a>
      </li>
      <li class="va-block va-block--row">
        <a class="va-block__link" href="http://www.west-point.va.us/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">West Point, Town of</span>
          </div>
          <span class="js-vagov-filter__data--type">3</span>
        </a>
      </li>
      <li class="va-block va-block--row">
        <a class="va-block__link" href="https://www.virginia.org/places-to-visit/white-stone/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">White Stone, Town of</span>
          </div>
          <span class="js-vagov-filter__data--type">3</span>
        </a>
      </li>
      <li class="va-block va-block--row">
        <a class="va-block__link" href="https://www.alexandriava.gov/">
          <div class="va-block__text">
            <span class="js-vagov-filter__data--name">Alexandria City</span>
          </div>
          <span class="js-vagov-filter__data--type">2</span>
        </a>
      </li>
    </ul>
  </main>
</body>
</html>`;

describe('parseVaLocality', () => {
  it('maps type codes 1, 2 and 3 to county, city and town units', () => {
    expect(parseVaLocality('Accomack County', '1')).toEqual({
      state: 'VA',
      name: 'Accomack',
      kind: 'county',
      county: null,
    });
    expect(parseVaLocality('Charles City County', '1')).toEqual({
      state: 'VA',
      name: 'Charles City',
      kind: 'county',
      county: null,
    });
    expect(parseVaLocality('Alexandria City', '2')).toEqual({
      state: 'VA',
      name: 'Alexandria',
      kind: 'city',
      county: null,
    });
    expect(parseVaLocality('Abingdon, Town of', '3')).toEqual({
      state: 'VA',
      name: 'Abingdon',
      kind: 'town',
      county: null,
    });
    expect(parseVaLocality('Unknown Locality', '9')).toBeNull();
  });
});

describe('parseVaWebsites', () => {
  it('parses counties, cities and towns, retains county subdomains of virginia.gov, and drops virginia.org tourism fallbacks', () => {
    const { rows, unread } = parseVaWebsites(SAMPLE_HTML, SOURCE);
    expect(unread).toEqual([]);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      ['Accomack', 'county', 'https://www.co.accomack.va.us/'],
      ['Cumberland', 'county', 'https://cumberlandcounty.virginia.gov/'],
      ['Alexandria', 'city', 'https://www.alexandriava.gov/'],
      ['West Point', 'town', 'https://www.west-point.va.us/'],
    ]);
    for (const row of rows) {
      expect(row.directory).toBe(VA_GOV_WEBSITES.key);
      expect(row.holder).toBeNull();
      expect(looksPersonal(JSON.stringify(row))).toBe(false);
    }
  });
});

describe('readVaWebsites', () => {
  it('fetches and parses the virginia.gov local government page through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [VA_WEBSITES_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: NOW,
    });
    const result = await readVaWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.directory).toBe(VA_GOV_WEBSITES.key);
      expect(result.counts).toEqual({
        documents: 1,
        rows: 4,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
    }
  });

  it('reports refused, deferred and not_found outcomes cleanly', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readVaWebsites(ctx({ [VA_WEBSITES_URL]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: VA_GOV_WEBSITES.key,
      url: VA_WEBSITES_URL,
      status: 403,
    });
    expect(
      await readVaWebsites(ctx({ [VA_WEBSITES_URL]: { kind: 'disallowed', reason: 'daily_cap' } })),
    ).toEqual({ kind: 'deferred', directory: VA_GOV_WEBSITES.key });
    expect(
      await readVaWebsites(
        ctx({ [VA_WEBSITES_URL]: { body: '<p>Moved</p>', contentType: 'text/html' } }),
      ),
    ).toEqual({ kind: 'not_found', directory: VA_GOV_WEBSITES.key, url: VA_WEBSITES_URL });
  });
});
