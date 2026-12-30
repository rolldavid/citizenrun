import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { mergeFacts } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { PartsFileSchema } from '../../state-files.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, RawPart } from '../../types.ts';
import { vaParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  VA_COLUMNS,
  VA_CONTACT_COLUMNS,
  VA_FEDERAL_COLUMNS,
  VA_NAME_FORMAT,
  classifyVaConstitutionalOffice,
  combineVaParts,
  createVaElections,
  extractVaLocalConstitutionalParties,
  fetchVaLocalConstitutionalParties,
  isVaNonPartisanCouncilOrSchoolSeat,
  vaElections,
} from './adapter.ts';
import {
  VA_INDEX_URL,
  VA_LOCAL_PARTY_YEARS,
  VA_PREVIOUS_INDEX_URL,
  listPreviousLocalPartyPageUrls,
} from './pages.ts';
import { VA_STATUS, vaParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'va-elections-2026-12-04.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'va-elections-malformed.csv'));
const INDEX = readFileSync(join(FIXTURES, 'va-elections-index.html'));

const HEADER = ['PartUrl', 'PartLabel', ...VA_COLUMNS];
const PAGES = 'https://www.elections.virginia.gov/casting-a-ballot/candidate-list/';
const ALL_URL = `${PAGES}november-3-2026-gen-elect-all-offices/`;
const FEDERAL_URL = `${PAGES}november-3-2026-gen-elect-federal-offices/`;
const LOCAL_URL = `${PAGES}november-3-2026-gen-elect-local-offices/`;
const HD20_XLSX_URL =
  'https://www.elections.virginia.gov/media/castyourballot/candidatelist/2026/2026-November-HD20-Candidate-List.xlsx';
const HD20_XLSX = await writeXlsx([
  {
    name: 'HD20',
    rows: [
      ['Locality', 'Office Title', 'District', 'Candidate Party', 'Candidate Name', 'Incumbent'],
      [
        'RICHMOND CITY',
        'Member, House of Delegates',
        'District 20',
        'Democratic',
        'Jordan A. Sample',
        'No',
      ],
    ],
  },
]);

/** The fixture's data records, each a row of the combined body. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'), { relax_column_count: true });
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[HEADER.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[HEADER.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineParts` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode([HEADER, ...records].map((r) => `${line(r)}\r\n`).join(''));
}

function recordOf(name: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Candidate Name') === name);
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

/** A list page holding one table of `columns` with the given records' cells, as the Department writes it. */
function page(
  columns: readonly string[],
  records: readonly (readonly string[])[],
  heading: string,
): Uint8Array {
  const row = (cells: readonly string[]): string =>
    `<tr>${cells.map((cell) => `<td>${cell.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</td>`).join('')}</tr>`;
  const rows = records.map((record) => row(columns.map((column) => field(record, column))));
  return new TextEncoder().encode(
    `<html><body><h1>${heading}</h1><table class="excel">${row(columns)}${rows.join('')}</table></body></html>`,
  );
}

const FEDERAL = fixtureRecords().filter((record) => field(record, 'PartUrl') === FEDERAL_URL);
const LOCAL = fixtureRecords().filter((record) => field(record, 'PartUrl') === LOCAL_URL);

function part(url: string, label: string | null, bytes: Uint8Array): RawPart {
  return { url, label, fetchedAt: '2026-12-04T05:25:37.000Z', body: bytes };
}

const parsed: ParseResult = vaElections.parse(LIST, vaParseContext);

describe('the Virginia adapter', () => {
  it('parses the saved list', () => {
    expect(fixtureRecords()).toHaveLength(19);
    expect(parsed.rows).toHaveLength(19);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(parsed.rows.find((filing) => filing.row.name === 'Mark R. Warner')).toEqual({
      row: {
        name: 'Mark R. Warner',
        first_name: 'Mark',
        middle_name: 'R.',
        last_name: 'Warner',
        suffix: null,
        office_text: 'Member, United States Senate',
        district_text: 'Statewide',
        jurisdiction_text: 'Virginia',
        party: 'democratic',
        filed_on: null,
        status: 'qualified',
        election_date: '2026-11-03',
        source_url: FEDERAL_URL,
      },
      electionKind: 'general',
      officeHint: 'va-virginia-u-s-senator-class-2',
      facts: [],
    });
    const sheriff = parsed.rows.find((filing) => filing.row.name === 'Gary C. Hash');
    expect(sheriff?.row).toMatchObject({
      office_text: 'Sheriff',
      district_text: 'Galax City, Grayson County',
      jurisdiction_text: 'GALAX CITY',
      party: 'republican',
      source_url: LOCAL_URL,
    });
    expect(sheriff?.officeHint).toBe('va-galax-city-sheriff');
  });

  it('refuses a changed header', () => {
    expect(() => vaElections.parse(MALFORMED, vaParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      vaElections.parse(
        new TextEncoder().encode('<html><body>Service Unavailable</body></html>'),
        vaParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => vaElections.parse(new TextEncoder().encode(''), vaParseContext)).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    const synthetic: Record<string, string> = {
      'Campaign Email': 'fixture@example.test',
      'Campaign Phone': '919-555-0100',
      'Campaign Address Line 1': '123 Fixture St, Testville, ZZ 00000',
      'Campaign Address Line 2': '123 Fixture St, Testville, ZZ 00000',
      'Campaign City': '123 Fixture St, Testville, ZZ 00000',
      'Campaign State': '123 Fixture St, Testville, ZZ 00000',
      'Campaign Zip': '123 Fixture St, Testville, ZZ 00000',
    };
    expect(Object.keys(synthetic)).toEqual(VA_CONTACT_COLUMNS);
    let record = recordOf('Gary C. Hash');
    for (const [column, value] of Object.entries(synthetic)) {
      record = withField(record, column, value);
    }
    const result = vaElections.parse(body([record]), vaParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text).not.toContain(value);
    }
  });

  it('email and phone are never read', () => {
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    expect(fixture).toContain('555-0100');
    const text = JSON.stringify(parsed);
    expect(text).not.toContain('fixture@example.test');
    expect(text).not.toContain('555-0100');
  });

  it('name parts of five rows', () => {
    const expected = [
      { name: 'Mark R. Warner', first: 'Mark', middle: 'R.', last: 'Warner', suffix: null },
      { name: 'Edwin Rivera, Jr.', first: 'Edwin', middle: null, last: 'Rivera', suffix: 'jr' },
      { name: 'James Vell Rives IV', first: 'James', middle: 'Vell', last: 'Rives', suffix: 'iv' },
      {
        name: 'Charles W. "Chad" Simmons',
        first: 'Charles',
        middle: 'W.',
        last: 'Simmons',
        suffix: null,
      },
      { name: 'Robert B. Giles Sr.', first: 'Robert', middle: 'B.', last: 'Giles', suffix: 'sr' },
    ];
    for (const e of expected) {
      const row = parsed.rows.find((filing) => filing.row.name === e.name)?.row;
      expect({
        first: row?.first_name,
        middle: row?.middle_name,
        last: row?.last_name,
        suffix: row?.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
    expect(nameFormatOf(fixtureRecords().map((record) => field(record, 'Candidate Name')))).toBe(
      VA_NAME_FORMAT,
    );
  });

  it('every status label is mapped', () => {
    // The pages have no status column: every row is present on a list of qualified candidates.
    expect(parsed.statusLabels).toEqual([]);
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['qualified']));
  });

  it('an unknown status label fails', () => {
    expect(() => mapStatus(VA_STATUS, 'FIXTURE STATUS')).toThrow(UnmappedStatusError);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Democratic',
      'Green',
      'Independent',
      'Libertarian',
      'Republican',
    ]);
    expect(parsed.partyLabels.map((label) => vaParty(label))).toEqual([
      'democratic',
      'green',
      'independent',
      'libertarian',
      'republican',
    ]);
  });

  it('keeps a local vacancy separate from a regular contest on the same list and date', () => {
    const officeSlug = 'va-richmond-city-council-member-district-3';
    const election = {
      key: 'fixture-regular',
      officeSlug,
      date: '2026-11-03',
      kind: 'general',
      party: null,
    } as const;
    const special = { ...election, key: 'fixture-special', kind: 'special' } as const;
    const fields: Record<string, string> = {
      PartUrl: LOCAL_URL,
      PartLabel: 'November 3, 2026 General Election',
      Locality: 'RICHMOND CITY',
      'Office Title': 'Member City Council - Special',
      District: 'District 3',
      'Number of Seats': '1',
      'Office Term': '2 Years',
      'Candidate Name': 'Fixture Person',
      Incumbent: 'No',
    };
    const bytes = body([HEADER.map((column) => fields[column] ?? '')]);
    const parse = (elections: typeof vaParseContext.elections) =>
      vaElections.parse(bytes, { ...vaParseContext, elections }).rows[0];
    expect(parse([election])).toMatchObject({
      officeHint: null,
      electionKind: 'special',
      facts: [],
    });
    expect(parse([election, special])).toMatchObject({
      officeHint: officeSlug,
      electionKind: 'special',
      facts: [],
    });
    expect(parse([special, { ...special, key: 'other' }])?.officeHint).toBeNull();
  });

  it('the election comes from the part label', () => {
    const primary = '2027 June Democratic Primary Candidate List';
    const records = fixtureRecords().map((record) =>
      field(record, 'PartUrl') === FEDERAL_URL ? withField(record, 'PartLabel', primary) : record,
    );
    const result = vaElections.parse(body(records), vaParseContext);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      if (filing.row.source_url === FEDERAL_URL) {
        expect([filing.row.election_date, filing.electionKind]).toEqual(['2027-06-15', 'primary']);
      } else {
        expect([filing.row.election_date, filing.electionKind]).toEqual(['2026-11-03', 'general']);
      }
    }
    // A label that names no election the context holds drops the row as an error.
    const unreadable = vaElections.parse(
      body([withField(recordOf('Gary C. Hash'), 'PartLabel', 'Candidate List')]),
      vaParseContext,
    );
    expect([unreadable.rows.length, unreadable.errors]).toEqual([0, 1]);
  });

  it('a row outside the rules keeps a null hint', () => {
    const recorder = parsed.rows.find((filing) => filing.row.office_text === 'Recorder');
    expect(recorder?.officeHint).toBeNull();
    expect(recorder?.row.name).toBe('Savanna S. Cornett');
  });

  it('filing key of one row', () => {
    const warner = parsed.rows.find((filing) => filing.row.name === 'Mark R. Warner')?.row;
    expect(warner).toBeDefined();
    expect(
      filingKey({
        state: 'VA',
        source: 'va-elections',
        electionDate: warner?.election_date ?? '',
        officeText: warner?.office_text ?? '',
        rawName: warner?.name ?? '',
      }),
    ).toBe('VA|va-elections|2026-11-03|member, united states senate|Mark R. Warner');
  });

  it('combining parts is stable', () => {
    const local = part(LOCAL_URL, 'Local', page(VA_COLUMNS, LOCAL.slice(0, 3), 'Local Offices'));
    const federal = part(
      FEDERAL_URL,
      'Federal',
      page(VA_FEDERAL_COLUMNS, FEDERAL.slice(0, 2), 'Federal Offices'),
    );
    const one = combineVaParts([local, federal]);
    expect(Buffer.from(combineVaParts([federal, local])).equals(Buffer.from(one))).toBe(true);
    const text = Buffer.from(one).toString('utf8');
    expect(text.split('\r\n')[0]).toBe(line(HEADER));
    // The federal page's rows sit under VA_COLUMNS with no locality, ballot order, seats or term.
    const records: string[][] = parseCsv(text, { relax_column_count: true });
    expect(records).toHaveLength(6);
    const firstFederal = records[1] ?? [];
    expect(field(firstFederal, 'PartUrl')).toBe(FEDERAL_URL);
    expect(field(firstFederal, 'Locality')).toBe('');
    expect(field(firstFederal, 'Candidate Name')).toBe(field(FEDERAL[0] ?? [], 'Candidate Name'));
    // A part with another header is refused.
    const other = part(
      LOCAL_URL,
      'Local',
      page(['Locality', 'Office', 'Candidate'], LOCAL.slice(0, 1), 'x'),
    );
    expect(() => combineVaParts([federal, other])).toThrow(FilingFormatError);
    expect(() => combineVaParts([])).toThrow(FilingFormatError);
  });

  it('a candidate table under a header it does not know counts as an unreadable row', async () => {
    const known = Buffer.from(
      page(VA_COLUMNS, LOCAL.slice(0, 1), 'November 3, 2026 - Local Offices'),
    ).toString('utf8');
    const table = (header: readonly string[]) =>
      `<table><tr>${header.map((cell) => `<th>${cell}</th>`).join('')}</tr><tr><td>x</td></tr></table>`;
    const read = (html: string) =>
      vaElections.parse(
        combineVaParts([
          part(LOCAL_URL, null, Buffer.from(known.replace('</body>', `${html}</body>`))),
        ]),
        vaParseContext,
      );
    expect(known).toContain('</body>');
    expect(read(table(['Locality', 'Seat', 'Candidate']))).toMatchObject({ errors: 1 });
    // A table of something else is no list.
    expect(read(table(['Office hours', 'Phone', 'Fax']))).toMatchObject({ errors: 0 });

    const sheet = (name: string, header: readonly string[]) => ({
      name,
      rows: [['A title of the candidate list'], [...header], ['a', 'b', 'c']],
    });
    const workbook = await writeXlsx([
      sheet('Known', ['Office', 'District', 'Candidate Name']),
      sheet('Renamed', ['Contested seat', 'District', 'Candidate Name']),
      sheet('Help', ['Column', 'Meaning', 'Example']),
    ]);
    const records: string[][] = parseCsv(
      Buffer.from(combineVaParts([part(HD20_XLSX_URL, 'List', workbook)])).toString('utf8'),
    );
    expect(records.slice(1).map((record) => field(record, 'Candidate Name'))).toEqual(['c', '']);
  });

  it('a part with no label takes the page heading', () => {
    const local = part(
      LOCAL_URL,
      null,
      page(VA_COLUMNS, LOCAL.slice(0, 1), 'November 3, 2026 - Local Offices'),
    );
    const result = vaElections.parse(combineVaParts([local]), vaParseContext);
    expect(result.rows[0]?.row.election_date).toBe('2026-11-03');
    expect(result.errors).toBe(0);
  });

  it('a filing on several pages and localities is one row', () => {
    const warner = recordOf('Mark R. Warner');
    const inAccomack = withField(
      withField(withField(warner, 'PartUrl', ALL_URL), 'Locality', 'ACCOMACK COUNTY'),
      'PartLabel',
      '2026 November All Offices Candidate List',
    );
    const once = vaElections.parse(body([warner, inAccomack]), vaParseContext);
    expect(once.rows).toHaveLength(1);
    expect(once.errors).toBe(0);
    expect(once.rows[0]?.row.jurisdiction_text).toBe('Virginia');
    // The same local filing in two localities keeps no locality.
    const scottsville = recordOf('Edward A. Payne Jr.');
    const twice = vaElections.parse(
      body([scottsville, withField(scottsville, 'Locality', 'FLUVANNA COUNTY')]),
      vaParseContext,
    );
    expect(twice.rows.map((filing) => filing.row.jurisdiction_text)).toEqual([null]);
    // A copy that disagrees is counted, not kept.
    const disagreeing = vaElections.parse(
      body([warner, withField(inAccomack, 'Candidate Party', 'Republican')]),
      vaParseContext,
    );
    expect([disagreeing.rows.length, disagreeing.errors]).toEqual([1, 1]);
  });

  it('an officer a city shares with a county is one filing, placed in the county', () => {
    const galax = vaParseContext.offices.find((office) => office.slug === 'va-galax-city-sheriff');
    if (galax === undefined) {
      throw new Error('the context has no shared office');
    }
    const parse = {
      ...vaParseContext,
      jurisdictions: [
        ...vaParseContext.jurisdictions,
        { key: 'census:212133', kind: 'county', name: 'Grayson County', parentKey: null },
      ],
      offices: [
        ...vaParseContext.offices,
        { ...galax, slug: 'va-grayson-county-sheriff', jurisdictionKey: 'census:212133' },
      ],
    };
    const listed = (locality: string, office = 'Sheriff') =>
      withField(
        withField(withField(recordOf('Edward A. Payne Jr.'), 'Locality', locality), 'District', ''),
        'Office Title',
        office,
      );
    const [city, county] = [listed('GALAX CITY'), listed('GRAYSON COUNTY')];
    for (const order of [
      [city, county, city, county],
      [county, city],
    ]) {
      const shared = vaElections.parse(body(order), parse);
      expect(shared.errors).toBe(0);
      expect(shared.rows.map(({ officeHint, row }) => [officeHint, row.jurisdiction_text])).toEqual(
        [['va-grayson-county-sheriff', null]],
      );
    }
    // Two counties have two officers, so two people of one name are not taken for one.
    const apart = vaElections.parse(body([county, listed('BLAND COUNTY')]), {
      ...parse,
      offices: [
        ...parse.offices,
        { ...galax, slug: 'va-bland-county-sheriff', jurisdictionKey: 'census:114507' },
      ],
    });
    expect([apart.rows.length, apart.errors]).toEqual([1, 1]);
  });

  it('reads a row cut short after its allow-listed cells, and counts a misaligned one', () => {
    // The saved Port Royal row lacks its last contact cell.
    const short = recordOf('Robert B. Giles Sr.');
    expect(short.length).toBe(HEADER.length - 1);
    expect(parsed.rows.some((filing) => filing.row.name === 'Robert B. Giles Sr.')).toBe(true);
    const result = vaElections.parse(
      body([
        short.slice(0, HEADER.indexOf('Incumbent')),
        withField(short, 'Incumbent', 'fixture@example.test'),
        withField(short, 'Candidate Name', ' '),
        withField(short, 'Office Title', ''),
      ]),
      vaParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 4]);
  });

  it('filed date is unknown', () => {
    expect(parsed.rows.every((filing) => filing.row.filed_on === null)).toBe(true);
  });

  it('office facts ride on the rows of their office', () => {
    const sheriff = parsed.rows.find((filing) => filing.row.name === 'Gary C. Hash');
    expect(sheriff?.facts.map((fact) => [fact.field, fact.value, fact.key])).toEqual([
      ['term_years', 4, 'va-galax-city-sheriff'],
    ]);
    // A placeholder office (a town council with no template) gets none.
    expect(parsed.rows.find((filing) => filing.row.name === 'Anne F. Brown')?.facts).toEqual([]);
    const merged = mergeFacts(parsed.rows.flatMap((filing) => filing.facts));
    expect(merged.conflicts).toBe(0);
    expect(merged.facts.filter((fact) => fact.field === 'seats')).toHaveLength(0);
  });

  it('parses .xlsx candidate spreadsheets across multiple header layouts and drops contact columns', async () => {
    const workbookBytes = await writeXlsx([
      {
        name: 'Candidates',
        rows: [
          ['2026 November Special Election'],
          [
            'Locality Name',
            'Office',
            'District Name',
            'Party',
            'Ballot Name',
            'Campaign Email',
            'Campaign Phone',
            'Campaign Address Line 1',
            'Website',
          ],
          [
            'RICHMOND CITY',
            'Member, House of Delegates',
            'District 20',
            'Democratic',
            'Jordan A. Sample',
            'fixture@example.test',
            '919-555-0100',
            '123 Fixture St, Richmond, VA 23219',
            'https://jordan.example.test',
          ],
        ],
      },
    ]);
    const combined = combineVaParts([
      part(
        HD20_XLSX_URL,
        '2026 November Virginia House of Delegates, District 20 Special Election',
        workbookBytes,
      ),
    ]);
    const combinedText = Buffer.from(combined).toString('utf8');
    expect(combinedText).not.toContain('fixture@example.test');
    expect(combinedText).not.toContain('919-555-0100');
    expect(combinedText).not.toContain('123 Fixture St');
    const result = vaElections.parse(combined, vaParseContext);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row).toMatchObject({
      name: 'Jordan A. Sample',
      office_text: 'Member, House of Delegates',
      district_text: 'District 20',
      jurisdiction_text: 'RICHMOND CITY',
      party: 'democratic',
      election_date: '2026-11-03',
      source_url: HD20_XLSX_URL,
    });
    expectNoPersonalData(result.rows);
  });

  describe('fetch', () => {
    const NOW = '2026-12-04T05:25:00.000Z';
    const PAGES_BY_URL: Readonly<Record<string, Uint8Array>> = {
      [ALL_URL]: page(VA_COLUMNS, [...FEDERAL, ...LOCAL], 'November 3, 2026 - All Offices'),
      [FEDERAL_URL]: page(VA_FEDERAL_COLUMNS, FEDERAL, 'November 3, 2026 - Federal Offices'),
      [LOCAL_URL]: page(VA_COLUMNS, LOCAL, 'November 3, 2026 - Local Offices'),
      [HD20_XLSX_URL]: HD20_XLSX,
    };
    type Refusal = Exclude<FetchResult, { kind: 'ok' }>;

    function setup(
      refuse: {
        index?: Refusal;
        page?: Refusal;
        indexHtml?: Uint8Array;
        previousHtml?: Uint8Array;
        hasPrevious?: boolean;
      } = {},
    ) {
      const bucket = memoryBucket();
      const calls: { method: 'fetch' | 'download'; url: string; key: string | null }[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push({ method: 'fetch', url: req.url, key: null });
          if (refuse.index !== undefined) {
            return refuse.index;
          }
          const html =
            req.url === VA_PREVIOUS_INDEX_URL
              ? (refuse.previousHtml ?? new TextEncoder().encode('<html><body></body></html>'))
              : (refuse.indexHtml ?? INDEX);
          const cacheKey =
            req.url === VA_PREVIOUS_INDEX_URL
              ? 'cache/raw/fixture-previous.html'
              : 'cache/raw/fixture-index.html';
          const stored = await bucket.putBytes(cacheKey, html, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey,
          };
        },
        async download(req, key) {
          calls.push({ method: 'download', url: req.url, key });
          if (refuse.page !== undefined) {
            return refuse.page;
          }
          const bytes = PAGES_BY_URL[req.url];
          if (bytes === undefined) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const contentType = req.url.endsWith('.xlsx')
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'text/html';
          const stored = await bucket.putBytes(key, bytes, contentType);
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType,
            etag: null,
            lastModified: 'Tue, 10 Nov 2026 14:49:13 GMT',
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createVaElections({ fetcher, clock: () => new Date(NOW) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: vaParseContext,
        previous: refuse.hasPrevious
          ? {
              url: VA_INDEX_URL,
              rawKey: 'raw/filings/VA/2026-12-03/va-elections/052500Z.csv',
              sha256: 'a'.repeat(64),
              etag: null,
              lastModified: null,
              fetchedAt: '2026-12-03T05:25:00.000Z',
            }
          : null,
      };
      return { bucket, calls, adapter, ctx };
    }

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = setup({ index: { kind: 'disallowed', reason: 'blocked_host' } });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      const challenge = setup({ page: { kind: 'challenge', status: 403 } });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      // A refused page is never retried by another URL.
      expect(challenge.calls.map((call) => call.method)).toEqual(['fetch', 'download']);
      const failed = setup({ page: { kind: 'error', status: null, reason: 'network' } });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
    });

    it('a success stores each HTML page and .xlsx spreadsheet and combines them', async () => {
      const { bucket, calls, adapter, ctx } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(snapshot).not.toBeNull();
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ['fetch', VA_INDEX_URL],
        ['download', ALL_URL],
        ['download', FEDERAL_URL],
        ['download', LOCAL_URL],
        ['download', HD20_XLSX_URL],
      ]);
      expect(calls.filter((call) => call.method === 'download').map((call) => call.key)).toEqual([
        'raw/filings/VA/2026-12-04/va-elections/052500Z.html',
        'raw/filings/VA/2026-12-04/va-elections/052501Z.html',
        'raw/filings/VA/2026-12-04/va-elections/052502Z.html',
        'raw/filings/VA/2026-12-04/va-elections/052503Z.xlsx',
      ]);
      expect(snapshot?.bodyKey).toBe('raw/filings/VA/2026-12-04/va-elections/052500Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/VA/2026-12-04/va-elections/052500Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([ALL_URL, FEDERAL_URL, LOCAL_URL, HD20_XLSX_URL]);
      expect(sidecar.url).toBe(VA_INDEX_URL);
      const parts = await bucket.getJson(bucketKeys.filingsParts('va-elections'), PartsFileSchema);
      expect(parts?.[FEDERAL_URL]?.label).toBe('2026 November Federal Offices Candidate List');
      expect(Object.keys(parts ?? {}).sort()).toEqual([
        ALL_URL,
        FEDERAL_URL,
        LOCAL_URL,
        HD20_XLSX_URL,
      ]);
      const combined = await bucket.getBytes(snapshot?.bodyKey ?? '');
      const result = vaElections.parse(combined ?? new Uint8Array(), vaParseContext);
      expect([result.rows.length, result.errors]).toEqual([20, 0]);
    });

    it('falls back to the previous candidate lists page and returns null (not_modified) when no lists are posted after a prior snapshot', async () => {
      const emptyIndex = new TextEncoder().encode(
        '<html><body><h1>No current elections</h1></body></html>',
      );
      const previousWithXlsx = new TextEncoder().encode(
        `<html><body><a href="${HD20_XLSX_URL}">2026 November Virginia House of Delegates, District 20 Special Election</a></body></html>`,
      );
      const fallback = setup({ indexHtml: emptyIndex, previousHtml: previousWithXlsx });
      const snap = await fallback.adapter.fetch(fallback.ctx);
      expect(snap).not.toBeNull();
      expect(fallback.calls.map((c) => [c.method, c.url])).toEqual([
        ['fetch', VA_INDEX_URL],
        ['fetch', VA_PREVIOUS_INDEX_URL],
        ['download', HD20_XLSX_URL],
      ]);

      const noneWithPrior = setup({ indexHtml: emptyIndex, hasPrevious: true });
      expect(await noneWithPrior.adapter.fetch(noneWithPrior.ctx)).toBeNull();
    });
  });

  it('declares the source', () => {
    expect(vaElections).toMatchObject({
      id: 'va-elections',
      state: 'VA',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(typeof vaElections.combineParts).toBe('function');
  });

  describe('county constitutional officer ballot party extraction (Nov 2023, 2024, 2026)', () => {
    const PREV_BASE =
      'https://www.elections.virginia.gov/casting-a-ballot/previous-candidate-lists/';
    const URL_2023 = `${PREV_BASE}2023-november-general-election---local-candidates/`;
    const URL_2024 = `${PREV_BASE}2024-november-general-election---local-candidates/`;
    const URL_2026 = `${PAGES}november-3-2026-gen-elect-local-offices/`;
    const URL_2021 = `${PREV_BASE}2021-november-general-election---local-candidates/`;
    const URL_2022 = `${PREV_BASE}2022-november-general-election---local-candidates/`;
    const URL_2025_PRIMARY = `${PREV_BASE}2025-june-primary-election---local-candidates/`;
    const URL_2025_NOV = `${PREV_BASE}2025-november-general-election---local-candidates/`;

    function htmlTable(
      headers: readonly string[],
      rows: readonly (readonly string[])[],
    ): Uint8Array {
      const mkRow = (cells: readonly string[]) =>
        `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
      return new TextEncoder().encode(
        `<html><body><table>${mkRow(headers)}${rows.map(mkRow).join('')}</table></body></html>`,
      );
    }

    it('discovers only November 2023, 2024, and 2026 local lists and rejects 2021, 2022, 2025, and primaries', () => {
      expect([...VA_LOCAL_PARTY_YEARS].sort()).toEqual([2023, 2024, 2026]);
      const archiveHtml = [
        `<a href="${URL_2021}">2021 November General Election - Local Candidates</a>`,
        `<a href="${URL_2022}">2022 November General Election - Local Candidates</a>`,
        `<a href="${URL_2023}">2023 November General Election - Local Candidates</a>`,
        `<a href="${URL_2024}">2024 November General Election - Local Candidates</a>`,
        `<a href="${URL_2025_PRIMARY}">2025 June Democratic Primary - Local Candidates</a>`,
        `<a href="${URL_2025_NOV}">2025 November General Election - Local Candidates</a>`,
        `<a href="${URL_2026}">2026 November Local Offices Candidate List</a>`,
      ].join('\n');

      const discovered = listPreviousLocalPartyPageUrls(archiveHtml, VA_PREVIOUS_INDEX_URL);
      expect(discovered).toEqual([
        {
          url: URL_2026,
          label: '2026 November Local Offices Candidate List',
          year: 2026,
        },
        {
          url: URL_2023,
          label: '2023 November General Election - Local Candidates',
          year: 2023,
        },
        {
          url: URL_2024,
          label: '2024 November General Election - Local Candidates',
          year: 2024,
        },
      ]);
    });

    it('extracts printed party for sheriff, clerk, attorney, treasurer, and commissioner while enforcing non-party council/school, rejecting 2021/2022/primary, and dropping home address & phone columns', () => {
      expect(classifyVaConstitutionalOffice('Sheriff')?.officeType).toBe('sheriff');
      expect(classifyVaConstitutionalOffice('Clerk of Circuit Court')?.officeType).toBe(
        'county-row-other',
      );
      expect(classifyVaConstitutionalOffice("Commonwealth's Attorney")?.officeType).toBe(
        'district-attorney',
      );
      expect(classifyVaConstitutionalOffice('Treasurer')?.officeType).toBe('county-treasurer');
      expect(classifyVaConstitutionalOffice('Commissioner of Revenue')?.officeType).toBe(
        'county-assessor',
      );
      expect(classifyVaConstitutionalOffice('Member City Council')).toBeNull();
      expect(isVaNonPartisanCouncilOrSchoolSeat('Member School Board')).toBe(true);
      expect(isVaNonPartisanCouncilOrSchoolSeat('Member Town Council')).toBe(true);

      const headersWithPii = [
        'Locality',
        'Office Title',
        'District',
        'Candidate Party',
        'Candidate Name',
        'Home Address',
        'Mailing Address',
        'Phone',
        'Campaign Email',
      ];

      const body2023 = htmlTable(headersWithPii, [
        [
          'MAPLE COUNTY',
          'Sheriff',
          'Maple County',
          'Republican',
          'Avery Crest',
          '100 Sample Ln, Mapleton, VA 22001',
          'PO Box 100 Sample',
          '703-555-0111',
          'avery@example.test',
        ],
        [
          'MAPLE COUNTY',
          'Clerk of Circuit Court',
          'Maple County',
          'Independent',
          'Blair Crest',
          '200 Sample Ln',
          '',
          '703-555-0112',
          'blair@example.test',
        ],
        [
          'MAPLE COUNTY',
          "Commonwealth's Attorney",
          'Maple County',
          'Democratic',
          'Casey Crest',
          '300 Sample Ln',
          '',
          '703-555-0113',
          'casey@example.test',
        ],
        [
          'MAPLE COUNTY',
          'Treasurer',
          'Maple County',
          'Republican',
          'Dana Crest',
          '400 Sample Ln',
          '',
          '703-555-0114',
          'dana@example.test',
        ],
        [
          'MAPLE COUNTY',
          'Commissioner of Revenue',
          'Maple County',
          'Democratic',
          'Ellis Crest',
          '500 Sample Ln',
          '',
          '703-555-0115',
          'ellis@example.test',
        ],
        // Council and school rows MUST show no party even when a label is printed.
        [
          'MAPLE COUNTY',
          'Member School Board',
          'North District',
          'Independent',
          'Finley School',
          '600 Sample Ln',
          '',
          '703-555-0116',
          'finley@example.test',
        ],
        [
          'MAPLE COUNTY',
          'Member Town Council',
          'Town of Cedar',
          'Independent',
          'Harper Council',
          '700 Sample Ln',
          '',
          '703-555-0117',
          'harper@example.test',
        ],
        // Blank party cell MUST NOT default to Independent.
        [
          'CEDAR COUNTY',
          'Sheriff',
          'Cedar County',
          '',
          'Jordan Blank',
          '800 Sample Ln',
          '',
          '703-555-0118',
          'jordan@example.test',
        ],
      ]);

      const body2024 = htmlTable(headersWithPii, [
        [
          'CEDAR COUNTY',
          'Treasurer',
          'Cedar County',
          'Independent',
          'Kendall Brook',
          '100 Sample Rd',
          '',
          '804-555-0191',
          'kendall@example.test',
        ],
      ]);

      const body2026 = htmlTable(headersWithPii, [
        [
          'OAK COUNTY',
          'Sheriff',
          'Oak County',
          'Democratic',
          'Logan Valley',
          '200 Sample Way',
          '',
          '540-555-0192',
          'logan@example.test',
        ],
      ]);

      // 2021 (no party column), 2022 (blank party), June 2025 primary (nominee not winner).
      const body2021 = htmlTable(
        ['Locality', 'Office Title', 'Candidate Name'],
        [['MAPLE COUNTY', 'Sheriff', 'Old Candidate']],
      );
      const body2022 = htmlTable(headersWithPii, [
        ['MAPLE COUNTY', 'Sheriff', 'Maple County', '', 'Blank Year', '', '', '', ''],
      ]);
      const body2025Primary = htmlTable(headersWithPii, [
        [
          'OAK COUNTY',
          'Sheriff',
          'Oak County',
          'Republican',
          'Primary Nominee',
          '300 Sample Rd',
          '',
          '540-555-0199',
          'nominee@example.test',
        ],
      ]);

      const res = extractVaLocalConstitutionalParties([
        {
          url: URL_2023,
          label: '2023 November General Election - Local Candidates',
          body: body2023,
        },
        {
          url: URL_2024,
          label: '2024 November General Election - Local Candidates',
          body: body2024,
        },
        { url: URL_2026, label: '2026 November Local Offices Candidate List', body: body2026 },
        {
          url: URL_2021,
          label: '2021 November General Election - Local Candidates',
          body: body2021,
        },
        {
          url: URL_2022,
          label: '2022 November General Election - Local Candidates',
          body: body2022,
        },
        {
          url: URL_2025_PRIMARY,
          label: '2025 June Republican Primary - Local Candidates',
          body: body2025Primary,
        },
      ]);

      expect(res.skippedUnsupportedYear).toBe(2); // 2021 and 2022 rejected
      expect(res.skippedPrimaryList).toBe(1); // June 2025 primary rejected
      expect(res.skippedCouncilOrSchool).toBe(2); // school board and town council dropped
      expect(res.skippedBlankParty).toBe(1); // blank party never treated as independent
      expect(res.droppedContactColumns).toBeGreaterThanOrEqual(12);

      expect(
        res.rows.map((r) => [
          r.electionYear,
          r.locality,
          r.officeTitle,
          r.candidateName,
          r.partyKey,
        ]),
      ).toEqual([
        [2023, 'MAPLE COUNTY', 'Commissioner of Revenue', 'Ellis Crest', 'democratic'],
        [2023, 'MAPLE COUNTY', 'Clerk of Circuit Court', 'Blair Crest', 'independent'],
        [2023, 'MAPLE COUNTY', 'Treasurer', 'Dana Crest', 'republican'],
        [2023, 'MAPLE COUNTY', "Commonwealth's Attorney", 'Casey Crest', 'democratic'],
        [2023, 'MAPLE COUNTY', 'Sheriff', 'Avery Crest', 'republican'],
        [2024, 'CEDAR COUNTY', 'Treasurer', 'Kendall Brook', 'independent'],
        [2026, 'OAK COUNTY', 'Sheriff', 'Logan Valley', 'democratic'],
      ]);

      // Zero home addresses, phone numbers, or emails retained anywhere in extracted output.
      const serialized = JSON.stringify(res);
      for (const secret of [
        '100 Sample Ln',
        'PO Box 100 Sample',
        '703-555-0111',
        'avery@example.test',
        '100 Sample Rd',
        '200 Sample Way',
        'Primary Nominee',
        'Old Candidate',
        'Blank Year',
        'Finley School',
        'Harper Council',
        'Jordan Blank',
      ]) {
        expect(serialized).not.toContain(secret);
      }

      // combineVaParts also drops contact columns from HTML tables while reading.
      const combinedHtml = combineVaParts([
        part(
          LOCAL_URL,
          '2026 November Local Offices Candidate List',
          page(
            VA_COLUMNS,
            [
              withField(
                withField(recordOf('Gary C. Hash'), 'Campaign Phone', '804-555-0198'),
                'Campaign Address Line 1',
                '123 Sample Rd, Galax, VA 24333',
              ),
            ],
            'November 3, 2026 - Local Offices',
          ),
        ),
      ]);
      const combinedText = Buffer.from(combinedHtml).toString('utf8');
      expect(combinedText).not.toContain('804-555-0198');
      expect(combinedText).not.toContain('123 Sample Rd');
    });

    it('leaves 2025 city officers open gracefully when a historical list answers 404', async () => {
      const bucket = memoryBucket();
      const indexHtml = new TextEncoder().encode(
        `<a href="${URL_2023}">2023 November General Election - Local Candidates</a>` +
          `<a href="${URL_2024}">2024 November General Election - Local Candidates</a>` +
          `<a href="${URL_2025_NOV}">2025 November General Election - Local Candidates</a>`,
      );
      const body2023 = htmlTable(
        ['Locality', 'Office Title', 'Candidate Party', 'Candidate Name', 'Home Address', 'Phone'],
        [['MAPLE COUNTY', 'Sheriff', 'Democratic', 'Morgan Ridge', '100 Main St', '703-555-0140']],
      );
      const fetcher: Fetcher = {
        async fetch(req) {
          if (req.url === VA_PREVIOUS_INDEX_URL) {
            const stored = await bucket.putBytes('cache/prev-index.html', indexHtml, 'text/html');
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: stored.sha256,
              bytes: stored.bytes,
              cacheKey: 'cache/prev-index.html',
            };
          }
          if (req.url === URL_2023) {
            const stored = await bucket.putBytes('cache/2023.html', body2023, 'text/html');
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: stored.sha256,
              bytes: stored.bytes,
              cacheKey: 'cache/2023.html',
            };
          }
          return { kind: 'error', status: 404, reason: 'http_status' };
        },
        download: () => Promise.reject(new Error('not used')),
        stream: () => Promise.reject(new Error('not used')),
      };
      const ctx = {
        run: filingsRunContext({ bucket, now: '2026-12-29T12:00:00.000Z' }),
        parse: vaParseContext,
        previous: null,
      };
      const res = await fetchVaLocalConstitutionalParties(ctx, { fetcher });
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.candidateName).toBe('Morgan Ridge');
      expect(res.rows[0]?.partyKey).toBe('democratic');
    });
  });
});
