import { Readable } from 'node:stream';
import { STREET_ADDRESS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readXlsxSheets, writeXlsx } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import {
  LISTING_HEADERS,
  LISTING_TABS,
  ListingHeaderError,
  PENSION_TAB,
  extractCensusGusAddresses,
  extractCensusGusAddressesFromWorkbook,
  readListing,
  readParsedListing,
  writeParsedListing,
} from './census-gus.ts';
import type { CensusGusRawAddressRow, ParsedListingRow } from './census-gus.ts';
import { s01Sample, scriptedRun } from './dataset.fixtures.ts';

const SAMPLE = 'census-gus/govt-units-2026-first50.xlsx';

type Sheet = { name: string; rows: (string | number | null)[][] };

async function sampleSheets(): Promise<Sheet[]> {
  const sheets: Sheet[] = [];
  for await (const row of readXlsxSheets(
    Readable.from([Buffer.from(await s01Sample(SAMPLE))]),
    {},
  )) {
    let sheet = sheets.find((entry) => entry.name === row.sheet);
    if (sheet === undefined) {
      sheet = { name: row.sheet, rows: [] };
      sheets.push(sheet);
    }
    sheet.rows.push(
      row.values.map((value: XlsxValue) => (typeof value === 'boolean' ? String(value) : value)),
    );
  }
  return sheets;
}

async function readAll(bytes: Uint8Array): Promise<ParsedListingRow[]> {
  const rows: ParsedListingRow[] = [];
  for await (const row of readListing(Readable.from([Buffer.from(bytes)]))) {
    rows.push(row);
  }
  return rows;
}

/** A copy of the saved sample with `change` applied to its sheets, written with writeXlsx. */
async function changedCopy(change: (sheets: Sheet[]) => Sheet[]): Promise<Uint8Array> {
  return writeXlsx(change(await sampleSheets()));
}

function setCell(
  sheets: Sheet[],
  tab: string,
  rowIndex: number,
  column: string,
  value: string | number | null,
): void {
  const sheet = sheets.find((entry) => entry.name === tab);
  const header = sheet?.rows[0];
  const row = sheet?.rows[rowIndex];
  if (header === undefined || row === undefined) throw new Error('no such row');
  row[header.indexOf(column)] = value;
}

