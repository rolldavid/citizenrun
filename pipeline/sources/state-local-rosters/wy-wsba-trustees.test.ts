import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  WY_WSBA_DIRECTORY_URL,
  WY_WSBA_TRUSTEES,
  extractWyWsbaDistrictUrls,
  parseWyWsbaTrusteesHtml,
  readWyWsbaTrustees,
} from './wy-wsba-trustees.ts';

const DIRECTORY_HTML = `<!doctype html><html><body>
  <section class="wsba-district">
    <h2>Laramie County School District #1</h2>
    <p><a class="district-site" href="https://www.laramiesd1.example.org">District Website</a></p>
    <table>
      <tr><th>Trustee</th><th>Role</th><th>Area</th><th>Term</th></tr>
      <tr><td>Audrey Callahan</td><td>Chairman</td><td>Area A</td><td>2028</td></tr>
      <tr><td>Bramwell Ortiz</td><td>Vice Chairman</td><td>Area B</td><td>2026</td></tr>
      <tr><td>Lillian Park</td><td>Clerk</td><td>At-Large</td><td>2028</td></tr>
      <tr><td>Vacant</td><td>Trustee</td><td>Area C</td><td>2028</td></tr>
      <tr><td>Dr. Martin Chief</td><td>Superintendent</td><td></td><td>2029</td></tr>
      <tr><td>Diane Ledger</td><td>Business Manager</td><td></td><td></td></tr>
      <tr><td>School District</td><td>Trustee</td><td></td><td>2028</td></tr>
    </table>
  </section>
  <a href="/school-districts/albany-1/">Albany County School District #1</a>
</body></html>`;

describe('wy-wsba-trustees', () => {
  it('parses WY school trustees and statutory trustee officers while excluding superintendents & business managers', () => {
    const parsed = parseWyWsbaTrusteesHtml(DIRECTORY_HTML, {
      sourceUrl: WY_WSBA_DIRECTORY_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === WY_WSBA_TRUSTEES.key)).toBe(true);

    const chair = parsed.rows.find((r) => r.holder?.full === 'Audrey Callahan');
    expect(chair).toMatchObject({
      unit: {
        state: 'WY',
        name: 'Laramie County School District #1',
        kind: 'school_district',
        county: 'Laramie',
      },
      officeTitle: 'School Board Trustee',
      bodyName: 'Board of Trustees',
      role: 'Chair',
      seat: 'Area A',
      termEnd: '2028',
      unitSite: 'https://www.laramiesd1.example.org',
    });
    expect(parsed.rows.find((r) => r.holder?.full === 'Lillian Park')?.role).toBe('Clerk');
    expect(parsed.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);
    expect(parsed.rows.some((r) => r.holder?.full.includes('Chief'))).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full.includes('Ledger'))).toBe(false);
  });

  it('extracts district URLs and reads directory through ctx.fetcher', async () => {
    expect(extractWyWsbaDistrictUrls(DIRECTORY_HTML, WY_WSBA_DIRECTORY_URL)).toEqual([
      'https://www.wsba-wy.org/school-districts/albany-1/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WY_WSBA_DIRECTORY_URL]: { body: DIRECTORY_HTML, contentType: 'text/html' },
      'https://www.wsba-wy.org/school-districts/albany-1/': {
        body: `<h1>Albany County School District #1</h1><div class="trustee-card"><strong class="name">Garrett Stone</strong><span class="role">Treasurer</span><span class="term">2028</span></div>`,
        contentType: 'text/html',
      },
    });
    const res = await readWyWsbaTrustees(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(5);
    expect(res.counts.documents).toBe(2);
  });
});
