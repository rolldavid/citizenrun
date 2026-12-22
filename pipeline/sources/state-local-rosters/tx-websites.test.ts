import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_SOS_COUNTY_WEBSITES,
  TX_SOS_COUNTY_WEBSITE_PAGES,
  parseTxCountyWebsitesPage,
  readTxCountyWebsites,
  rootCountyOrigin,
  txCountyWebsitePageUrl,
} from './tx-websites.ts';

function samplePage(cards: readonly string[]): string {
  return `<!doctype html>
<html>
  <body>
    <h1>Election Officials, Voter Registrars, and Office Holders</h1>
    <div class="election-official-page">
      ${cards.join('\n')}
    </div>
  </body>
</html>`;
}

describe('tx-websites', () => {
  it('normalizes county subpages to root origins', () => {
    expect(
      rootCountyOrigin('https://www.co.anderson.tx.us/default.aspx?Anderson_County/Elections'),
    ).toBe('https://www.co.anderson.tx.us/');
    expect(rootCountyOrigin('https://www.bellcountytx.com/departments/elections/')).toBe(
      'https://www.bellcountytx.com/',
    );
  });

  it('extracts county websites, excludes social/state hosts and ignores officer PII', () => {
    const html = samplePage([
      `<div class="card">
        <h3 class="official-county">Anderson County</h3>
        <div class="official-name">Avery Mercer</div>
        <div>Phone: (555) 111-2222</div>
        <a href="http://www.co.anderson.tx.us/default.aspx?Anderson_County/Elections">Anderson County website <span>(opens in a new tab)</span></a>
      </div>`,
      `<div class="card">
        <h3 class="official-county">Bell County</h3>
        <a href="https://www.bellcountytx.com/">Bell County website</a>
      </div>`,
      `<div class="card">
        <h3 class="official-county">Social County</h3>
        <a href="https://www.facebook.com/socialcounty">Social County website</a>
      </div>`,
      `<div class="card">
        <h3 class="official-county">Empty County</h3>
      </div>`,
    ]);

    const parsed = parseTxCountyWebsitesPage(html, {
      sourceUrl: txCountyWebsitePageUrl(0),
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]).toMatchObject({
      directory: TX_SOS_COUNTY_WEBSITES.key,
      unit: { state: 'TX', name: 'Anderson', kind: 'county', county: null },
      unitSite: 'https://www.co.anderson.tx.us/',
      officePage: 'https://www.co.anderson.tx.us/default.aspx?Anderson_County/Elections',
      holder: null,
      officeTitle: null,
    });
    expect(parsed?.rows[0]?.quote).not.toMatch(/555|Avery/u);
    expect(parsed?.rows[1]).toMatchObject({
      unit: { state: 'TX', name: 'Bell', kind: 'county', county: null },
      unitSite: 'https://www.bellcountytx.com/',
      officePage: null,
    });
  });

  it('reads all six pages through the fetcher with zero droppedContact', async () => {
    const bucket = createMemoryBucket();
    const counties = ['Anderson', 'Bell', 'Collin', 'Denton', 'El Paso', 'Fort Bend'];
    const answers: Record<string, Parameters<typeof fakeFetcher>[1][string]> = {};
    for (const pageNum of TX_SOS_COUNTY_WEBSITE_PAGES) {
      const name = counties[pageNum] ?? 'Travis';
      const slug = name.toLowerCase().replace(/\s+/gu, '');
      answers[txCountyWebsitePageUrl(pageNum)] = {
        contentType: 'text/html; charset=utf-8',
        body: samplePage([
          `<div class="card">
            <h3 class="official-county">${name} County</h3>
            <a href="https://www.${slug}countytx.gov/elections"> ${name} County website</a>
          </div>`,
        ]),
      };
    }
    const fetcher = fakeFetcher(bucket, answers);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-22T12:00:00.000Z') });

    const result = await readTxCountyWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts).toEqual({
      documents: 6,
      rows: 6,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
  });
});
