import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import {
  WI_DOJ_DIRECTORY_PAGE_URL,
  WI_DOJ_SHERIFFS,
  WI_SHAWANO_MENOMINEE_DA_TITLE,
  WI_SHAWANO_MENOMINEE_UNIT,
  evaluateWiDojRowTurnover,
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
  it('maps county sheriff and district attorney titles including the Shawano/Menominee unit', () => {
    expect(wiDojSheriffTitle('Ashland County', 'Sheriff')).toBe('Ashland County Sheriff');
    expect(wiDojSheriffTitle('St. Croix County', 'Sheriff')).toBe('St. Croix County Sheriff');
    expect(wiDojSheriffTitle('Ashland County', 'District Attorney')).toBe(
      'Ashland County District Attorney',
    );
    expect(wiDojSheriffTitle(WI_SHAWANO_MENOMINEE_UNIT, 'District Attorney')).toBe(
      WI_SHAWANO_MENOMINEE_DA_TITLE,
    );
    expect(wiDojSheriffTitle('Shawano County', 'District Attorney')).toBeNull();
    expect(wiDojSheriffTitle('Menominee County', 'District Attorney')).toBeNull();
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

  it('parses Sheriff and District Atty rows, combines Shawano/Menominee DA, excludes Chief Deputy/Administrator/Academy rows, and drops PII', () => {
    const csv = [
      '\uFEFFOrganization,PrimaryContactLastName,PrimaryContactFirstName,PrimaryContactMiddleName,ContactType,PrimaryAddress1,PrimaryAddress2,PrimaryCity,PrimaryState,PrimaryZip,PrimaryCounty,PrimaryPhone,Fax Number,URL',
      "Adams County Sheriff's Office,Mercer,Jordan,L,Chief Deputy,401 Main St,,Friendship,WI,53934,Adams,(608) 555-0100,(608) 555-0101,www.example.gov",
      "Ashland County Sheriff's Office,Vance,Casey,G,Sheriff,220 Oak St,,Ashland,WI,54806,Ashland,(715) 555-0102,(715) 555-0103,",
      "Dane County Sheriff's Academy,Quinn,Taylor,,Academy Director,100 Pine St,,Madison,WI,53703,Dane,(608) 555-0104,,",
      'St. Croix County Sheriff\'s Office,Reyes,Morgan,,Sheriff,"1101 Carmichael Rd, Suite 1",,Hudson,WI,54016,St. Croix,(715) 555-0105,,www.example.gov/sheriff',
      'Ashland County District Attorney,Hayes,Devon,M,District Atty,201 Main St,,Ashland,WI,54806,Ashland,(715) 555-0110,,',
      'Shawano County District Attorney,Parker,Avery,J,District Atty,311 N Main St,,Shawano,WI,54166,Shawano,(715) 555-0111,,',
      'Menominee County District Attorney,Parker,Avery,J,District Atty,311 N Main St,,Shawano,WI,54166,Menominee,(715) 555-0112,,',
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
      ['Ashland County', 'District Attorney', 'Devon M. Hayes', '2026-10-07', 'elected'],
      ['Ashland County', 'Sheriff', 'Casey G. Vance', '2026-10-07', 'elected'],
      [WI_SHAWANO_MENOMINEE_UNIT, 'District Attorney', 'Avery J. Parker', '2026-10-07', 'elected'],
      ['St. Croix County', 'Sheriff', 'Morgan Reyes', '2026-10-07', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Oak St');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('holds October 2026 sheriffs as unconfirmed after January 4, 2027 while accepting post-Jan-4 editions and keeping 2025-2029 district attorneys current', () => {
    // Before Jan 4, 2027: October sheriff is current.
    expect(
      evaluateWiDojRowTurnover({
        officeTitle: 'Sheriff',
        asOf: '2026-10-07',
        today: '2027-01-03',
      }),
    ).toEqual({ status: 'current', reason: 'in_term' });

    // On/after Jan 4, 2027: October sheriff is held over as unconfirmed (termEndedOn 2027-01-03).
    expect(
      evaluateWiDojRowTurnover({
        officeTitle: 'Sheriff',
        asOf: '2026-10-07',
        today: '2027-01-04',
      }),
    ).toEqual({ status: 'held', termEndedOn: '2027-01-03' });

    // Past the 60-day hold window without a new edition: expired.
    expect(
      evaluateWiDojRowTurnover({
        officeTitle: 'Sheriff',
        asOf: '2026-10-07',
        today: '2027-03-10',
      }),
    ).toEqual({ status: 'expired' });

    // Next edition dated on/after Jan 4, 2027: accepted as current proof for sheriffs.
    expect(
      evaluateWiDojRowTurnover({
        officeTitle: 'Sheriff',
        asOf: '2027-01-07',
        today: '2027-01-08',
      }),
    ).toEqual({ status: 'current', reason: 'dated_after_term_end' });

    // District attorneys serve through Jan 2029, so the October 2026 file stays current after Jan 4, 2027.
    expect(
      evaluateWiDojRowTurnover({
        officeTitle: 'District Attorney',
        asOf: '2026-10-07',
        today: '2027-01-15',
      }),
    ).toEqual({ status: 'current', reason: 'in_term' });
  });

  it('fails closed on mismatched Shawano and Menominee District Attorney rows', () => {
    const csv = [
      'Organization,PrimaryContactLastName,PrimaryContactFirstName,PrimaryContactMiddleName,ContactType,PrimaryAddress1,PrimaryAddress2,PrimaryCity,PrimaryState,PrimaryZip,PrimaryCounty,PrimaryPhone,Fax Number,URL',
      'Shawano County District Attorney,Parker,Avery,J,District Atty,,,,,WI,Shawano,,,',
      'Menominee County District Attorney,Rivera,Jordan,K,District Atty,,,,,WI,Menominee,,,',
    ].join('\n');
    const parsed = parseWiDojSheriffsCsv(csv, {
      sourceUrl:
        'https://wilenet.widoj.gov/sites/default/files/public_files-2026-10/wi_law_enforcement_directory_-_20261007.csv',
      readOn: '2026-12-22',
      asOf: '2026-10-07',
    });
    expect(parsed?.rows).toEqual([]);
    expect(parsed?.unread).toHaveLength(1);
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

  it('places Sheriffs with Jan 4 turnover hold, keeps 2025-2029 District Attorneys current, and routes Shawano/Menominee DA to the statewide two-county office in Stage 9b', () => {
    const ashlandUnit = jurisdiction('census:550030', {
      name: 'Ashland County',
      kind: 'county',
      state: 'WI',
      census_active: true,
    });
    const stateUnit = jurisdiction('state:WI', {
      name: 'Wisconsin',
      kind: 'state',
      state: 'WI',
      census_active: true,
    });
    const offices = [
      {
        slug: 'wi-ashland-county-sheriff',
        jurisdictionKey: 'census:550030',
        officeTypeId: 'sheriff',
        seats: 1,
        label: null,
      },
      {
        slug: 'wi-ashland-county-district-attorney',
        jurisdictionKey: 'census:550030',
        officeTypeId: 'district-attorney',
        seats: 1,
        label: null,
      },
      {
        slug: 'wi-district-attorney-shawano-and-menominee-counties',
        jurisdictionKey: 'state:WI',
        officeTypeId: 'district-attorney',
        seats: 1,
        label: null,
      },
    ];
    const records = new Map([
      ['wi-ashland-county-sheriff', { title: 'Ashland County Sheriff', placeholder: false }],
      [
        'wi-ashland-county-district-attorney',
        { title: 'Ashland County District Attorney', placeholder: false },
      ],
      [
        'wi-district-attorney-shawano-and-menominee-counties',
        { title: WI_SHAWANO_MENOMINEE_DA_TITLE, placeholder: false },
      ],
    ]);
    const baseRow = {
      directory: WI_DOJ_SHERIFFS.key,
      unit_kind: 'county' as const,
      unit_county: null,
      body_name: null,
      seat: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url:
        'https://wilenet.widoj.gov/sites/default/files/public_files-2026-10/wi_law_enforcement_directory_-_20261007.csv',
      read_on: '2026-12-27',
      as_of: '2026-10-07',
    };
    const rows = [
      {
        ...baseRow,
        unit_name: 'Ashland County',
        office_title: 'Sheriff',
        name: 'Casey G. Vance',
        first: 'Casey',
        middle: 'G.',
        last: 'Vance',
        suffix: null,
        quote: "Ashland County Sheriff's Office | Sheriff | Casey G. Vance",
      },
      {
        ...baseRow,
        unit_name: 'Ashland County',
        office_title: 'District Attorney',
        name: 'Devon M. Hayes',
        first: 'Devon',
        middle: 'M.',
        last: 'Hayes',
        suffix: null,
        quote: 'Ashland County District Attorney | District Atty | Devon M. Hayes',
      },
      {
        ...baseRow,
        unit_name: WI_SHAWANO_MENOMINEE_UNIT,
        office_title: 'District Attorney',
        name: 'Avery J. Parker',
        first: 'Avery',
        middle: 'J.',
        last: 'Parker',
        suffix: null,
        quote: `${WI_SHAWANO_MENOMINEE_UNIT} District Attorney | District Atty | Avery J. Parker`,
      },
    ];

    const jan4 = placeDirectoryRows({
      today: '2027-01-04',
      checkedAt: '2027-01-04T12:00:00.000Z',
      units: [stateUnit, ashlandUnit],
      offices,
      records,
      rows,
      outcomes: { [WI_DOJ_SHERIFFS.key]: 'ok' },
    });

    const sheriff = jan4.holdings.find((h) => h.officeKey === 'wi-ashland-county-sheriff');
    const da = jan4.holdings.find((h) => h.officeKey === 'wi-ashland-county-district-attorney');
    const combinedDa = jan4.holdings.find(
      (h) => h.officeKey === 'wi-district-attorney-shawano-and-menominee-counties',
    );

    expect(sheriff?.termEndedOn).toBe('2027-01-03');
    expect(da).toBeDefined();
    expect(da?.termEndedOn).toBeUndefined();
    expect(combinedDa).toBeDefined();
    expect(combinedDa?.termEndedOn).toBeUndefined();
  });
});
