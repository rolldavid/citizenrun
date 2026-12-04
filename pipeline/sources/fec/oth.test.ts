import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { FieldCountError, newReadCounts } from '../../money/bulk-format.ts';
import {
  collect,
  fieldsOf,
  fixtureText,
  linesOf,
  streetAddressesIn,
  withShortFirstLine,
} from '../../money/bulk-test-support.ts';
import { OTH_FIELDS, parseCommitteeTxns, readOthLines } from './oth.ts';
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

describe('the money reader of oth', () => {
  async function othRows(name: string, counts = newReadCounts()) {
    return collect(
      parseCommitteeTxns(linesOf(await fixtureText(name)), 'oth', 2026, await fieldsOf('fec-oth'), {
        counts,
      }),
    );
  }

  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await othRows('oth-26.txt', counts);
    // 47 lines: two 15J memo rows and one 24K memo row are dropped.
    expect(rows).toHaveLength(44);
    expect(counts).toMatchObject({ lines: 47, badRows: 0, memoDropped: 3 });
    // C00573949|N|Q2|P|...|18G|PAC|...|06182025|201|C00868190|9758315|1903277||...: a JFC transfer.
    expect(rows.find((row) => row.transactionType === '18G')).toEqual({
      source: 'oth',
      cycle: 2026,
      committeeId: 'C00573949',
      reportType: 'Q2',
      amendment: 'N',
      electionCode: 'P',
      transactionType: '18G',
      entityType: 'PAC',
      date: '2025-06-18',
      amountCents: 20_100,
      otherId: 'C00868190',
      candidateId: null,
      fileNumber: 1_903_277,
      memo: false,
      earmark: false,
      transactionId: null,
    });
    // C00573949|N|YE|P2026|...|22Z|PAC|...|12312025|1000|C00066472|...|1943218||: a refund.
    expect(rows.find((row) => row.transactionType === '22Z')).toMatchObject({
      committeeId: 'C00573949',
      amountCents: 100_000,
      otherId: 'C00066472',
      fileNumber: 1_943_218,
    });
  });

  it('an 18J memo row is kept and a 15J memo row is dropped', async () => {
    const rows = await othRows('oth-26.txt');
    // C00430991|N|Q3|P|...|18J|PAC|...|08292025|450|C00833319|8925631J|1920281|X||...
    expect(rows.filter((row) => row.transactionType === '18J')).toContainEqual(
      expect.objectContaining({
        committeeId: 'C00430991',
        memo: true,
        amountCents: 45_000,
        otherId: 'C00833319',
        date: '2025-08-29',
        fileNumber: 1_920_281,
      }),
    );
    expect(rows.filter((row) => row.transactionType === '18J')).toHaveLength(2);
    expect(rows.some((row) => row.transactionType === '15J')).toBe(false);
    expect(rows.filter((row) => row.memo).every((row) => row.transactionType === '18J')).toBe(true);
  });

  it('a 24K row with EARMARK in MEMO_TEXT has earmark true and transactionId null', async () => {
    const rows = await othRows('oth-26.txt');
    const earmarked = rows.filter((row) => row.committeeId === 'C00797670' && row.earmark);
    expect(earmarked.length).toBe(33);
    for (const row of earmarked) {
      expect(row).toMatchObject({ transactionType: '24K', transactionId: null });
    }
    const marker = await othRows('zz-oth-marker.txt');
    expect(marker[0]).toMatchObject({ transactionType: '24K', earmark: true, transactionId: null });
  });

  it('an oth excerpt whose NAME and MEMO_TEXT hold a marker string produces output with no marker anywhere', async () => {
    const rows = await othRows('zz-oth-marker.txt');
    // Five lines: the 15J memo is dropped; the 24E keeps its transaction id, which holds no marker.
    expect(rows.map((row) => row.transactionType)).toEqual(['24K', '24E', '18J', '24K']);
    expect(rows[1]?.transactionId).toBe('FIXTURE-TRAN-2');
    expect(JSON.stringify(rows)).not.toContain('FIXTUREMARKER');
    expect(JSON.stringify(rows)).not.toMatch(/Fixture Person|Testville/);
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('oth-26.txt'));
    const error = await collect(
      parseCommitteeTxns(linesOf(text), 'oth', 2026, await fieldsOf('fec-oth')),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 21, found: 20 });
    expect((error as Error).message).not.toContain('VICTORY');
  });

  it('no street-address pattern appears in any output row', async () => {
    expect(streetAddressesIn(await othRows('oth-26.txt'))).toEqual([]);
    expect(streetAddressesIn(await othRows('zz-oth-marker.txt'))).toEqual([]);
  });
});
