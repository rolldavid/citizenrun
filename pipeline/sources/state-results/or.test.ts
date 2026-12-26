import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  OR_ABSTRACT_URIS,
  OR_ABSTRACT_URLS,
  SOURCE,
  SOURCE_IDS,
  orAbstractUrl,
  parseOrPages,
} from './or.ts';
import type { PdfTextItem } from './or.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

function item(str: string, x: number, y: number, width = str.length * 6): PdfTextItem {
  return { str, x, y, width };
}

async function buildSyntheticAbstractPdf(
  lines: readonly { text: string; x: number; y: number }[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of lines) {
    page.drawText(line.text, { x: line.x, y: line.y, size: 10, font });
  }
  return doc.save();
}

describe('or-sos-results', () => {
  it('is registered in data/sources.yaml as a certified results host', async () => {
    expect(SOURCE_IDS).toEqual(['or-sos-results']);
    const entry = (await loadSources()).find((e) => e.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'OR', results_host: true, election_night_reads: false });
    expect(SOURCE).toMatchObject({
      id: 'or-sos-results',
      state: 'OR',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('parses general election multi-county, single-county, merged-party, and superscript district tables', () => {
    const page1: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      item('** Elected', 19, 725, 60),
      item('Governor', 275, 701, 60),
      item('**Alpha', 125, 666, 37),
      item('Beta', 218, 666, 27),
      item('Misc.', 300, 666, 28),
      item('County', 36, 653, 33),
      item('Jordan (D) Taylor (R)', 126, 653, 119),
      item('Baker', 36, 640, 26),
      item('1,200', 137, 640, 25),
      item('2,300', 220, 640, 25),
      item('15', 316, 640, 12),
      item('Benton', 36, 626, 32),
      item('4,500', 137, 626, 25),
      item('1,800', 220, 626, 25),
      item('25', 316, 626, 12),
      item('Total', 54, 606, 24),
      item('5,700', 137, 606, 25),
      item('4,100', 220, 606, 25),
      item('40', 316, 606, 12),
    ];
    const page2: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      item('US Representative', 251, 702, 120),
      item('rd', 49, 687, 10),
      item('3', 41, 682, 8),
      item('District', 62, 682, 48),
      item('**Rivera', 150, 654, 42),
      item('Stone', 240, 654, 30),
      item('Misc.', 310, 654, 24),
      item('County', 41, 641, 33),
      item('Casey (D)', 140, 641, 52),
      item('Alex (NA)', 225, 641, 45),
      item('Multnomah', 41, 627, 50),
      item('80,000', 160, 627, 32),
      item('12,000', 238, 627, 32),
      item('210', 316, 627, 18),
    ];
    const page3: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      item('Measure 118', 263, 702, 70),
      item('County', 41, 642, 33),
      item('Yes', 275, 642, 20),
      item('*No', 419, 642, 20),
      item('Baker', 41, 628, 26),
      item('1,000', 270, 628, 25),
      item('4,000', 414, 628, 25),
    ];

    const tallies = parseOrPages([page1, page2, page3]);
    expect(tallies).toEqual([
      {
        contestName: 'Governor',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [
          { name: 'Jordan Alpha', partyText: 'Democratic', votes: 5700, writeIn: false },
          { name: 'Taylor Beta', partyText: 'Republican', votes: 4100, writeIn: false },
        ],
        writeInTotal: 40,
      },
      {
        contestName: 'US Representative',
        jurisdictionText: 'Multnomah',
        districtText: '3rd District',
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [
          { name: 'Alex Stone', partyText: 'Nonaffiliated', votes: 12000, writeIn: false },
          { name: 'Casey Rivera', partyText: 'Democratic', votes: 80000, writeIn: false },
        ],
        writeInTotal: 210,
      },
    ]);
  });

  it('merges primary (cont.) pages and single-county nonpartisan contests', () => {
    const page1: PdfTextItem[] = [
      item('May 21, 2024, Primary Election Abstract of Votes', 123, 739, 280),
      item('* Nominee', 59, 725, 50),
      item('Secretary of State', 256, 697, 100),
      item('Democrat', 59, 670, 50),
      item('*Ellis', 180, 657, 30),
      item('County', 59, 643, 33),
      item('Sam', 185, 643, 25),
      item('Lane', 59, 630, 24),
      item('9,000', 185, 630, 25),
    ];
    const page2: PdfTextItem[] = [
      item('May 21, 2024, Primary Election Abstract of Votes', 123, 739, 280),
      item('Secretary of State', 256, 697, 100),
      item('Democrat (cont.)', 59, 670, 80),
      item('Morgan', 180, 657, 35),
      item('Misc.', 260, 657, 25),
      item('County', 59, 643, 33),
      item('Pat', 195, 643, 20),
      item('Lane', 59, 630, 24),
      item('2,500', 190, 630, 25),
      item('30', 273, 630, 12),
    ];
    const page3: PdfTextItem[] = [
      item('May 21, 2024, Primary Election Abstract of Votes', 123, 739, 280),
      item('District Attorney', 260, 697, 90),
      item('Hood River County', 59, 665, 95),
      item('**Kittson-', 164, 639, 50),
      item('Misc.', 254, 639, 25),
      item('MaQatish', 166, 625, 48),
      item('County', 59, 612, 33),
      item('Rachel', 181, 612, 33),
      item('Hood River', 59, 598, 52),
      item('4,660', 189, 598, 25),
      item('147', 261, 598, 18),
    ];

    const tallies = parseOrPages([page1, page2, page3]);
    expect(tallies).toEqual([
      {
        contestName: 'District Attorney',
        jurisdictionText: 'Hood River',
        districtText: null,
        partyText: null,
        electionLabel: 'Primary Election',
        magnitude: null,
        candidates: [
          { name: 'Rachel Kittson-MaQatish', partyText: null, votes: 4660, writeIn: false },
        ],
        writeInTotal: 147,
      },
      {
        contestName: 'Secretary of State',
        jurisdictionText: 'Lane',
        districtText: null,
        partyText: 'Democratic',
        electionLabel: 'Primary Election',
        magnitude: null,
        candidates: [
          { name: 'Pat Morgan', partyText: 'Democratic', votes: 2500, writeIn: false },
          { name: 'Sam Ellis', partyText: 'Democratic', votes: 9000, writeIn: false },
        ],
        writeInTotal: 30,
      },
    ]);
  });

  it('lists archived dates, downloads PDFs, and verifies certified PDF banners', async () => {
    const pdfBytes = await buildSyntheticAbstractPdf([
      { text: 'November 5, 2024, General Election Abstract of Votes', x: 105, y: 739 },
      { text: '** Elected', x: 41, y: 722 },
      { text: 'Attorney General', x: 255, y: 702 },
      { text: '**Alpha', x: 180, y: 667 },
      { text: 'Misc.', x: 270, y: 667 },
      { text: 'County', x: 41, y: 654 },
      { text: 'Jordan (D)', x: 170, y: 654 },
      { text: 'Baker', x: 41, y: 641 },
      { text: '3,210', x: 188, y: 641 },
      { text: '12', x: 280, y: 641 },
    ]);
    const url2024 = orAbstractUrl('2024-11-05');
    expect(url2024).toContain(OR_ABSTRACT_URIS['2024-11-05']);
    const url2026 = orAbstractUrl('2026-11-03');
    expect(url2026).toBe(OR_ABSTRACT_URLS['2026-11-03']);

    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === url2024 || url === url2026) {
        return { kind: 'body', contentType: 'application/pdf', body: pdfBytes };
      }
      return undefined;
    });

    const dates = await SOURCE.listDates(ctx);
    expect(dates).toEqual(
      [...new Set([...Object.keys(OR_ABSTRACT_URIS), ...Object.keys(OR_ABSTRACT_URLS)])].sort(),
    );
    expect(dates).toContain('2026-11-03');
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({ date: '2024-11-05', url: url2024 });
    const stored2026 = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored2026).toMatchObject({ date: '2026-11-03', url: url2026 });
    expect(fetcher.requests).toHaveLength(2);

    const parsed = await SOURCE.parse(pdfBytes, '2024-11-05');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      contestName: 'Attorney General',
      candidates: [{ name: 'Jordan Alpha', partyText: 'Democratic', votes: 3210, writeIn: false }],
      writeInTotal: 12,
    });
    expect(await SOURCE.certifiedStored?.(stored as StoredExport, pdfBytes)).toBe(true);

    const unofficialPdf = await buildSyntheticAbstractPdf([
      { text: 'Unofficial Election Night Summary', x: 105, y: 739 },
    ]);
    expect(await SOURCE.certifiedStored?.(stored as StoredExport, unofficialPdf)).toBe(false);
  });

  it('rejects non-PDF bytes with ResultsFormatError', async () => {
    const raw = new TextEncoder().encode('not a pdf');
    await expect(SOURCE.parse(raw, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });

  it('preserves judicial districts across Position subheadings, merges (cont.) pages, and resets on new offices', () => {
    const page1: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      item('Judge of the Circuit Court', 220, 701, 140),
      item('4th District', 36, 682, 55),
      item('Position 12', 36, 668, 55),
      item('**Alpha', 140, 650, 35),
      item('Misc.', 230, 650, 28),
      item('County', 36, 636, 33),
      item('Alex', 140, 636, 25),
      item('Multnomah', 36, 622, 50),
      item('1,000', 140, 622, 25),
      item('10', 230, 622, 12),
      item('Position 15', 36, 595, 55),
      item('**Beta', 140, 577, 35),
      item('Misc.', 230, 577, 28),
      item('County', 36, 563, 33),
      item('Blair', 140, 563, 25),
      item('Multnomah', 36, 549, 50),
      item('800', 140, 549, 20),
      item('5', 230, 549, 10),
    ];
    const page2: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      item('Position 15 (cont.)', 36, 682, 95),
      item('**Beta', 140, 664, 35),
      item('Misc.', 230, 664, 28),
      item('County', 36, 650, 33),
      item('Blair', 140, 650, 25),
      item('Clackamas', 36, 636, 50),
      item('200', 140, 636, 20),
      item('3', 230, 636, 10),
    ];
    const page3: PdfTextItem[] = [
      item('November 5, 2024, General Election Abstract of Votes', 105, 739, 320),
      // New office heading resets currentBaseDistrict so district does not leak.
      item('Judge of the Supreme Court', 220, 701, 140),
      item('Position 3', 36, 680, 55),
      item('**Gamma', 140, 662, 35),
      item('Misc.', 230, 662, 28),
      item('County', 36, 648, 33),
      item('Casey', 140, 648, 25),
      item('Baker', 36, 634, 26),
      item('400', 140, 634, 20),
      item('2', 230, 634, 10),
    ];
    const tallies = parseOrPages([page1, page2, page3]);
    expect(tallies.map((t) => [t.contestName, t.districtText, t.candidates[0]?.votes])).toEqual([
      ['Judge of the Circuit Court', '4th District, Position 15', 1000],
      ['Judge of the Circuit Court', '4th District, Position 12', 1000],
      ['Judge of the Supreme Court', 'Position 3', 400],
    ]);
  });
});
