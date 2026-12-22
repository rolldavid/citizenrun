import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ID_CLERKS_CSV_URL,
  ID_CLERKS_PAGE_URL,
  ID_SOS_CLERKS,
  idSosClerkTitle,
  officialIdCountyUrl,
  parseCsvRows,
  parseIdCountyClerksCsv,
  readIdCountyClerks,
} from './id-sos-clerks.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-21',
    now: new Date('2026-12-21T12:00:00.000Z'),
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
          contentType: 'text/csv',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Idaho Secretary of State county clerks adapter', () => {
  it('maps county clerk titles to the Idaho constitutional District Court Clerk title', () => {
    expect(idSosClerkTitle('Ada County', 'County Clerk')).toBe(
      'Ada County Clerk of the District Court',
    );
    expect(idSosClerkTitle('Bear Lake County', 'County Clerk')).toBe(
      'Bear Lake County Clerk of the District Court',
    );
    expect(idSosClerkTitle('Ada County', 'Sheriff')).toBeNull();
  });

  it('parses quoted CSV fields, drops all contact PII, and validates county websites', () => {
    expect(officialIdCountyUrl('https://adacounty.id.gov/elections/', 'Ada')).toBe(
      'https://adacounty.id.gov/elections/',
    );
    expect(officialIdCountyUrl('http://www.bearlakecounty.info/', 'Bear Lake')).toBe(
      'https://www.bearlakecounty.info/',
    );
    expect(officialIdCountyUrl('https://voteidaho.gov/county-clerk/', 'Ada')).toBeNull();
    expect(officialIdCountyUrl('https://www.facebook.com/adacounty', 'Ada')).toBeNull();

    const csv = [
      'County,Full Name,Mailing Address,Physical Address,City,State,Zipcode,Phone,Fax,Email,Website',
      'Ada,Alex Mercer,"400 Main St, Ste 100",,Boise,ID,83704,(208) 555-0100,(208) 555-0101,clerk@example.gov,https://adacounty.id.gov/elections/',
      'Bear Lake,Jordan Vance,PO Box 190,30 North Main,Paris,ID,83261,(208) 555-0102,(208) 555-0103,clerk2@example.gov,http://www.bearlakecounty.info/',
    ].join('\n');

    expect(parseCsvRows(csv)).toHaveLength(3);
    const parsed = parseIdCountyClerksCsv(
      csv,
      { sourceUrl: ID_CLERKS_PAGE_URL, readOn: '2026-12-21' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.unitSite,
        r.selection,
      ]),
    ).toEqual([
      [
        'Ada County',
        'County Clerk',
        'Alex Mercer',
        'https://adacounty.id.gov/elections/',
        'elected',
      ],
      [
        'Bear Lake County',
        'County Clerk',
        'Jordan Vance',
        'https://www.bearlakecounty.info/',
        'elected',
      ],
    ]);
    // Verify no contact fields leaked into quotes.
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('PO Box');
    }
  });

  it('fails closed when county count does not match 44 in readIdCountyClerks', async () => {
    const shortCsv = ['County,Full Name,Website', 'Ada,Alex Mercer,https://adacounty.id.gov/'].join(
      '\n',
    );
    const ctx = mockContext({ [ID_CLERKS_CSV_URL]: { status: 200, body: shortCsv } });
    expect(await readIdCountyClerks(ctx)).toEqual({
      kind: 'format',
      directory: ID_SOS_CLERKS.key,
      url: ID_CLERKS_CSV_URL,
    });
  });
});
