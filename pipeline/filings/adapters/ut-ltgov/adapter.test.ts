import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, filingKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { UnmappedStatusError, filingParty } from '../../status-map.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext, ParseResult, PreviousSnapshot } from '../../types.ts';
import { utParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  UT_LIST_PAGE,
  UT_LIST_YEAR,
  UT_LTGOV_COLUMNS,
  UT_LTGOV_NAME_FORMAT,
  UT_LTGOV_RETENTION_COLUMNS,
  createUtLtgov,
  fetchUtList,
  spreadsheetLink,
  utElection,
  utLtgov,
} from './adapter.ts';
import { UT_LTGOV_STAGE, UT_LTGOV_STATUS } from './status-map.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ut-ltgov-2026-11-29.xlsx'));
const MALFORMED = readFileSync(join(FIXTURES, 'ut-ltgov-malformed.xlsx'));

const parsed: ParseResult = utLtgov.parse(LIST, utParseContext);

type Cell = string | null;

/** A workbook of one sheet: a section title, the candidate header, then the given rows. */
async function body(rows: readonly (readonly Cell[])[]): Promise<Uint8Array> {
  return writeXlsx([
    { name: 'Sheet1', rows: [['Federal Offices'], [...UT_LTGOV_COLUMNS], ...rows] },
  ]);
}

