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
import { dcAncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { DC_BOE_ANC_LIST, DC_BOE_ANC_NAME_FORMAT, createDcBoeAnc, dcBoeAnc } from './adapter.ts';
import { DC_BOE_ANC_PRESENCE } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'dc-boe-anc-2026-11-29.txt'));
const MALFORMED = readFileSync(join(FIXTURES, 'dc-boe-anc-malformed.txt'));
const URL = DC_BOE_ANC_LIST.url;

const HEADER = [
  '14 ANC-SMD',
  '123 Name',
  '272 Address',
  '376 Zip',
  '430 Phone',
  '534 Date Filed',
  '641 Email Address',
].join('\t');

function parseText(text: string) {
  return dcBoeAnc.parse(new Uint8Array(Buffer.from(text, 'utf8')), dcAncParseContext);
}

/** A one-part body of the saved layout: part header, the first page's title and header rows, then the given rows. */
function onePart(rows: readonly string[]): string {
  return [
    `#PART\t${URL}\tAdvisory Neighborhood Commission (ANC) Candidates in Ballot Order`,
    '#PAGE\t1',
    '257 List of Advisory Neighborhood Commissioner Candidates',
    '346 November 3, 2026',
    '349 General Election',
    '483 Date of Pick-',
    HEADER,
    '500 up',
    ...rows,
    '',
  ].join('\n');
}

/** A candidate row of the saved layout with fixture contact cells. */
function candidate(smd: string, name: string, phone = '555-0100'): string {
  return [
    `22 ${smd}`,
    `55 ${name}`,
    '212 123 Fixture St, Testville, ZZ 00000',
    '372 123 Fixture St, Testville, ZZ 00000',
    `419 ${phone}`,
    '495 7/6/26',
    '540 7/30/26',
    '619 fixture@example.test',
  ].join('\t');
}

