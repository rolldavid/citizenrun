import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  WA_AWC_DIRECTORY_URL,
  WA_AWC_MUNICIPAL,
  classifyWaAwcTitle,
  extractWaAwcCityUrls,
  parseWaAwcCityHtml,
  readWaAwcMunicipal,
} from './wa-awc-municipal.ts';

const CITY_HTML = `<!doctype html><html><body>
  <section class="awc-city">
    <h2>City of Cedarbrook</h2>
    <p>County: Snohomish County</p>
    <p>Form of Government: Mayor-Council</p>
    <p><a href="https://www.cedarbrookwa.example.gov">Official Website</a></p>
    <p>Phone: 425-555-0123 | 200 Evergreen Way, Cedarbrook, WA 98201</p>
    <table>
      <tr><th>Title</th><th>Name</th><th>Term</th></tr>
      <tr><td>Mayor</td><td>Hon. Tessa Lindqvist <a href="mailto:mayor@cedarbrookwa.example.invalid">email</a></td><td>2027</td></tr>
      <tr><td>Deputy Mayor, Pos. 1</td><td>Devon Takahashi</td><td>2029</td></tr>
      <tr><td>Councilmember, Position 2</td><td>Camille Osei</td><td>2027</td></tr>
      <tr><td>Councilmember, Position 3</td><td>Vacant</td><td>2029</td></tr>
      <tr><td>City Administrator</td><td>Grant Admin</td><td></td></tr>
      <tr><td>City Clerk</td><td>Sharon Clerk</td><td></td></tr>
      <tr><td>City Attorney</td><td>Paul Legal</td><td></td></tr>
      <tr><td>Councilmember, Position 4</td><td>City Hall</td><td>2029</td></tr>
    </table>
  </section>
  <a href="/city-town-profiles/pinecrest/">Pinecrest</a>
</body></html>`;

describe('wa-awc-municipal', () => {
  it('classifies elected WA municipal roles and drops appointed managers, clerks, and attorneys', () => {
    expect(classifyWaAwcTitle('Mayor', 'city')).toMatchObject({ officeTitle: 'Mayor' });
    expect(classifyWaAwcTitle('Deputy Mayor, Position 1', 'city')).toMatchObject({
      officeTitle: 'Councilmember',
      bodyName: 'City Council',
      role: 'Deputy Mayor',
      seat: 'Position 1',
    });
    expect(classifyWaAwcTitle('City Manager', 'city')).toBeNull();
    expect(classifyWaAwcTitle('City Clerk', 'city')).toBeNull();
    expect(classifyWaAwcTitle('Clerk-Treasurer', 'town')).toBeNull();
    expect(classifyWaAwcTitle('Police Chief', 'city')).toBeNull();
  });

  it('parses WA mayors, deputy mayors, councilmembers, form of government, and official sites with zero PII', () => {
    const parsed = parseWaAwcCityHtml(CITY_HTML, {
      sourceUrl: WA_AWC_DIRECTORY_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === WA_AWC_MUNICIPAL.key)).toBe(true);

    const mayor = parsed.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor).toMatchObject({
      unit: { state: 'WA', name: 'Cedarbrook', kind: 'city', county: 'Snohomish' },
      holder: { full: 'Tessa Lindqvist' },
      formOfGovernment: 'Mayor-Council',
      unitSite: 'https://www.cedarbrookwa.example.gov',
      termEnd: '2027',
    });
    expect(parsed.rows.find((r) => r.role === 'Deputy Mayor')?.seat).toBe('Position 1');
    expect(parsed.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);
  });

  it('extracts AWC city profile links and reads profiles via ctx.fetcher', async () => {
    expect(extractWaAwcCityUrls(CITY_HTML, WA_AWC_DIRECTORY_URL)).toEqual([
      'https://wacities.org/city-town-profiles/pinecrest/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WA_AWC_DIRECTORY_URL]: { body: CITY_HTML, contentType: 'text/html' },
      'https://wacities.org/city-town-profiles/pinecrest/': {
        body: `<h1>Town of Pinecrest</h1><p>County: Kitsap County</p><dl><dt>Mayor</dt><dd>Kieran Walsh</dd><dt>Town Administrator</dt><dd>Skip Staff</dd></dl>`,
        contentType: 'text/html',
      },
    });
    const res = await readWaAwcMunicipal(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(5);
    expect(res.counts.documents).toBe(2);
  });
});