describe('census-gus readListing', () => {
  it('reads the four tabs of the saved sample', async () => {
    const rows = await readAll(await s01Sample(SAMPLE));
    expect(rows).toHaveLength(200);
    const pids = (tab: string) => rows.filter((row) => row.tab === tab).map((row) => row.pid6);
    // First and last CENSUS_ID_PID6 of each tab, read by hand from the workbook.
    expect([
      pids('General Purpose').length,
      pids('General Purpose')[0],
      pids('General Purpose').at(-1),
    ]).toEqual([50, '100001', '160534']);
    expect([
      pids('Special District').length,
      pids('Special District')[0],
      pids('Special District').at(-1),
    ]).toEqual([50, '218259', '141075']);
    expect([
      pids('School District').length,
      pids('School District')[0],
      pids('School District').at(-1),
    ]).toEqual([50, '177885', '201055']);
    expect([
      pids('DEP School Dist').length,
      pids('DEP School Dist')[0],
      pids('DEP School Dist').at(-1),
    ]).toEqual([50, '251544', '115645']);
    // The first General Purpose row, as the workbook holds it (POPULATION is written "61,464").
    expect(rows[0]).toEqual({
      tab: 'General Purpose',
      pid6: '100001',
      unit_name: 'COUNTY OF AUTAUGA',
      unit_type: '1 - COUNTY',
      title: 'ADMINISTRATOR',
      city: 'PRATTVILLE',
      state: 'AL',
      zip: '36067',
      web_address: 'http://www.autaugaco.org',
      political_code_description: 'COUNTY',
      population: 61464,
      population_source_year: 2024,
      fips_state: '01',
      fips_county: '001',
      fips_place: '99001',
      county_area_name: 'AUTAUGA',
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: null,
      parent_pid6: null,
      parent_unit_name: null,
    });
    const special = rows.find((row) => row.tab === 'Special District');
    expect(special).toMatchObject({
      pid6: '218259',
      function_name: '91 - WATER SUPPLY UTILITY',
      population: null,
      fips_place: null,
    });
    const dependent = rows.find((row) => row.tab === 'DEP School Dist');
    expect(dependent).toMatchObject({
      pid6: '251544',
      parent_pid6: '226085',
      parent_unit_name: 'ALABAMA',
      school_enrollment: 255,
      enrollment_year: 2024,
    });
  });

  it('the header is checked on every tab', async () => {
    const renamed = await changedCopy((sheets) => {
      setCell(sheets, 'General Purpose', 0, 'UNIT_NAME', 'UNIT_NAMES');
      return sheets;
    });
    const error = await readAll(renamed).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ListingHeaderError);
    expect(error).toMatchObject({ tab: 'General Purpose', column: 'UNIT_NAME' });
    for (const tab of LISTING_TABS) {
      const changed = await changedCopy((sheets) => {
        setCell(sheets, tab, 0, 'ACTIVE', 'IS_ACTIVE');
        return sheets;
      });
      await expect(readAll(changed)).rejects.toMatchObject({
        name: 'ListingHeaderError',
        tab,
        column: 'ACTIVE',
      });
    }
  });

  it('a missing tab fails', async () => {
    const missing = await changedCopy((sheets) =>
      sheets.filter((sheet) => sheet.name !== 'DEP School Dist'),
    );
    await expect(readAll(missing)).rejects.toMatchObject({
      name: 'ListingHeaderError',
      tab: 'DEP School Dist',
      column: null,
    });
  });

  it('codes keep their leading zeros', async () => {
    const numeric = await changedCopy((sheets) => {
      setCell(sheets, 'General Purpose', 1, 'FIPS_STATE', 1);
      setCell(sheets, 'General Purpose', 1, 'FIPS_COUNTY', 1);
      setCell(sheets, 'General Purpose', 1, 'CENSUS_ID_PID6', 1);
      setCell(sheets, 'DEP School Dist', 1, 'PARENT_CENSUS_ID_PID6', 26085);
      setCell(sheets, 'Special District', 1, 'ZIP', 2134);
      return sheets;
    });
    const rows = await readAll(numeric);
    expect(rows[0]).toMatchObject({
      pid6: '000001',
      fips_state: '01',
      fips_county: '001',
      fips_place: '99001',
    });
    expect(rows.find((row) => row.tab === 'DEP School Dist')?.parent_pid6).toBe('026085');
    expect(rows.find((row) => row.tab === 'Special District')?.zip).toBe('02134');
  });

  it('addresses are dropped', async () => {
    const rows = await readAll(await s01Sample(SAMPLE));
    // The sample holds unit office addresses in ADDRESS1, such as "135 N COURT ST".
    const sheets = await sampleSheets();
    const general = sheets.find((sheet) => sheet.name === 'General Purpose');
    expect(
      String(general?.rows[1]?.[LISTING_HEADERS['General Purpose'].indexOf('ADDRESS1')]),
    ).toMatch(STREET_ADDRESS);
    for (const row of rows) {
      expect(Object.keys(row)).not.toContain('address1');
      expect(Object.keys(row)).not.toContain('address2');
      expect(Object.keys(row)).not.toContain('zip4');
      for (const value of Object.values(row)) {
        if (typeof value === 'string') {
          expect(value).not.toMatch(STREET_ADDRESS);
        }
      }
    }
  });

  it('pension rows are skipped', async () => {
    const withPension = await changedCopy((sheets) => {
      const pension = sheets.find((sheet) => sheet.name === PENSION_TAB);
      if (pension === undefined) throw new Error('the sample has the pension tab');
      pension.rows.push([
        '999999',
        'FIXTURE PENSION FUND',
        '0 - STATE',
        'X1 - FIXTURE',
        null,
        null,
        null,
        null,
        'ZZ',
        '00000',
        null,
        null,
        '01',
        null,
        null,
        'Y',
        '226085',
        'ALABAMA',
      ]);
      return sheets;
    });
    const rows = await readAll(withPension);
    expect(rows).toHaveLength(200);
    expect(rows.some((row) => row.pid6 === '999999')).toBe(false);
  });

  it('ACTIVE N is false', async () => {
    const inactive = await changedCopy((sheets) => {
      setCell(sheets, 'Special District', 2, 'ACTIVE', 'N');
      return sheets;
    });
    const rows = await readAll(inactive);
    const special = rows.filter((row) => row.tab === 'Special District');
    expect(special[1]?.active).toBe(false);
    expect(special.filter((row) => !row.active)).toHaveLength(1);
    const bad = await changedCopy((sheets) => {
      setCell(sheets, 'Special District', 2, 'ACTIVE', 'maybe');
      return sheets;
    });
    await expect(readAll(bad)).rejects.toMatchObject({ name: 'ListingRowError' });
  });

  it('the parsed rows round-trip through parsed.ndjson.gz', async () => {
    const rows = await readAll(await s01Sample(SAMPLE));
    const { ctx, bucket } = scriptedRun(() => undefined);
    const written = await writeParsedListing(ctx, rows);
    expect(written).toMatchObject({ key: 'datasets/census-gus/2026/parsed.ndjson.gz', rows: 200 });
    expect(bucket.keys()).toEqual(['datasets/census-gus/2026/parsed.ndjson.gz']);
    const back: ParsedListingRow[] = [];
    for await (const row of readParsedListing(ctx, '2026')) {
      back.push(row);
    }
    expect(back).toEqual(rows);
    const missing = readParsedListing(ctx, '2025')[Symbol.asyncIterator]();
    await expect(missing.next()).rejects.toMatchObject({ name: 'DatasetFileMissingError' });
  });
});

