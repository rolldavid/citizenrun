import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_DOJ_DIRECTORY_PAGE_URL,
  WI_DOJ_SHERIFFS,
  findWiDojCsvLink,
  parseWiDojSheriffsCsv,
  readWiDojSheriffs,
  wiDojSheriffTitle,
} from './wi-doj-sheriffs.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string; contentType?: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: match.contentType ?? 'text/plain',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Wisconsin DOJ WILENET county sheriffs adapter', () => {
  it('maps county sheriff titles to the canonical Wisconsin county template title', () => {
    expect(wiDojSheriffTitle('Ashland County', 'Sheriff')).toBe('Ashland County Sheriff');
    expect(wiDojSheriffTitle('St. Croix County', 'Sheriff')).toBe('St. Croix County Sheriff');
    expect(wiDojSheriffTitle('Ashland County', 'County Clerk')).toBeNull();
  });

  it('discovers the live quarterly CSV URL and extracts the publication date', () => {
    const html = `
      <html><body>
        <a href="/sites/default/files/public_files-2026-10/wi_law_enforcement_directory_-_20261007.csv">
          WI Law Enforcement Directory
        </a>
      </body></html>
    `;
    expect(findWiDojCsvLink(html, WI_DOJ_DIRECTORY_PAGE_URL)).toEqual({
      url: 'https://wilenet.widoj.gov/sites/default/files/public_files-2026-10/wi_law_enforcement_directory_-_20261007.csv',
      asOf: '2026-10-07',
    });
  });

  it('parses Sheriff rows only, excludes Chief Deputy/Administrator/Academy rows, and drops PII', () => {
    const csv = [
      '\uFEFFOrganization,PrimaryContactLastName,PrimaryContactFirstName,PrimaryContactMiddleName,ContactType,PrimaryAddress1,PrimaryAddress2,PrimaryCity,PrimaryState,PrimaryZip,PrimaryCounty,PrimaryPhone,Fax Number,URL',
      "Adams County Sheriff's Office,Mercer,Jordan,L,Chief Deputy,401 Main St,,Friendship,WI,53934,Adams,(608) 555-0100,(608) 555-0101,www.example.gov",
      "Ashland County Sheriff's Office,Vance,Casey,G,Sheriff,220 Oak St,,Ashland,WI,54806,Ashland,(715) 555-0102,(715) 555-0103,",
      "Dane County Sheriff's Academy,Quinn,Taylor,,Academy Director,100 Pine St,,Madison,WI,53703,Dane,(608) 555-0104,,",
      'St. Croix County Sheriff\'s Office,Reyes,Morgan,,Sheriff,"1101 Carmichael Rd, Suite 1",,Hudson,WI,54016,St. Croix,(715) 555-0105,,www.example.gov/sheriff',
      'Madison Police Department,Ellis,Sam,,Chief,211 S Carroll St,,Madison,WI,53703,Dane,(608) 555-0106,,',
    ].join('\n');

    const parsed = parseWiDojSheriffsCsv(csv, {
      sourceUrl:
        'https://wilenet.widoj.gov/sites/default/files/public_files-2026-10/wi_law_enforcement_directory_-_20261007.csv',
      readOn: '2026-12-22',
      asOf: '2026-10-07',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf, r.selection]),
    ).toEqual([
      ['Ashland County', 'Sheriff', 'Casey G. Vance', '2026-10-07', 'elected'],
      ['St. Croix County', 'Sheriff', 'Morgan Reyes', '2026-10-07', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Oak St');
    }
  });

  it('fails closed when the WILENET directory page has no CSV link', async () => {
    const ctx = mockContext({
      [WI_DOJ_DIRECTORY_PAGE_URL]: { status: 200, body: '<html><body>No link</body></html>' },
    });
    expect(await readWiDojSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: WI_DOJ_SHERIFFS.key,
      url: WI_DOJ_DIRECTORY_PAGE_URL,
    });
  });
});
