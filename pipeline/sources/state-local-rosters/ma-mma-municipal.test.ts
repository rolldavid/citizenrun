import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MA_MMA_COMMUNITY_URL,
  MA_MMA_MUNICIPAL,
  classifyMaMmaTitle,
  extractMaMmaCommunityUrls,
  parseMaMmaCommunityHtml,
  readMaMmaMunicipal,
} from './ma-mma-municipal.ts';
import { rowCarriesContact } from './types.ts';

const INDEX_HTML = `<!doctype html><html><body>
  <main>
    <a href="/community/pinehaven/">Pinehaven</a>
    <a href="https://www.mma.org/community/bayport/">Bayport</a>
    <a href="/about-us/">About MMA</a>
  </main>
</body></html>`;

const TOWN_HTML = `<!doctype html><html><body>
  <h1>Town of Pinehaven</h1>
  <p>County: Middlesex County</p>
  <p>Form of Government: Open Town Meeting</p>
  <p><a class="community-website" href="https://www.pinehavenma.example.gov">Official Website</a></p>
  <p>Phone: 617-555-0144 | 10 Town Common, Pinehaven, MA 01701</p>
  <table>
    <tr><th>Role</th><th>Name</th></tr>
    <tr><td>Select Board Chair</td><td>Hannah Mercer</td></tr>
    <tr><td>Select Board Vice Chair</td><td>Devon Gallagher</td></tr>
    <tr><td>Select Board Member</td><td>Vacant Seat</td></tr>
    <tr><td>Town Manager</td><td>Trevor Appointed</td></tr>
    <tr><td>Town Administrator</td><td>Lydia Admin</td></tr>
    <tr><td>Town Clerk</td><td>Mabel Recorder</td></tr>
  </table>
</body></html>`;

const CITY_HTML = `<!doctype html><html><body>
  <h1>City of Bayport</h1>
  <p>County: Essex County</p>
  <p>Form of Government: Mayor-Council</p>
  <p><a href="https://www.bayportma.example.gov">Municipal Website</a></p>
  <dl>
    <dt>Mayor</dt><dd>Hon. Julian Morales <a href="mailto:mayor@bayportma.example.invalid">email</a></dd>
    <dt>City Councilor, Ward 3</dt><dd>Priya Nair</dd>
    <dt>City Council President, At-Large</dt><dd>Grant Lindholm</dd>
    <dt>City Manager</dt><dd>Skip Manager</dd>
    <dt>City Councilor, Ward 4</dt><dd>City Hall</dd>
  </dl>
</body></html>`;

describe('ma-mma-municipal', () => {
  it('extracts public MMA community URLs under /community/<slug>/', () => {
    expect(extractMaMmaCommunityUrls(INDEX_HTML, MA_MMA_COMMUNITY_URL)).toEqual([
      'https://www.mma.org/community/bayport/',
      'https://www.mma.org/community/pinehaven/',
    ]);
  });

  it('classifies elected MA municipal roles and rejects appointed managers and administrators', () => {
    expect(classifyMaMmaTitle('Board of Selectmen Chair')).toMatchObject({
      officeTitle: 'Select Board Member',
      bodyName: 'Select Board',
      role: 'Chair',
    });
    expect(classifyMaMmaTitle('City Councilor, Ward 2')).toMatchObject({
      officeTitle: 'City Councilor',
      bodyName: 'City Council',
      seat: 'Ward 2',
    });
    expect(classifyMaMmaTitle('Town Manager')).toBeNull();
    expect(classifyMaMmaTitle('Town Administrator')).toBeNull();
    expect(classifyMaMmaTitle('Chief Administrative Officer')).toBeNull();
  });

  it('parses Select Board, Mayor, City Council, form of government, and official websites with zero PII', () => {
    const town = parseMaMmaCommunityHtml(TOWN_HTML, {
      sourceUrl: 'https://www.mma.org/community/pinehaven/',
      readOn: '2026-12-30',
    });
    expect(town).not.toBeNull();
    if (town === null) return;
    expect(town.rows).toHaveLength(3);
    expect(town.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(town.rows[0]?.unit).toEqual({
      state: 'MA',
      name: 'Pinehaven',
      kind: 'town',
      county: 'Middlesex',
    });
    expect(town.rows[0]?.formOfGovernment).toBe('Open Town Meeting');
    expect(town.rows[0]?.unitSite).toBe('https://www.pinehavenma.example.gov');
    expect(town.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);

    const city = parseMaMmaCommunityHtml(CITY_HTML, {
      sourceUrl: 'https://www.mma.org/community/bayport/',
      readOn: '2026-12-30',
    });
    expect(city).not.toBeNull();
    if (city === null) return;
    expect(city.rows).toHaveLength(3);
    expect(city.unread).toHaveLength(1);
    expect(city.rows.every((r) => r.directory === MA_MMA_MUNICIPAL.key)).toBe(true);
  });

  it('fetches index and community profiles cleanly via ctx.fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MA_MMA_COMMUNITY_URL]: { body: INDEX_HTML, contentType: 'text/html' },
      'https://www.mma.org/community/bayport/': { body: CITY_HTML, contentType: 'text/html' },
      'https://www.mma.org/community/pinehaven/': { body: TOWN_HTML, contentType: 'text/html' },
    });
    const res = await readMaMmaMunicipal(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(6);
    expect(res.counts.documents).toBe(3);
  });
});
