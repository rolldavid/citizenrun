import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  STATEWIDE_ASSOCIATION_URLS,
  parseNasdaAgricultureHtml,
  parseNassSecretariesHtml,
  parseNgaGovernorsHtml,
  parseNlgaLtGovernorsHtml,
  parseWikipediaAttorneysGeneralHtml,
  readStatewideAssociations,
} from './statewide-associations.ts';

const DAY = '2026-12-25';

describe('statewide association second-source readers', () => {
  it('parses NGA governors including Alaska and Hawaii without retaining PII', () => {
    const html = `
      <main>
        <div class="governor-card">
          <div class="governor-state">Alaska</div>
          <h3 class="governor-name">Gov. Avery North (R)</h3>
          <p class="contact">office@example.gov 555-0100</p>
        </div>
        <div class="governor-card">
          <div class="governor-state">Hawaii</div>
          <h3 class="governor-name">Gov. Kai Pacific (D)</h3>
        </div>
        <div class="governor-card">
          <div class="governor-state">Guam</div>
          <h3 class="governor-name">Gov. Territory Leader (D)</h3>
        </div>
      </main>
    `;
    const rows = parseNgaGovernorsHtml(html, {
      sourceUrl: STATEWIDE_ASSOCIATION_URLS['nga-governors'],
      readOn: DAY,
    });
    expect(rows.map((r) => [r.state, r.role, r.holder.full, r.party])).toEqual([
      ['AK', 'governor', 'Avery North', 'republican'],
      ['HI', 'governor', 'Kai Pacific', 'democratic'],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/@|555-0100/);
  });

  it('parses NLGA, NASS, NASDA, and Wikipedia AG tables and skips acting or vacant entries', () => {
    const nlgaHtml = `
      <table>
        <tr><th>State</th><th>Lieutenant Governor</th><th>Party</th></tr>
        <tr><td>Alaska</td><td>Jordan Tundra</td><td>Republican</td></tr>
        <tr><td>New Jersey</td><td>Taylor Garden</td><td>Democratic</td></tr>
      </table>
    `;
    expect(
      parseNlgaLtGovernorsHtml(nlgaHtml, {
        sourceUrl: STATEWIDE_ASSOCIATION_URLS['nlga-lt-governors'],
        readOn: DAY,
      }).map((r) => [r.state, r.holder.full, r.party]),
    ).toEqual([
      ['AK', 'Jordan Tundra', 'republican'],
      ['NJ', 'Taylor Garden', 'democratic'],
    ]);

    const nassHtml = `
      <div class="member-card">
        <span class="member-state">Ohio</span>
        <h3 class="member-name">Hon. Morgan Buckeye</h3>
      </div>
      <div class="member-card">
        <span class="member-state">Vermont</span>
        <h3 class="member-name">Secretary Riley Maple</h3>
      </div>
    `;
    expect(
      parseNassSecretariesHtml(nassHtml, {
        sourceUrl: STATEWIDE_ASSOCIATION_URLS['nass-secretaries'],
        readOn: DAY,
      }).map((r) => [r.state, r.role, r.holder.full]),
    ).toEqual([
      ['OH', 'secretary-of-state', 'Morgan Buckeye'],
      ['VT', 'secretary-of-state', 'Riley Maple'],
    ]);

    const nasdaHtml = `
      <div class="member-card">
        <span class="state">Iowa</span>
        <h3 class="name">Commissioner Casey Prairie</h3>
      </div>
      <div class="member-card">
        <span class="state">Georgia</span>
        <h3 class="name">Vacant</h3>
      </div>
    `;
    expect(
      parseNasdaAgricultureHtml(nasdaHtml, {
        sourceUrl: STATEWIDE_ASSOCIATION_URLS['nasda-agriculture'],
        readOn: DAY,
      }).map((r) => [r.state, r.role, r.holder.full]),
    ).toEqual([['IA', 'agriculture-commissioner', 'Casey Prairie']]);

    const wikiHtml = `
      <table class="wikitable">
        <tr><th>State</th><th>Attorney General</th><th>Party</th><th>Assumed office</th></tr>
        <tr><td>Ohio</td><td>Alex Midwest[1]</td><td>Republican</td><td>June 2026</td></tr>
        <tr><td>Texas</td><td>Acting Officer</td><td>Republican</td><td>2026</td></tr>
        <tr><td>California</td><td>Sam Coast</td><td>Democratic</td><td>2021</td></tr>
      </table>
    `;
    expect(
      parseWikipediaAttorneysGeneralHtml(wikiHtml, {
        sourceUrl: STATEWIDE_ASSOCIATION_URLS['wikipedia-attorneys-general'],
        readOn: DAY,
      }).map((r) => [r.state, r.role, r.holder.full, r.party]),
    ).toEqual([
      ['CA', 'attorney-general', 'Sam Coast', 'democratic'],
      ['OH', 'attorney-general', 'Alex Midwest', 'republican'],
    ]);
  });

  it('fetches selected statewide sources and reports per-source counts and failures', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === STATEWIDE_ASSOCIATION_URLS['nga-governors']) {
        return {
          body: '<div class="governor-card"><span class="state">Alaska</span><h3 class="name">Avery North (R)</h3></div>',
          contentType: 'text/html',
        };
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    });
    const ctx = s09Context(bucket, fetcher);
    const result = await readStatewideAssociations(ctx, {
      sources: ['nga-governors', 'nlga-lt-governors'],
    });
    expect(result.counts['nga-governors']).toBe(1);
    expect(result.counts['nlga-lt-governors']).toBe(0);
    expect(result.holders).toHaveLength(1);
    expect(result.failures).toEqual([{ sourceId: 'nlga-lt-governors', reason: 'fetch_error' }]);
  });
});
