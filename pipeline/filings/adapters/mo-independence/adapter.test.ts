import { Readable } from 'node:stream';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import { createMoIndependence, moJacksonIndependence2027, parseMoIndependence } from './adapter.ts';
import {
  MO_INDEPENDENCE_NOTICE_URL,
  MO_INDEPENDENCE_OFFICE_SLUG,
  MO_INDEPENDENCE_SOURCE_ID,
} from './parse.ts';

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

describe('mo-jackson-independence-2027 adapter', () => {
  it('declares adapter metadata and rejects unextracted raw PDFs in parse', () => {
    expect(moJacksonIndependence2027).toMatchObject({
      id: MO_INDEPENDENCE_SOURCE_ID,
      state: 'MO',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(() => parseMoIndependence(new Uint8Array(Buffer.from('%PDF-1.7', 'latin1')))).toThrow(
      FilingFormatError,
    );
  });

  it('streams the notice PDF transiently, extracts text, and parses qualified candidates with zero PII', async () => {
    const pdf = await buildPdf([
      'STATE OF MISSOURI',
      'CITY OF INDEPENDENCE',
      'SPECIAL PRIMARY ELECTION',
      'TUESDAY, FEBRUARY 2, 2027',
      'COUNCILMEMBER - DISTRICT 1 (UNEXPIRED)',
      '(VOTE FOR ONE)',
      'CASEY SAMPLE',
      'DEVON EXAMPLE',
      'IN WITNESS WHEREOF, sealed by the Board.',
    ]);
    const bucket = memoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      async stream(req, consume) {
        expect(req.url).toBe(MO_INDEPENDENCE_NOTICE_URL);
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
    const adapter = createMoIndependence({ fetcher });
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
      ['Casey Sample', MO_INDEPENDENCE_OFFICE_SLUG, 'qualified'],
      ['Devon Example', MO_INDEPENDENCE_OFFICE_SLUG, 'qualified'],
    ]);
    expectNoPersonalData(parsed.rows);
  });
});
