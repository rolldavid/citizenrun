import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { PAS2_FIELDS, readPas2Lines } from './pas2.ts';
import type { Pas2Row } from './pas2.ts';

const FILE = join(import.meta.dirname, '__fixtures__', 'pas226.excerpt.txt');

async function excerptLines(): Promise<string[]> {
  return Buffer.from((await readSavedSample(FILE)).bytes)
    .toString('utf8')
    .split('\n');
}

const FORBIDDEN_KEYS =
  /name|city|state|zip|employer|occupation|memoText|text|tranId|transactionId/i;

describe('the pas2 reader', () => {
  it('has the 22 columns recorded in the source entry', async () => {
    expect(PAS2_FIELDS).toHaveLength(22);
    const entry = (await loadSources()).find((source) => source.id === 'fec-pas2');
    expect(entry?.fields).toEqual([...PAS2_FIELDS]);
  });

  it('reads every excerpt line with its kept fields', async () => {
    const lines = await excerptLines();
    const rows: Pas2Row[] = [];
    expect(await readPas2Lines(lines, (row) => rows.push(row))).toEqual({ rows: 175, badRows: 0 });
    for (const line of lines.filter((entry) => entry !== '')) {
      expect(line.split('|')).toHaveLength(22);
    }
    // Line 1, by hand: a refund of a contribution, entered as a negative 24K row.
    expect(rows[0]).toEqual({
      filer: 'C00004036',
      amendment: 'N',
      reportType: 'M2',
      transactionType: '24K',
      entityType: 'CCM',
      otherId: 'C00660555',
      candidateId: 'H8TX29052',
      date: '2025-01-29',
      cents: -500_000,
      memo: false,
      fileNumber: 1_878_190,
      subId: '4022120251177761919',
    });
    expect(rows.some((row) => row.transactionType === '24E' || row.transactionType === '24A')).toBe(
      true,
    );
  });

  it('a line with 21 fields is a bad row', async () => {
    const lines = await excerptLines();
    const short = (lines[0] ?? '').split('|').slice(0, 21).join('|');
    const good = Array.from({ length: 6 }, () => lines.slice(1)).flat();
    expect(await readPas2Lines([short, ...good], () => undefined)).toEqual({
      rows: 174 * 6,
      badRows: 1,
    });
  });

  it('no row object has a key for a name, city, ZIP, employer, occupation, memo text or transaction id', async () => {
    const rows: Pas2Row[] = [];
    await readPas2Lines(await excerptLines(), (row) => rows.push(row));
    for (const row of rows) {
      expect(Object.keys(row).filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([]);
      expect(['COM', 'PAC', 'PTY', 'CCM', 'ORG']).toContain(row.entityType);
    }
  });
});
