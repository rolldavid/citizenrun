import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { bucketKeys } from './bucket.ts';
import { ConflictRowSchema, readConflicts, writeConflicts } from './conflicts.ts';
import type { ConflictRow } from './conflicts.ts';

const CHECKED = '2027-03-01T05:41:00.000Z';

function conflict(
  rowKey: string,
  field: string,
  overrides: Partial<ConflictRow> = {},
): ConflictRow {
  return {
    table: 'officeholders',
    row_key: rowKey,
    field,
    chosen: {
      value: '2025-01-03',
      source_url: 'https://example.test/fixture-terms.yaml',
      checked_at: CHECKED,
    },
    others: [
      {
        value: '2025-01-06',
        source_url: 'https://example.test/fixture-roster',
        quote: 'Fixture quote naming the sixth.',
        checked_at: CHECKED,
      },
    ],
    ...overrides,
  };
}

describe('the conflicts file', () => {
  it('a written file reads back sorted', async () => {
    const bucket = createMemoryBucket();
    const written = await writeConflicts({ bucket }, 's02-known', 'ZZ', [
      conflict('fixture-office-b|fixture-person', 'term_end'),
      conflict('fixture-office-a|fixture-person', 'term_end'),
      conflict('fixture-office-a|fixture-person', 'since'),
      conflict('fixture-office', 'party', {
        table: 'people',
        chosen: { value: 'democratic', source_url: null, checked_at: CHECKED },
      }),
    ]);
    expect(written).toEqual({ key: 'reports/conflicts/s02-known/ZZ.ndjson.gz', rows: 4 });
    await writeConflicts({ bucket }, 's09-people', 'ZZ', [conflict('fixture-gov', 'since')]);
    const rows = await readConflicts({ bucket }, 'ZZ');
    expect(rows.map((row) => [row.stage, row.table, row.row_key, row.field])).toEqual([
      ['s02-known', 'officeholders', 'fixture-office-a|fixture-person', 'since'],
      ['s02-known', 'officeholders', 'fixture-office-a|fixture-person', 'term_end'],
      ['s02-known', 'officeholders', 'fixture-office-b|fixture-person', 'term_end'],
      ['s02-known', 'people', 'fixture-office', 'party'],
      ['s09-people', 'officeholders', 'fixture-gov', 'since'],
    ]);
    expect(await readConflicts({ bucket }, 'YY')).toEqual([]);
  });

  it('no conflicts writes an empty file, which replaces the last run', async () => {
    const bucket = createMemoryBucket();
    await writeConflicts({ bucket }, 's02-known', 'ZZ', [conflict('fixture-office', 'since')]);
    expect(await writeConflicts({ bucket }, 's02-known', 'ZZ', [])).toEqual({
      key: bucketKeys.conflictsReport('s02-known', 'ZZ'),
      rows: 0,
    });
    expect(bucket.keys()).toEqual(['reports/conflicts/s02-known/ZZ.ndjson.gz']);
    expect(await readConflicts({ bucket }, 'ZZ')).toEqual([]);
  });

  it('a row with six others is refused', async () => {
    const bucket = createMemoryBucket();
    const other = conflict('x', 'since').others[0];
    if (other === undefined) throw new Error('fixture has an other');
    const six = conflict('fixture-office', 'since', {
      others: Array.from({ length: 6 }, () => other),
    });
    await expect(writeConflicts({ bucket }, 's02-known', 'ZZ', [six])).rejects.toThrow();
    expect(bucket.keys()).toEqual([]);
    expect(ConflictRowSchema.safeParse({ ...six, others: [] }).success).toBe(false);
  });

  it('a value that is not a date or a party key is refused', () => {
    const named = conflict('fixture-office', 'since', {
      chosen: { value: 'Fixture Person', source_url: null, checked_at: CHECKED },
    });
    expect(ConflictRowSchema.safeParse(named).success).toBe(false);
    expect(ConflictRowSchema.safeParse(conflict('fixture-office', 'since')).success).toBe(true);
  });

  it('a count is a conflict value; a signed, decimal or zero-led number is not', () => {
    const counted = (value: string) =>
      conflict('tiger:county:99001', 'registered', {
        table: 'districts',
        chosen: { value, source_url: null, checked_at: CHECKED },
        others: [{ value: '0', source_url: null, quote: null, checked_at: CHECKED }],
      });
    for (const value of ['0', '41250', '123456789012345']) {
      expect(ConflictRowSchema.safeParse(counted(value)).success).toBe(true);
    }
    for (const value of ['-1', '012', '12.5', '1,000', '1234567890123456', '1e5']) {
      expect(ConflictRowSchema.safeParse(counted(value)).success).toBe(false);
    }
  });

  it("the registration stage's conflicts read back after the money stage's", async () => {
    const bucket = createMemoryBucket();
    const registered = conflict('tiger:county:99001', 'registered', {
      table: 'districts',
      chosen: { value: '41250', source_url: null, checked_at: CHECKED },
      others: [{ value: '40100', source_url: null, quote: null, checked_at: CHECKED }],
    });
    await writeConflicts({ bucket }, 's07-registration', 'ZZ', [registered]);
    await writeConflicts({ bucket }, 's07-money', 'ZZ', [conflict('fixture-office', 'since')]);
    const rows = await readConflicts({ bucket }, 'ZZ');
    expect(rows.map((row) => [row.stage, row.field])).toEqual([
      ['s07-money', 'since'],
      ['s07-registration', 'registered'],
    ]);
  });

  it('an amount in cents is a non-negative integer string', () => {
    const amount = (value: string): ConflictRow =>
      conflict('fixture-office', 'pay_amount_cents', {
        table: 'offices',
        chosen: { value, source_url: null, checked_at: CHECKED },
      });
    expect(ConflictRowSchema.safeParse(amount('0')).success).toBe(true);
    expect(ConflictRowSchema.safeParse(amount('1250000')).success).toBe(true);
    expect(ConflictRowSchema.safeParse(amount('999999999999999')).success).toBe(true);
    expect(ConflictRowSchema.safeParse(amount('-100')).success).toBe(false);
    expect(ConflictRowSchema.safeParse(amount('0125')).success).toBe(false);
    expect(ConflictRowSchema.safeParse(amount('12.50')).success).toBe(false);
    expect(ConflictRowSchema.safeParse(amount('1000000000000000')).success).toBe(false);
  });
});
