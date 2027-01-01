import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  OcrToolUnavailableError,
  mergeOverlappingStripLines,
  ocrNeCountyPdfPages,
  parseNeCountyScannedPdf,
  parseNeOcrPass,
  parseNeOcrTwoPass,
  parseTesseractOsdRotation,
  slicePageIntoStripRegions,
} from './ne-county-ocr.ts';
import type { NeOcrPageReading } from './ne-county-ocr.ts';
import {
  buildNeHistoricalScanQueueEntries,
  loadNeFullScanQueue,
  parseNeCountyPdfSummary,
} from './ne-county-results.ts';

async function blankImageOnlyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return doc.save();
}

describe('ne-county-ocr', () => {
  it('detects 0/90/180/270 degree page rotation from Tesseract OSD output', () => {
    expect(
      parseTesseractOsdRotation('Page number: 0\nOrientation in degrees: 0\nRotate: 0\n'),
    ).toBe(0);
    expect(
      parseTesseractOsdRotation('Page number: 0\nOrientation in degrees: 270\nRotate: 90\n'),
    ).toBe(90);
    expect(
      parseTesseractOsdRotation('Page number: 0\nOrientation in degrees: 90\nRotate: 270\n'),
    ).toBe(270);
    expect(
      parseTesseractOsdRotation('Page number: 0\nOrientation in degrees: 180\nRotate: 180\n'),
    ).toBe(180);
    expect(parseTesseractOsdRotation('Orientation in degrees: 270\nScript: Latin\n')).toBe(90);
    expect(parseTesseractOsdRotation('unparseable output')).toBe(0);
  });

  it('slices pages into 5 overlapping horizontal strips and deduplicates boundary lines', () => {
    const regions = slicePageIntoStripRegions(2550, 3300, 5, 0.03);
    expect(regions).toHaveLength(5);
    expect(regions[0]?.top).toBe(0);
    expect(regions[0]?.width).toBe(2550);
    const last = regions[4];
    expect(last).toBeDefined();
    if (last) {
      expect(last.top + last.height).toBe(3300);
    }
    // Adjacent strips overlap vertically so no text line is severed across boundaries.
    for (let i = 0; i < 4; i += 1) {
      const curr = regions[i];
      const next = regions[i + 1];
      expect(curr && next && curr.top + curr.height > next.top).toBe(true);
    }

    const merged = mergeOverlappingStripLines([
      ['Summary Results Report', 'Village of Cedar', 'Vote For 2'],
      ['Village of Cedar', 'Vote For 2', 'Morgan Reed 120', 'Jordan Hale 95'],
      ['Jordan Hale 95', 'Write-In Totals 5', 'Contest Totals 220'],
    ]);
    expect(merged).toEqual([
      'Summary Results Report',
      'Village of Cedar',
      'Vote For 2',
      'Morgan Reed 120',
      'Jordan Hale 95',
      'Write-In Totals 5',
      'Contest Totals 220',
    ]);
  });

  it('accepts sideways-rotated pages when exact Contest Totals proof and two-pass readings agree', () => {
    const pageLines = [
      'Summary Results Report Official Results',
      'November 3, 2026 Antelope County, Nebraska',
      'Village of Orchard Board of Trustees',
      'Vote For 2',
      'TOTAL',
      'Al Day 142',
      'Pat Early 118',
      'Riley Quinn 64',
      'Write-In Totals 6',
      'Total Votes Cast 330',
      'Overvotes 2',
      'Undervotes 18',
      'Contest Totals 350',
      'BOE School District 18',
      'Vote For 3',
      'TOTAL Election Day Early Provisional',
      'Casey Morgan 210 150 55 5',
      'Taylor Brooks 195 140 50 5',
      'Avery Vance 180 130 45 5',
      'Write-In Totals 15 10 5 0',
      'Total Votes Cast 600 430 155 15',
      'Overvotes 0 0 0 0',
      'Undervotes 30 20 10 0',
      'Contest Totals 630 450 165 15',
      'T-H Township Board WP 2',
      'Vote For 1',
      'TOTAL Election Day Early Provisional',
      'Jordan Avery 88 60 25 3',
      'Drew Parker 52 40 10 2',
    ];

    const pages: readonly NeOcrPageReading[] = [
      {
        pageNumber: 1,
        rotationDegrees: 90,
        wholeLines: pageLines,
        stripLines: pageLines,
      },
    ];

    const result = parseNeOcrTwoPass(pages, { county: 'Antelope County' });
    expect(result.status).toBe('ok');
    expect(result.pagesRead).toBe(1);
    expect(result.rotatedPages).toEqual([1]);
    expect(result.withheld).toEqual([]);
    expect(result.tallies).toHaveLength(3);

    const byName = new Map(result.tallies.map((t) => [t.contestName, t] as const));
    const village = byName.get('Village of Orchard Board of Trustees');
    expect(village?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Al Day', 142],
      ['Pat Early', 118],
      ['Riley Quinn', 64],
    ]);
    expect(village?.writeInTotal).toBe(6);

    const boe = byName.get('BOE School District 18');
    expect(boe?.magnitude).toBe(3);
    expect(boe?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Avery Vance', 180],
      ['Casey Morgan', 210],
      ['Taylor Brooks', 195],
    ]);

    const th = byName.get('T-H Township Board WP 2');
    expect(th?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Drew Parker', 52],
      ['Jordan Avery', 88],
    ]);
  });

  it('rejects any contest whose arithmetic proof fails even by 1 vote or lacks a verifiable total', () => {
    const lines = [
      'Summary Results Report Official Results',
      'November 3, 2026 Boone County, Nebraska',
      'Village of Petersburg Board',
      'Vote For 2',
      'TOTAL',
      'Morgan Reed 100',
      'Casey Lane 85',
      'Write-In Totals 5',
      'Overvotes 1',
      'Undervotes 9',
      // True sum is 200, printed Contest Totals is 201 -> MUST be withheld.
      'Contest Totals 201',
      'Village of Primrose Board',
      'Vote For 1',
      'TOTAL',
      'Taylor West 40',
      'Jamie Cole 35',
      // No Contest Totals, no Total Votes Cast, and no 3-channel proof -> MUST be withheld.
      'Village of Cedar Rapids Mayor',
      'Vote For 1',
      'TOTAL',
      'Robin Hayes 120',
      'Samira Patel 95',
      'Write-In Totals 5',
      'Overvotes 0',
      'Undervotes 10',
      'Contest Totals 230',
    ];

    const result = parseNeOcrTwoPass(
      [{ pageNumber: 1, rotationDegrees: 270, wholeLines: lines, stripLines: lines }],
      { county: 'Boone County' },
    );

    expect(result.status).toBe('ok');
    expect(result.rotatedPages).toEqual([1]);
    expect(result.tallies.map((t) => t.contestName)).toEqual(['Village of Cedar Rapids Mayor']);
    expect(result.ocrWithheld.map((w) => [w.contestName, w.reason])).toEqual([
      ['Village of Petersburg Board', 'withheld_arithmetic_mismatch'],
      ['Village of Primrose Board', 'withheld_no_total'],
    ]);
  });

  it('withholds contests when whole-page and 5-strip OCR passes disagree on names or votes', () => {
    const wholeLines = [
      'Summary Results Report Official Results',
      'November 5, 2024 Dixon County, Nebraska',
      'Village of Allen Board',
      'Vote For 1',
      'TOTAL',
      'Alex Mercer 75',
      'Jordan Blair 60',
      'Write-In Totals 5',
      'Overvotes 0',
      'Undervotes 10',
      'Contest Totals 150',
      'Village of Concord Mayor',
      'Vote For 1',
      'TOTAL',
      'Casey Morgan 50',
      'Write-In Totals 2',
      'Overvotes 0',
      'Undervotes 8',
      'Contest Totals 60',
    ];
    const stripLines = [
      'Summary Results Report Official Results',
      'November 5, 2024 Dixon County, Nebraska',
      'Village of Allen Board',
      'Vote For 1',
      'TOTAL',
      // OCR misread surname in strip pass -> disagreement MUST withhold!
      'Alex Merccr 75',
      'Jordan Blair 60',
      'Write-In Totals 5',
      'Overvotes 0',
      'Undervotes 10',
      'Contest Totals 150',
      'Village of Concord Mayor',
      'Vote For 1',
      'TOTAL',
      'Casey Morgan 50',
      'Write-In Totals 2',
      'Overvotes 0',
      'Undervotes 8',
      'Contest Totals 60',
    ];

    const result = parseNeOcrTwoPass(
      [{ pageNumber: 1, rotationDegrees: 0, wholeLines, stripLines }],
      { county: 'Dixon County' },
    );
    expect(result.status).toBe('ok');
    expect(result.tallies.map((t) => t.contestName)).toEqual(['Village of Concord Mayor']);
    expect(result.ocrWithheld).toHaveLength(1);
    expect(result.ocrWithheld[0]?.contestName).toBe('Village of Allen Board');
    expect(result.ocrWithheld[0]?.reason).toBe('withheld_pass_disagreement');
  });

  it('rejects scans whose printed page header says UNOFFICIAL even when the filename claims official', () => {
    const unofficialLines = [
      'Summary Results Report UNOFFICIAL RESULTS',
      'November 3, 2026 Banner County, Nebraska',
      'Banner County School Board',
      'Vote For 2',
      'TOTAL',
      'Morgan Reed 110',
      'Casey Lane 90',
      'Contest Totals 200',
    ];
    const pass = parseNeOcrPass(unofficialLines, { county: 'Banner County' });
    expect(pass.unofficialHeader).toBe(true);
    expect(pass.certification.accepted).toBe(false);
    expect(pass.proved).toEqual([]);

    const twoPass = parseNeOcrTwoPass(
      [
        {
          pageNumber: 1,
          rotationDegrees: 0,
          wholeLines: unofficialLines,
          stripLines: unofficialLines,
        },
      ],
      { county: 'Banner County' },
    );
    expect(twoPass.status).toBe('skipped_unofficial');
    expect(twoPass.tallies).toEqual([]);
  });

  it('drops Yes/No ballot measures while preserving candidate contests', () => {
    const lines = [
      'Summary Results Report Official Results',
      'November 3, 2026 Burt County, Nebraska',
      'Village of Decatur Sales Tax Levy',
      'Vote For 1',
      'TOTAL',
      'Yes 180',
      'No 120',
      'Contest Totals 300',
      'Village of Decatur Mayor',
      'Vote For 1',
      'TOTAL',
      'Morgan Reed 210',
      'Taylor West 90',
      'Contest Totals 300',
    ];
    const result = parseNeOcrTwoPass(
      [{ pageNumber: 1, rotationDegrees: 0, wholeLines: lines, stripLines: lines }],
      { county: 'Burt County' },
    );
    expect(result.skippedBallotQuestions).toBe(1);
    expect(result.tallies.map((t) => t.contestName)).toEqual(['Village of Decatur Mayor']);
  });

  it('throws OcrToolUnavailableError loudly when pdftoppm is missing on PATH', async () => {
    const pdf = await blankImageOnlyPdf();
    await expect(
      ocrNeCountyPdfPages(pdf, { pdftoppmBin: '/nonexistent-ocr-bin/pdftoppm' }),
    ).rejects.toBeInstanceOf(OcrToolUnavailableError);
    await expect(
      parseNeCountyScannedPdf(pdf, {
        county: 'Antelope County',
        ocrOptions: { pdftoppmBin: '/nonexistent-ocr-bin/pdftoppm' },
      }),
    ).rejects.toThrow(/pdftoppm is not installed on PATH/u);
  });

  it('wires ocrFallback into parseNeCountyPdfSummary and generates 2024 historical scan queue entries', async () => {
    const pdf = await blankImageOnlyPdf();
    const withoutFallback = await parseNeCountyPdfSummary(pdf, { county: 'Antelope' });
    expect(withoutFallback.status).toBe('skipped_scan_no_text');

    const lines = [
      'Summary Results Report Official Results',
      'November 3, 2026 Antelope County, Nebraska',
      'Village of Clearwater Board',
      'Vote For 2',
      'TOTAL',
      'Morgan Reed 140',
      'Casey Lane 110',
      'Write-In Totals 4',
      'Overvotes 1',
      'Undervotes 15',
      'Contest Totals 270',
    ];
    const withFallback = await parseNeCountyPdfSummary(pdf, {
      county: 'Antelope',
      ocrFallback: true,
      ocrOptions: {
        runner: () =>
          Promise.resolve([
            { pageNumber: 1, rotationDegrees: 90, wholeLines: lines, stripLines: lines },
          ]),
      },
    });
    expect(withFallback.status).toBe('ok');
    expect(withFallback.usedOcr).toBe(true);
    expect(withFallback.tallies).toHaveLength(1);
    expect(withFallback.tallies[0]?.contestName).toBe('Village of Clearwater Board');

    const entries2024 = buildNeHistoricalScanQueueEntries(2024);
    expect(entries2024).toHaveLength(43);
    expect(entries2024.every((e) => e.election_date === '2024-11-05')).toBe(true);
    expect(entries2024.every((e) => e.batch === 'historical_2024')).toBe(true);
    expect(
      entries2024.some((e) => e.index_slug === 'Box Butte' && e.url.includes('Box%20Butte')),
    ).toBe(true);

    const fullQueue = await loadNeFullScanQueue();
    expect(fullQueue).toHaveLength(44 + 43);
  });
});
