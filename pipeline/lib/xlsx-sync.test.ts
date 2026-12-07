import { describe, expect, it } from 'vitest';
import { XlsxFormatError, writeXlsx } from './xlsx.ts';
import { readFirstSheetSync, readSheetsSync } from './xlsx-sync.ts';

describe('readFirstSheetSync', () => {
  it('reads the first sheet as written, with gaps as null and empty rows left out', async () => {
    const workbook = await writeXlsx([
      {
        name: 'List',
        rows: [
          ['Office', 'Candidate', 'Party', 'City'],
          ['Governor', 'Fixture "Fix" Person, Jr.', 'Independent', 'Testville'],
          ['Office B', 'Other Person', null, 'Testville'],
          [null, null, null, null],
          ['Office C', 12, 3.5, null],
        ],
      },
      { name: 'Second', rows: [['not read']] },
    ]);
    expect(readFirstSheetSync(workbook)).toEqual([
      ['Office', 'Candidate', 'Party', 'City'],
      ['Governor', 'Fixture "Fix" Person, Jr.', 'Independent', 'Testville'],
      ['Office B', 'Other Person', null, 'Testville'],
      ['Office C', '12', '3.5'],
    ]);
  });

  it('refuses bytes that are not a workbook', () => {
    expect(() => readFirstSheetSync(new TextEncoder().encode('<html>blocked</html>'))).toThrow(
      XlsxFormatError,
    );
  });
});

describe('readSheetsSync', () => {
  it('reads every sheet in workbook order with its name, and stops at the limit', async () => {
    const workbook = await writeXlsx([
      {
        name: 'General Election Candidates',
        rows: [
          ['Office', 'Candidate Name'],
          ['Governor', 'Fixture Person'],
        ],
      },
      {
        name: 'Judicial Retention',
        rows: [
          ['Office', 'Judge (Ballot Name)'],
          ['Judge', 'Other Person'],
        ],
      },
    ]);
    expect(readSheetsSync(workbook)).toEqual([
      {
        name: 'General Election Candidates',
        rows: [
          ['Office', 'Candidate Name'],
          ['Governor', 'Fixture Person'],
        ],
      },
      {
        name: 'Judicial Retention',
        rows: [
          ['Office', 'Judge (Ballot Name)'],
          ['Judge', 'Other Person'],
        ],
      },
    ]);
    expect(readSheetsSync(workbook, 1).map((sheet) => sheet.name)).toEqual([
      'General Election Candidates',
    ]);
  });
});
