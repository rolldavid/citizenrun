import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_GOV_WEBSITES,
  CT_WEBSITES_URL,
  parseCtWebsites,
  parseCtWebsiteUnit,
  readCtWebsites,
} from './ct-websites.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
  <body>
    <nav><a href="https://portal.ct.gov/government">Government</a></nav>
    <div class="content">
      <div class="results">
        <div><a href="#A">A</a> <a href="#H">H</a></div>
        <div>
          <ul>
            <li><a href="http://www.andoverconnecticut.org">Andover</a></li>
            <li><a href="https://www.hartfordct.gov/">Hartford</a></li>
            <li><a href="https://www.facebook.com/SomeTown">Social Only</a></li>
            <li><a href="https://portal.ct.gov/something">State Portal</a></li>
            <li><a href="not a url">Bad Entry</a></li>
          </ul>
        </div>
      </div>
    </div>
  </body>
</html>`;

describe('ct-websites', () => {
  it('classifies consolidated cities as city and towns as town', () => {
    expect(parseCtWebsiteUnit('Hartford')).toEqual({
      state: 'CT',
      name: 'Hartford',
      kind: 'city',
      county: null,
    });
    expect(parseCtWebsiteUnit('Andover')).toEqual({
      state: 'CT',
      name: 'Andover',
      kind: 'town',
      county: null,
    });
  });

  it('extracts official municipal websites and skips state portal and social hosts', () => {
    const parsed = parseCtWebsites(SAMPLE_HTML, {
      sourceUrl: CT_WEBSITES_URL,
      readOn: '2026-12-22',
    });

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      directory: CT_GOV_WEBSITES.key,
      unit: { state: 'CT', name: 'Andover', kind: 'town', county: null },
      unitSite: 'https://www.andoverconnecticut.org',
      officeTitle: null,
      holder: null,
    });
    expect(parsed.rows[1]).toMatchObject({
      unit: { state: 'CT', name: 'Hartford', kind: 'city', county: null },
      unitSite: 'https://www.hartfordct.gov/',
    });
    expect(parsed.unread).toEqual(['Bad Entry -> not a url']);
  });

  it('reads through the fetcher with zero droppedContact', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CT_WEBSITES_URL]: {
        body: SAMPLE_HTML,
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-22T12:00:00.000Z') });

    const result = await readCtWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts).toEqual({
      documents: 1,
      rows: 2,
      holders: 0,
      droppedContact: 0,
      unread: 1,
    });
  });
});
