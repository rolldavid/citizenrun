import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, TablePage } from '../../../lib/fetch/browser.ts';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { PartsFileSchema } from '../../state-files.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, RawPart } from '../../types.ts';
import { idParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  ID_SOS_COLUMNS,
  ID_SOS_CONTACT_COLUMNS,
  ID_SOS_NAME_FORMAT,
  createIdSos,
  idJurisdiction,
  idSos,
} from './adapter.ts';
import type { IdSosSession } from './adapter.ts';
import {
  ID_COMBINED_HEADER,
  ID_ELECTION_CHOOSER,
  ID_ELECTION_PANEL,
  ID_EXPORT_CONTROL,
  ID_LIST_URL,
  ID_RESET_CONTROL,
  chosenElectionLabel,
  combineIdParts,
  electionLabelsFromPanel,
  electionPresses,
  electionsInRange,
  idPartUrl,
} from './export.ts';
import { ID_SOS_PRESENCE_STATUS, ID_SOS_WITHDRAWN_STATUS, idParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'id-sos-2026-12-10.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'id-sos-malformed.csv'));

const PRIMARY = 'May 19, 2026 - 2026 PRIMARY';
const GENERAL = 'November 03, 2026 - 2026 GENERAL';

/** The fixture's data records, each a row of the combined body. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[ID_COMBINED_HEADER.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[ID_COMBINED_HEADER.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineParts` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [ID_COMBINED_HEADER, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

function recordOf(lastWord: string): string[] {
  const found = fixtureRecords().find((record) =>
    field(record, 'Ballot Name').endsWith(` ${lastWord}`),
  );
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

/** The synthetic mailing address of TC-17 in every contact column, with a phone and an email in two. */
const SYNTHETIC: Readonly<Record<string, string>> = {
  'Mailing Street': '123 Fixture St, Testville, ZZ 00000',
  'Mailing Apartment/Unit Number': '919-555-0100',
  'Mailing Address Line 2': 'fixture@example.test',
  'Mailing City': '123 Fixture St, Testville, ZZ 00000',
  'Mailing State': '123 Fixture St, Testville, ZZ 00000',
  'Mailing Zipcode': '123 Fixture St, Testville, ZZ 00000',
};

/** One election's workbook, as the portal writes it: the header and each record's cells, the contact columns synthetic. */
async function workbook(records: readonly (readonly string[])[]): Promise<Uint8Array> {
  const rows = records.map((record) =>
    ID_SOS_COLUMNS.map((column) => SYNTHETIC[column] ?? field(record, column)),
  );
  return writeXlsx([
    { name: 'Filed_Candidates_ExcelReport', rows: [[...ID_SOS_COLUMNS], ...rows] },
  ]);
}

/** A stored (uncompressed) zip of the given parts. */
function storedZip(parts: Readonly<Record<string, string>>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** The column letters of a zero-based column index (0 is A, 26 is AA). */
function columnName(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : `${columnName(Math.floor(index / 26) - 1)}${letter}`;
}

function xmlText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * One election's workbook written as the portal's report export writes it: every text cell a
 * shared string, and every empty cell, the header's trailing cell among them, a shared-string cell
 * with no value.
 */
function portalWorkbook(records: readonly (readonly string[])[]): Uint8Array {
  const strings: string[] = [];
  const cell = (ref: string, value: string): string => {
    if (value === '') {
      return `<c r="${ref}" s="2" t="s"></c>`;
    }
    strings.push(value);
    return `<c r="${ref}" s="1" t="s"><v>${String(strings.length - 1)}</v></c>`;
  };
  const header = [...ID_SOS_COLUMNS, ''];
  const rows = [
    header,
    ...records.map((record) =>
      ID_SOS_COLUMNS.map((column) => SYNTHETIC[column] ?? field(record, column)),
    ),
  ].map(
    (values, r) =>
      `<row r="${String(r + 1)}">${values
        .map((value, c) => cell(`${columnName(c)}${String(r + 1)}`, value))
        .join('')}</row>`,
  );
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return storedZip({
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Filed_Candidates_ExcelReport" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${main}" count="${String(strings.length)}" uniqueCount="${String(strings.length)}">${strings.map((text) => `<si><t>${xmlText(text)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${main}"><sheetData>${rows.join('')}</sheetData></worksheet>`,
  });
}

function part(label: string, bytes: Uint8Array): RawPart {
  return { url: idPartUrl(label), label, fetchedAt: '2026-12-10T07:05:00.000Z', body: bytes };
}

const parsed: ParseResult = idSos.parse(LIST, idParseContext);

describe('the Idaho adapter', () => {
  it('parses the saved list', () => {
    expect(fixtureRecords()).toHaveLength(20);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.facts).toEqual([]);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(parsed.rows.find((filing) => filing.row.last_name === 'Bishop')).toEqual({
      row: {
        name: 'Joseph Bishop',
        first_name: 'Joseph',
        middle_name: null,
        last_name: 'Bishop',
        suffix: null,
        office_text: 'State Representative, District 18, Seat B',
        district_text: '18',
        jurisdiction_text: null,
        party: 'libertarian',
        filed_on: '2026-02-25',
        status: 'filed',
        election_date: '2026-05-19',
        source_url: ID_LIST_URL,
      },
      electionKind: 'primary',
      officeHint: 'id-idaho-state-representative-district-18-position-b',
      facts: [],
    });
    expect(parsed.rows.find((filing) => filing.row.last_name === 'Arn')?.row).toMatchObject({
      office_text: 'County Commissioner, Bonner, Seat 1',
      district_text: 'Bonner',
      jurisdiction_text: 'Bonner County',
      party: 'independent',
      filed_on: '2026-03-09',
    });
    expect(parsed.rows.find((filing) => filing.row.last_name === 'Aurit')?.row).toMatchObject({
      office_text: 'Precinct Committeemen, Bonner - Airport',
      jurisdiction_text: 'Bonner County',
    });
  });

  it('the jurisdiction is the place a county, precinct or local row names', () => {
    expect(idJurisdiction('County', 'Twin Falls')).toBe('Twin Falls County');
    expect(idJurisdiction('Precinct Committeemen', 'Canyon - 3813')).toBe('Canyon County');
    expect(idJurisdiction('Local', 'Port Of Lewiston')).toBe('Port Of Lewiston');
    expect(idJurisdiction('State Legislature', '18')).toBeNull();
    expect(idJurisdiction('Judicial', '4')).toBeNull();
    expect(idJurisdiction('Statewide', '')).toBeNull();
  });

  it('refuses a changed header', () => {
    expect(() => idSos.parse(MALFORMED, idParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      idSos.parse(
        new TextEncoder().encode('<html><body>Service Unavailable</body></html>'),
        idParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => idSos.parse(new TextEncoder().encode(''), idParseContext)).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', async () => {
    expectNoPersonalData(parsed.rows);
    expect(Object.keys(SYNTHETIC)).toEqual(ID_SOS_CONTACT_COLUMNS);
    // A one-row workbook whose mailing columns carry an address, a phone and an email.
    const combined = combineIdParts([part(PRIMARY, await workbook([recordOf('Bishop')]))]);
    const result = idSos.parse(combined, idParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text).not.toContain(value);
    }
  });

  it('the mailing columns are never copied into the combined body', async () => {
    const combined = Buffer.from(
      combineIdParts([part(PRIMARY, await workbook(fixtureRecords()))]),
    ).toString('utf8');
    expect(combined.split('\r\n')[0]).toBe(line(ID_COMBINED_HEADER));
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test', 'Mailing']) {
      expect(combined).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const expected = [
      { last: 'Rose', name: 'Mark Gunn Rose Sr.', first: 'Mark', middle: 'Gunn', suffix: 'sr' },
      { last: 'Street', name: 'Jeffrey Street, Jr.', first: 'Jeffrey', middle: null, suffix: 'jr' },
      { last: 'Fleming', name: 'Natalie M Fleming', first: 'Natalie', middle: 'M', suffix: null },
      {
        last: 'Moeller',
        name: 'Gregory W. Moeller',
        first: 'Gregory',
        middle: 'W.',
        suffix: null,
      },
      {
        last: 'Mitson',
        name: 'Justin "Justice" Mitson',
        first: 'Justin',
        middle: null,
        suffix: null,
      },
    ];
    for (const e of expected) {
      const row = parsed.rows.find((filing) => filing.row.last_name === e.last)?.row;
      expect({
        name: row?.name,
        first: row?.first_name,
        middle: row?.middle_name,
        suffix: row?.suffix,
      }).toEqual({ name: e.name, first: e.first, middle: e.middle, suffix: e.suffix });
    }
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(ID_SOS_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    // The workbook has no status column: presence is a filed declaration, a Withdrawal Date a withdrawal.
    expect(parsed.statusLabels).toEqual([]);
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(
      new Set([ID_SOS_PRESENCE_STATUS, ID_SOS_WITHDRAWN_STATUS]),
    );
    const withdrawn = parsed.rows.filter((filing) => filing.row.status === 'withdrawn');
    expect(withdrawn.map((filing) => filing.row.last_name)).toEqual(['Holley']);
    expect(field(recordOf('Holley'), 'Withdrawal Date')).not.toBe('');
    for (const outcome of ['won', 'lost']) {
      expect(CandidacyStatusFromFilingSchema.safeParse(outcome).success).toBe(false);
    }
  });

  it('a date that is not one is counted, not kept', () => {
    const bishop = recordOf('Bishop');
    const result = idSos.parse(
      body([
        withField(bishop, 'Withdrawal Date', 'not a date'),
        withField(bishop, 'Filing Date', '13/45/2026'),
      ]),
      idParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
    const withdrawn = idSos.parse(
      body([withField(bishop, 'Withdrawal Date', '04/01/2026 10:00 AM')]),
      idParseContext,
    );
    expect(withdrawn.rows[0]?.row.status).toBe('withdrawn');
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Constitution',
      'Democratic',
      'Independent',
      'Libertarian',
      'Non-Partisan',
      'Non-partisan',
      'Republican',
    ]);
    expect(parsed.partyLabels.map((label) => idParty(label))).toEqual([
      'constitution',
      'democratic',
      'independent',
      'libertarian',
      null,
      null,
      'republican',
    ]);
  });

  it("the election comes from the row's election cell", () => {
    expect(
      new Set(parsed.rows.map((filing) => `${filing.row.election_date} ${filing.electionKind}`)),
    ).toEqual(new Set(['2026-05-19 primary', '2026-11-03 general']));
    // With no readable election cell, the part label is read; with neither, the row is counted.
    const bishop = recordOf('Bishop');
    const fromLabel = idSos.parse(
      body([withField(withField(bishop, 'Election Date - Name', ''), 'PartLabel', GENERAL)]),
      idParseContext,
    );
    expect(fromLabel.rows.map((f) => `${f.row.election_date} ${f.electionKind}`)).toEqual([
      '2026-11-03 general',
    ]);
    const none = idSos.parse(
      body([withField(withField(bishop, 'Election Date - Name', ''), 'PartLabel', 'Candidates')]),
      idParseContext,
    );
    expect([none.rows.length, none.errors]).toEqual([0, 1]);
  });

  it('a row outside the rules keeps a null hint', () => {
    const port = parsed.rows.find((filing) => filing.row.last_name === 'Metz');
    expect(port?.row.office_text).toBe('Port, Port Of Lewiston');
    expect(port?.officeHint).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint === null)).toHaveLength(1);
  });

  it('a House row with no position keeps a null hint', () => {
    const result = idSos.parse(
      body([withField(recordOf('Bishop'), 'Seat/Zone', '')]),
      idParseContext,
    );
    expect(result.rows[0]?.row.office_text).toBe('State Representative, District 18');
    expect(result.rows[0]?.officeHint).toBeNull();
  });

  it('filing key of one row', () => {
    const row = parsed.rows.find((filing) => filing.row.last_name === 'Moore')?.row;
    expect(
      filingKey({
        state: 'ID',
        source: 'id-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('ID|id-sos|2026-05-19|united states senator|Brad Moore');
  });

  it('a candidate on two party lines for one office and date gets two keys', () => {
    // A primary pair: the office text of each row ends with the party label as the list writes it.
    const arn = recordOf('Arn');
    const pair = idSos.parse(
      body([arn, withField(arn, 'Party Affiliation', 'Republican')]),
      idParseContext,
    );
    expect(pair.errors).toBe(0);
    expect(pair.rows.map((filing) => filing.row.office_text)).toEqual([
      'County Commissioner, Bonner, Seat 1 (Independent)',
      'County Commissioner, Bonner, Seat 1 (Republican)',
    ]);
    expect(new Set(pair.rows.map((filing) => filing.officeHint))).toEqual(
      new Set(['id-bonner-county-board-of-county-commissioners']),
    );
    const keys = pair.rows.map((filing) =>
      filingKey({
        state: 'ID',
        source: 'id-sos',
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      }),
    );
    expect(new Set(keys).size).toBe(2);
    // The same on a general list (this stage's default for general-election repeats).
    const herndon = recordOf('Herndon');
    const general = idSos.parse(
      body([herndon, withField(herndon, 'Party Affiliation', 'Constitution')]),
      idParseContext,
    );
    expect(general.rows.map((filing) => filing.row.office_text)).toEqual([
      'State Senator, District 1 (Republican)',
      'State Senator, District 1 (Constitution)',
    ]);
    expect(general.rows.map((filing) => filing.officeHint)).toEqual([
      'id-idaho-state-senate-district-1',
      'id-idaho-state-senate-district-1',
    ]);
  });

  it('a short row or an empty name is counted, not kept', () => {
    const bishop = recordOf('Bishop');
    const result = idSos.parse(
      body([
        bishop.slice(0, ID_COMBINED_HEADER.length - 1),
        withField(bishop, 'Ballot Name', ' '),
        withField(bishop, 'Office', ''),
      ]),
      idParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 3]);
    // The same filing twice is one row; a copy that disagrees is counted.
    const twice = idSos.parse(body([bishop, bishop]), idParseContext);
    expect([twice.rows.length, twice.errors]).toEqual([1, 0]);
    const differs = idSos.parse(
      body([bishop, withField(bishop, 'Filing Date', '02/26/2026')]),
      idParseContext,
    );
    expect([differs.rows.length, differs.errors]).toEqual([1, 1]);
  });

  it("the portal's empty shared-string cells are read as empty cells", () => {
    // The export writes an empty cell as a shared-string cell with no value: the header's trailing
    // cell and every empty District or Seat/Zone cell. Rows with such cells combine as the saved list.
    const records = fixtureRecords().filter((r) => field(r, 'PartLabel') === PRIMARY);
    const empty = records.filter(
      (r) => field(r, 'District') === '' || field(r, 'Seat/Zone') === '',
    );
    expect(empty.length).toBeGreaterThan(0);
    const combined = combineIdParts([part(PRIMARY, portalWorkbook(records))]);
    expect(Buffer.from(combined).toString('utf8')).toBe(
      Buffer.from(body(records)).toString('utf8'),
    );
  });

  it('combining parts is stable', async () => {
    const records = fixtureRecords();
    const primary = part(
      PRIMARY,
      await workbook(records.filter((r) => field(r, 'PartLabel') === PRIMARY)),
    );
    const general = part(
      GENERAL,
      await workbook(records.filter((r) => field(r, 'PartLabel') === GENERAL)),
    );
    const one = combineIdParts([primary, general]);
    expect(Buffer.from(combineIdParts([general, primary])).equals(Buffer.from(one))).toBe(true);
    // The combined body is the saved list's own body: same rows, same order, every field quoted.
    expect(Buffer.from(one).toString('utf8')).toBe(Buffer.from(body(records)).toString('utf8'));
    expect(idSos.parse(one, idParseContext).rows).toHaveLength(20);
    // A page, an empty part list, or a workbook with another header is refused.
    expect(() =>
      combineIdParts([part(PRIMARY, new TextEncoder().encode('<html></html>'))]),
    ).toThrow(FilingFormatError);
    expect(() => combineIdParts([])).toThrow(FilingFormatError);
    const renamed = await writeXlsx([
      {
        name: 'Filed_Candidates_ExcelReport',
        rows: [ID_SOS_COLUMNS.map((column) => (column === 'Office' ? 'Office Title' : column))],
      },
    ]);
    expect(() => combineIdParts([primary, part(GENERAL, renamed)])).toThrow(FilingFormatError);
  });

  it('keeps the elections from 400 days ago to 400 days ahead', () => {
    expect(
      electionsInRange(
        [
          GENERAL,
          PRIMARY,
          'November 05, 2024 - 2024 GENERAL',
          'May 16, 2028 - 2028 PRIMARY',
          'Candidates',
        ],
        '2026-12-10',
      ),
    ).toEqual([GENERAL, PRIMARY]);
  });

  it('reads the chooser and its list of elections', () => {
    const chooser = `<mat-select role="combobox"><div class="mat-mdc-select-value"><span class="mat-mdc-select-value-text"><span class="mat-mdc-select-min-line">${GENERAL}</span></span></div><div class="mat-mdc-select-arrow"><svg></svg></div></mat-select>`;
    expect(chosenElectionLabel(chooser)).toBe(GENERAL);
    expect(chosenElectionLabel('<mat-select role="combobox"></mat-select>')).toBeNull();
    const panel = `<div role="listbox"><mat-option role="option"><span> </span></mat-option><mat-option role="option"><span> ${GENERAL} </span></mat-option><mat-option role="option"><span> ${PRIMARY}  </span></mat-option></div>`;
    expect(electionLabelsFromPanel(panel)).toEqual([GENERAL, PRIMARY]);
    expect(electionPresses(GENERAL, GENERAL)).toEqual([ID_RESET_CONTROL, ID_RESET_CONTROL]);
    expect(electionPresses(PRIMARY, GENERAL)).toEqual([ID_RESET_CONTROL, GENERAL, PRIMARY]);
  });

  describe('fetch', () => {
    const NOW = '2026-12-10T07:05:00.000Z';
    type Fail = { step: 'read' | 'export'; error: Error };

    function setup(opts: { fail?: Fail; shown?: string }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      let sessions = 0;
      const records = fixtureRecords();
      const session: IdSosSession = {
        readTablePages(o) {
          calls.push(`read ${(o.presses ?? []).join(' > ')} @ ${o.table}`);
          if (opts.fail?.step === 'read') {
            return Promise.reject(opts.fail.error);
          }
          const shown = opts.shown ?? GENERAL;
          const html =
            o.table === ID_ELECTION_CHOOSER
              ? `<mat-select><span class="mat-mdc-select-value-text">${shown}</span></mat-select>`
              : `<div role="listbox"><mat-option role="option">${GENERAL}</mat-option><mat-option role="option">${PRIMARY}</mat-option><mat-option role="option">November 05, 2024 - 2024 GENERAL</mat-option></div>`;
          const page: TablePage = { url: ID_LIST_URL, html };
          return Promise.resolve([page]);
        },
        async exportAfterChoices(o) {
          const presses = o.presses ?? [];
          calls.push(`export ${presses.join(' > ')} > ${o.buttonText}`);
          if (opts.fail?.step === 'export') {
            throw opts.fail.error;
          }
          const label = presses.length === 3 ? presses[2] : GENERAL;
          const result: ExportResult = {
            bytes: await workbook(records.filter((r) => field(r, 'PartLabel') === label)),
            suggestedName: 'Search Candidate Export.xlsx',
            finalUrl: 'https://api-run.voteidaho.gov/api/PublicReport/GetReport',
            status: 200,
          };
          return result;
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createIdSos({
        openSession: () => {
          sessions += 1;
          return Promise.resolve(session);
        },
      });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: idParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed, sessions: () => sessions };
    }

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = setup({
        fail: { step: 'read', error: new BrowserExportError('disallowed', 'daily_cap') },
      });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      expect(disallowed.closed()).toBe(1);
      const challenge = setup({
        fail: { step: 'export', error: new BrowserExportError('challenge', 'http_403') },
      });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      // A refused export ends the fetch: the next election is not tried.
      expect(challenge.calls.filter((call) => call.startsWith('export'))).toHaveLength(1);
      const failed = setup({
        fail: { step: 'export', error: new BrowserExportError('error', 'no_download') },
      });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
      const blank = setup({ shown: '' });
      await expect(blank.adapter.fetch(blank.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
    });

    it('opens one session with no robots.txt refusal of its own (D-982)', async () => {
      const { adapter, ctx, calls, sessions } = setup({});
      await adapter.fetch(ctx);
      expect(sessions()).toBe(1);
      // Every election in range is exported; robots.txt refuses none of them.
      expect(calls.filter((call) => call.startsWith('export'))).toHaveLength(2);
    });

    it('a success stores one combined body with its parts', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        `read ${ID_RESET_CONTROL} @ ${ID_ELECTION_CHOOSER}`,
        `read ${ID_RESET_CONTROL} > ${GENERAL} @ ${ID_ELECTION_PANEL}`,
        `export ${ID_RESET_CONTROL} > ${ID_RESET_CONTROL} > ${ID_EXPORT_CONTROL}`,
        `export ${ID_RESET_CONTROL} > ${GENERAL} > ${PRIMARY} > ${ID_EXPORT_CONTROL}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/ID/2026-12-10/id-sos/070500Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/ID/2026-12-10/id-sos/070500Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([idPartUrl(GENERAL), idPartUrl(PRIMARY)]);
      expect(sidecar.url).toBe(ID_LIST_URL);
      const parts = await bucket.getJson(bucketKeys.filingsParts('id-sos'), PartsFileSchema);
      expect(parts?.[idPartUrl(PRIMARY)]?.label).toBe(PRIMARY);
      expect(parts?.[idPartUrl(GENERAL)]?.label).toBe(GENERAL);
      const combined = await bucket.getBytes(snapshot?.bodyKey ?? '');
      const result = idSos.parse(combined ?? new Uint8Array(), idParseContext);
      expect([result.rows.length, result.errors]).toEqual([20, 0]);
      expect(Buffer.from(combined ?? []).toString('utf8')).not.toContain('123 Fixture St');
    });
  });

  it('declares the source', () => {
    expect(idSos).toMatchObject({
      id: 'id-sos',
      state: 'ID',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
    expect(typeof idSos.combineParts).toBe('function');
  });
});
