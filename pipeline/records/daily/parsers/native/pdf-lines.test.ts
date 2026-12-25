import { describe, expect, it } from 'vitest';
import { fixturePdf } from '../../../../__fixtures__/s06/zz-pdf.ts';
import { PDF_COLUMN_GAP_PTS, buildPdfItemLines, pdfItemLines, pdfItemPages } from './pdf-lines.ts';

describe('buildPdfItemLines', () => {
  it('groups items by baseline, sorts left to right, and joins with tabs by default', () => {
    const lines = buildPdfItemLines([
      { x: 200, y: 700, width: 60, text: 'District 1' },
      { x: 50, y: 700, width: 40, text: 'Jane' },
      { x: 93, y: 700, width: 50, text: 'Sample' },
      { x: 50, y: 680, width: 80, text: 'John Doe' },
      { x: 200, y: 680, width: 60, text: 'District 2' },
    ]);
    expect(lines).toEqual(['Jane\tSample\tDistrict 1', 'John Doe\tDistrict 2']);
  });

  it('joins items closer than joinGapPts with a space while keeping tabs between columns', () => {
    const lines = buildPdfItemLines(
      [
        { x: 50, y: 700, width: 40, text: 'Jane' },
        // Gap is 93 - (50 + 40) = 3pt < 9pt: same name, join with space.
        { x: 93, y: 700, width: 50, text: 'Sample' },
        // Gap is 200 - (93 + 50) = 57pt >= 9pt: new column, join with tab.
        { x: 200, y: 700, width: 60, text: 'District 1' },
        { x: 50, y: 680, width: 80, text: 'John Doe' },
        { x: 200, y: 680, width: 60, text: 'District 2' },
      ],
      PDF_COLUMN_GAP_PTS,
    );
    expect(lines).toEqual(['Jane Sample\tDistrict 1', 'John Doe\tDistrict 2']);
  });
});

describe('pdfItemPages and pdfItemLines', () => {
  it('reads every page separately and preserves page breaks', async () => {
    const bytes = fixturePdf(['Council Member Jane Sample', 'District 2 John Doe']);
    const pages = await pdfItemPages(bytes, { joinGapPts: PDF_COLUMN_GAP_PTS });
    expect(pages.pages).toBe(2);
    expect(pages.pageTexts).toHaveLength(2);
    expect(pages.pageTexts[0]).toContain('Council Member Jane Sample');
    expect(pages.pageTexts[1]).toContain('District 2 John Doe');

    const joined = await pdfItemLines(bytes, { joinGapPts: PDF_COLUMN_GAP_PTS });
    expect(joined).toContain('\f');
    expect(joined).toContain('Council Member Jane Sample');
    expect(joined).toContain('District 2 John Doe');
  });
});
