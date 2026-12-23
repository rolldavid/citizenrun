// Synthetic unit tests for geometric PDF column-firewall stripping, multi-column vertical gutter
// splitting, and deterministic reading-order line assembly.
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { assembleReadingLines, splitColumnsByX, stripRightColumns } from './pdf-columns.ts';
import type { PositionedPdfItem } from './pdf-columns.ts';

describe('stripRightColumns', () => {
  it('strips right-hand Staff/Address/Email/Phone columns by geometry while keeping full-width section headings', () => {
    const page: PositionedPdfItem[] = [
      // Full-width section heading placed past the right-column cutoff -> preserved by keepHeading.
      { x: 320, y: 760, str: 'Meadow County Conservation District', width: 200 },
      // Left official column header & rows.
      { x: 40, y: 720, str: 'Board Of Supervisors', width: 120 },
      { x: 40, y: 700, str: 'CHAIRPERSON', width: 70 },
      { x: 120, y: 700, str: 'Avery Quill, Cedarville', width: 120 },
      { x: 40, y: 682, str: 'TREASURER', width: 65 },
      { x: 120, y: 682, str: 'Blake Marrow, Oakton', width: 120 },
      // Right-hand staff & contact column on the exact same horizontal baselines.
      { x: 340, y: 720, str: 'Staff', width: 35 },
      { x: 340, y: 700, str: 'District Manager: Casey Ledger', width: 150 },
      { x: 340, y: 682, str: '125 Pine Street, Suite 100', width: 145 },
      { x: 340, y: 664, str: 'office@meadowcd.example.gov', width: 155 },
      { x: 340, y: 646, str: '(555) 012-3456', width: 85 },
    ];

    const result = stripRightColumns(page, {
      leftAnchorPattern: /^Board\s+Of\s+Supervisors\s*:?$/iu,
      minColumnGap: 120,
      keepHeading: (text) => /County\s+Conservation\s+District$/iu.test(text),
    });

    expect(result.cutoffX).toBe(335);
    expect(result.matchedMarkers).toEqual(['Staff']);
    expect(result.strippedCount).toBe(5);

    const lines = assembleReadingLines(result.items);
    expect(lines).toEqual([
      'Meadow County Conservation District',
      'Board Of Supervisors',
      'CHAIRPERSON Avery Quill, Cedarville',
      'TREASURER Blake Marrow, Oakton',
    ]);
    for (const line of lines) {
      expect(looksPersonal(line), `PII leaked into line: ${line}`).toBe(false);
    }
  });

  it('supports explicit cutoffX stripping for tabular rosters with right-hand Address columns', () => {
    const page: PositionedPdfItem[] = [
      { x: 40, y: 720, str: 'Precinct', width: 50 },
      { x: 190, y: 720, str: 'Party', width: 35 },
      { x: 265, y: 720, str: 'Name', width: 40 },
      { x: 410, y: 720, str: 'Address', width: 55 },
      { x: 40, y: 700, str: '101 North Ward', width: 85 },
      { x: 190, y: 700, str: 'REP', width: 25 },
      { x: 265, y: 700, str: 'Dana Okafor-Reyes', width: 105 },
      { x: 410, y: 700, str: '402 Elm Road, North Ward', width: 130 },
      { x: 40, y: 682, str: '102 South Ward', width: 85 },
      { x: 190, y: 682, str: 'REP', width: 25 },
      { x: 265, y: 682, str: 'Emery Vance', width: 80 },
      { x: 408, y: 682, str: 'P.O. Box 904', width: 70 },
    ];

    const result = stripRightColumns(page, { cutoffX: 410, margin: 5 });
    expect(result.cutoffX).toBe(405);
    expect(result.strippedCount).toBe(3);

    const lines = assembleReadingLines(result.items);
    expect(lines).toEqual([
      'Precinct Party Name',
      '101 North Ward REP Dana Okafor-Reyes',
      '102 South Ward REP Emery Vance',
    ]);
    for (const line of lines) {
      expect(looksPersonal(line)).toBe(false);
    }
  });

  it('never preserves a heading that itself contains personal contact data', () => {
    const page: PositionedPdfItem[] = [
      { x: 40, y: 720, str: 'Commissioner Harper Lune', width: 140 },
      { x: 350, y: 720, str: 'Email', width: 40 },
      { x: 350, y: 700, str: 'Contact: hlune@county.example.gov', width: 180 },
    ];

    const result = stripRightColumns(page, {
      keepHeading: () => true,
    });

    expect(result.strippedCount).toBe(1);
    expect(assembleReadingLines(result.items).join(' ')).not.toContain('@');
  });

  it('leaves pages untouched when no forbidden right-hand marker is present', () => {
    const page: PositionedPdfItem[] = [
      { x: 40, y: 720, str: 'District 1', width: 50 },
      { x: 140, y: 720, str: 'Kendall Ashby', width: 85 },
    ];
    const result = stripRightColumns(page);
    expect(result.cutoffX).toBeNull();
    expect(result.strippedCount).toBe(0);
    expect(result.items).toHaveLength(2);
  });
});