function rawAddressRow(overrides: Partial<CensusGusRawAddressRow> = {}): CensusGusRawAddressRow {
  return {
    tab: 'Special District',
    pid6: '300001',
    unit_name: 'EXAMPLE WATER DISTRICT',
    title: 'TREASURER',
    address1: '415 OAK LN',
    address2: null,
    city: 'SPRINGFIELD',
    state: 'IL',
    zip: '62701',
    web_address: null,
    active: true,
    ...overrides,
  };
}

describe('census-gus extractCensusGusAddresses (rev-35 rules)', () => {
  it('refuses unlisted elected street addresses and plain non-building streets, keeping PO boxes and public-building/public-street addresses', () => {
    const contacts = extractCensusGusAddresses(
      [
        rawAddressRow({
          pid6: '300001',
          title: 'TREASURER',
          address1: '415 OAK LN',
          web_address: null,
        }),
        rawAddressRow({
          pid6: '300002',
          title: 'TREASURER',
          address1: '100 CITY HALL PLAZA',
          web_address: 'https://www.springfield.il.us',
        }),
        rawAddressRow({
          pid6: '300003',
          title: 'TREASURER',
          address1: 'PO BOX 88',
          web_address: null,
        }),
        rawAddressRow({
          pid6: '300004',
          title: 'DISTRICT MANAGER',
          address1: 'TOWN HALL',
          address2: '200 ELM ST',
          web_address: null,
        }),
      ],
      { checkedAt: '2026-12-24' },
    );

    const byKey = new Map(contacts.map((c) => [c.owner_key, c]));
    // Unlisted unit + elected title + street -> refused (never held).
    expect(byKey.has('census:300001')).toBe(false);
    // Unit with official website + public street -> published single_source.
    expect(byKey.get('census:300002')?.confirmation).toBe('single_source');
    expect(byKey.get('census:300002')?.source_key).toMatch(
      /^unit\|census:300002\|postal_address\|/,
    );
    // Unlisted unit + elected title + PO Box -> published single_source.
    expect(byKey.get('census:300003')?.confirmation).toBe('single_source');
    // Public building line directly before street -> published with newline preserved in quote.
    expect(byKey.get('census:300004')?.confirmation).toBe('single_source');
    expect(byKey.get('census:300004')?.quote).toBe('TOWN HALL\n200 ELM ST, SPRINGFIELD, IL 62701');
  });

  it('refuses every street address shared by 2 or more units (both small and large clusters)', () => {
    const sharedSmall = '100 CITY HALL PLAZA';
    const smallRows: CensusGusRawAddressRow[] = [
      rawAddressRow({
        pid6: '400001',
        title: 'TREASURER',
        address1: sharedSmall,
        web_address: 'https://district1.example.gov',
      }),
      rawAddressRow({
        pid6: '400002',
        title: 'SECRETARY-TREASURER',
        address1: sharedSmall,
        web_address: 'https://district2.example.gov',
      }),
      rawAddressRow({
        pid6: '400003',
        title: 'CLERK',
        address1: sharedSmall,
        web_address: 'https://district3.example.gov',
      }),
    ];

    expect(extractCensusGusAddresses(smallRows, { checkedAt: '2026-12-24' })).toEqual([]);

    const largeRows: CensusGusRawAddressRow[] = Array.from({ length: 8 }, (_, index) =>
      rawAddressRow({
        pid6: String(500001 + index),
        title: 'BOARD PRESIDENT',
        address1: 'C/O DISTRICT MANAGEMENT LLC',
        address2: '1700 BROADWAY STE 2000',
        city: 'DENVER',
        state: 'CO',
        zip: '80290',
        web_address: null,
      }),
    );

    expect(extractCensusGusAddresses(largeRows, { checkedAt: '2026-12-24' })).toEqual([]);
  });

  it('never emits withheld judicial/prosecutor recipients or shows the recipient title as a personal address', () => {
    const contacts = extractCensusGusAddresses(
      [
        rawAddressRow({
          pid6: '600001',
          title: 'MAYOR',
          address1: 'CITY HALL',
          address2: '100 MAIN ST',
          city: 'PRATTVILLE',
          state: 'AL',
          zip: '36067',
          web_address: 'https://www.prattvilleal.gov',
        }),
        rawAddressRow({
          pid6: '600002',
          title: 'DISTRICT ATTORNEY',
          address1: 'PO BOX 12',
          city: 'PRATTVILLE',
          state: 'AL',
          zip: '36067',
        }),
      ],
      { checkedAt: '2026-12-24' },
    );

    expect(contacts).toHaveLength(1);
    const contact = contacts[0];
    expect(contact?.owner_kind).toBe('unit');
    expect(contact?.owner_key).toBe('census:600001');
    expect(contact?.value).toBe('CITY HALL, 100 MAIN ST, PRATTVILLE, AL 36067');
    expect(contact?.value).not.toMatch(/MAYOR/i);
    expect(contact?.label).toBe('mailing address');
    expect(contact?.quote).not.toMatch(/MAYOR/i);
  });

  it('streams safe PO Box and public-building addresses opt-in from the saved workbook sample while skipping inactive and unsafe rows', async () => {
    const contacts = await extractCensusGusAddressesFromWorkbook(
      Readable.from([Buffer.from(await s01Sample(SAMPLE))]),
      { checkedAt: '2026-12-24' },
    );
    expect(contacts.length).toBeGreaterThan(20);
    for (const contact of contacts) {
      expect(contact.owner_kind).toBe('unit');
      expect(contact.kind).toBe('postal_address');
      expect(contact.source_id).toBe('census-gus');
      expect(contact.confirmation).toBe('single_source');
      expect(contact.source_key).toMatch(/^unit\|census:\d{6}\|postal_address\|/);
    }
  });
});
