import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  UT_UAC_COUNTIES,
  UT_UAC_DIRECTORY_URL,
  classifyUtUacTitle,
  extractUtUacCountyUrls,
  parseUtUacCountyHtml,
  readUtUacCounties,
} from './ut-uac-counties.ts';

const COUNTY_HTML = `<!doctype html><html><body>
  <section class="uac-county">
    <h2>Cache County</h2>
    <p><a href="https://www.cachecounty.example.gov">County Website</a></p>
    <p>Phone: 435-555-0199 | 199 N Main St, Logan, UT 84321</p>
    <table>
      <tr><th>Office</th><th>Name</th><th>Party</th><th>Term</th></tr>
      <tr><td>County Council Member, District 1</td><td>Meredith Alcott</td><td>R</td><td>2028</td></tr>
      <tr><td>County Sheriff</td><td>Sheriff Colton Vance</td><td>R</td><td>2026</td></tr>
      <tr><td>County Clerk/Auditor</td><td>Nadia Kim</td><td>R</td><td>2028</td></tr>
      <tr><td>County Assessor</td><td>Vacant</td><td></td><td>2028</td></tr>
      <tr><td>County Manager</td><td>Trevor Admin</td><td></td><td></td></tr>
      <tr><td>Chief Deputy Sheriff</td><td>Miles Deputy</td><td></td><td></td></tr>
      <tr><td>County Recorder</td><td>General Mailbox</td><td></td><td>2028</td></tr>
    </table>
  </section>
  <a href="/county-directory/summit/">Summit County</a>
</body></html>`;

describe('ut-uac-counties', () => {
  it('classifies elected UT county officers and rejects managers and deputies', () => {
    expect(classifyUtUacTitle('County Commissioner Chair, Seat A')).toMatchObject({
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: 'Chair',
      seat: 'Seat A',
    });
    expect(classifyUtUacTitle('County Clerk/Auditor')).toMatchObject({
      officeTitle: 'County Clerk/Auditor',
    });
    expect(classifyUtUacTitle('County Manager')).toBeNull();
    expect(classifyUtUacTitle('Deputy Clerk')).toBeNull();
    expect(classifyUtUacTitle('Finance Director')).toBeNull();
  });

  it('parses UT county officers, strips deputies/managers/PII, and records explicit vacancies', () => {
    const parsed = parseUtUacCountyHtml(COUNTY_HTML, {
      sourceUrl: UT_UAC_DIRECTORY_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === UT_UAC_COUNTIES.key)).toBe(true);

    expect(parsed.rows.find((r) => r.officeTitle === 'County Sheriff')?.holder?.full).toBe(
      'Colton Vance',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'County Clerk/Auditor')?.holder?.full).toBe(
      'Nadia Kim',
    );
    expect(parsed.rows.find((r) => r.officeTitle === 'County Assessor')).toMatchObject({
      holder: null,
      vacant: true,
    });
  });

  it('extracts county profile links and fetches via ctx.fetcher', async () => {
    expect(extractUtUacCountyUrls(COUNTY_HTML, UT_UAC_DIRECTORY_URL)).toEqual([
      'https://www.uacnet.org/county-directory/summit/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [UT_UAC_DIRECTORY_URL]: { body: COUNTY_HTML, contentType: 'text/html' },
      'https://www.uacnet.org/county-directory/summit/': {
        body: `<h1>Summit County</h1><dl><dt>County Treasurer</dt><dd>Claire Donovan</dd><dt>County Manager</dt><dd>Skip Manager</dd></dl>`,
        contentType: 'text/html',
      },
    });
    const res = await readUtUacCounties(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(5);
    expect(res.counts.documents).toBe(2);
  });
});
