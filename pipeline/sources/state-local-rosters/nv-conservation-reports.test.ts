import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NV_CONSERVATION_FY26_FOLDER,
  NV_CONSERVATION_REPORTS,
  extractCsrfToken,
  isAnnualReportFilename,
  parseNvConservationReportPages,
  parseNvConservationTerm,
  readNvConservationReports,
  resolveNvConservationDistrict,
} from './nv-conservation-reports.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string, width = 0): PdfItem {
  return { x, y, width, str };
}

function mockStreamContext(
  today: string,
  responses: Readonly<Record<string, { status: number; body: Uint8Array }>>,
): RunContext {
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    fetcher: {
      stream: async (
        req: { url: string },
        consumer: (
          stream: Readable,
          meta: { contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ) => {
        const hit = responses[req.url];
        if (hit === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        if (hit.status === 403) {
          return { kind: 'error', status: 403, reason: 'http_status' };
        }
        const stream = Readable.from([hit.body]);
        const outcome = await consumer(stream, { contentType: 'application/octet-stream' });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: hit.status,
          bytes: hit.body.byteLength,
          aborted: outcome === 'abort',
        };
      },
    },
  } as unknown as RunContext;
}

describe('Nevada conservation district annual reports reader', () => {
  it('resolves all 28 conservation district filenames and skips non-annual work plans', () => {
    expect(resolveNvConservationDistrict('BMCD FY 26 Annual and FIscal Report.pdf')).toBe(
      'Big Meadow Conservation District',
    );
    expect(resolveNvConservationDistrict('CDSN FY26 annual and fiscal report.pdf')).toBe(
      'Southern Nevada Conservation District',
    );
    expect(resolveNvConservationDistrict('SNCCD_FY26 ANNUAL_REPORTS.pdf')).toBe(
      'Southern Nye County Conservation District',
    );
    expect(resolveNvConservationDistrict('TCD_FY 26 ANNUAL_REPORTS.pdf')).toBe(
      'Tonopah Conservation District',
    );
    expect(resolveNvConservationDistrict('WPCD FY26 Annual Reprt.pdf')).toBe(
      'White Pine County Conservation District',
    );

    expect(isAnnualReportFilename('BMCD FY 26 Annual and FIscal Report.pdf')).toBe(true);
    expect(
      isAnnualReportFilename('WPCD FY26  Annual Reprt and Financial signedcorrected.pdf'),
    ).toBe(true);
    expect(isAnnualReportFilename('BMCD fy27 Proposed work plan and budget.pdf')).toBe(false);
    expect(isAnnualReportFilename('CD State Grant Funds FY27.pdf')).toBe(false);
  });

  it('extracts CSRF tokens and parses printed term formats without extending end dates', () => {
    expect(
      extractCsrfToken('<head><meta name="csrftoken" content="abcDEF_12345-xyz"/></head>'),
    ).toBe('abcDEF_12345-xyz');
    expect(parseNvConservationTerm('2022-2026')).toEqual({
      termStart: '2022-01-01',
      termEnd: '2026-12-31',
      vacancyAppointed: false,
    });
    expect(parseNvConservationTerm('Jan 2024 – Dec 2028')).toEqual({
      termStart: '2024-01-01',
      termEnd: '2028-12-31',
      vacancyAppointed: false,
    });
    expect(parseNvConservationTerm('term expires 12/31/30')).toEqual({
      termStart: null,
      termEnd: '2030-12-31',
      vacancyAppointed: false,
    });
    expect(parseNvConservationTerm('2024-2028 appointed to vacancy')).toEqual({
      termStart: '2024-01-01',
      termEnd: '2028-12-31',
      vacancyAppointed: true,
    });
  });

  it('parses table format, merges kerning splits, deduplicates, and filters appointed/city/county/vacant rows', () => {
    const page1: PdfItem[] = [
      item(240, 748, 'Annual Report'),
      item(110, 714, 'Southern Nye County Conservation District'),
      item(258, 644, '7/28/2026'),
      item(96, 458, 'Name'),
      item(245, 458, 'Seat (Supervisor/ Chair/ Appointed)'),
      item(395, 458, 'Term'),
      // Kerning split inside surname
      item(96, 445, 'Alex M'),
      item(132, 445, 'ercer'),
      item(245, 445, 'Chair'),
      item(395, 445, '2024-2028'),
      // Nickname after slash
      item(96, 431, 'Jordan Vance / Jay'),
      item(245, 431, 'Vice Chair'),
      item(395, 431, '2022-2026'),
      // Elected supervisor appointed to fill vacancy
      item(96, 417, 'Morgan Sterling'),
      item(245, 417, 'Supervisor'),
      item(395, 417, '2024-2028 appointed to vacancy'),
      // County appointed (must skip)
      item(96, 403, 'Casey Albright'),
      item(245, 403, 'County Appointee'),
      item(395, 403, '2024-2026'),
      // Typo "Country Representative" (must skip)
      item(96, 389, 'Taylor Hollis'),
      item(245, 389, 'Country Representative'),
      item(395, 389, '2024-2026'),
      // Vacant row (must skip)
      item(96, 375, 'Vacant seat'),
      item(245, 375, 'Supervisor'),
      item(395, 375, '2024-2028'),
      // Duplicate row for Chair (must deduplicate)
      item(96, 361, 'Alex M'),
      item(132, 361, 'ercer'),
      item(245, 361, 'Chair'),
      item(395, 361, '2024-2028'),
      item(90, 332, '• Briefly describe your Conservation Districts mission:'),
    ];

    const parsed = parseNvConservationReportPages([page1], {
      filename: 'SNCCD_FY26 ANNUAL_REPORTS.pdf',
      sourceUrl: `${NV_CONSERVATION_FY26_FOLDER.folderUrl}/SNCCD_FY26%20ANNUAL_REPORTS.pdf`,
      readOn: '2026-12-25',
    });

    expect(parsed.scanned).toBe(false);
    expect(parsed.districtName).toBe('Southern Nye County Conservation District');
    expect(
      parsed.rows.map((r) => [r.holder?.full, r.role, r.selection, r.termStart, r.termEnd, r.asOf]),
    ).toEqual([
      ['Alex Mercer', 'Chair', 'elected', '2024-01-01', '2028-12-31', '2026-07-28'],
      ['Jordan Vance', 'Vice Chair', 'elected', '2022-01-01', '2026-12-31', '2026-07-28'],
      ['Morgan Sterling', null, 'appointed', '2024-01-01', '2028-12-31', '2026-07-28'],
    ]);
  });

  it('parses bullet format and skips city representative, secretary/treasurer staff, and vacant rows', () => {
    const page1: PdfItem[] = [
      item(240, 699, 'Annual Report'),
      item(113, 664, 'Big Meadow Conservation District (BMCD)'),
      item(200, 594, 'Signed August 25, 2026'),
      item(72, 548, 'Conservation District Information:'),
      item(90, 525, '•'),
      item(108, 525, 'Riley Thornton, Chairman'),
      item(324, 525, 'term expires 12/31/30'),
      item(90, 510, '•'),
      item(108, 510, 'Quinn Calder, City Representative'),
      item(90, 494, '•'),
      item(108, 494, 'Devon Hale, Supervisor'),
      item(324, 494, 'term expires 12/31/26'),
      item(90, 479, '•'),
      item(108, 479, 'Vacant Supervisor Position'),
      item(90, 464, '•'),
      item(108, 464, 'Avery Brooks, Secretary/Treasurer'),
      item(72, 382, 'The Big Meadow Conservation District strives to serve local producers.'),
    ];

    const parsed = parseNvConservationReportPages([page1], {
      filename: 'BMCD FY 26 Annual and FIscal Report.pdf',
      sourceUrl: `${NV_CONSERVATION_FY26_FOLDER.folderUrl}/BMCD.pdf`,
      readOn: '2026-12-25',
    });

    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd, r.asOf])).toEqual([
      ['Riley Thornton', 'Chair', '2030-12-31', '2026-08-25'],
      ['Devon Hale', null, '2026-12-31', '2026-08-25'],
    ]);
  });

  it('handles scanned PDFs cleanly and drops expired 2026-12-31 terms on 2027-01-04', async () => {
    const enc = new TextEncoder();
    const html = '<meta name="csrftoken" content="tok_1234567890"/>';
    const dirJson = JSON.stringify({
      aaData: [
        { name: 'TCD_FY 26 ANNUAL_REPORTS.pdf', fname: 'TCD.pdf' },
        { name: 'SVCD_FY26 ANNUAL_REPORTS.pdf', fname: 'SVCD.pdf' },
        { name: 'TCD FY27 Proposed Work Plan.pdf', fname: 'TCD_WP.pdf' },
      ],
    });
    const tcdPdf = enc.encode('TCD-BYTES');
    const svcdPdf = enc.encode('SCAN-BYTES');

    const dirUrl = `https://dcnrftp.ndep.nv.gov/public/op/${NV_CONSERVATION_FY26_FOLDER.fileId}/get_dir`;
    const responses = {
      [NV_CONSERVATION_FY26_FOLDER.folderUrl]: { status: 200, body: enc.encode(html) },
      [dirUrl]: { status: 200, body: enc.encode(dirJson) },
      [`${NV_CONSERVATION_FY26_FOLDER.folderUrl}/TCD.pdf`]: { status: 200, body: tcdPdf },
      [`${NV_CONSERVATION_FY26_FOLDER.folderUrl}/SVCD.pdf`]: { status: 200, body: svcdPdf },
    };

    const readPdf = (bytes: Uint8Array): Promise<readonly (readonly PdfItem[])[]> => {
      if (new TextDecoder().decode(bytes) === 'SCAN-BYTES') return Promise.resolve([[]]);
      return Promise.resolve([
        [
          item(167, 714, 'Tonopah Conservation District'),
          item(96, 604, 'Name'),
          item(245, 604, 'Seat'),
          item(395, 604, 'Term'),
          item(96, 590, 'Parker Ellis'),
          item(245, 590, 'Chair'),
          item(395, 590, '2022-2026'),
          item(96, 576, 'Jamie Rowan'),
          item(245, 576, 'Supervisor'),
          item(395, 576, '2024-2028'),
        ],
      ]);
    };

    const readPdfMutable = async (bytes: Uint8Array): Promise<PdfItem[][]> =>
      (await readPdf(bytes)).map((page) => [...page]);

    // On 2026-12-28 both sitting members are active.
    const dec = await readNvConservationReports(mockStreamContext('2026-12-28', responses), {
      readPdf: readPdfMutable,
    });
    expect(dec.kind).toBe('ok');
    if (dec.kind === 'ok') {
      expect(dec.directory).toBe(NV_CONSERVATION_REPORTS.key);
      expect(dec.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
        ['Jamie Rowan', '2028-12-31'],
        ['Parker Ellis', '2026-12-31'],
      ]);
    }

    // On 2027-01-04 the seat ending 2026-12-31 is dropped and never extended.
    const jan = await readNvConservationReports(mockStreamContext('2027-01-04', responses), {
      readPdf: readPdfMutable,
    });
    expect(jan.kind).toBe('ok');
    if (jan.kind === 'ok') {
      expect(jan.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
        ['Jamie Rowan', '2028-12-31'],
      ]);
    }
  });
});