describe('dc-boe-anc adapter', () => {
  it('parses the saved list', () => {
    const result = dcBoeAnc.parse(LIST, dcAncParseContext);
    // 10 candidate rows in the fixture; the two districts with no candidate give no row, and every
    // other row is page furniture.
    expect(result.rows).toHaveLength(10);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.facts).toEqual([]);
      expect(filing.electionKind).toBe('general');
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.party).toBeNull();
      expect(filing.row.source_url).toBe(URL);
    }
    expect(result.partyLabels).toEqual([]);
    expect(result.rows.map((filing) => filing.row.district_text)).toEqual([
      '1A01',
      '1A04',
      '1A04',
      '1A07',
      '1D03',
      '3/4G01',
      '4B10',
      '4C04',
      '6D08',
      '6/8F02',
    ]);
  });

  it('refuses a changed header', () => {
    expect(() => dcBoeAnc.parse(MALFORMED, dcAncParseContext)).toThrow(FilingFormatError);
    expect(() => parseText(onePart([]).replace(HEADER, ''))).toThrow(FilingFormatError);
    expect(() => parseText(onePart([]).replace('272 Address', '300 Address'))).toThrow(
      FilingFormatError,
    );
  });

  it('refuses an HTML error page', () => {
    expect(() => parseText('<html><body>Service Unavailable</body></html>')).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(dcBoeAnc.parse(LIST, dcAncParseContext).rows);
    const result = parseText(onePart([candidate('1A01', 'Jane Fixture', '919-555-0100')]));
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['Jane Fixture']);
    expect(result.errors).toBe(0);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text.includes(value)).toBe(false);
    }
  });

  it('name parts of five rows', () => {
    expect(DC_BOE_ANC_NAME_FORMAT).toBe('first_last');
    const rows = new Map(
      dcBoeAnc.parse(LIST, dcAncParseContext).rows.map((f) => [f.row.name, f.row]),
    );
    const parts = (name: string) => {
      const row = rows.get(name);
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('James D. Gaston III')).toEqual(['James', 'D.', 'Gaston', 'iii']);
    expect(parts('Jaspal S. Bhatia')).toEqual(['Jaspal', 'S.', 'Bhatia', null]);
    expect(parts('Rhonda Natalie Hamilton')).toEqual(['Rhonda', 'Natalie', 'Hamilton', null]);
    expect(parts('Erika Núñez')).toEqual(['Erika', null, 'Núñez', null]);
    expect(parts('Antonio Rossi')).toEqual(['Antonio', null, 'Rossi', null]);
  });

  it('every status label is mapped', () => {
    expect(DC_BOE_ANC_PRESENCE).toBe('on_ballot');
    const result = dcBoeAnc.parse(LIST, dcAncParseContext);
    expect(result.statusLabels).toEqual([]);
    expect(new Set(result.rows.map((filing) => filing.row.status))).toEqual(new Set(['on_ballot']));
  });

  it('an unknown status label fails', () => {
    // The list has no status column: a cell in a column the layout does not hold is an error row.
    const result = parseText(onePart(['22 1A01\t55 Jane Fixture\t540 7/30/26', '40 Withdrawn']));
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(1);
  });

  it('every party label is listed', () => {
    // The commissions are nonpartisan: the list has no party column.
    expect(dcBoeAnc.parse(LIST, dcAncParseContext).partyLabels).toEqual([]);
  });

  it('a row outside the rules keeps a null hint', () => {
    const result = parseText(onePart([candidate('8Z01', 'Jane Fixture')]));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.officeHint).toBeNull();
    expect(result.errors).toBe(0);
    const placed = dcBoeAnc.parse(LIST, dcAncParseContext).rows;
    expect(placed.every((filing) => filing.officeHint !== null)).toBe(true);
  });

  it('filing key of one row', () => {
    const row = dcBoeAnc
      .parse(LIST, dcAncParseContext)
      .rows.find((filing) => filing.row.name === 'Lisa R. Gore');
    expect(row?.row.office_text).toBe('Advisory Neighborhood Commissioner 3/4G01');
    expect(row?.row.filed_on).toBe('2026-07-16');
    expect(row?.officeHint).toBe(
      'dc-washington-city-advisory-neighborhood-commissioner-single-member-district-3g01',
    );
    expect(
      filingKey({
        state: 'DC',
        source: 'dc-boe-anc',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('DC|dc-boe-anc|2026-11-03|advisory neighborhood commissioner 3/4g01|Lisa R. Gore');
  });

  it('a mistyped filing date reads as not known', () => {
    const rows = dcBoeAnc.parse(LIST, dcAncParseContext).rows;
    expect(rows.find((filing) => filing.row.district_text === '6D08')?.row.filed_on).toBeNull();
    // An email that starts left of its column's usual edge stays out of the filing date.
    expect(rows.find((filing) => filing.row.district_text === '4C04')?.row.filed_on).toBe(
      '2026-07-30',
    );
  });

  it('a row that is not a district, or a district row without a name, is an error', () => {
    expect(parseText(onePart(['55 Jane Fixture\t540 7/30/26'])).errors).toBe(1);
    expect(parseText(onePart(['22 1A01\t212 123 Fixture St, Testville, ZZ 00000'])).errors).toBe(1);
    expect(parseText(onePart(['22 1A02'])).errors).toBe(0);
  });

  it('a row without the title’s election is an error', () => {
    const untitled = onePart([candidate('1A01', 'Jane Fixture')]).replace(
      '346 November 3, 2026\n',
      '',
    );
    expect(parseText(untitled)).toMatchObject({ rows: [], errors: 1 });
  });

  it('declares the source', () => {
    expect(dcBoeAnc).toMatchObject({
      id: 'dc-boe-anc',
      state: 'DC',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
  });

  describe('fetch', () => {
    const NOW = '2026-11-29T17:44:29.000Z';

    async function setup(result?: Exclude<FetchResult, { kind: 'ok' }>) {
      const bucket = memoryBucket();
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([792, 612]);
      const draw = (x: number, y: number, text: string): void => {
        page.drawText(text, { x, y, size: 6, font });
      };
      draw(257, 594, 'List of Advisory Neighborhood Commissioner Candidates');
      draw(346, 582, 'November 3, 2026');
      draw(349, 570, 'General Election');
      for (const cell of HEADER.split('\t')) {
        const at = cell.indexOf(' ');
        draw(Number(cell.slice(0, at)), 554, cell.slice(at + 1));
      }
      draw(22, 535, '1A01');
      draw(55, 535, 'Jane Fixture');
      draw(540, 535, '7/30/26');
      const pdf = await doc.save();
      const fetcher: Fetcher = {
        fetch() {
          return Promise.reject(new Error('fetch is not used'));
        },
        async download(req, key) {
          if (result !== undefined) {
            return result;
          }
          const stored = await bucket.putBytes(key, pdf, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createDcBoeAnc({ fetcher });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: dcAncParseContext,
        previous: null,
      };
      return { bucket, adapter, ctx };
    }

    it('stores the text layer of the list as the combined body', async () => {
      const { bucket, adapter, ctx } = await setup();
      const snapshot = await adapter.fetch(ctx);
      expect(snapshot?.bodyKey).toBe('raw/filings/DC/2026-11-29/dc-boe-anc/174429Z.txt');
      const sidecar = await bucket.getJson(
        'raw/filings/DC/2026-11-29/dc-boe-anc/174429Z.json',
        FilingSidecarSchema,
      );
      expect(sidecar?.parts).toEqual([URL]);
      const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
      const parsed = adapter.parse(body, dcAncParseContext);
      expect(
        parsed.rows.map((filing) => [filing.row.name, filing.row.filed_on, filing.officeHint]),
      ).toEqual([
        [
          'Jane Fixture',
          '2026-07-30',
          'dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a01',
        ],
      ]);
      expect(parsed.errors).toBe(0);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = await setup({ kind: 'disallowed', reason: 'daily_cap' });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      const challenge = await setup({ kind: 'challenge', status: 403 });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      const failed = await setup({ kind: 'error', status: null, reason: 'network' });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
    });
  });
});
