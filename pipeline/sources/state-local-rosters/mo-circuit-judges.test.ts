import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { MO_ROSTER_PDF_URL, parseMoCircuitPages, type MoPdfItem } from './mo-circuit-judges.ts';

const SAMPLE_PAGES: readonly (readonly MoPdfItem[])[] = [
  [
    { x: 36, y: 584, fontName: 'bold', str: 'Circuit' },
    { x: 72, y: 584, fontName: 'bold', str: 'Name, County, Office Address and Telephone Number' },
    {
      x: 36,
      y: 566,
      fontName: 'bold',
      str: 'No. 1, Alice A. Example, (Clark, Schuyler, Scotland), Courthouse, (555) 010-1000',
    },
    {
      x: 84,
      y: 546,
      fontName: 'reg',
      str: 'Robert B. Sample, (Clark), Courthouse, 100 Main St., (555) 010-1001',
    },
    {
      x: 36,
      y: 518,
      fontName: 'bold',
      str: 'No. 5, Maria C. Tester, Div. 1, (Andrew, Buchanan), Courthouse, (555) 010-1002',
    },
    { x: 96, y: 498, fontName: 'bold', str: 'Thomas D. River,' },
    {
      x: 160,
      y: 498,
      fontName: 'reg',
      str: 'Div. 2, (Andrew, Buchanan), Courthouse, (555) 010-1003',
    },
    {
      x: 96,
      y: 478,
      fontName: 'reg',
      str: 'Joanne E. Valley, Div. 5, (Buchanan), Courthouse, (555) 010-1004',
    },
  ],
  [{ x: 36, y: 584, fontName: 'bold', str: 'Alphabetical List of Missouri Judges' }],
];

describe('parseMoCircuitPages', () => {
  it('separates bold Circuit Judges from regular Associate Circuit Judges without contact PII', () => {
    const parsed = parseMoCircuitPages(SAMPLE_PAGES, {
      sourceUrl: MO_ROSTER_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full, r.role]),
    ).toEqual([
      [
        'Associate Circuit Judge, Buchanan County',
        'county',
        'Buchanan County',
        'Joanne E. Valley',
        'Associate Circuit Judge',
      ],
      [
        'Associate Circuit Judge, Clark County',
        'county',
        'Clark County',
        'Robert B. Sample',
        'Associate Circuit Judge',
      ],
      ['Circuit Judge, Circuit 1', null, 'Missouri', 'Alice A. Example', 'Circuit Judge'],
      [
        'Circuit Judge, Circuit 5, Division 1',
        null,
        'Missouri',
        'Maria C. Tester',
        'Circuit Judge',
      ],
      [
        'Circuit Judge, Circuit 5, Division 2',
        null,
        'Missouri',
        'Thomas D. River',
        'Circuit Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
