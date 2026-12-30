import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_NJSBA,
  NJ_NJSBA_DIRECTORY_URL,
  extractNjNjsbaDistrictUrls,
  parseNjNjsbaDirectoryHtml,
  parseNjNjsbaDirectoryJson,
  readNjNjsba,
} from './nj-njsba.ts';
import { rowCarriesContact } from './types.ts';

const HTML_DIRECTORY = `<!doctype html><html><body>
  <h1>New Jersey School Board Directory</h1>
  <table>
    <tr><th>School District</th><th>County</th><th>Member Name</th><th>Title</th><th>Term Expires</th></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>Miriam Castellano</td><td>Board President</td><td>2028</td></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>Derek Okafor</td><td>Vice President</td><td>2027</td></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>Vacant</td><td>Board Member</td><td>2028</td></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>Dr. Raymond Chief</td><td>Superintendent</td><td>2029</td></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>Sandra Ledger</td><td>School Business Administrator / Board Secretary</td><td>2028</td></tr>
    <tr><td>Meadowbrook Public Schools</td><td>Bergen County</td><td>General Mailbox</td><td>Board Member</td><td>2028</td></tr>
    <tr><td>Riverdale Regional School District</td><td>Morris</td><td>Tessa Kowalski</td><td>Board Member, Sending District 2</td><td>2026-12-31</td></tr>
  </table>
  <a href="/school-board-directory/oakridge/">Oakridge</a>
</body></html>`;

describe('nj-njsba', () => {
  it('parses HTML board directory, keeps elected BOE members, and excludes superintendents & business administrators', () => {
    const parsed = parseNjNjsbaDirectoryHtml(HTML_DIRECTORY, {
      sourceUrl: NJ_NJSBA_DIRECTORY_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.directory === NJ_NJSBA.key)).toBe(true);

    const president = parsed.rows.find((r) => r.holder?.full === 'Miriam Castellano');
    expect(president).toMatchObject({
      unit: {
        state: 'NJ',
        name: 'Meadowbrook Public Schools',
        kind: 'school_district',
        county: 'Bergen',
      },
      officeTitle: 'Board of Education Member',
      bodyName: 'Board of Education',
      role: 'President',
      termEnd: '2028',
    });

    const regional = parsed.rows.find((r) => r.holder?.full === 'Tessa Kowalski');
    expect(regional).toMatchObject({
      seat: 'Sending District 2',
      termEnd: '2026-12-31',
    });

    expect(parsed.rows.some((r) => r.vacant === true && r.holder === null)).toBe(true);
    expect(parsed.rows.some((r) => r.holder?.full.includes('Chief'))).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full.includes('Ledger'))).toBe(false);
  });

  it('parses JSON directory payloads cleanly', () => {
    const parsed = parseNjNjsbaDirectoryJson(
      {
        members: [
          {
            district: 'Harborview Board of Education',
            county: 'Monmouth County',
            name: 'Hon. Naomi Takahashi',
            title: 'Board President',
            termEnd: 2029,
          },
          {
            district: 'Harborview Board of Education',
            county: 'Monmouth County',
            name: 'Philip Staff',
            title: 'Interim Superintendent',
            termEnd: 2027,
          },
        ],
      },
      { sourceUrl: NJ_NJSBA_DIRECTORY_URL, readOn: '2026-12-30' },
    );
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]).toMatchObject({
      unit: { state: 'NJ', name: 'Harborview', kind: 'school_district', county: 'Monmouth' },
      holder: { full: 'Naomi Takahashi' },
      role: 'President',
      termEnd: '2029',
    });
  });

  it('extracts district URLs and reads directory through ctx.fetcher', async () => {
    expect(extractNjNjsbaDistrictUrls(HTML_DIRECTORY, NJ_NJSBA_DIRECTORY_URL)).toEqual([
      'https://www.njsba.org/school-board-directory/oakridge/',
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NJ_NJSBA_DIRECTORY_URL]: { body: HTML_DIRECTORY, contentType: 'text/html' },
      'https://www.njsba.org/school-board-directory/oakridge/': {
        body: `<h1>Oakridge School District</h1><div class="njsba-member"><h3 class="name">Liam Callahan</h3><span class="role">Board Member</span><span class="term">2028</span></div>`,
        contentType: 'text/html',
      },
    });
    const res = await readNjNjsba(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(5);
    expect(res.counts.documents).toBe(2);
  });
});
