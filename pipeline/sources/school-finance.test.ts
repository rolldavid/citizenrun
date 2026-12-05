import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { readXlsxSheets, writeXlsx } from '../lib/xlsx.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { s01Sample, scriptedRun } from './dataset.fixtures.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  SCHOOL_FINANCE_HEADER,
  SCHOOL_FINANCE_SHEET,
  SCHOOL_FINANCE_URL,
  SchoolFinanceHeaderError,
  readSchoolBudgetFile,
  readSchoolBudgets,
  readSchoolFinance,
} from './school-finance.ts';

const SAMPLE = 'school-finance/elsec24t-first50.xlsx';

async function sampleRows(): Promise<(string | number | null)[][]> {
  const rows: (string | number | null)[][] = [];
  for await (const row of readXlsxSheets(
    Readable.from([Buffer.from(await s01Sample(SAMPLE))]),
    {},
  )) {
    rows.push(row.values.map((value) => (typeof value === 'boolean' ? String(value) : value)));
  }
  return rows;
}

const read = (bytes: Uint8Array) => readSchoolFinance(Readable.from([Buffer.from(bytes)]));

describe('school-finance', () => {
  it('maps PID6 to NCESID with padding', async () => {
    const map = await read(await s01Sample(SAMPLE));
    expect(map.size).toBe(50);
    // Rows 2 and 3 of the sample, read by hand: BALDWIN COUNTY and ONEONTA CITY SCHOOL DISTRICT.
    expect(map.get('100191')).toBe('0100270');
    expect(map.get('100192')).toBe('0102550');
    // A numeric cell loses its leading zeros; the reader pads both codes back.
    const rows = await sampleRows();
    const first = rows[1];
    if (first === undefined) throw new Error('the sample has rows');
    first[1] = 100191;
    first[9] = 100270;
    const numeric = await read(await writeXlsx([{ name: SCHOOL_FINANCE_SHEET, rows }]));
    expect(numeric.get('100191')).toBe('0100270');
  });

  it('a renamed header column fails', async () => {
    const rows = await sampleRows();
    const header = rows[0];
    if (header === undefined) throw new Error('the sample has a header');
    header[9] = 'NCES_ID';
    await expect(
      read(await writeXlsx([{ name: SCHOOL_FINANCE_SHEET, rows }])),
    ).rejects.toBeInstanceOf(SchoolFinanceHeaderError);
    await expect(
      read(await writeXlsx([{ name: 'Sheet1', rows: await sampleRows() }])),
    ).rejects.toBeInstanceOf(SchoolFinanceHeaderError);
  });

  it('a row with an empty NCESID is skipped', async () => {
    const rows = await sampleRows();
    const first = rows[1];
    if (first === undefined) throw new Error('the sample has rows');
    first[9] = null;
    const map = await read(await writeXlsx([{ name: SCHOOL_FINANCE_SHEET, rows }]));
    expect(map.size).toBe(49);
    expect(map.has('100191')).toBe(false);
  });
});

type FixtureRow = (string | number | null)[];

const BUDGET_FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'school-finance',
  'zz-elsec24t-budgets.json',
);
const CHECKED_AT = '2026-11-26T00:00:00.000Z';

/** The hand-made sheet's rows, header first; `change` edits a copy before it is written. */
async function budgetWorkbook(change?: (rows: FixtureRow[]) => void): Promise<Uint8Array> {
  const fixture = JSON.parse(await readFile(BUDGET_FIXTURE, 'utf8')) as {
    sheet: string;
    rows: FixtureRow[];
  };
  change?.(fixture.rows);
  return writeXlsx([{ name: fixture.sheet, rows: fixture.rows }]);
}

const readBudgets = async (bytes: Uint8Array) =>
  readSchoolBudgetFile(Readable.from([Buffer.from(bytes)]), CHECKED_AT);

