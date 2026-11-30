import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { OTH_FIELDS, readOthLines } from './oth.ts';
import type { OthRow } from './oth.ts';

const FILE = join(import.meta.dirname, '__fixtures__', 'oth26.excerpt.txt');

async function excerptLines(): Promise<string[]> {
  return Buffer.from((await readSavedSample(FILE)).bytes)
    .toString('utf8')
    .split('\n');
}

const FORBIDDEN_KEYS =
  /name|city|state|zip|employer|occupation|memoText|text|tranId|transactionId/i;

describe('the oth reader', () => {
  it('has the 21 columns recorded in the source entry', async () => {
    expect(OTH_FIELDS).toHaveLength(21);
    const entry = (await loadSources()).find((source) => source.id === 'fec-oth');
    expect(entry?.fields).toEqual([...OTH_FIELDS]);
  });

  it('reads every excerpt line with its kept fields', async () => {
    const lines = await excerptLines();
    const rows: OthRow[] = [];
    expect(await readOthLines(lines, (row) => rows.push(row))).toEqual({ rows: 195, badRows: 0 });
    for (const line of lines.filter((entry) => entry !== '')) {
      expect(line.split('|')).toHaveLength(21);
    }
    // Line 1, by hand: an independent expenditure against a candidate in a mid-year report.
    expect(rows[0]).toEqual({
      filer: 'C00799031',
      amendment: 'N',
      reportType: 'MY',
      transactionType: '24A',
      entityType: 'ORG',
      otherId: 'H0IL07167',
      date: null,
      cents: -240_600,
      memo: false,
      fileNumber: 1_909_209,
      subId: '4081420251218374517',
    });
    expect(rows.some((row) => row.date !== null)).toBe(true);
  });

  it('a line with 20 fields is a bad row', async () => {
    const lines = await excerptLines();
    const short = (lines[0] ?? '').split('|').slice(0, 20).join('|');
    // Six copies of the excerpt keep one bad line under the 0.1% that fails the file.
    const good = Array.from({ length: 6 }, () => lines.slice(1)).flat();
    expect(await readOthLines([short, ...good], () => undefined)).toEqual({
      rows: 194 * 6,
      badRows: 1,
    });
    // Alone among 195 lines it fails the file.
    await expect(readOthLines([short, ...lines.slice(1)], () => undefined)).rejects.toMatchObject({
      reason: 'bulk_field_count',
    });
  });

  it('no row object has a key for a name, city, ZIP, employer, occupation, memo text or transaction id', async () => {
    const rows: OthRow[] = [];
    await readOthLines(await excerptLines(), (row) => rows.push(row));
    for (const row of rows) {
      expect(Object.keys(row).filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([]);
      expect(JSON.stringify(row)).not.toContain('EARMARK');
    }
  });

  it('every excerpt row has a committee entity type', async () => {
    const rows: OthRow[] = [];
    await readOthLines(await excerptLines(), (row) => rows.push(row));
    for (const row of rows) {
      expect(['COM', 'PAC', 'PTY', 'CCM', 'ORG']).toContain(row.entityType);
    }
  });
});
