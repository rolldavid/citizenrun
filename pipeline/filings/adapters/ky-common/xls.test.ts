import { describe, expect, it } from 'vitest';
import { writeXls } from './xls-writer.ts';
import { XlsFormatError, compoundStream, isCompoundFile, readXlsRows } from './xls.ts';

const ROWS = [
  ['County', 'Last Name', 'Office', 'District'],
  ['ADAIR', 'Example', 'MAGISTRATE / JUSTICE OF THE PEACE', '4'],
  ['KENTON', 'Sample', 'COUNTY CLERK', ''],
];

describe('the legacy workbook reader', () => {
  it('reads the text cells of the first worksheet in row order', () => {
    expect(readXlsRows(writeXls(ROWS))).toEqual([
      ['County', 'Last Name', 'Office', 'District'],
      ['ADAIR', 'Example', 'MAGISTRATE / JUSTICE OF THE PEACE', '4'],
      // A trailing empty cell is not written, so the row ends at its last filled cell.
      ['KENTON', 'Sample', 'COUNTY CLERK'],
    ]);
  });

  it('reads NUMBER, RK and MULRK number cells as their text', () => {
    const rows = [
      ['Office', 'District', 'Seats'],
      ['A', 17, 3],
    ];
    for (const numbers of ['number', 'rk', 'mulrk'] as const) {
      expect(readXlsRows(writeXls(rows, { numbers }))).toEqual([
        ['Office', 'District', 'Seats'],
        ['A', '17', '3'],
      ]);
    }
    expect(readXlsRows(writeXls([['x', 1.5]]))).toEqual([['x', '1.5']]);
  });

  it('reads shared strings split across CONTINUE records', () => {
    const long = 'SOIL AND WATER CONSERVATION DISTRICT SUPERVISOR';
    const rows = [['Office'], ...Array.from({ length: 12 }, (_, i) => [`${long} ${String(i)}`])];
    expect(readXlsRows(writeXls(rows, { maxRecord: 61 }))).toEqual(rows);
  });

  it('reads a workbook held in the mini stream', () => {
    const bytes = writeXls(ROWS.slice(0, 2), { mini: true });
    expect(readXlsRows(bytes)).toEqual(ROWS.slice(0, 2));
  });

  it('gives no rows for a workbook with no cells', () => {
    expect(readXlsRows(writeXls([]))).toEqual([]);
  });

  it('keeps an empty row between filled rows', () => {
    expect(readXlsRows(writeXls([['a'], [], ['b']]))).toEqual([['a'], [], ['b']]);
  });

  it('refuses a body that is not a compound file', () => {
    const page = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(isCompoundFile(page)).toBe(false);
    expect(() => readXlsRows(page)).toThrow(XlsFormatError);
  });

  it('refuses a compound file with no workbook stream', () => {
    const bytes = writeXls(ROWS);
    expect(() => compoundStream(bytes, ['Book'])).toThrow(XlsFormatError);
  });

  it('refuses a truncated workbook', () => {
    const bytes = writeXls(ROWS);
    expect(() => readXlsRows(bytes.subarray(0, 1024))).toThrow(XlsFormatError);
  });
});
