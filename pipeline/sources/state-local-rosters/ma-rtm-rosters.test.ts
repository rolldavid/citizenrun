import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_RTM_ROSTERS,
  MA_RTM_TOWNS,
  SOURCE_IDS,
  detectPdfRotation,
  normalizeRotatedPdfItems,
  parseChelmsfordTransposedPage,
  parseMaRtmRosterDocument,
  parseNeedhamRtmPages,
  parseStoughtonRtmPages,
  readMaRtmRosters,
  splitMergedNeedhamName,
  stripMaRtmPrivacyText,
} from './ma-rtm-rosters.ts';
import type { MaRtmPdfPage } from './ma-rtm-rosters.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function mockCtx(routes: Readonly<Record<string, string | Uint8Array>>): RunContext {
  const fetcher: Fetcher = {
    fetch: vi.fn(),
    download: vi.fn(),
    stream: async (req, consume): Promise<StreamResult> => {
      const hit = routes[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const buf = typeof hit === 'string' ? Buffer.from(hit, 'utf8') : Buffer.from(hit);
      const meta: StreamMeta = {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return {
    runId: 'test-run',
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: vi.fn(), getBytes: vi.fn() },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
  } as unknown as RunContext;
}

describe('ma-rtm-rosters', () => {
  it('registers all 10 verified Massachusetts Representative Town Meeting towns', () => {
    expect(SOURCE_IDS).toEqual([MA_RTM_ROSTERS.key]);
    expect(MA_RTM_TOWNS.map((t) => t.id)).toEqual([
      'billerica',
      'winchester',
      'burlington',
      'walpole',
      'swampscott',
      'milford',
      'needham',
      'stoughton',
      'natick',
      'chelmsford',
    ]);
  });

  it('strips ALL home street addresses, ZIP codes, personal phones, and emails at parse time', () => {
    const dirty =
      'Jordan Vance, 123 Main St Apt 4B, Needham MA 02492, (781) 555-0142, jvance@example.invalid';
    const cleaned = stripMaRtmPrivacyText(dirty);
    expect(cleaned).not.toContain('123 Main St');
    expect(cleaned).not.toContain('Apt 4B');
    expect(cleaned).not.toContain('02492');
    expect(cleaned).not.toContain('555-0142');
    expect(cleaned).not.toContain('example.invalid');
    expect(cleaned).toContain('Jordan Vance');
  });

  it('enforces Needham embedded-image guard (emits image_ocr_needed without ocrFn, recovers with ocrFn) and splits merged Precinct J cells', async () => {
    // Split merged single-cell Precinct J name variants cleanly.
    const fused = splitMergedNeedhamName('VanceJordan*');
    expect(fused.holder?.full).toBe('Jordan Vance');
    expect(fused.mergedRepaired).toBe(true);
    expect(fused.footnoteStar).toBe(true);

    const commaSingle = splitMergedNeedhamName('Bennett, Clara');
    expect(commaSingle.holder?.full).toBe('Clara Bennett');
    expect(commaSingle.mergedRepaired).toBe(true);

    const pages: MaRtmPdfPage[] = [
      {
        pageNumber: 1,
        hasEmbeddedImages: true,
        items: [
          { str: 'Precinct A', x: 50, y: 740 },
          { str: '2027', x: 291, y: 710 },
          { str: 'Rostova', x: 146, y: 690 },
          { str: 'Elena', x: 240, y: 690 },
          { str: '123 Main St', x: 430, y: 690 },
          { str: '2029', x: 291, y: 650 },
          // Empty cohort after 2029 because rows are inside an embedded raster image!
        ],
      },
      {
        pageNumber: 10,
        items: [
          { str: 'Precinct J', x: 50, y: 740 },
          { str: '2029', x: 291, y: 710 },
          // Merged surname + given name inside one single text cell at x=146:
          { str: 'Chen, Marcus*', x: 146, y: 690 },
          { str: '200 Oak Ave 781-555-0199', x: 430, y: 690 },
        ],
      },
      {
        pageNumber: 11,
        items: [
          { str: 'At-Large Members', x: 50, y: 740 },
          { str: '2028', x: 291, y: 710 },
          { str: 'Brooks', x: 146, y: 690 },
          { str: 'Devon', x: 240, y: 690 },
        ],
      },
    ];

    // Without OCR hook: image-only cohort MUST emit explicit image_ocr_needed alarm (never silent drop!).
    const withoutOcr = await parseNeedhamRtmPages(pages, {
      sourceUrl: 'https://needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026',
      readOn: READ_ON,
    });
    expect(
      withoutOcr.diagnostics.some(
        (d) => d.flag === 'image_ocr_needed' && d.precinct === 'A' && d.cohortYear === 2029,
      ),
    ).toBe(true);
    expect(
      withoutOcr.diagnostics.some((d) => d.flag === 'merged_cell_repaired' && d.precinct === 'J'),
    ).toBe(true);
    // At-Large ex-officio member must be excluded.
    expect(withoutOcr.rows.some((r) => r.holder?.full === 'Devon Brooks')).toBe(false);
    // Precinct A (Elena Rostova) and Precinct J merged cell (Marcus Chen) extracted with zero PII.
    expect(withoutOcr.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Precinct A', 'Elena Rostova', '2027'],
      ['Precinct J', 'Marcus Chen', '2029'],
    ]);
    for (const row of withoutOcr.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    // With injectable ocrFn: recovers the embedded-image 2029 cohort in Precinct A.
    const withOcr = await parseNeedhamRtmPages(pages, {
      sourceUrl: 'https://needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026',
      readOn: READ_ON,
      ocrFn: (req) => {
        expect(req.precinctHint).toBe('A');
        expect(req.cohortYearHint).toBe(2029);
        return Promise.resolve([
          { precinct: 'A', name: 'Nair, Priya', termEndYear: 2029 },
          { precinct: 'A', name: null, vacant: true, termEndYear: 2029 },
        ]);
      },
    });
    expect(withOcr.diagnostics.some((d) => d.flag === 'image_ocr_needed')).toBe(false);
    expect(
      withOcr.rows.some(
        (r) => r.seat === 'Precinct A' && r.holder?.full === 'Priya Nair' && r.termEnd === '2029',
      ),
    ).toBe(true);
    expect(
      withOcr.rows.some((r) => r.seat === 'Precinct A' && r.vacant === true && r.holder === null),
    ).toBe(true);
  });

  it('enforces Stoughton 270-degree rotated scan guard, handles Precint typo, dual-pass OCR holds, and explicit vacancies', async () => {
    // 270-degree rotated text transform matrix: [0, -1, 1, 0, x, y] -> atan2(-1, 0) = 270 deg.
    const rotatedPage: MaRtmPdfPage = {
      pageNumber: 1,
      pageWidth: 612,
      pageHeight: 792,
      items: [
        // Under 270 deg normalization: upright_x = maxY - y, upright_y = x.
        // Row 1 (highest upright_y -> x = 500): "Precint 1"
        { str: 'Precint 1', x: 500, y: 740, transform: [0, -1, 1, 0, 500, 740] },
        // Row 2 (x = 460): "1 Hannah Kim 123 Main St 2028"
        { str: '1', x: 460, y: 740, transform: [0, -1, 1, 0, 460, 740] },
        { str: 'Kim, Hannah', x: 460, y: 680, transform: [0, -1, 1, 0, 460, 680] },
        { str: '123 Main St', x: 460, y: 520, transform: [0, -1, 1, 0, 460, 520] },
        { str: '2028', x: 460, y: 400, transform: [0, -1, 1, 0, 460, 400] },
        // Row 3 (x = 420): "107 Vacant 2028"
        { str: '107', x: 420, y: 740, transform: [0, -1, 1, 0, 420, 740] },
        { str: 'Vacant', x: 420, y: 680, transform: [0, -1, 1, 0, 420, 680] },
        { str: '2028', x: 420, y: 400, transform: [0, -1, 1, 0, 420, 400] },
      ],
    };

    expect(detectPdfRotation(rotatedPage)).toBe(270);
    const normalized = normalizeRotatedPdfItems(rotatedPage.items, 270, {
      width: 612,
      height: 792,
    });
    expect(normalized[0]?.y).toBe(500);

    // Also include a pure image-only 270-degree scanned page with dual-pass OCR disagreement check.
    const scannedPage: MaRtmPdfPage = {
      pageNumber: 2,
      rotation: 270,
      items: [],
    };

    const out = await parseStoughtonRtmPages([rotatedPage, scannedPage], {
      sourceUrl: 'https://stoughton.org/DocumentCenter/View/7126/TMM-Reps',
      readOn: READ_ON,
      ocrFn: (req) => {
        expect(req.rotation).toBe(270);
        return Promise.resolve([
          {
            precinct: '2',
            name: 'Samuel Ortiz',
            secondPassName: 'Samuel Ortiz',
            termEndYear: 2027,
            seatNumber: 22,
          },
          {
            precinct: '2',
            name: 'Tessa Reid',
            secondPassName: 'Tessa Reed',
            termEndYear: 2029,
            seatNumber: 23,
          },
        ]);
      },
    });

    expect(out.rows.map((r) => [r.seat, r.holder?.full ?? 'VACANT', r.termEnd])).toEqual([
      ['Precinct 1', 'Hannah Kim', '2028'],
      ['Precinct 1', 'VACANT', '2028'],
      ['Precinct 2', 'Samuel Ortiz', '2027'],
    ]);
    // Disputed dual-pass OCR reading is held and never emitted as a sitting member.
    expect(out.heldCount).toBe(1);
    expect(out.rows.some((r) => r.holder?.full === 'Tessa Reid')).toBe(false);
    expect(out.diagnostics.some((d) => d.flag === 'ocr_disagreement_hold')).toBe(true);
    for (const row of out.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('applies town-specific guards for Burlington, Walpole, Swampscott, Milford, Natick, and Chelmsford', () => {
    // 1. Burlington: excludes Member Since column (2018) and extracts actual Term End (2028) + explicit vacancy.
    const burlington = parseMaRtmRosterDocument(
      'burlington',
      ['Precinct 1', 'Jordan Vance\t123 Main St\t2018\t2028', 'Vacant\t\t\t2027'].join('\n'),
      { sourceUrl: 'https://www.burlington.org/DocumentCenter/View/884/Members', readOn: READ_ON },
    );
    expect(burlington.rows).toHaveLength(2);
    expect(burlington.rows[0]?.termEnd).toBe('2028');
    expect(burlington.rows[1]?.vacant).toBe(true);

    // 2. Walpole: joins "Elected -" + "Caucus" continuation line and holds rows missing oath date.
    const walpole = parseMaRtmRosterDocument(
      'walpole',
      [
        'Precinct 3',
        'Foster\tCaleb\t200 Oak Ave\tElected -\t05/12/2025\t06/30/2028',
        'Caucus',
        'Patel\tNadia\t300 Pine Rd\tElected\t\t06/30/2029',
      ].join('\n'),
      { sourceUrl: 'https://www.walpole-ma.gov/923/Current-RTM-Roster', readOn: READ_ON },
    );
    expect(walpole.namedCount).toBe(1);
    expect(walpole.heldCount).toBe(1);
    expect(walpole.rows[0]?.holder?.full).toBe('Caleb Foster');
    expect(walpole.rows[0]?.termEnd).toBe('2028-06-30');
    expect(walpole.rows[0]?.quote).toContain('Elected - Caucus');
    expect(walpole.diagnostics.some((d) => d.flag === 'missing_oath_hold')).toBe(true);

    // 3. Swampscott: distinguishes pending vacancy and strips meeting attendance columns.
    const swampscott = parseMaRtmRosterDocument(
      'swampscott',
      [
        '1\tBrooks\tOwen\t123 Main St\t2029\tPresent\tPresent',
        '1\tVACANCY PENDING\t\t\t2027\t\t',
      ].join('\n'),
      { sourceUrl: 'https://www.swampscottma.gov/DocumentCenter/View/8246', readOn: READ_ON },
    );
    expect(swampscott.rows).toHaveLength(2);
    expect(swampscott.rows[0]?.holder?.full).toBe('Owen Brooks');
    expect(swampscott.rows[1]?.vacant).toBe(true);

    // 4. Milford: reads Terms Expiring headings, excludes At-Large section, surfaces shortfall.
    const milford = parseMaRtmRosterDocument(
      'milford',
      [
        'Precinct 2',
        'Terms Expiring 2027',
        'Elena Rostova 123 Main St',
        'At-Large Members',
        'Devon Brooks',
      ].join('\n'),
      {
        sourceUrl: 'https://milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members',
        readOn: READ_ON,
      },
    );
    expect(milford.rows).toHaveLength(1);
    expect(milford.rows[0]?.holder?.full).toBe('Elena Rostova');
    expect(milford.rows[0]?.termEnd).toBe('2027');
    expect(milford.diagnostics.some((d) => d.flag === 'shortfall_visible')).toBe(true);

    // 5. Natick: trusts printed Fall 2026 header over stale URL slug, holds 2026 expired row, preserves vacancies.
    const natick = parseMaRtmRosterDocument(
      'natick',
      [
        'Fall 2026',
        'Prec\tTerm\tFirst Name\tLast Name',
        '1\t2027\tVACANT\t',
        '7\t2026\tMarcus\tChen',
        '7\t2029\tPriya\tNair\t300 Pine Rd 508-555-0142',
      ].join('\n'),
      {
        sourceUrl:
          'https://www.natickma.gov/DocumentCenter/View/19476/TMM-List--Master-Spring-2025',
        readOn: READ_ON,
      },
    );
    expect(natick.asOf).toBe('Fall 2026');
    expect(natick.heldCount).toBe(1);
    expect(natick.vacantCount).toBe(1);
    expect(natick.namedCount).toBe(1);
    expect(natick.rows.some((r) => r.holder?.full === 'Marcus Chen')).toBe(false);
    expect(
      natick.rows.some((r) => r.holder?.full === 'Priya Nair' && r.seat === 'Precinct 7'),
    ).toBe(true);

    // 6. Chelmsford: transposed x-coordinate page reads exact ISO dates above "Term Expiration" label.
    const chelmsfordPage: MaRtmPdfPage = {
      pageNumber: 1,
      items: [
        { str: '04/06/2027', x: 100, y: 700 },
        { str: '04/03/2029', x: 200, y: 700 },
        { str: 'Term Expiration', x: 50, y: 680 },
        { str: 'Clara', x: 100, y: 660 },
        { str: '', x: 200, y: 660 },
        { str: 'Bennett', x: 100, y: 640 },
        { str: 'Vacant', x: 200, y: 640 },
        { str: '5', x: 100, y: 620 },
        { str: '5', x: 200, y: 620 },
        { str: 'September 11, 2026', x: 50, y: 600 },
        { str: 'Precinct', x: 50, y: 580 },
      ],
    };
    const chelmsford = parseChelmsfordTransposedPage(chelmsfordPage, {
      sourceUrl:
        'https://www.chelmsfordma.gov/DocumentCenter/View/5815/Town-Meeting-Elected-Officials---Precinct-List---Current',
      readOn: READ_ON,
    });
    expect(chelmsford.asOf).toBe('2026-09-11');
    expect(chelmsford.rows.map((r) => [r.seat, r.holder?.full ?? 'VACANT', r.termEnd])).toEqual([
      ['Precinct 5', 'Clara Bennett', '2027-04-06'],
      ['Precinct 5', 'VACANT', '2029-04-03'],
    ]);
  });

  it('runs readMaRtmRosters end-to-end for HTML and PDF rosters with zero PII leakage', async () => {
    const billericaTown = MA_RTM_TOWNS.find((t) => t.id === 'billerica');
    const winchesterTown = MA_RTM_TOWNS.find((t) => t.id === 'winchester');
    expect(billericaTown).toBeDefined();
    expect(winchesterTown).toBeDefined();
    if (billericaTown === undefined || winchesterTown === undefined) return;

    const htmlBody = `
      <html><body>
        <h2>Precinct ONE</h2>
        <table>
          <tr><th>Seat</th><th>Member</th><th>Address</th><th>Term</th></tr>
          <tr><td>1</td><td>Jordan Vance</td><td>123 Main St, Billerica MA 01821</td><td>2028</td></tr>
          <tr><td>2</td><td>Vacant</td><td></td><td>2027</td></tr>
        </table>
      </body></html>
    `;
    const pdfBytes = new TextEncoder().encode('%PDF-1.4 synthetic-winchester');
    const ctx = mockCtx({
      [billericaTown.url]: htmlBody,
      [winchesterTown.url]: pdfBytes,
    });

    const out = await readMaRtmRosters(ctx, {
      towns: [billericaTown, winchesterTown],
      extractPdfPages: () =>
        Promise.resolve([
          {
            pageNumber: 1,
            items: [],
            text: 'Precinct 1\nElena Rostova\t200 Oak Ave, r@example.invalid\t2029',
          },
        ]),
    });

    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.rows).toHaveLength(3);
      expect(
        out.rows.map((r) => [r.unit.name, r.seat, r.holder?.full ?? 'VACANT', r.termEnd]),
      ).toEqual([
        ['Billerica', 'Precinct 1', 'Jordan Vance', '2028'],
        ['Billerica', 'Precinct 1', 'VACANT', '2027'],
        ['Winchester', 'Precinct 1', 'Elena Rostova', '2029'],
      ]);
      for (const row of out.rows) {
        expect(rowCarriesContact(row)).toBe(false);
        expect(row.quote).not.toContain('123 Main St');
        expect(row.quote).not.toContain('200 Oak Ave');
        expect(row.quote).not.toContain('example.invalid');
      }
    }
  });
});
