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
import type { PreviousSnapshot } from '../../types.ts';
import { dcGeneralParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  DC_BOE_GENERAL_LIST,
  DC_BOE_NAME_FORMAT,
  createDcBoeGeneral,
  dcBoeGeneral,
} from './adapter.ts';
import {
  combineDcBoeParts,
  combineDcBoeRawParts,
  dcBoeTextLayer,
  listElection,
  slashDate,
} from './layout.ts';
import { DC_BOE_PARTY_ALIASES, DC_BOE_PRESENCE, dcBoeParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'dc-boe-general-2026-11-29.txt'));
const MALFORMED = readFileSync(join(FIXTURES, 'dc-boe-general-malformed.txt'));
const URL = DC_BOE_GENERAL_LIST.url;

const HEADER = [
  "97 Candidate's Name",
  '213 Contact Person / Slate (if any)',
  "307 Candidate or Campaign's Street Address",
  '424 Zip Code',
  '470 Phone Number',
  '560 Email Address',
  '639 Pick-up Date',
  '689 Date Filed',
].join('\t');

function parseText(text: string) {
  return dcBoeGeneral.parse(new Uint8Array(Buffer.from(text, 'utf8')), dcGeneralParseContext);
}

/** A one-part body of the saved layout: part header, page marker, running title, header row, then the given rows. */
function onePart(rows: readonly string[]): string {
  return [
    `#PART\t${URL}\tGeneral Election Candidates in Ballot Order`,
    '#PAGE\t1',
    '263 District of Columbia Board of Elections - November 3, 2026 General Election',
    HEADER,
    ...rows,
    '',
  ].join('\n');
}

/** A candidate row of the saved layout with fixture contact cells. */
function candidate(name: string, filed = '690 3/11/2026'): string {
  return [
    `40 ${name}`,
    '299 123 Fixture St, Testville, ZZ 00000',
    '428 123 Fixture St, Testville, ZZ 00000',
    '474 555-0100',
    '552 fixture@example.test',
    '643 1/23/2026',
    filed,
  ].join('\t');
}

/** A PDF whose pages hold the given text items, each at its x and y. */
async function pdfOf(
  pages: readonly (readonly { x: number; y: number; text: string }[])[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const items of pages) {
    const page = doc.addPage([792, 612]);
    for (const item of items) {
      page.drawText(item.text, { x: item.x, y: item.y, size: 6, font });
    }
  }
  return doc.save();
}

