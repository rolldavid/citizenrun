import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext, PreviousSnapshot } from '../../types.ts';
import { okSbeParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  OK_SBE_NAME_FORMAT,
  createOkSbe,
  electionDateOf,
  filingClosesOn,
  okSbe,
} from './adapter.ts';
import { fullCheck } from './check-full.ts';
import {
  OK_SBE_ARCHIVES_PAGE,
  OK_SBE_PAGE,
  archiveIndexUrl,
  archiveYearPages,
  combineOkSbeParts,
  combineOkSbeRawParts,
  newestBook,
  okSbeTextLayer,
} from './layout.ts';
import {
  OK_SBE_PARTY_ALIASES,
  OK_SBE_PARTY_LABELS,
  OK_SBE_PRESENCE,
  okSbeParty,
} from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ok-sbe-2026-11-29.txt'));
const MALFORMED = readFileSync(join(FIXTURES, 'ok-sbe-malformed.txt'));
const URL =
  'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf';

/** The saved cover's rows: the title and the filing period, split across rows as the book prints them. */
const COVER = [
  '373 CANDIDATES',
  '366 FOR ELECTIVE',
  '409 OFFICE',
  '406 2026',
  '346 Filed in the office of the State Election',
  '396 Board April 1-3, 2026',
];

const CITY = '252 123 Fixture St, Testville, ZZ 00000';

function parseText(text: string, parse: ParseContext = okSbeParseContext) {
  return okSbe.parse(new Uint8Array(Buffer.from(text, 'utf8')), parse);
}

/** A one-part body of the saved layout: part header, the cover page, then one listing page of the given rows. */
function onePart(rows: readonly string[], cover: readonly string[] = COVER): string {
  return [
    `#PART\t${URL}\t2026 Candidate List Book`,
    '#PAGE\t1',
    ...cover,
    '#PAGE\t2',
    ...rows,
    '',
  ].join('\n');
}

/** A candidate line of the saved layout: filing number, name cells, and the fixture city cell. */
function candidate(number: string, ...name: string[]): string {
  let x = 114;
  const cells = name.map((word) => {
    const cell = `${String(x)} ${word}`;
    x += 36;
    return cell;
  });
  return [`72 ${number}`, ...cells, CITY].join('\t');
}

/** A PDF whose pages hold the given text items, each at its x and y. */
async function pdfOf(
  pages: readonly (readonly { x: number; y: number; text: string }[])[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const items of pages) {
    const page = doc.addPage([612, 792]);
    for (const item of items) {
      page.drawText(item.text, { x: item.x, y: item.y, size: 9, font });
    }
  }
  return doc.save();
}

