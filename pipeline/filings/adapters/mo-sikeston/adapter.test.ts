import { Readable } from 'node:stream';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import { createMoSikeston, moScottSikeston2027, parseMoSikeston } from './adapter.ts';
import { MO_SIKESTON_BALLOT_URL, MO_SIKESTON_SOURCE_ID } from './parse.ts';

async function buildPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 48, y, size: 11, font });
    y -= 18;
  }
  return doc.save();
}

const EMPTY_PARSE: ParseContext = {
  state: 'MO',
  today: '2027-01-02',
  checkedAt: '2027-01-02T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('mo-scott-sikeston-2027 adapter', () => {
  it('declares adapter metadata and rejects unextracted raw PDFs in parse', () => {
    expect(moScottSikeston2027).toMatchObject({
      id: MO_SIKESTON_SOURCE_ID,
      state: 'MO',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(() => parseMoSikeston(new Uint8Array(Buffer.from('%PDF-1.7', 'latin1')))).toThrow(
      FilingFormatError,
    );
  });

  it('streams the PDF transiently, extracts text, and parses qualified primary candidates with zero PII', async () => {
    const pdf = await buildPdf([
      'SAMPLE BALLOT',
      'PRIMARY ELECTION',
      'TUESDAY, FEBRUARY 2, 2027',
      'SCOTT COUNTY, MISSOURI',
      'CITY OF SIKESTON',
      'FOR MAYOR',
      'THREE YEAR TERM',
      'Vote For TWO',
      'ALEX SAMPLE',
      'JORDAN FIXTURE',
      'FOR COUNCILMAN WARD 3',
      'THREE YEAR TERM',
      'Vote For TWO',
      'MORGAN EXAMPLE',
    ]);
    const bucket = memoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      async stream(req, consume) {
        expect(req.url).toBe(MO_SIKESTON_BALLOT_URL);
        expect(req.transientStream).toBe(true);
        const outcome = await consume(Readable.from([Buffer.from(pdf)]), {
          status: 200,
          contentType: 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: pdf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: pdf.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const adapter = createMoSikeston({ fetcher });
    const snap = await adapter.fetch({
      run: filingsRunContext({ bucket, now: '2027-01-02T12:00:00.000Z' }),
      parse: EMPTY_PARSE,
      previous: null,
    });
    expect(snap).not.toBeNull();
    const body = (await bucket.getBytes(snap?.bodyKey ?? '')) ?? new Uint8Array();
    const parsed = adapter.parse(body, EMPTY_PARSE);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows.map((r) => [r.row.name, r.officeHint, r.row.status])).toEqual([
      ['Alex Sample', 'mo-sikeston-city-mayor', 'qualified'],
      ['Jordan Fixture', 'mo-sikeston-city-mayor', 'qualified'],
      ['Morgan Example', 'mo-sikeston-city-council-or-board-of-aldermen', 'qualified'],
    ]);
    expectNoPersonalData(parsed.rows);
  });
});
