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
import { PAS2_FIELDS, parseCommitteeTxns, readPas2Lines } from './pas2.ts';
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

describe('the money reader of pas2', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const subIds: string[] = [];
    const rows = await collect(
      parseCommitteeTxns(
        linesOf(await fixtureText('pas2-26.txt')),
        'pas2',
        2026,
        await fieldsOf('fec-pas2'),
        { counts, onSubId: (subId) => subIds.push(subId) },
      ),
    );
    expect(rows).toHaveLength(50);
    expect(subIds).toHaveLength(50);
    expect(counts).toMatchObject({ lines: 50, badRows: 0, memoDropped: 0 });
    // C00345173|A|M4|P2026|...|24K|CCM|...|03032025|2500|C00842765|H4UT02296|SB23.4504|1891061||| :
    // a 24K keeps no transaction id.
    expect(rows[0]).toEqual({
      source: 'pas2',
      cycle: 2026,
      committeeId: 'C00345173',
      reportType: 'M4',
      amendment: 'A',
      electionCode: 'P2026',
      transactionType: '24K',
      entityType: 'CCM',
      date: '2025-03-03',
      amountCents: 250_000,
      otherId: 'C00842765',
      candidateId: 'H4UT02296',
      fileNumber: 1_891_061,
      memo: false,
      earmark: false,
      transactionId: null,
    });
    // AIPAC PAC's void to Josh for Jersey: -6 dollars, an earmarked row (its memo redacted).
    const voided = rows.filter(
      (row) =>
        row.committeeId === 'C00797670' && row.otherId === 'C00573949' && row.amountCents < 0,
    );
    expect(voided).toEqual([
      expect.objectContaining({
        amountCents: -600,
        date: '2025-11-05',
        candidateId: 'H6NJ05171',
        fileNumber: 1_929_590,
        earmark: true,
        transactionId: null,
      }),
    ]);
    expect(rows.filter((row) => row.committeeId === 'C00797670')).toHaveLength(35);
  });

  it('a 24A row that is not earmarked keeps its transaction id', async () => {
    // The milestone 3 excerpt's first line: C00799031|N|MY|P2024|...|24A|ORG|...|-2406|H0IL07167|EFC0AC7FBD57E4E16B3B|1909209|||...
    const rows = await collect(
      parseCommitteeTxns(
        linesOf(await fixtureText('oth26.excerpt.txt')),
        'oth',
        2026,
        await fieldsOf('fec-oth'),
      ),
    );
    expect(rows[0]).toMatchObject({
      transactionType: '24A',
      amountCents: -240_600,
      date: null,
      otherId: 'H0IL07167',
      candidateId: null,
      earmark: false,
      transactionId: 'EFC0AC7FBD57E4E16B3B',
    });
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('pas2-26.txt'));
    const error = await collect(
      parseCommitteeTxns(linesOf(text), 'pas2', 2026, await fieldsOf('fec-pas2')),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 22, found: 21 });
    expect((error as Error).message).not.toContain('CELESTE');
  });

  it('no street-address pattern appears in any output row', async () => {
    const rows = await collect(
      parseCommitteeTxns(
        linesOf(await fixtureText('pas2-26.txt')),
        'pas2',
        2026,
        await fieldsOf('fec-pas2'),
      ),
    );
    expect(streetAddressesIn(rows)).toEqual([]);
  });
});