describe('ok-sbe adapter', () => {
  it('parses the saved list', () => {
    const result = okSbe.parse(LIST, okSbeParseContext);
    // 20 candidate lines in the fixture, two of them wrapped onto a second line; every other row
    // is the cover, an office title, a district or county heading or a party label.
    expect(result.rows).toHaveLength(20);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.facts).toEqual([]);
      expect(filing.row.source_url).toBe(URL);
      expect(filing.row.filed_on).toBeNull();
    }
    expect(result.statusLabels).toEqual([]);
    expect(
      result.rows.map((filing) => [
        filing.row.office_text,
        filing.row.district_text,
        filing.row.jurisdiction_text,
      ]),
    ).toEqual([
      ['UNITED STATES SENATOR', null, 'Oklahoma'],
      ['UNITED STATES SENATOR', null, 'Oklahoma'],
      ['UNITED STATES SENATOR', null, 'Oklahoma'],
      ['UNITED STATES SENATOR', null, 'Oklahoma'],
      ['UNITED STATES REPRESENTATIVE DISTRICT 01', 'District 1', 'Oklahoma'],
      ['GOVERNOR', null, 'Oklahoma'],
      ['LIEUTENANT GOVERNOR', null, 'Oklahoma'],
      ['STATE AUDITOR AND INSPECTOR', null, 'Oklahoma'],
      ['ATTORNEY GENERAL', null, 'Oklahoma'],
      ['STATE TREASURER', null, 'Oklahoma'],
      ['SUPERINTENDENT OF PUBLIC INSTRUCTION', null, 'Oklahoma'],
      ['COMMISSIONER OF LABOR', null, 'Oklahoma'],
      ['INSURANCE COMMISSIONER', null, 'Oklahoma'],
      ['CORPORATION COMMISSIONER', null, 'Oklahoma'],
      ['DISTRICT JUDGE DISTRICT 7, OFFICE 1', 'District 7', 'Oklahoma'],
      ['DISTRICT JUDGE DISTRICT 7, OFFICE 5', 'District 7', 'Oklahoma'],
      ['ASSOCIATE DISTRICT JUDGE CIMARRON COUNTY', null, 'CIMARRON COUNTY'],
      ['DISTRICT ATTORNEY DISTRICT 1', 'District 1', 'Oklahoma'],
      ['STATE SENATOR DISTRICT 17 (unexpired)', 'District 17', 'Oklahoma'],
      ['STATE REPRESENTATIVE DISTRICT 24', 'District 24', 'Oklahoma'],
    ]);
  });

  it('a party candidate stands at the primary, an independent at the general', () => {
    const rows = okSbe.parse(LIST, okSbeParseContext).rows;
    const byName = new Map(rows.map((filing) => [filing.row.name, filing]));
    expect(byName.get('KEVIN HERN')).toMatchObject({
      electionKind: 'primary',
      row: { election_date: '2026-06-16', party: 'republican' },
    });
    expect(byName.get('CURTIS STINNETT')).toMatchObject({
      electionKind: 'general',
      row: { election_date: '2026-11-03', party: 'independent' },
    });
    // The judicial offices are nonpartisan: no label, the June primary.
    expect(byName.get('NATALIE MAI')).toMatchObject({
      electionKind: 'primary',
      row: { election_date: '2026-06-16', party: null },
    });
  });

  it('a wrapped name continues on the next line', () => {
    const names = okSbe.parse(LIST, okSbeParseContext).rows.map((filing) => filing.row.name);
    expect(names).toContain('RONALD EDWARD DURBIN, II');
    expect(names).toContain('CASEY FIXICO SUTTERFIELD');
  });

  it('refuses a body without parts', () => {
    expect(() => okSbe.parse(MALFORMED, okSbeParseContext)).toThrow(FilingFormatError);
    expect(() => parseText(onePart([]).replace(/^#PART[^\n]*\n/u, ''))).toThrow(FilingFormatError);
  });

  it('refuses a changed cover', () => {
    const changed = onePart(
      ['255 GOVERNOR', '72 Republican', candidate('00001', 'JANE', 'FIXTURE')],
      [
        '373 CANDIDATES',
        '346 Received in the office of the State Election',
        '396 Board April 1-3, 2026',
      ],
    );
    expect(() => parseText(changed)).toThrow(FilingFormatError);
    expect(() =>
      parseText(
        onePart([], ['346 Filed in the office of the State Election', '396 Board April 3-1, 2026']),
      ),
    ).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() => parseText('<html><body>Service Unavailable</body></html>')).toThrow(
      FilingFormatError,
    );
    expect(() => parseText(`#PART\t${URL}\tlabel\n<p>not a row</p>\n`)).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(okSbe.parse(LIST, okSbeParseContext).rows);
    const result = parseText(
      onePart([
        '255 GOVERNOR',
        '72 Republican',
        [
          '72 00001',
          '114 JANE',
          '150 FIXTURE',
          '252 123 Fixture St, Testville, ZZ 00000',
          '400 919-555-0100',
          '480 fixture@example.test',
        ].join('\t'),
      ]),
    );
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['JANE FIXTURE']);
    expect(result.errors).toBe(0);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of [
      '123 Fixture St',
      'Testville',
      '919-555-0100',
      'fixture@example.test',
      '00001',
    ]) {
      expect(text.includes(value)).toBe(false);
    }
  });

  it('name parts of five rows', () => {
    expect(OK_SBE_NAME_FORMAT).toBe('first_last');
    const rows = new Map(
      okSbe.parse(LIST, okSbeParseContext).rows.map((filing) => [filing.row.name, filing.row]),
    );
    const parts = (name: string) => {
      const row = rows.get(name);
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('JAKE A. MERRICK')).toEqual(['JAKE', 'A.', 'MERRICK', null]);
    expect(parts('R.O. JOE CASSITY JR.')).toEqual(['R.O.', 'JOE', 'CASSITY', 'jr']);
    expect(parts('RONALD EDWARD DURBIN, II')).toEqual(['RONALD', 'EDWARD', 'DURBIN', 'ii']);
    expect(parts('GEORGE BUDDY LEACH III')).toEqual(['GEORGE', 'BUDDY', 'LEACH', 'iii']);
    expect(parts('KEVIN HERN')).toEqual(['KEVIN', null, 'HERN', null]);
  });

  it('every status label is mapped', () => {
    expect(OK_SBE_PRESENCE).toBe('filed');
    const result = okSbe.parse(LIST, okSbeParseContext);
    // The book has no status column: every row is presence on the list of candidates who filed.
    expect(result.statusLabels).toEqual([]);
    expect(new Set(result.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
  });

  it('an unknown status label fails', () => {
    // The book has no status column, so any label the parse reported would be new; none is.
    const known = new Set<string>();
    const result = okSbe.parse(LIST, okSbeParseContext);
    expect(result.statusLabels.filter((label) => !known.has(label))).toEqual([]);
    // A line the reader does not know on a listing page is counted, never read as a status.
    const unknown = parseText(
      onePart([
        '255 GOVERNOR',
        '72 Republican',
        candidate('00001', 'JANE', 'FIXTURE'),
        '300 WITHDRAWN',
      ]),
    );
    expect(unknown.statusLabels).toEqual([]);
    expect(unknown.errors).toBe(1);
    expect(unknown.rows.map((filing) => filing.row.status)).toEqual(['filed']);
  });

  it('every party label is listed', () => {
    const result = okSbe.parse(LIST, okSbeParseContext);
    expect(result.partyLabels).toEqual(['Democrat', 'Independent', 'Libertarian', 'Republican']);
    expect([...OK_SBE_PARTY_LABELS]).toEqual(result.partyLabels);
    expect(result.partyLabels.map((label) => okSbeParty(label))).toEqual([
      'democratic',
      'independent',
      'libertarian',
      'republican',
    ]);
    expect([...OK_SBE_PARTY_ALIASES.keys()]).toEqual([]);
    const judges = result.rows.filter((filing) => filing.row.office_text.includes('JUDGE'));
    expect(judges.length).toBeGreaterThan(0);
    expect(judges.every((filing) => filing.row.party === null)).toBe(true);
  });

  it('a row outside the rules keeps a null hint', () => {
    const rows = okSbe.parse(LIST, okSbeParseContext).rows;
    // District 7, Office 1 is elected from an electoral division the template does not yet hold.
    const unplaced = rows.filter((filing) => filing.officeHint === null);
    expect(unplaced.map((filing) => filing.row.office_text)).toEqual([
      'DISTRICT JUDGE DISTRICT 7, OFFICE 1',
    ]);
    expect(rows.filter((filing) => filing.officeHint !== null)).toHaveLength(19);
  });

  it('filing key of one row', () => {
    const row = okSbe
      .parse(LIST, okSbeParseContext)
      .rows.find((filing) => filing.row.name === 'MELISSA CAPPS');
    expect(row?.officeHint).toBe('ok-state-auditor-and-inspector-of-oklahoma');
    expect(
      filingKey({
        state: 'OK',
        source: 'ok-sbe',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('OK|ok-sbe|2026-06-16|state auditor and inspector|MELISSA CAPPS');
  });

  it('a candidate line before any office title, or with no election, is an error', () => {
    expect(
      parseText(onePart(['72 Republican', candidate('00001', 'JANE', 'FIXTURE')])).errors,
    ).toBe(1);
    const noTracks: ParseContext = { ...okSbeParseContext, tracks: [] };
    expect(
      parseText(
        onePart(['255 GOVERNOR', '72 Republican', candidate('00001', 'JANE', 'FIXTURE')]),
        noTracks,
      ),
    ).toMatchObject({ rows: [], errors: 1 });
    // A name line with no candidate line before it.
    expect(
      parseText(
        onePart([
          '255 GOVERNOR',
          '72 Republican',
          '114 FIXTURE',
          candidate('00001', 'JANE', 'FIXTURE'),
        ]),
      ).errors,
    ).toBe(1);
    // A page with no candidate line is the cover's: nothing on it is read as a listing.
    expect(parseText(onePart(['255 GOVERNOR', '114 FIXTURE']))).toMatchObject({
      rows: [],
      errors: 0,
    });
    // A candidate line with nothing in the name column.
    expect(parseText(onePart(['255 GOVERNOR', ['72 00001', CITY].join('\t')])).errors).toBe(1);
  });

  it('a duplicate row counts as an error', () => {
    const result = parseText(
      onePart([
        '255 GOVERNOR',
        '72 Republican',
        candidate('00001', 'JANE', 'FIXTURE'),
        candidate('00002', 'JANE', 'FIXTURE'),
      ]),
    );
    expect(result).toMatchObject({ errors: 1 });
    expect(result.rows).toHaveLength(1);
  });

  it('a page title resets the heading and the party label', () => {
    const result = parseText(
      onePart([
        '255 STATE SENATOR',
        '72 DISTRICT 17 (unexpired)\t195 -\t207 *Cleveland,',
        '72 Republican',
        candidate('00001', 'JANE', 'FIXTURE'),
        '#PAGE\t3',
        '271 GOVERNOR',
        candidate('00002', 'JOHN', 'FIXTURE'),
      ]),
    );
    expect(result.errors).toBe(0);
    expect(
      result.rows.map((filing) => [filing.row.office_text, filing.row.party, filing.officeHint]),
    ).toEqual([
      [
        'STATE SENATOR DISTRICT 17 (unexpired)',
        'republican',
        'ok-oklahoma-state-senate-district-17',
      ],
      ['GOVERNOR', null, 'ok-governor-of-oklahoma'],
    ]);
  });

  it('reads the filing period and the election from the context', () => {
    const page = (rows: readonly string[]) => ({
      rows: rows.map((text) => [{ x: 100, text }]),
    });
    expect(
      filingClosesOn(page(['Filed in the office of the State Election', 'Board April 1-3, 2026'])),
    ).toBe('2026-04-03');
    expect(
      filingClosesOn(page(['Filed in the office of the State Election Board June 8 - 10, 2027'])),
    ).toBe('2027-06-10');
    expect(filingClosesOn(page(['Board April 1-3, 2026']))).toBeNull();
    expect(
      filingClosesOn(page(['Filed in the office of the State Election Board April 30-31, 2026'])),
    ).toBeNull();
    expect(filingClosesOn(undefined)).toBeNull();
    expect(electionDateOf('primary', '2026-04-03', okSbeParseContext)).toBe('2026-06-16');
    expect(electionDateOf('general', '2026-04-03', okSbeParseContext)).toBe('2026-11-03');
    expect(electionDateOf('primary', '2026-04-10', okSbeParseContext)).toBeNull();
    expect(electionDateOf('primary_runoff', '2026-04-03', okSbeParseContext)).toBeNull();
  });

  it('check-full counts a parse without values', () => {
    const result = okSbe.parse(LIST, okSbeParseContext);
    expect(fullCheck(result, okSbeParseContext)).toEqual({
      rows: 20,
      errors: 0,
      placed: 19,
      unplaced: 1,
      unresolvedElections: 0,
      statusLabels: 0,
      partyLabels: 4,
      invalidRows: 0,
      personalRows: 0,
    });
  });

  it('combining parts is stable', () => {
    const one = combineOkSbeParts([
      { url: `${URL}?b`, label: 'B', text: '#PAGE\t1\n72 Second' },
      { url: URL, label: 'A', text: '#PAGE\t1\n72 First\n\n' },
    ]);
    expect(
      combineOkSbeParts([
        { url: URL, label: 'A', text: '#PAGE\t1\n72 First\n\n' },
        { url: `${URL}?b`, label: 'B', text: '#PAGE\t1\n72 Second' },
      ]),
    ).toBe(one);
    expect(one).toBe(
      [
        `#PART\t${URL}\tA`,
        '#PAGE\t1',
        '72 First',
        `#PART\t${URL}?b\tB`,
        '#PAGE\t1',
        '72 Second',
        '',
      ].join('\n'),
    );
    const raw = (body: string) => ({
      url: URL,
      label: 'A',
      fetchedAt: '2026-11-29T17:44:29.811Z',
      body: new Uint8Array(Buffer.from(body, 'utf8')),
    });
    expect(Buffer.from(combineOkSbeRawParts([raw('#PAGE\t1\n72 First')])).toString('utf8')).toBe(
      `#PART\t${URL}\tA\n#PAGE\t1\n72 First\n`,
    );
    expect(() => combineOkSbeRawParts([raw('%PDF-1.6')])).toThrow(FilingFormatError);
    expect(() => combineOkSbeRawParts([])).toThrow(FilingFormatError);
  });

  it('finds the newest book the page links', () => {
    const html = `<html><body>
      <a href="/content/dam/ok/en/elections/2024-candidate-list-book.pdf">2024 Candidate List Book</a>
      <a href="/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf">2026 Candidate List Book</a>
      <a href="https://example.test/2030-candidate-list-book.pdf">elsewhere</a>
      <a href="/content/dam/ok/en/elections/2028-candidate-list-book.pdf?download">with a query</a>
      <a href="/content/dam/ok/en/elections/2026-candidate-filing-information.pdf">information</a>
    </body></html>`;
    expect(newestBook(html, OK_SBE_PAGE)).toEqual({ url: URL, label: '2026 Candidate List Book' });
    expect(newestBook('<html><body><p>no book</p></body></html>', OK_SBE_PAGE)).toBeNull();
  });

  it('reads the text items of a PDF with their positions', async () => {
    const pdf = await pdfOf([
      [{ x: 373, y: 700, text: 'CANDIDATES' }],
      [
        { x: 255, y: 709, text: 'GOVERNOR' },
        { x: 72, y: 651, text: 'Republican' },
        { x: 72, y: 641, text: '00001' },
        { x: 114, y: 641, text: 'JANE' },
        { x: 150, y: 641, text: 'FIXTURE' },
        { x: 252, y: 641, text: 'Testville,' },
      ],
    ]);
    expect(await okSbeTextLayer(pdf)).toBe(
      [
        '#PAGE\t1',
        '373 CANDIDATES',
        '#PAGE\t2',
        '255 GOVERNOR',
        '72 Republican',
        '72 00001\t114 JANE\t150 FIXTURE\t252 Testville,',
      ].join('\n'),
    );
  });

  it('a PDF without text fails', async () => {
    await expect(okSbeTextLayer(await pdfOf([[]]))).rejects.toThrow(FilingFormatError);
    await expect(
      okSbeTextLayer(new Uint8Array(Buffer.from('<html>not a pdf</html>'))),
    ).rejects.toThrow(FilingFormatError);
  });

  it('declares the source', () => {
    expect(okSbe).toMatchObject({
      id: 'ok-sbe',
      state: 'OK',
      class: 'fragmented',
      conditional: true,
      coversLocalOffices: false,
    });
  });

  describe('fetch', () => {
    const NOW = '2026-11-29T17:44:29.000Z';
    const PAGE_HTML = `<html><body><a href="/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf">2026 Candidate List Book</a></body></html>`;

    async function setup(opts: {
      page?: Exclude<FetchResult, { kind: 'ok' }>;
      pageHtml?: string;
      result?: Exclude<FetchResult, { kind: 'ok' }>;
      previous?: PreviousSnapshot;
    }) {
      const bucket = memoryBucket();
      const pdf = await pdfOf([
        [
          { x: 346, y: 700, text: 'Filed in the office of the State Election' },
          { x: 396, y: 690, text: 'Board April 1-3, 2026' },
        ],
        [
          { x: 271, y: 709, text: 'GOVERNOR' },
          { x: 72, y: 651, text: 'Republican' },
          { x: 72, y: 641, text: '00001' },
          { x: 114, y: 641, text: 'JANE' },
          { x: 150, y: 641, text: 'FIXTURE' },
          { x: 252, y: 641, text: 'Testville,' },
          { x: 300, y: 641, text: 'ZZ' },
        ],
      ]);
      const calls: { url: string; key: string; conditional: unknown }[] = [];
      const pageCalls: string[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          pageCalls.push(req.url);
          if (opts.page !== undefined) {
            return opts.page;
          }
          const key = 'cache/raw/page.html';
          const stored = await bucket.putBytes(
            key,
            new Uint8Array(Buffer.from(opts.pageHtml ?? PAGE_HTML, 'utf8')),
            'text/html',
          );
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        async download(req, key) {
          calls.push({ url: req.url, key, conditional: req.conditional ?? null });
          if (opts.result !== undefined) {
            return opts.result;
          }
          const stored = await bucket.putBytes(key, pdf, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: 'W/"fixture-etag"',
            lastModified: 'Mon, 06 Apr 2026 14:32:49 GMT',
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createOkSbe({ fetcher });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: okSbeParseContext,
        previous: opts.previous ?? null,
      };
      return { bucket, calls, pageCalls, adapter, ctx };
    }

    it('stores the PDF and its text layer as the combined body', async () => {
      const { bucket, calls, pageCalls, adapter, ctx } = await setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(pageCalls).toEqual([OK_SBE_PAGE]);
      expect(calls).toEqual([
        { url: URL, key: 'raw/filings/OK/2026-11-29/ok-sbe/174430Z.pdf', conditional: null },
      ]);
      expect(snapshot).toMatchObject({
        bodyKey: 'raw/filings/OK/2026-11-29/ok-sbe/174429Z.txt',
        url: URL,
        etag: 'W/"fixture-etag"',
        lastModified: 'Mon, 06 Apr 2026 14:32:49 GMT',
      });
      const sidecar = await bucket.getJson(
        'raw/filings/OK/2026-11-29/ok-sbe/174429Z.json',
        FilingSidecarSchema,
      );
      expect(sidecar?.parts).toEqual([URL]);
      const pdfSidecar = await bucket.getJson(
        'raw/filings/OK/2026-11-29/ok-sbe/174430Z.json',
        FilingSidecarSchema,
      );
      expect(pdfSidecar?.parts).toBeUndefined();
      const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
      const result = adapter.parse(body, okSbeParseContext);
      expect(result.rows.map((filing) => [filing.row.name, filing.officeHint])).toEqual([
        ['JANE FIXTURE', 'ok-governor-of-oklahoma'],
      ]);
      expect(result.errors).toBe(0);
      // The stored body keeps the city cell as the book prints it; the parse never reads it.
      expect(JSON.stringify(result)).not.toContain('Testville');
    });

    it('sends the last snapshot’s validators and returns null when unchanged', async () => {
      const previous: PreviousSnapshot = {
        url: URL,
        rawKey: 'raw/filings/OK/2026-11-28/ok-sbe/090000Z.txt',
        sha256: 'a'.repeat(64),
        etag: 'W/"fixture-etag"',
        lastModified: 'Mon, 06 Apr 2026 14:32:49 GMT',
        fetchedAt: '2026-11-28T09:00:00.000Z',
      };
      const { calls, adapter, ctx, bucket } = await setup({
        previous,
        result: { kind: 'not_modified', finalUrl: URL },
      });
      expect(await adapter.fetch(ctx)).toBeNull();
      expect(calls[0]?.conditional).toEqual({
        etag: 'W/"fixture-etag"',
        lastModified: 'Mon, 06 Apr 2026 14:32:49 GMT',
      });
      expect(bucket.keys()).toEqual(['cache/raw/page.html']);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = await setup({ result: { kind: 'disallowed', reason: 'blocked_host' } });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      const challenge = await setup({ result: { kind: 'challenge', status: 403 } });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      const failed = await setup({ result: { kind: 'error', status: null, reason: 'network' } });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
      // The page itself refused, or linking no book.
      const pageChallenge = await setup({ page: { kind: 'challenge', status: 403 } });
      await expect(pageChallenge.adapter.fetch(pageChallenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      expect(pageChallenge.calls).toEqual([]);
      const noBook = await setup({ pageHtml: '<html><body><p>no book</p></body></html>' });
      await expect(noBook.adapter.fetch(noBook.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
      expect(noBook.calls).toEqual([]);
    });

    it('follows the Candidate Filing Archives index when the main filing page moves the book to archives', async () => {
      const archiveYearUrl =
        'https://oklahoma.gov/elections/candidates/candidate-filing-archives/2026-candidate-filing-archives1.html';
      const olderYearUrl =
        'https://oklahoma.gov/elections/candidates/candidate-filing-archives/2024-candidate-filing-archives.html';
      const mainHtml = `<html><body><a href="/elections/candidates/candidate-filing-archives.html">Archives</a></body></html>`;
      const archivesHtml = `<html><body>
        <a href="/elections/candidates/candidate-filing-archives/2024-candidate-filing-archives.html">2024</a>
        <a href="/elections/candidates/candidate-filing-archives/2026-candidate-filing-archives1.html">2026</a>
        <a href="https://example.test/elections/candidates/candidate-filing-archives/2028-candidate-filing-archives.html">external</a>
      </body></html>`;
      const yearHtml = `<html><body><a href="/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf">2026 Candidate List Book</a></body></html>`;

      expect(archiveIndexUrl(mainHtml, OK_SBE_PAGE)).toBe(OK_SBE_ARCHIVES_PAGE);
      expect(archiveYearPages(archivesHtml, OK_SBE_ARCHIVES_PAGE)).toEqual([
        { url: archiveYearUrl, year: 2026 },
        { url: olderYearUrl, year: 2024 },
      ]);

      const bucket = memoryBucket();
      const pdf = await pdfOf([
        [
          { x: 346, y: 700, text: 'Filed in the office of the State Election' },
          { x: 396, y: 690, text: 'Board April 1-3, 2026' },
        ],
        [
          { x: 271, y: 709, text: 'GOVERNOR' },
          { x: 72, y: 651, text: 'Republican' },
          { x: 72, y: 641, text: '00001' },
          { x: 114, y: 641, text: 'JANE' },
          { x: 150, y: 641, text: 'FIXTURE' },
          { x: 252, y: 641, text: 'Testville,' },
          { x: 300, y: 641, text: 'ZZ' },
        ],
      ]);
      const fetchedUrls: string[] = [];
      const pages: Record<string, string> = {
        [OK_SBE_PAGE]: mainHtml,
        [OK_SBE_ARCHIVES_PAGE]: archivesHtml,
        [archiveYearUrl]: yearHtml,
      };
      const fetcher: Fetcher = {
        async fetch(req) {
          fetchedUrls.push(req.url);
          const html = pages[req.url];
          if (html === undefined) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const key = `cache/raw/${String(fetchedUrls.length)}.html`;
          const stored = await bucket.putBytes(key, Buffer.from(html, 'utf8'), 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        async download(req, key) {
          fetchedUrls.push(req.url);
          const stored = await bucket.putBytes(key, pdf, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: 'W/"archive-etag"',
            lastModified: 'Mon, 06 Apr 2026 14:32:49 GMT',
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createOkSbe({ fetcher });
      const ctx = {
        run: filingsRunContext({ bucket, now: '2026-12-30T09:29:00.000Z' }),
        parse: okSbeParseContext,
        previous: null,
      };
      const snapshot = await adapter.fetch(ctx);
      expect(fetchedUrls).toEqual([OK_SBE_PAGE, OK_SBE_ARCHIVES_PAGE, archiveYearUrl, URL]);
      const parsed = adapter.parse(
        (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array(),
        okSbeParseContext,
      );
      expect(parsed.rows.map((f) => f.row.name)).toEqual(['JANE FIXTURE']);
      expect(parsed.errors).toBe(0);
    });
  });
});