describe('splitColumnsByX', () => {
  it('splits a two-column directory along its natural vertical gutter without interleaving rows', () => {
    const twoCol: PositionedPdfItem[] = [
      // Left column (x: 40..200)
      { x: 40, y: 720, str: 'Alder County', width: 80 },
      { x: 40, y: 700, str: 'Logan Reese', width: 85 },
      { x: 40, y: 682, str: 'Morgan Ellery', width: 90 },
      // Right column (x: 320..470)
      { x: 320, y: 720, str: 'Birch County', width: 80 },
      { x: 320, y: 700, str: 'Quinn Harrow', width: 85 },
      { x: 320, y: 682, str: 'Riley Mercer', width: 85 },
    ];

    const columns = splitColumnsByX(twoCol, { minGap: 60 });
    expect(columns).toHaveLength(2);
    expect(assembleReadingLines(columns[0] ?? [])).toEqual([
      'Alder County',
      'Logan Reese',
      'Morgan Ellery',
    ]);
    expect(assembleReadingLines(columns[1] ?? [])).toEqual([
      'Birch County',
      'Quinn Harrow',
      'Riley Mercer',
    ]);
  });

  it('splits three columns and respects maxColumns by keeping the widest gutters', () => {
    const threeCol: PositionedPdfItem[] = [
      { x: 30, y: 700, str: 'Col One', width: 60 },
      { x: 180, y: 700, str: 'Col Two', width: 60 },
      { x: 390, y: 700, str: 'Col Three', width: 70 },
    ];

    const allThree = splitColumnsByX(threeCol, { minGap: 50 });
    expect(allThree.map((col) => assembleReadingLines(col))).toEqual([
      ['Col One'],
      ['Col Two'],
      ['Col Three'],
    ]);

    // Gap 1: 180 - 90 = 90; Gap 2: 390 - 240 = 150 -> maxColumns: 2 picks Gap 2!
    const cappedTwo = splitColumnsByX(threeCol, { minGap: 50, maxColumns: 2 });
    expect(cappedTwo.map((col) => assembleReadingLines(col))).toEqual([
      ['Col One Col Two'],
      ['Col Three'],
    ]);
  });

  it('supports anchorPattern and ignoreForGutter for pages with full-width banners', () => {
    const page: PositionedPdfItem[] = [
      // Wide page header spanning across the gutter.
      { x: 40, y: 760, str: 'Official County Roster Directory 2026', width: 460 },
      { x: 40, y: 720, str: 'Cedar County', width: 80 },
      { x: 40, y: 700, str: 'Sloane Calder', width: 90 },
      { x: 320, y: 720, str: 'Elm County', width: 75 },
      { x: 320, y: 700, str: 'Tatum Mercer', width: 90 },
    ];

    const viaIgnore = splitColumnsByX(page, {
      minGap: 80,
      ignoreForGutter: (text) => /^Official County Roster/u.test(text),
    });
    expect(viaIgnore).toHaveLength(2);
    expect(assembleReadingLines(viaIgnore[0] ?? [])).toEqual([
      'Official County Roster Directory 2026',
      'Cedar County',
      'Sloane Calder',
    ]);
    expect(assembleReadingLines(viaIgnore[1] ?? [])).toEqual(['Elm County', 'Tatum Mercer']);

    const viaAnchor = splitColumnsByX(page, {
      minGap: 100,
      anchorPattern: /County$/u,
    });
    expect(viaAnchor).toHaveLength(2);
    expect(assembleReadingLines(viaAnchor[1] ?? [])).toEqual(['Elm County', 'Tatum Mercer']);
  });

  it('keeps single-column pages together when no gutter meets minGap', () => {
    const single: PositionedPdfItem[] = [
      { x: 40, y: 720, str: 'District 1', width: 60 },
      { x: 115, y: 720, str: 'Wren Holloway', width: 90 },
      { x: 220, y: 720, str: 'Chair', width: 40 },
    ];
    const columns = splitColumnsByX(single, { minGap: 60 });
    expect(columns).toHaveLength(1);
    expect(assembleReadingLines(columns[0] ?? [])).toEqual(['District 1 Wren Holloway Chair']);
  });
});

describe('assembleReadingLines', () => {
  it('groups baselines within yTolerance into deterministic top-to-bottom, left-to-right lines', () => {
    const items: PositionedPdfItem[] = [
      { x: 140, y: 699, str: 'Quill' },
      { x: 40, y: 701, str: 'Avery' },
      { x: 40, y: 730, str: 'Council Roster' },
      { x: 140, y: 680, str: 'Marrow' },
      { x: 40, y: 681, str: 'Blake' },
      { x: 90, y: 680, str: '   ' },
    ];

    expect(assembleReadingLines(items, 3)).toEqual([
      'Council Roster',
      'Avery Quill',
      'Blake Marrow',
    ]);
  });

  it('composes stripRightColumns + splitColumnsByX + assembleReadingLines with zero PII leakage', () => {
    const page: PositionedPdfItem[] = [
      // Left official column
      { x: 40, y: 720, str: 'District 1', width: 55 },
      { x: 40, y: 700, str: 'Ellis Sterling', width: 85 },
      // Middle official column
      { x: 220, y: 720, str: 'District 2', width: 55 },
      { x: 220, y: 700, str: 'Wren Holloway', width: 90 },
      // Right-hand forbidden contact column
      { x: 430, y: 720, str: 'Phone', width: 40 },
      { x: 430, y: 700, str: '(555) 018-7700', width: 90 },
      { x: 430, y: 682, str: 'clerk@fixture.example.gov', width: 140 },
    ];

    const cleaned = stripRightColumns(page, { minColumnGap: 100 });
    const columns = splitColumnsByX(cleaned.items, { minGap: 60 });
    const allLines = columns.flatMap((col) => assembleReadingLines(col));

    expect(allLines).toEqual(['District 1', 'Ellis Sterling', 'District 2', 'Wren Holloway']);
    for (const line of allLines) {
      expect(looksPersonal(line)).toBe(false);
    }
  });
});