describe('dc-boe-general adapter', () => {
  it('parses the saved list', () => {
    const result = dcBoeGeneral.parse(LIST, dcGeneralParseContext);
    // 13 candidate rows in the fixture; every other row is a heading, a write-in line, the
    // running title or the header.
    expect(result.rows).toHaveLength(13);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.facts).toEqual([]);
      expect(filing.electionKind).toBe('general');
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.source_url).toBe(URL);
      expect(filing.row.jurisdiction_text).toBe('District of Columbia');
    }
    expect(result.statusLabels).toEqual([]);
    expect(result.rows.map((filing) => filing.row.office_text)).toEqual([
      'Delegate to the House of Representatives',
      'Delegate to the House of Representatives',
      'Mayor of the District of Columbia',
      'Mayor of the District of Columbia',
      'Chairman of the Council of the District of Columbia',
      'At-Large Member of the Council',
      'Ward 1 Member of the Council',
      'Attorney General',
      'United States Senator',
      'United States Senator',
      'Ward 5 Member of the State Board of Education',
      'Ward 5 Member of the State Board of Education',
      'Ward 6 Member of the State Board of Education',
    ]);
  });

  it('refuses a changed header', () => {
    expect(() => dcBoeGeneral.parse(MALFORMED, dcGeneralParseContext)).toThrow(FilingFormatError);
    const text = LIST.toString('utf8');
    expect(() => parseText(text.slice(text.indexOf('\n') + 1))).toThrow(FilingFormatError);
    expect(() => parseText(onePart([]).replace('424 Zip Code', '444 Zip Code'))).toThrow(
      FilingFormatError,
    );
  });

  it('refuses an HTML error page', () => {
    expect(() => parseText('<html><body>Service Unavailable</body></html>')).toThrow(
      FilingFormatError,
    );
    expect(() => parseText(`#PART\t${URL}\tlabel\n<p>not a row</p>\n`)).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(dcBoeGeneral.parse(LIST, dcGeneralParseContext).rows);
    const result = parseText(
      onePart([
        '40 Mayor of the District of Columbia',
        [
          '40 Jane Fixture - Democrat',
          '203 Fixture Contact',
          '299 123 Fixture St, Testville, ZZ 00000',
          '428 00000',
          '474 919-555-0100',
          '552 fixture@example.test',
          '643 1/23/2026',
          '690 3/11/2026',
        ].join('\t'),
      ]),
    );
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['Jane Fixture']);
    expect(result.errors).toBe(0);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of [
      '123 Fixture St',
      '919-555-0100',
      'fixture@example.test',
      'Fixture Contact',
      '00000',
    ]) {
      expect(text.includes(value)).toBe(false);
    }
  });

  it('name parts of five rows', () => {
    expect(DC_BOE_NAME_FORMAT).toBe('first_last');
    const rows = new Map(
      dcBoeGeneral.parse(LIST, dcGeneralParseContext).rows.map((f) => [f.row.name, f.row]),
    );
    const parts = (name: string) => {
      const row = rows.get(name);
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('Robert L. Gross')).toEqual(['Robert', 'L.', 'Gross', null]);
    expect(parts('Brian L. Schwalb')).toEqual(['Brian', 'L.', 'Schwalb', null]);
    expect(parts('Amber A. Williams')).toEqual(['Amber', 'A.', 'Williams', null]);
    expect(parts('Phil Mendelson')).toEqual(['Phil', null, 'Mendelson', null]);
    expect(parts('Jon Alfuth')).toEqual(['Jon', null, 'Alfuth', null]);
  });

  it('every status label is mapped', () => {
    expect(DC_BOE_PRESENCE).toBe('on_ballot');
    const result = dcBoeGeneral.parse(LIST, dcGeneralParseContext);
    // The list has no status column: every row is presence on the list.
    expect(result.statusLabels).toEqual([]);
    expect(new Set(result.rows.map((filing) => filing.row.status))).toEqual(new Set(['on_ballot']));
  });

  it('an unknown status label fails', () => {
    // A list with a status column would carry labels; this one has none, so any label seen is new.
    const result = dcBoeGeneral.parse(LIST, dcGeneralParseContext);
    const known = new Set<string>();
    expect(result.statusLabels.filter((label) => !known.has(label))).toEqual([]);
    expect(
      parseText(onePart(['40 Attorney General', candidate('Jane Fixture - Democrat')]))
        .statusLabels,
    ).toEqual([]);
  });

  it('every party label is listed', () => {
    const result = dcBoeGeneral.parse(LIST, dcGeneralParseContext);
    expect(result.partyLabels).toEqual([
      'Democrat',
      'Independent',
      'Republican',
      'Statehood Green',
    ]);
    expect(result.partyLabels.map((label) => dcBoeParty(label))).toEqual([
      'democratic',
      'independent',
      'republican',
      'd_c_statehood_green',
    ]);
    expect([...DC_BOE_PARTY_ALIASES.keys()]).toEqual(['statehood green']);
    // The State Board of Education is nonpartisan: its candidates carry no label.
    const board = result.rows.filter((filing) =>
      filing.row.office_text.endsWith('State Board of Education'),
    );
    expect(board.length).toBeGreaterThan(0);
    expect(board.every((filing) => filing.row.party === null)).toBe(true);
  });

  it('a row outside the rules keeps a null hint', () => {
    const rows = dcBoeGeneral.parse(LIST, dcGeneralParseContext).rows;
    const shadow = rows.filter((filing) => filing.row.office_text === 'United States Senator');
    expect(shadow).toHaveLength(2);
    expect(shadow.every((filing) => filing.officeHint === null)).toBe(true);
    const placed = rows.filter((filing) => filing.row.office_text !== 'United States Senator');
    expect(placed.every((filing) => filing.officeHint !== null)).toBe(true);
  });

  it('filing key of one row', () => {
    const row = dcBoeGeneral
      .parse(LIST, dcGeneralParseContext)
      .rows.find((filing) => filing.row.name === 'Aparna Raj');
    expect(row?.row.district_text).toBe('Ward 1');
    expect(row?.row.party).toBe('democratic');
    expect(row?.row.filed_on).toBe('2026-02-25');
    expect(row?.officeHint).toBe('dc-district-of-columbia-ward-1');
    expect(
      filingKey({
        state: 'DC',
        source: 'dc-boe-general',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('DC|dc-boe-general|2026-11-03|ward 1 member of the council|Aparna Raj');
  });

  it('a candidate filed by message takes the note’s date', () => {
    const rows = dcBoeGeneral.parse(LIST, dcGeneralParseContext).rows;
    expect(rows.find((filing) => filing.row.name === 'Robert Simmons')?.row.filed_on).toBe(
      '2026-08-31',
    );
    expect(rows.find((filing) => filing.row.name === 'Paul Strauss')?.row.filed_on).toBe(
      '2026-03-16',
    );
  });

  it('the contact person never becomes part of the name', () => {
    const rows = dcBoeGeneral.parse(LIST, dcGeneralParseContext).rows;
    expect(rows.find((filing) => filing.row.name.startsWith('Jon'))?.row.name).toBe('Jon Alfuth');
    expect(rows.some((filing) => filing.row.name.includes('Fixture Contact'))).toBe(false);
  });

  it('a candidate row before any heading or without an election is an error', () => {
    expect(parseText(onePart([candidate('Jane Fixture - Democrat')])).errors).toBe(1);
    const untitled = onePart(['40 Attorney General', candidate('Jane Fixture - Democrat')]).replace(
      '263 District of Columbia Board of Elections - November 3, 2026 General Election\n',
      '',
    );
    expect(parseText(untitled)).toMatchObject({ rows: [], errors: 1 });
    // A row with no cell in the name column is not a candidate.
    expect(
      parseText(onePart(['40 Attorney General', '299 123 Fixture St, Testville, ZZ 00000'])).errors,
    ).toBe(1);
  });

  it('a duplicate row counts as an error', () => {
    const result = parseText(
      onePart([
        '40 Attorney General',
        candidate('Jane Fixture - Democrat'),
        candidate('Jane Fixture - Democrat'),
      ]),
    );
    expect(result).toMatchObject({ errors: 1 });
    expect(result.rows).toHaveLength(1);
  });

  it('reads dates as the list writes them', () => {
    expect(slashDate('3/11/2026')).toBe('2026-03-11');
    expect(slashDate('7/31/26')).toBe('2026-07-31');
    expect(slashDate('8//5/26')).toBeNull();
    expect(slashDate('2/30/2026')).toBeNull();
    expect(
      listElection([
        [
          {
            x: 263,
            text: 'District of Columbia Board of Elections - June 2, 2026 Primary Election',
          },
        ],
      ]),
    ).toEqual({ electionDate: '2026-06-02', kind: 'primary' });
    expect(listElection([[{ x: 40, text: 'Attorney General' }]])).toBeNull();
  });

  it('combining parts is stable', () => {
    const one = combineDcBoeParts([
      { url: `${URL}&b`, label: 'B', text: '#PAGE\t1\n40 Second' },
      { url: URL, label: 'A', text: '#PAGE\t1\n40 First\n\n' },
    ]);
    expect(
      combineDcBoeParts([
        { url: URL, label: 'A', text: '#PAGE\t1\n40 First\n\n' },
        { url: `${URL}&b`, label: 'B', text: '#PAGE\t1\n40 Second' },
      ]),
    ).toBe(one);
    expect(one).toBe(
      [
        `#PART\t${URL}\tA`,
        '#PAGE\t1',
        '40 First',
        `#PART\t${URL}&b\tB`,
        '#PAGE\t1',
        '40 Second',
        '',
      ].join('\n'),
    );
    const raw = (body: string) => ({
      url: URL,
      label: 'A',
      fetchedAt: '2026-11-29T17:44:29.811Z',
      body: new Uint8Array(Buffer.from(body, 'utf8')),
    });
    expect(Buffer.from(combineDcBoeRawParts([raw('#PAGE\t1\n40 First')])).toString('utf8')).toBe(
      `#PART\t${URL}\tA\n#PAGE\t1\n40 First\n`,
    );
    expect(() => combineDcBoeRawParts([raw('%PDF-1.6')])).toThrow(FilingFormatError);
    expect(() => combineDcBoeRawParts([])).toThrow(FilingFormatError);
  });

  it('reads the text items of a PDF with their positions', async () => {
    const pdf = await pdfOf([
      [
        { x: 40, y: 540, text: 'Attorney General' },
        { x: 40, y: 532, text: 'Jane Fixture - Democrat' },
        { x: 299, y: 532, text: '123 Fixture St' },
        { x: 690, y: 531, text: '3/11/2026' },
      ],
      [{ x: 40, y: 560, text: 'John Fixture - Republican' }],
    ]);
    expect(await dcBoeTextLayer(pdf)).toBe(
      [
        '#PAGE\t1',
        '40 Attorney General',
        '40 Jane Fixture - Democrat\t299 123 Fixture St\t690 3/11/2026',
        '#PAGE\t2',
        '40 John Fixture - Republican',
      ].join('\n'),
    );
  });

  it('a PDF without text fails', async () => {
    await expect(dcBoeTextLayer(await pdfOf([[]]))).rejects.toThrow(FilingFormatError);
    await expect(
      dcBoeTextLayer(new Uint8Array(Buffer.from('<html>not a pdf</html>'))),
    ).rejects.toThrow(FilingFormatError);
  });

  it('declares the source', () => {
    expect(dcBoeGeneral).toMatchObject({
      id: 'dc-boe-general',
      state: 'DC',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
  });

  describe('fetch', () => {
    const NOW = '2026-11-29T17:44:29.000Z';

    async function setup(opts: {
      result?: Exclude<FetchResult, { kind: 'ok' }>;
      previous?: PreviousSnapshot;
    }) {
      const bucket = memoryBucket();
      const pdf = await pdfOf([
        [
          {
            x: 263,
            y: 563,
            text: 'District of Columbia Board of Elections - November 3, 2026 General Election',
          },
          ...HEADER.split('\t').map((cell) => {
            const at = cell.indexOf(' ');
            return { x: Number(cell.slice(0, at)), y: 556, text: cell.slice(at + 1) };
          }),
          { x: 40, y: 548, text: 'Attorney General' },
          { x: 40, y: 540, text: 'Jane Fixture - Democrat' },
          { x: 299, y: 540, text: '123 Fixture St' },
          { x: 690, y: 540, text: '3/11/2026' },
        ],
      ]);
      const calls: { url: string; key: string; conditional: unknown }[] = [];
      const fetcher: Fetcher = {
        fetch() {
          return Promise.reject(new Error('fetch is not used'));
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
            etag: '"fixture-etag"',
            lastModified: 'Mon, 14 Sep 2026 20:19:56 GMT',
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createDcBoeGeneral({ fetcher });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: dcGeneralParseContext,
        previous: opts.previous ?? null,
      };
      return { bucket, calls, adapter, ctx };
    }

    it('stores the PDF and its text layer as the combined body', async () => {
      const { bucket, calls, adapter, ctx } = await setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        {
          url: URL,
          key: 'raw/filings/DC/2026-11-29/dc-boe-general/174430Z.pdf',
          conditional: null,
        },
      ]);
      expect(snapshot).toMatchObject({
        bodyKey: 'raw/filings/DC/2026-11-29/dc-boe-general/174429Z.txt',
        url: URL,
        etag: '"fixture-etag"',
        lastModified: 'Mon, 14 Sep 2026 20:19:56 GMT',
      });
      const sidecar = await bucket.getJson(
        'raw/filings/DC/2026-11-29/dc-boe-general/174429Z.json',
        FilingSidecarSchema,
      );
      expect(sidecar?.parts).toEqual([URL]);
      expect(sidecar?.etag).toBe('"fixture-etag"');
      const pdfSidecar = await bucket.getJson(
        'raw/filings/DC/2026-11-29/dc-boe-general/174430Z.json',
        FilingSidecarSchema,
      );
      expect(pdfSidecar?.parts).toBeUndefined();
      const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
      const result = adapter.parse(body, dcGeneralParseContext);
      expect(result.rows.map((filing) => [filing.row.name, filing.officeHint])).toEqual([
        ['Jane Fixture', 'dc-attorney-general-for-the-district-of-columbia'],
      ]);
      expect(result.errors).toBe(0);
    });

    it('sends the last snapshot’s validators and returns null when unchanged', async () => {
      const previous: PreviousSnapshot = {
        url: URL,
        rawKey: 'raw/filings/DC/2026-11-28/dc-boe-general/090000Z.txt',
        sha256: 'a'.repeat(64),
        etag: '"fixture-etag"',
        lastModified: 'Mon, 14 Sep 2026 20:19:56 GMT',
        fetchedAt: '2026-11-28T09:00:00.000Z',
      };
      const { calls, adapter, ctx, bucket } = await setup({
        previous,
        result: { kind: 'not_modified', finalUrl: URL },
      });
      expect(await adapter.fetch(ctx)).toBeNull();
      expect(calls[0]?.conditional).toEqual({
        etag: '"fixture-etag"',
        lastModified: 'Mon, 14 Sep 2026 20:19:56 GMT',
      });
      expect(bucket.keys()).toEqual([]);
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
      const failed = await setup({ result: { kind: 'error', status: 404, reason: 'http_status' } });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
      expect(failed.bucket.keys()).toEqual([]);
    });
  });
});
