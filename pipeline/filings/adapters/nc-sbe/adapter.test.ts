import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { mergeFacts } from '../../cross-check.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseResult } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NC_COLUMNS, NC_CONTACT_COLUMNS, NC_NAME_FORMAT, createNcSbe, ncSbe } from './adapter.ts';
import { NC_LIST_PAGE, fetchNcList } from './fetch.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'nc-sbe-candidate-listing-2026.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'nc-sbe-malformed.csv'));

/** The fixture's data records, each a full row of the file's columns. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'), { relax_quotes: true });
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[NC_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[NC_COLUMNS.indexOf(column)] = value;
  return copy;
}

/** A CSV body of the file's header and the given records, every field quoted as the State Board writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  const line = (fields: readonly string[]): string =>
    fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
  return new TextEncoder().encode(
    [NC_COLUMNS, ...records].map((fields) => line(fields)).join('\r\n') + '\r\n',
  );
}

function recordOf(contest: string, name?: string): string[] {
  const found = fixtureRecords().find(
    (record) =>
      field(record, 'contest_name') === contest &&
      (name === undefined || field(record, 'name_on_ballot') === name),
  );
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

const parsed: ParseResult = ncSbe.parse(LIST, ncParseContext);

describe('the North Carolina adapter', () => {
  it('parses the saved list', () => {
    const lines = fixtureRecords();
    expect(lines).toHaveLength(20);
    // One row per filing: the US Senate candidate listed in Durham and in Orange is one row.
    expect(parsed.rows).toHaveLength(19);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
    }
    const senate = parsed.rows.filter(
      (filing) => filing.row.office_text === 'US SENATE' && filing.row.name === 'Michael Dublin',
    );
    expect(senate).toHaveLength(1);
    expect(senate[0]?.row.jurisdiction_text).toBeNull();
    expect(senate[0]?.officeHint).toBe('nc-north-carolina-u-s-senator-class-2');
    expect(senate[0]?.electionKind).toBe('general');
  });

  it('reads the row fields from their columns', () => {
    const house = parsed.rows.find((filing) => filing.row.name === 'Valerie P. Foushee');
    expect(house).toEqual({
      row: {
        name: 'Valerie P. Foushee',
        first_name: 'Valerie',
        middle_name: 'P.',
        last_name: 'Foushee',
        suffix: null,
        office_text: 'US HOUSE OF REPRESENTATIVES DISTRICT 04',
        district_text: 'DISTRICT 04',
        jurisdiction_text: 'DURHAM',
        party: 'democratic',
        filed_on: '2025-12-01',
        status: 'filed',
        election_date: '2026-03-03',
        source_url: NC_LIST_PAGE,
      },
      electionKind: 'primary',
      officeHint: 'nc-north-carolina-u-s-representative-congressional-district-4',
      facts: expect.any(Array) as unknown,
    });
  });

  it('keeps one filing listed in several counties once, and counts a copy that disagrees', () => {
    const durham = recordOf('DURHAM COUNTY SHERIFF', 'Clarence F. Birkhead');
    const twice = ncSbe.parse(
      body([durham, withField(durham, 'county_name', 'ORANGE')]),
      ncParseContext,
    );
    expect(twice.rows).toHaveLength(1);
    expect(twice.errors).toBe(0);
    expect(twice.rows[0]?.row.jurisdiction_text).toBeNull();
    const same = ncSbe.parse(body([durham, durham]), ncParseContext);
    expect(same.rows[0]?.row.jurisdiction_text).toBe('DURHAM');
    const disagreeing = ncSbe.parse(
      body([durham, withField(durham, 'party_candidate', 'REP')]),
      ncParseContext,
    );
    expect(disagreeing.rows).toHaveLength(1);
    expect(disagreeing.errors).toBe(1);
  });

  it('counts a row with no name, contest or real election date as an error', () => {
    const record = recordOf('DURHAM COUNTY SHERIFF', 'Clarence F. Birkhead');
    const result = ncSbe.parse(
      body([
        withField(record, 'name_on_ballot', ' '),
        withField(record, 'contest_name', ''),
        withField(record, 'election_dt', '02/30/2026'),
        withField(record, 'election_dt', '2026-03-03'),
        record,
      ]),
      ncParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(4);
  });

  it('rejects a malformed list', () => {
    expect(() => ncSbe.parse(MALFORMED, ncParseContext)).toThrow(FilingFormatError);
    expect(() =>
      ncSbe.parse(
        new TextEncoder().encode('<html><body>Fixture error page</body></html>'),
        ncParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => ncSbe.parse(new TextEncoder().encode(''), ncParseContext)).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    const synthetic: Record<string, string> = {
      street_address: '123 Fixture St, Testville, ZZ 00000',
      city: '123 Fixture St, Testville, ZZ 00000',
      state: '123 Fixture St, Testville, ZZ 00000',
      zip_code: '123 Fixture St, Testville, ZZ 00000',
      phone: '919-555-0100',
      office_phone: '919-555-0100',
      business_phone: '919-555-0100',
      email: 'fixture@example.test',
    };
    expect(Object.keys(synthetic)).toEqual(NC_CONTACT_COLUMNS);
    let record = recordOf('DURHAM COUNTY SHERIFF', 'Clarence F. Birkhead');
    for (const [column, value] of Object.entries(synthetic)) {
      record = withField(record, column, value);
    }
    const result = ncSbe.parse(body([record]), ncParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const expected = [
      { index: 2, first: 'Donald', middle: 'M.', last: 'Brown', suffix: null },
      { index: 3, first: 'Valerie', middle: 'P.', last: 'Foushee', suffix: null },
      { index: 9, first: 'Ashleigh', middle: 'Heath', last: 'Armstrong', suffix: null },
      { index: 11, first: 'Marc', middle: null, last: 'Scruggs', suffix: null },
      { index: 12, first: 'Charles', middle: 'R.', last: 'Noblin', suffix: 'jr' },
    ];
    for (const e of expected) {
      const row = parsed.rows[e.index]?.row;
      expect({
        first: row?.first_name,
        middle: row?.middle_name,
        last: row?.last_name,
        suffix: row?.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
    expect(nameFormatOf(fixtureRecords().map((record) => field(record, 'name_on_ballot')))).toBe(
      NC_NAME_FORMAT,
    );
  });

  it('every row is filed', () => {
    expect(parsed.statusLabels).toEqual([]);
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
  });

  it('party labels normalise', () => {
    expect(parsed.partyLabels).toEqual(['DEM', 'GRE', 'LIB', 'REP']);
    expect(parsed.partyLabels.map((label) => filingParty(label))).toEqual([
      'democratic',
      'green',
      'libertarian',
      'republican',
    ]);
    // A nonpartisan contest's candidate has no party.
    expect(parsed.rows.find((filing) => filing.row.name === 'Dilcy Burton')?.row.party).toBeNull();
  });

  it('facts check the template', () => {
    const atLarge = recordOf('CITY OF RALEIGH CITY COUNCIL AT-LARGE');
    const three = ncSbe.parse(body([withField(atLarge, 'vote_for', '3')]), ncParseContext);
    const seats = three.rows[0]?.facts.find((fact) => fact.field === 'seats');
    expect(seats).toMatchObject({
      table: 'offices',
      key: 'nc-raleigh-city-council-at-large',
      field: 'seats',
      value: 3,
      origin: 's08-filings',
      evidence: {
        kind: 'dataset',
        value: 3,
        source_url: NC_LIST_PAGE,
        quote: 'CITY OF RALEIGH CITY COUNCIL AT-LARGE; vote_for=3',
        checked_at: ncParseContext.checkedAt,
      },
    });
    expect(three.rows[0]?.facts.find((fact) => fact.field === 'partisan')?.value).toBe(false);

    const oddTerm = ncSbe.parse(body([withField(atLarge, 'term', '2.5')]), ncParseContext);
    expect(oddTerm.rows[0]?.facts.map((fact) => fact.field)).toEqual(['seats', 'partisan']);
    const oddPartisan = ncSbe.parse(
      body([withField(atLarge, 'is_partisan', 'YES')]),
      ncParseContext,
    );
    expect(oddPartisan.rows[0]?.facts.map((fact) => fact.field)).toEqual(['seats', 'term_years']);

    // An unplaced row, and a row placed on a placeholder office, give no fact.
    expect(parsed.rows.find((filing) => filing.row.name === 'Rani Dasi')?.facts).toEqual([]);
    const dobson = parsed.rows.find((filing) => filing.row.name === 'Jimmy Gillespie');
    expect(dobson?.officeHint).toBe('nc-dobson-town');
    expect(dobson?.facts).toEqual([]);

    const second = withField(
      withField(atLarge, 'name_on_ballot', 'Fixture Person'),
      'vote_for',
      '3',
    );
    const disagreeing = ncSbe.parse(body([atLarge, second]), ncParseContext);
    expect(disagreeing.rows).toHaveLength(2);
    const merged = mergeFacts(disagreeing.rows.flatMap((filing) => filing.facts));
    expect(merged.facts.some((fact) => fact.field === 'seats')).toBe(false);
    expect(merged.conflicts).toBe(1);
  });

  it("the adapter's fetch is fetch.ts's", async () => {
    const requests = async (
      run: (ctx: AdapterContext, fetcher: Fetcher) => Promise<unknown>,
    ): Promise<{ method: string; req: FetchRequest; key: string | null }[]> => {
      const bucket = memoryBucket();
      const calls: { method: string; req: FetchRequest; key: string | null }[] = [];
      const page = new TextEncoder().encode(
        '<a href="https://files.example.test/Candidate_Listing_2026.csv">Fixture list</a>',
      );
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push({ method: 'fetch', req, key: null });
          await bucket.putBytes('cache/raw/fixture-page.html', page, 'text/html');
          return {
            kind: 'ok',
            finalUrl: NC_LIST_PAGE,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: 'a'.repeat(64),
            bytes: page.length,
            cacheKey: 'cache/raw/fixture-page.html',
          };
        },
        download(req, key) {
          calls.push({ method: 'download', req, key });
          return Promise.resolve({ kind: 'not_modified', finalUrl: req.url });
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const ctx: AdapterContext = {
        run: filingsRunContext({ bucket, now: '2026-12-01T10:29:00.000Z' }),
        parse: ncParseContext,
        previous: null,
      };
      expect(await run(ctx, fetcher)).toBeNull();
      return calls;
    };
    const direct = await requests((ctx, fetcher) => fetchNcList(ctx, fetcher));
    expect(direct.map((call) => call.method)).toEqual(['fetch', 'download']);
    expect(await requests((ctx, fetcher) => createNcSbe({ fetcher }).fetch(ctx))).toEqual(direct);
    // With no fetcher of its own, the adapter uses the run's.
    expect(
      await requests((ctx, fetcher) => ncSbe.fetch({ ...ctx, run: { ...ctx.run, fetcher } })),
    ).toEqual(direct);
  });

  it('declares the source', () => {
    expect(ncSbe).toMatchObject({
      id: 'nc-sbe',
      state: 'NC',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
  });
});
