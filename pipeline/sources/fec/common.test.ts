import { describe, expect, it } from 'vitest';
import {
  BulkFileError,
  bulkCents,
  cycleSuffix,
  fecBulkUrl,
  fecDate,
  fileNumberOf,
  parsePipeLine,
  readBulkLines,
} from './common.ts';

describe('the FEC bulk helpers', () => {
  it('build the file URL and suffix', () => {
    expect(fecBulkUrl(2026, 'oth26.zip')).toBe(
      'https://www.fec.gov/files/bulk-downloads/2026/oth26.zip',
    );
    expect(cycleSuffix(2026)).toBe('26');
    expect(cycleSuffix(2008)).toBe('08');
  });

  it('split a pipe line only at its expected count', () => {
    expect(parsePipeLine('a|b|c', 3)).toEqual(['a', 'b', 'c']);
    expect(parsePipeLine('a|b', 3)).toBeNull();
    expect(parsePipeLine('a,b|c|', 3)).toEqual(['a,b', 'c', '']);
  });

  it('read dates and whole dollars exactly', () => {
    expect(fecDate('10202026')).toBe('2026-10-20');
    expect(fecDate('02312026')).toBeNull();
    expect(fecDate('')).toBeNull();
    expect(bulkCents('5000')).toBe(500_000);
    expect(bulkCents('-2406')).toBe(-240_600);
    expect(bulkCents('53289529.53')).toBe(5_328_952_953);
    expect(bulkCents('1.5')).toBeNull();
    expect(bulkCents('1,000')).toBeNull();
    expect(bulkCents('')).toBeNull();
    expect(fileNumberOf('2032495')).toBe(2_032_495);
    expect(fileNumberOf('')).toBeNull();
    expect(fileNumberOf('SB23.1')).toBeNull();
  });

  it('count bad rows and fail a file with more than 0.1% of them', async () => {
    const good = Array.from({ length: 1000 }, () => 'a|b');
    const rows: string[] = [];
    expect(
      await readBulkLines(
        'fixture',
        [...good, 'a', ''],
        2,
        (f) => f.join('-'),
        (row) => rows.push(row),
      ),
    ).toEqual({
      rows: 1000,
      badRows: 1,
    });
    expect(rows[0]).toBe('a-b');
    await expect(
      readBulkLines(
        'fixture',
        [...good, 'a', 'b'],
        2,
        (f) => f,
        () => undefined,
      ),
    ).rejects.toMatchObject({
      name: 'BulkFileError',
      reason: 'bulk_field_count',
    });
    await expect(
      readBulkLines(
        'fixture',
        ['a|b', 'x'],
        2,
        (f) => f,
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(BulkFileError);
  });
});