describe('school-finance budgets', () => {
  it('the header read runs through TOTALEXP, the column the 2024 file holds at position 32', () => {
    expect(SCHOOL_FINANCE_HEADER).toHaveLength(32);
    expect(SCHOOL_FINANCE_HEADER[31]).toBe('TOTALEXP');
  });

  it('a total of 1,234 thousand dollars is 123,400,000 cents with the survey year and its proof', async () => {
    const read = await readBudgets(await budgetWorkbook());
    expect(read.budgets.get('990101')).toEqual({
      cents: 123_400_000,
      year: 2024,
      meta: {
        source_url: SCHOOL_FINANCE_URL,
        quote: 'PID6 990101, TOTALEXP 1234',
        confidence: 'medium',
        checked_at: CHECKED_AT,
      },
    });
    // A dependent school system has its own figure; a fraction of a thousand stays exact.
    expect(read.budgets.get('990104')?.cents).toBe(5_650_000);
    // A total written as text with a thousands separator, and a four-digit YRDATA.
    expect(read.budgets.get('990105')).toMatchObject({
      cents: 250_000_000,
      year: 2024,
      meta: { quote: 'PID6 990105, TOTALEXP 2,500' },
    });
  });

  it('a blank, negative or unreadable total gives no budget and is counted', async () => {
    const read = await readBudgets(await budgetWorkbook());
    expect(read.rows).toBe(6);
    expect(read.budgets.has('990102')).toBe(false);
    expect(read.budgets.has('990103')).toBe(false);
    expect(read.budgets.has('990106')).toBe(false);
    expect(read.skipped).toBe(3);
    expect([...read.budgets.keys()].sort()).toEqual(['990101', '990104', '990105']);
  });

  it('a row with no readable YRDATA gives no budget', async () => {
    const read = await readBudgets(
      await budgetWorkbook((rows) => {
        const first = rows[1];
        if (first === undefined) throw new Error('the fixture has rows');
        first[10] = 'FY';
      }),
    );
    expect(read.budgets.has('990101')).toBe(false);
  });

  it('a header without the total column fails with SchoolFinanceHeaderError', async () => {
    const dropped = await budgetWorkbook((rows) => {
      for (const row of rows) row.splice(31, 1);
    });
    await expect(readBudgets(dropped)).rejects.toBeInstanceOf(SchoolFinanceHeaderError);
    const renamed = await budgetWorkbook((rows) => {
      const header = rows[0];
      if (header === undefined) throw new Error('the fixture has a header');
      header[31] = 'TOTAL_EXP';
    });
    await expect(readBudgets(renamed)).rejects.toBeInstanceOf(SchoolFinanceHeaderError);
  });

  it('the saved first 50 rows give their totals in cents', async () => {
    const read = await readBudgets(await s01Sample(SAMPLE));
    expect(read.rows).toBe(50);
    // Row 2 of the sample, read by hand: BALDWIN COUNTY SCHOOL DISTRICT, TOTALEXP 617631.
    expect(read.budgets.get('100191')).toMatchObject({
      cents: 61_763_100_000,
      year: 2024,
      meta: { quote: 'PID6 100191, TOTALEXP 617631' },
    });
  });

  it('a run reads the stored file once, dated by its download day', async () => {
    // No stored file: no budget, and no request.
    const empty = scriptedRun(() => undefined);
    expect((await readSchoolBudgets(empty.ctx)).size).toBe(0);
    expect(empty.fetcher.requests).toEqual([]);

    const stored = scriptedRun(() => undefined);
    const bytes = await budgetWorkbook();
    const key = bucketKeys.dataset(
      SCHOOL_FINANCE_DATASET,
      SCHOOL_FINANCE_EDITION,
      SCHOOL_FINANCE_FILE,
    );
    await stored.bucket.putBytes(key, bytes, 'application/octet-stream');
    await stored.bucket.putJson(
      bucketKeys.dataset(SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION, EDITION_RECORD_FILE),
      {
        dataset: SCHOOL_FINANCE_DATASET,
        edition: SCHOOL_FINANCE_EDITION,
        downloaded_on: '2026-11-20',
        source_url: SCHOOL_FINANCE_URL,
        seeded: false,
        files: [
          {
            name: SCHOOL_FINANCE_FILE,
            url: SCHOOL_FINANCE_URL,
            sha256: 'a'.repeat(64),
            bytes: bytes.byteLength,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
    const first = readSchoolBudgets(stored.ctx);
    expect(readSchoolBudgets(stored.ctx)).toBe(first);
    const budgets = await first;
    expect(budgets.get('990101')?.meta.checked_at).toBe('2026-11-20T00:00:00.000Z');
    expect(stored.fetcher.requests).toEqual([]);
  });
});
