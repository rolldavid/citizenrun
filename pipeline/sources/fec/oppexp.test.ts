import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { FieldCountError, newReadCounts } from '../../money/bulk-format.ts';
import { collect, linesOf } from '../../money/bulk-test-support.ts';
import {
  OPPEXP_FIELDS,
  OppexpFilingRowSchema,
  oppexpCents,
  parseOppexp,
  parseOppexpFilings,
} from './oppexp.ts';
import type { OppexpRow } from './oppexp.ts';

const FILE = join(import.meta.dirname, '__fixtures__', 'oppexp', 'oppexp26.excerpt.txt');
const NO_MAP = new Map();

async function excerpt(): Promise<string> {
  const { bytes, meta } = await readSavedSample(FILE);
  expect(meta.transformations?.some((t) => t.startsWith('cut to '))).toBe(true);
  expect(meta.transformations?.some((t) => t.startsWith('redacted: '))).toBe(true);
  return Buffer.from(bytes).toString('utf8');
}

async function rowsOf(text: string, counts = newReadCounts()): Promise<OppexpRow[]> {
  return collect(parseOppexp(linesOf(text), 2026, OPPEXP_FIELDS, { map: NO_MAP, counts }));
}

describe('the operating expenditures reader', () => {
  it('has the 26 fields recorded in the source entry', async () => {
    expect(OPPEXP_FIELDS).toHaveLength(26);
    const entry = (await loadSources()).find((source) => source.id === 'fec-oppexp');
    expect(entry?.fields).toEqual([...OPPEXP_FIELDS]);
    expect(entry?.cadence).toBe('weekly');
  });

  it('memo rows are dropped', async () => {
    const text = await excerpt();
    const lines = text.split('\n').filter((line) => line !== '');
    const memoLines = lines.filter((line) => line.split('|')[18] === 'X').length;
    expect(memoLines).toBeGreaterThan(0);
    const counts = newReadCounts();
    const rows = await rowsOf(text, counts);
    expect(counts.memoDropped).toBe(memoLines);
    expect(rows).toHaveLength(lines.length - memoLines);
    expect(counts.badRows).toBe(0);
  });

  it('reads each row with its kept fields, the purpose by filed code and the payee by entity code', async () => {
    const rows = await rowsOf(await excerpt());
    const coded = rows.find((row) => row.category === '004');
    expect(coded).toMatchObject({ purpose: 'advertising', basis: 'filed_code' });
    const uncoded = rows.find((row) => row.category === null);
    expect(uncoded).toMatchObject({ purpose: 'not_categorised', basis: 'none' });
    const org = rows.find((row) => row.payee.kind === 'organisation');
    expect(org?.payee).toMatchObject({ kind: 'organisation', entity: 'ORG' });
    expect(org?.payee.kind === 'organisation' ? org.payee.name : '').toMatch(
      /^FIXTURE ORGANISATION \d+$/,
    );
    // A candidate (CAN) and an individual (IND) are individuals.
    expect(rows.filter((row) => row.payee.kind === 'individual').length).toBeGreaterThan(0);
    // Amounts as filed: cents, a leading point and one decimal included.
    expect(oppexpCents('.8')).toBe(80);
    expect(oppexpCents('5637.5')).toBe(563_750);
    expect(oppexpCents('-1750')).toBe(-175_000);
    expect(() => oppexpCents('10.005')).toThrow();
    expect(rows.every((row) => Number.isSafeInteger(row.amountCents))).toBe(true);
    expect(rows.some((row) => row.date === '2026-05-19')).toBe(true);
  });

  it('no individual payee, purpose or memo text is in any output', async () => {
    const text = await excerpt();
    const rows = await rowsOf(text);
    const serialised = JSON.stringify(rows);
    for (const marker of ['PERSON', 'FIXTURE PURPOSE', 'FIXTURE MEMO', 'TESTVILLE', '"ZZ"']) {
      expect(serialised).not.toContain(marker);
    }
    for (const row of rows) {
      expect(
        Object.keys(row).filter((key) => /name|city|state|zip|purposeText|memoText/i.test(key)),
      ).toEqual([]);
      if (row.payee.kind === 'individual') {
        expect(Object.keys(row.payee).sort()).toEqual(['key', 'kind']);
        expect(row.payee.key).toMatch(/^[0-9a-f]{64}$/);
      }
    }
    const filings = await collect(parseOppexpFilings(linesOf(text), 2026, OPPEXP_FIELDS));
    const reports = JSON.stringify(filings);
    for (const marker of ['FIXTURE', 'PERSON', 'TESTVILLE']) {
      expect(reports).not.toContain(marker);
    }
  });

  it('a wrong field count fails the file', async () => {
    const text = await excerpt();
    const [first = '', ...rest] = text.split('\n');
    const short = [first.split('|').slice(0, -1).join('|'), ...rest].join('\n');
    await expect(rowsOf(short)).rejects.toBeInstanceOf(FieldCountError);
    await expect(
      collect(parseOppexpFilings(linesOf(short), 2026, OPPEXP_FIELDS)),
    ).rejects.toBeInstanceOf(FieldCountError);
  });

  it('reads each SUB_ID once', async () => {
    const text = await excerpt();
    const lines = text.split('\n').filter((line) => line !== '');
    const notMemo = lines.find((line) => line.split('|')[18] !== 'X') ?? '';
    const counts = newReadCounts();
    const once = await rowsOf(lines.join('\n'));
    const twice = await rowsOf([...lines, notMemo].join('\n'), counts);
    expect(twice).toHaveLength(once.length);
    expect(counts.dupSubId).toBe(1);
  });

  it('lists the reports of the file, text-free, with the amendment filed under another form', async () => {
    const filings = await collect(
      parseOppexpFilings(linesOf(await excerpt()), 2026, OPPEXP_FIELDS),
    );
    for (const filing of filings) {
      expect(OppexpFilingRowSchema.safeParse(filing).success).toBe(true);
    }
    const q1 = filings.filter(
      (filing) => filing.committeeId === 'C99000002' && filing.reportType === 'Q1',
    );
    expect(q1.map((filing) => [filing.fileNumber, filing.amendment, filing.form])).toEqual([
      [1_960_453, 'N', 'F3P'],
      [2_003_015, 'A', 'F3'],
    ]);
    expect(filings.map((filing) => filing.fileNumber)).toEqual(
      [...filings.map((filing) => filing.fileNumber)].sort((a, b) => a - b),
    );
  });
});