function find(name: string) {
  const found = parsed.rows.find((filing) => filing.row.name === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

describe('the Utah adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(19);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.row.source_url).toBe(UT_LIST_PAGE);
      expect(filing.row.jurisdiction_text).toBe('Utah');
      expect(filing.row.filed_on).toBeNull();
      expect(filing.facts).toEqual([]);
    }
    expect(find('JESSE WEST')).toMatchObject({
      row: {
        office_text: 'U.S. House District 1',
        district_text: 'District 1',
        party: 'libertarian',
        status: 'on_ballot',
        election_date: '2026-11-03',
      },
      electionKind: 'general',
      officeHint: 'ut-utah-u-s-representative-congressional-district-1',
    });
    // A retention question gives the judge's name and the office.
    expect(find('JILL M. POHLMAN')).toMatchObject({
      row: {
        office_text: 'Justice of the Supreme Court of Utah',
        district_text: null,
        party: null,
        status: 'on_ballot',
        election_date: '2026-11-03',
      },
      electionKind: 'general',
      officeHint: 'ut-justice-of-the-utah-supreme-court',
    });
    expect(find('AARON WILLIAM FLATER').row.district_text).toBe('Third Juvenile Court District');
  });

  it('places each row in the election its status names', () => {
    const at = (name: string) => {
      const filing = find(name);
      return [filing.row.status, filing.row.election_date, filing.electionKind];
    };
    expect(at('RILEY OWEN')).toEqual(['on_ballot', '2026-11-03', 'general']);
    expect(at('NATE BLOUIN')).toEqual(['on_ballot', '2026-06-23', 'primary']);
    expect(at('JANUARY WALKER')).toEqual(['filed', '2026-06-23', 'primary']);
    expect(at('BABAK "BOBBY" DARVISH')).toEqual(['filed', '2026-11-03', 'general']);
    // A withdrawal or death of a party's candidate is in the party's primary; with no party, the general.
    expect(at('SHAWN FERRIOLA')).toEqual(['withdrawn', '2026-06-23', 'primary']);
    expect(at('JOHN JACKSON')).toEqual(['withdrawn', '2026-06-23', 'primary']);
    expect(at('FRED HAYES')).toEqual(['disqualified', '2026-11-03', 'general']);
    expect(at('MATTHEW L. BELL')).toEqual(['withdrawn', '2026-11-03', 'general']);
  });

  it('refuses a changed header', () => {
    expect(() => utLtgov.parse(MALFORMED, utParseContext)).toThrow(FilingFormatError);
  });

  it('refuses a body without a header or with a row before it', async () => {
    const noHeader = await writeXlsx([{ name: 'Sheet1', rows: [['Federal Offices']] }]);
    expect(() => utLtgov.parse(noHeader, utParseContext)).toThrow(FilingFormatError);
    const before = await writeXlsx([
      { name: 'Sheet1', rows: [['FIXTURE PERSON', 'U.S. House District 1', null, 'Withdrew']] },
    ]);
    expect(() => utLtgov.parse(before, utParseContext)).toThrow(FilingFormatError);
    const retention = await writeXlsx([
      { name: 'Sheet1', rows: [['Judicial Retention', 'Outcome']] },
    ]);
    expect(() => utLtgov.parse(retention, utParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    for (const text of ['<html><body>Fixture error page</body></html>', '']) {
      expect(() => utLtgov.parse(new TextEncoder().encode(text), utParseContext)).toThrow(
        FilingFormatError,
      );
    }
  });

  it('no personal data in any row', async () => {
    expectNoPersonalData(parsed.rows);
    // The list has no contact column: contact values in cells beyond its columns are never read.
    const result = utLtgov.parse(
      await body([
        [
          'FIXTURE PERSON',
          'U.S. House District 1',
          'Republican',
          'Election Candidate',
          '123 Fixture St, Testville, ZZ 00000',
          '919-555-0100',
          'fixture@example.test',
        ],
      ]),
      utParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test', '555-0100']) {
      expect(text).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const expected = [
      {
        name: 'ELIAS HENRY MONTGOMERY',
        first: 'ELIAS',
        middle: 'HENRY',
        last: 'MONTGOMERY',
        suffix: null,
      },
      { name: 'CARLTON E. BOWEN', first: 'CARLTON', middle: 'E.', last: 'BOWEN', suffix: null },
      { name: 'ALBERT MOSLEY II', first: 'ALBERT', middle: null, last: 'MOSLEY', suffix: 'ii' },
      {
        name: 'BABAK "BOBBY" DARVISH',
        first: 'BABAK',
        middle: null,
        last: 'DARVISH',
        suffix: null,
      },
      { name: 'JESSE WEST', first: 'JESSE', middle: null, last: 'WEST', suffix: null },
    ];
    for (const e of expected) {
      const row = find(e.name).row;
      expect({
        first: row.first_name,
        middle: row.middle_name,
        last: row.last_name,
        suffix: row.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
    const names = readFirstSheetSync(LIST)
      .filter((cells) => cells.length === 4 && cells[0] !== 'Candidate')
      .map((cells) => cells[0] ?? '');
    expect(nameFormatOf(names)).toBe(UT_LTGOV_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual([
      'Deceased',
      'Disqualified',
      'Election Candidate',
      'Out in Convention',
      'Out in Primary',
      'Withdrew',
      'Write-In',
    ]);
    for (const label of parsed.statusLabels) {
      expect(UT_LTGOV_STATUS.has(label.toLowerCase())).toBe(true);
      expect(UT_LTGOV_STAGE.has(label.toLowerCase())).toBe(true);
    }
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(
      new Set(['on_ballot', 'filed', 'withdrawn', 'disqualified']),
    );
    expect([...UT_LTGOV_STATUS.values()]).not.toContain('won');
    expect([...UT_LTGOV_STATUS.values()]).not.toContain('lost');
  });

  it('an unknown status label fails', async () => {
    const unknown = await body([
      ['FIXTURE PERSON', 'U.S. House District 1', 'Republican', 'Fixture Status'],
    ]);
    expect(() => utLtgov.parse(unknown, utParseContext)).toThrow(UnmappedStatusError);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Constitution',
      'Democratic',
      'Forward',
      'Independent American',
      'Libertarian',
      'Republican',
      'Unaffiliated',
    ]);
    expect(parsed.partyLabels.map((label) => filingParty(label))).toEqual([
      'constitution',
      'democratic',
      'forward',
      'independent_american',
      'libertarian',
      'republican',
      'independent',
    ]);
    // Constitution, Forward and Independent American fall through to snake case; the keys are
    // those of the state's party primaries in the context.
    const primaries = new Set(
      utParseContext.elections.filter((e) => e.kind === 'primary').map((e) => e.party),
    );
    for (const key of ['constitution', 'forward', 'independent_american']) {
      expect(primaries.has(key)).toBe(true);
    }
    // A write-in or a judge has no party.
    expect(find('BABAK "BOBBY" DARVISH').row.party).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    const typo = find('SUSAN HEATHER EISENMAN');
    expect(typo.row.office_text).toBe(
      'Judge of the Juvenile Court of the Third Juvenile Courtl District',
    );
    expect(typo.officeHint).toBeNull();
    // Unplaced, the row still takes the state's general election date of the list's year.
    expect(typo.row.election_date).toBe('2026-11-03');
    expect(parsed.rows.filter((filing) => filing.officeHint === null)).toHaveLength(1);
  });

  it('filing key of one row', () => {
    const filing = find('JENNIE EARL');
    expect(
      filingKey({
        state: 'UT',
        source: 'ut-ltgov',
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      }),
    ).toBe('UT|ut-ltgov|2026-11-03|state school board district 1 (multi-county)|JENNIE EARL');
  });

  it('counts a row with an empty cell or an unreadable question as an error, and a repeated row once', async () => {
    const result = utLtgov.parse(
      await writeXlsx([
        {
          name: 'Sheet1',
          rows: [
            [...UT_LTGOV_COLUMNS],
            ['FIXTURE PERSON', 'U.S. House District 1', 'Republican', 'Election Candidate'],
            ['FIXTURE PERSON', 'U.S. House District 1', 'Republican', 'Election Candidate'],
            ['FIXTURE PERSON', 'U.S. House District 1', 'Democratic', 'Election Candidate'],
            ['FIXTURE OTHER', null, 'Republican', 'Withdrew'],
            [...UT_LTGOV_RETENTION_COLUMNS],
            ['Retain Fixture Judge?', 'Election Candidate'],
          ],
        },
      ]),
      utParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(3);
  });

  it('a row with no election in the list year is an error', async () => {
    const empty: ParseContext = { ...utParseContext, elections: [] };
    const result = utLtgov.parse(
      await body([['FIXTURE PERSON', 'U.S. House District 1', 'Republican', 'Election Candidate']]),
      empty,
    );
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(1);
  });

  it('elections: the placed office first, else the state date of the kind', () => {
    expect(UT_LIST_YEAR).toBe(Number(/\/(\d{4})-candidate-filings\//u.exec(UT_LIST_PAGE)?.[1]));
    const house = 'ut-utah-state-house-district-36';
    expect(
      utElection({ stage: 'primary', party: 'republican', officeSlug: house }, utParseContext),
    ).toEqual({ date: '2026-06-23', kind: 'primary' });
    expect(utElection({ stage: 'general', party: null, officeSlug: null }, utParseContext)).toEqual(
      { date: '2026-11-03', kind: 'general' },
    );
    // An unaffiliated candidate's withdrawal: no `independent` primary, so the general.
    expect(
      utElection({ stage: 'by_party', party: 'independent', officeSlug: house }, utParseContext),
    ).toEqual({ date: '2026-11-03', kind: 'general' });
    expect(
      utElection({ stage: 'by_party', party: 'forward', officeSlug: null }, utParseContext),
    ).toEqual({ date: '2026-06-23', kind: 'primary' });
    // The 2028 Senate elections are not of the list's year.
    expect(
      utElection(
        { stage: 'general', party: null, officeSlug: 'ut-utah-u-s-senator-class-3' },
        {
          ...utParseContext,
          elections: utParseContext.elections.filter(
            (e) => e.officeSlug === 'ut-utah-u-s-senator-class-3',
          ),
        },
      ),
    ).toBeNull();
  });

  it('declares the source', () => {
    expect(utLtgov).toMatchObject({
      id: 'ut-ltgov',
      state: 'UT',
      class: 'fragmented',
      conditional: true,
      coversLocalOffices: false,
    });
  });
});

describe('the workbook reader', () => {
  it('reads shared strings, numbers and empty cells of the first sheet', async () => {
    const bytes = await writeXlsx([
      { name: 'First', rows: [['a', null, 3], [null], ['b']] },
      { name: 'Second', rows: [['not read']] },
    ]);
    expect(readFirstSheetSync(bytes)).toEqual([['a', null, '3'], ['b']]);
  });
});

const SHEET_2026 = 'https://vote.utah.gov/wp-content/uploads/2026/10/Candidate-Filing-2026.xlsx';
const SHEET_EARLIER = 'https://vote.utah.gov/wp-content/uploads/2026/03/Candidate-Filing-2026.xlsx';
const PAGE_CACHE_KEY = 'cache/raw/fixture-page.html';

function page(hrefs: readonly string[]): string {
  return `<html><body>${hrefs.map((href) => `<a href="${href}">Fixture link</a>`).join('')}</body></html>`;
}

type Call = { method: 'fetch' | 'download'; req: FetchRequest; key: string | null };

function fakeFetcher(input: { html: string; pageResult?: FetchResult; download?: FetchResult }) {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const fetcher: Fetcher = {
    async fetch(req) {
      calls.push({ method: 'fetch', req, key: null });
      if (input.pageResult !== undefined) {
        return input.pageResult;
      }
      const bytes = new TextEncoder().encode(input.html);
      await bucket.putBytes(PAGE_CACHE_KEY, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: UT_LIST_PAGE,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'a'.repeat(64),
        bytes: bytes.length,
        cacheKey: PAGE_CACHE_KEY,
      };
    },
    async download(req, key) {
      calls.push({ method: 'download', req, key });
      const result = input.download ?? {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/octet-stream',
        etag: '"fixture-etag-2"',
        lastModified: 'Mon, 30 Nov 2026 12:00:00 GMT',
        sha256: 'b'.repeat(64),
        bytes: 4,
        cacheKey: 'unused',
      };
      if (result.kind === 'ok') {
        await bucket.putBytes(key, new TextEncoder().encode('PK..'), 'application/octet-stream');
      }
      return result;
    },
    stream() {
      return Promise.reject(new Error('stream is not used'));
    },
  };
  return { fetcher, calls, bucket };
}

function adapterContext(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-01T10:29:00.000Z' }),
    parse: utParseContext,
    previous,
  };
}

const PREVIOUS: PreviousSnapshot = {
  url: SHEET_2026,
  rawKey: 'raw/filings/UT/2026-11-29/ut-ltgov/174429Z.xlsx',
  sha256: 'c'.repeat(64),
  etag: '"fixture-etag-1"',
  lastModified: 'Tue, 06 Oct 2026 05:42:40 GMT',
  fetchedAt: '2026-11-29T17:44:29.811Z',
};

describe('the Utah fetch', () => {
  it('sends the previous validators for the same file and returns null when not modified', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      html: page([
        SHEET_EARLIER,
        SHEET_2026,
        '/wp-content/uploads/2026/01/2026-Candidate-Manual.pdf',
      ]),
      download: { kind: 'not_modified', finalUrl: SHEET_2026 },
    });
    expect(await fetchUtList(adapterContext(bucket, PREVIOUS), fetcher)).toBeNull();
    const download = calls.find((call) => call.method === 'download');
    expect(download?.req).toMatchObject({
      url: SHEET_2026,
      class: 'adapter',
      state: 'UT',
      purpose: 'snapshot:ut-ltgov',
      conditional: { etag: PREVIOUS.etag, lastModified: PREVIOUS.lastModified },
    });
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('fetches a new upload whole into an xlsx key with its sidecar', async () => {
    const newer = 'https://vote.utah.gov/wp-content/uploads/2026/11/Candidate-Filing-2026.xlsx';
    const { fetcher, calls, bucket } = fakeFetcher({ html: page([SHEET_2026, newer]) });
    const result = await fetchUtList(adapterContext(bucket, PREVIOUS), fetcher);
    const download = calls.find((call) => call.method === 'download');
    expect(download?.req.url).toBe(newer);
    expect(download?.req.conditional).toBeUndefined();
    expect(download?.key).toBe('raw/filings/UT/2026-12-01/ut-ltgov/102900Z.xlsx');
    expect(result).toMatchObject({
      bodyKey: 'raw/filings/UT/2026-12-01/ut-ltgov/102900Z.xlsx',
      url: newer,
      etag: '"fixture-etag-2"',
    });
    expect(bucket.keys()).toContain('raw/filings/UT/2026-12-01/ut-ltgov/102900Z.json');
    // The page is fetched with no purpose; only the spreadsheet is a snapshot.
    expect(calls.filter((call) => call.method === 'fetch').map((call) => call.req.purpose)).toEqual(
      [undefined],
    );
  });

  it('takes only an https spreadsheet link, resolved against the page', () => {
    expect(spreadsheetLink(page([SHEET_2026.replace('https:', 'http:')]), UT_LIST_PAGE)).toBeNull();
    expect(
      spreadsheetLink(
        page(['/wp-content/uploads/2026/10/Candidate-Filing-2026.xlsx']),
        UT_LIST_PAGE,
      ),
    ).toBe(SHEET_2026);
    expect(
      spreadsheetLink(page(['/wp-content/uploads/2026/10/Other.xlsx']), UT_LIST_PAGE),
    ).toBeNull();
  });

  it("fetch maps the fetch layer's refusals", async () => {
    const challenged = fakeFetcher({ html: '', pageResult: { kind: 'challenge', status: 403 } });
    await expect(
      fetchUtList(adapterContext(challenged.bucket, null), challenged.fetcher),
    ).rejects.toMatchObject({ reason: 'challenge' });
    const robots = fakeFetcher({
      html: '',
      pageResult: { kind: 'disallowed', reason: 'blocked_host' },
    });
    await expect(
      fetchUtList(adapterContext(robots.bucket, null), robots.fetcher),
    ).rejects.toMatchObject({
      reason: 'disallowed',
    });
    const noLink = fakeFetcher({ html: page([]) });
    await expect(
      fetchUtList(adapterContext(noLink.bucket, null), noLink.fetcher),
    ).rejects.toMatchObject({
      reason: 'fetch_failed',
    });
    const failed = fakeFetcher({
      html: page([SHEET_2026]),
      download: { kind: 'error', status: 500, reason: 'http_status' },
    });
    const error: unknown = await fetchUtList(adapterContext(failed.bucket, null), failed.fetcher)
      .then(() => null)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
  });

  it("the adapter's fetch is fetchUtList's, with the run's fetcher by default", async () => {
    const run = async (go: (ctx: AdapterContext, fetcher: Fetcher) => Promise<unknown>) => {
      const fake = fakeFetcher({
        html: page([SHEET_2026]),
        download: { kind: 'not_modified', finalUrl: SHEET_2026 },
      });
      expect(await go(adapterContext(fake.bucket, PREVIOUS), fake.fetcher)).toBeNull();
      return fake.calls.map((call) => [call.method, call.req.url]);
    };
    const direct = await run((ctx, fetcher) => fetchUtList(ctx, fetcher));
    expect(direct).toEqual([
      ['fetch', UT_LIST_PAGE],
      ['download', SHEET_2026],
    ]);
    expect(await run((ctx, fetcher) => createUtLtgov({ fetcher }).fetch(ctx))).toEqual(direct);
    expect(
      await run((ctx, fetcher) => utLtgov.fetch({ ...ctx, run: { ...ctx.run, fetcher } })),
    ).toEqual(direct);
  });
});
