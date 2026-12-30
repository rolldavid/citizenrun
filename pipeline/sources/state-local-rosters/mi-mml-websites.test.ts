import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MI_MML_DIRECTORY_URL,
  MI_MML_WEBSITES,
  classifyMiMmlTitle,
  extractMiMmlProfileUrls,
  parseMiMmlDirectoryHtml,
  parseMiMmlProfileHtml,
  readMiMmlWebsites,
} from './mi-mml-websites.ts';
import { rowCarriesContact } from './types.ts';

const DIRECTORY_HTML = `<!doctype html><html><body>
  <table>
    <tr><th>Municipality</th><th>Type</th><th>County</th><th>Website</th><th>Council Size</th><th>Mayor / President</th></tr>
    <tr>
      <td><a href="/mi-municipalities/birchwood/">City of Birchwood</a></td>
      <td>City</td>
      <td>Kent County</td>
      <td><a href="https://www.birchwoodmi.example.gov">birchwoodmi.example.gov</a></td>
      <td>7</td>
      <td>Evelyn Hartwell</td>
    </tr>
    <tr>
      <td><a href="/mi-municipalities/maple-creek/">Village of Maple Creek</a></td>
      <td>Village</td>
      <td>Washtenaw County</td>
      <td><a href="https://www.maplecreekmi.example.org">maplecreekmi.example.org</a></td>
      <td>6</td>
      <td>Arthur Pendleton</td>
    </tr>
  </table>
</body></html>`;

const PROFILE_HTML = `<!doctype html><html><body>
  <h1>Village of Maple Creek</h1>
  <p>County: Washtenaw County</p>
  <p>Charter Council Size: 6</p>
  <p><a class="muni-website" href="https://www.maplecreekmi.example.org">Official Website</a></p>
  <table>
    <tr><th>Office</th><th>Official</th></tr>
    <tr><td>Village President</td><td>Arthur Pendleton</td></tr>
    <tr><td>President Pro Tem</td><td>Simone Alvarez</td></tr>
    <tr><td>Trustee</td><td>Gideon Brooks</td></tr>
    <tr><td>Trustee</td><td>Vacant</td></tr>
    <tr><td>Village Manager</td><td>Walter Manager</td></tr>
    <tr><td>Village Clerk</td><td>Brenda Clerk</td></tr>
    <tr><td>Village Treasurer</td><td>Carl Finance</td></tr>
  </table>
</body></html>`;

describe('mi-mml-websites', () => {
  it('classifies MI elected municipal offices and drops appointed managers and clerks', () => {
    expect(classifyMiMmlTitle('Mayor', 'city')).toMatchObject({ officeTitle: 'Mayor' });
    expect(classifyMiMmlTitle('Village President', 'village')).toMatchObject({
      officeTitle: 'Village President',
    });
    expect(classifyMiMmlTitle('Mayor Pro Tem, Ward 2', 'city')).toMatchObject({
      officeTitle: 'Council Member',
      role: 'Mayor Pro Tem',
      seat: 'Ward 2',
    });
    expect(classifyMiMmlTitle('City Manager', 'city')).toBeNull();
    expect(classifyMiMmlTitle('City Clerk', 'city')).toBeNull();
    expect(classifyMiMmlTitle('Village Treasurer', 'village')).toBeNull();
  });

  it('parses directory tables and profile pages with websites, board sizes, and zero PII', () => {
    const dir = parseMiMmlDirectoryHtml(DIRECTORY_HTML, {
      sourceUrl: MI_MML_DIRECTORY_URL,
      readOn: '2026-12-30',
    });
    expect(dir).not.toBeNull();
    if (dir === null) return;
    expect(dir.rows).toHaveLength(2);
    expect(dir.rows[0]).toMatchObject({
      directory: MI_MML_WEBSITES.key,
      unit: { state: 'MI', name: 'Birchwood', kind: 'city', county: 'Kent' },
      officeTitle: 'Mayor',
      bodySize: 7,
      unitSite: 'https://www.birchwoodmi.example.gov',
    });
    expect(dir.rows[1]).toMatchObject({
      unit: { state: 'MI', name: 'Maple Creek', kind: 'village', county: 'Washtenaw' },
      officeTitle: 'Village President',
      bodySize: 6,
      unitSite: 'https://www.maplecreekmi.example.org',
    });

    const profile = parseMiMmlProfileHtml(PROFILE_HTML, {
      sourceUrl: 'https://www.mml.org/mi-municipalities/maple-creek/',
      readOn: '2026-12-30',
    });
    expect(profile).not.toBeNull();
    if (profile === null) return;
    expect(profile.rows).toHaveLength(4);
    expect(profile.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(profile.rows.some((r) => r.role === 'President Pro Tem')).toBe(true);
    expect(profile.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);
  });

  it('extracts profile URLs and reads directory via ctx.fetcher', async () => {
    expect(extractMiMmlProfileUrls(DIRECTORY_HTML, MI_MML_DIRECTORY_URL)).toEqual([
      'https://www.mml.org/mi-municipalities/birchwood/',
      'https://www.mml.org/mi-municipalities/maple-creek/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MI_MML_DIRECTORY_URL]: { body: DIRECTORY_HTML, contentType: 'text/html' },
      'https://www.mml.org/mi-municipalities/birchwood/': {
        body: '<h1>City of Birchwood</h1><table><tr><td>Mayor</td><td>Evelyn Hartwell</td></tr></table>',
        contentType: 'text/html',
      },
      'https://www.mml.org/mi-municipalities/maple-creek/': {
        body: PROFILE_HTML,
        contentType: 'text/html',
      },
    });
    const res = await readMiMmlWebsites(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.length).toBeGreaterThanOrEqual(5);
  });
});
