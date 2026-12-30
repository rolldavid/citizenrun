import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DE_UDEL_IPA_URL,
  DE_UDEL_MUNICIPAL,
  classifyDeUdelTitle,
  extractDeUdelMunicipalityUrls,
  parseDeUdelMunicipalHtml,
  readDeUdelMunicipal,
} from './de-udel-municipal.ts';
import { rowCarriesContact } from './types.ts';

const DIRECTORY_HTML = `<!doctype html><html><body>
  <div class="panel">
    <div class="panel-heading">City of Harborford</div>
    <div class="panel-body">
      <p>County: Kent</p>
      <p><a class="muni-site" href="https://www.harborfordde.example.gov">Official Website</a></p>
      <p>Elena Navarro, Mayor<br>101 Main St, Harborford, DE 19901<br>Phone: 302-555-0111</p>
      <p>Malcolm Price, Vice Mayor, District 2<br>Email: council@harborfordde.example.invalid</p>
      <p>Sonia Patel, Council Member, District 1</p>
      <p>Gregory Staff, City Manager</p>
      <p>Helen Counsel, City Solicitor</p>
      <p>Chief Owen Badge, Chief of Police</p>
    </div>
  </div>
  <div class="panel">
    <div class="panel-heading">Town of Bayside</div>
    <div class="panel-body">
      <p>County: Sussex</p>
      <table>
        <tr><th>Title</th><th>Name</th><th>Term</th></tr>
        <tr><td>Mayor</td><td>Caleb Whitaker</td><td>2028</td></tr>
        <tr><td>Town Commissioner</td><td>Rachelle Diaz</td><td>2027</td></tr>
        <tr><td>Town Commissioner</td><td>Vacant</td><td>2028</td></tr>
        <tr><td>Town Clerk</td><td>Nora Appointed</td><td>2028</td></tr>
      </table>
    </div>
  </div>
  <div class="panel">
    <div class="panel-heading">Kent County</div>
    <div class="panel-body"><p>Skip County Panel, Commissioner</p></div>
  </div>
  <a href="/local-government/municipalities/seabreeze/">Seabreeze</a>
</body></html>`;

describe('de-udel-municipal', () => {
  it('classifies DE municipal elected titles and excludes managers, clerks, and solicitors', () => {
    expect(classifyDeUdelTitle('Mayor', 'city')).toMatchObject({ officeTitle: 'Mayor' });
    expect(classifyDeUdelTitle('Vice Mayor, District 2', 'city')).toMatchObject({
      officeTitle: 'Council Member',
      role: 'Vice Mayor',
      seat: 'District 2',
    });
    expect(classifyDeUdelTitle('Town Commissioner', 'town')).toMatchObject({
      officeTitle: 'Commissioner',
      bodyName: 'Board of Commissioners',
    });
    expect(classifyDeUdelTitle('Town Manager', 'town')).toBeNull();
    expect(classifyDeUdelTitle('City Solicitor', 'city')).toBeNull();
    expect(classifyDeUdelTitle('Chief of Police', 'city')).toBeNull();
  });

  it('parses Delaware municipal rosters, skips county panels and appointed staff, and strips PII', () => {
    const parsed = parseDeUdelMunicipalHtml(DIRECTORY_HTML, {
      sourceUrl: DE_UDEL_IPA_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === DE_UDEL_MUNICIPAL.key)).toBe(true);

    const mayor = parsed.rows.find((r) => r.holder?.full === 'Elena Navarro');
    expect(mayor).toMatchObject({
      unit: { state: 'DE', name: 'Harborford', kind: 'city', county: 'Kent' },
      officeTitle: 'Mayor',
      unitSite: 'https://www.harborfordde.example.gov',
    });
    expect(parsed.rows.some((r) => r.unit.name === 'Kent County')).toBe(false);
    expect(parsed.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);
  });

  it('discovers IPA municipality links and reads directory via ctx.fetcher', async () => {
    expect(extractDeUdelMunicipalityUrls(DIRECTORY_HTML, DE_UDEL_IPA_URL)).toEqual([
      'https://www.ipa.udel.edu/local-government/municipalities/seabreeze/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [DE_UDEL_IPA_URL]: { body: DIRECTORY_HTML, contentType: 'text/html' },
      'https://www.ipa.udel.edu/local-government/municipalities/seabreeze/': {
        body: `<h1>Town of Seabreeze</h1><p>County: Sussex</p><table><tr><td>Mayor</td><td>Isaac Romero</td><td>2028</td></tr></table>`,
        contentType: 'text/html',
      },
    });
    const res = await readDeUdelMunicipal(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(7);
  });
});
