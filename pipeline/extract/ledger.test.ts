import type { LedgerObject } from '@citizenrun/ai';
import { AiMonthTotalSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  LedgerObjectExists,
  ledgerMonth,
  readLedgerObjects,
  readStopped,
  settledReservations,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';

const R1 = '01900000-0000-7000-8000-000000000001';
const R2 = '01900000-0000-7000-8000-000000000002';
const NOW = new Date('2026-11-20T15:00:00.000Z');

const SUBMIT: LedgerObject = {
  run_id: 'run-1',
  workflow: 'ai-submit',
  created_at: '2026-11-20T10:00:00.000Z',
  entries: [
    {
      kind: 'reserve',
      reservation_id: R1,
      custom_id: `${'a'.repeat(40)}A`,
      batch_id: 'msgbatch_1',
      micro_usd: 900,
    },
    {
      kind: 'reserve',
      reservation_id: R2,
      custom_id: `${'b'.repeat(40)}A`,
      batch_id: 'msgbatch_1',
      micro_usd: 700,
    },
  ],
};
const COLLECT: LedgerObject = {
  run_id: 'run-2',
  workflow: 'ai-collect',
  created_at: '2026-11-20T12:00:00.000Z',
  entries: [
    {
      kind: 'settle',
      reservation_id: R1,
      micro_usd: 300,
      input_tokens: 4000,
      output_tokens: 400,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
    },
  ],
};

describe('the ledger in the bucket', () => {
  it('objects are append-only', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline/run-1.json']);
    await expect(writeLedgerObject(bucket, '2026-11', { ...SUBMIT, entries: [] })).rejects.toThrow(
      LedgerObjectExists,
    );
    expect(await readLedgerObjects(bucket, '2026-11')).toEqual([SUBMIT]);
  });

  it('the month total is settled plus open reservations, validated by AiMonthTotalSchema', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', COLLECT);
    // An object of another month counts nowhere here.
    await writeLedgerObject(bucket, '2026-10', { ...SUBMIT, run_id: 'run-0' });
    const total = await writeMonthTotal(bucket, '2026-11', NOW);
    // Reserved 900 and 700; the first settled at 300: 300 settled, 700 still open.
    expect(total).toEqual({
      month: '2026-11',
      settled_micro_usd: 300,
      reserved_micro_usd: 700,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    expect(await bucket.getJson(bucketKeys.aiLedgerTotal('2026-11'), AiMonthTotalSchema)).toEqual(
      total,
    );
    expect(settledReservations([SUBMIT, COLLECT])).toEqual(new Set([R1]));
  });

  it('the month total of a month with no object is zero', async () => {
    const bucket = createMemoryBucket();
    expect(await writeMonthTotal(bucket, '2026-11', NOW)).toMatchObject({
      settled_micro_usd: 0,
      reserved_micro_usd: 0,
    });
  });

  it('the stopped file round-trips', async () => {
    const bucket = createMemoryBucket();
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    await writeStopped(bucket, '2026-11', 'share_exhausted', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline-stopped.json']);
    expect(await readStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'share_exhausted',
    });
    await bucket.putBytes(
      bucketKeys.aiLedgerStopped('2026-12'),
      Buffer.from('{"at":"2026-12-01T00:00:00.000Z","reason":"workspace_limit","extra":1}'),
      'application/json',
    );
    await expect(readStopped(bucket, '2026-12')).rejects.toThrow();
  });

  it('ledgerMonth is the UTC month', () => {
    // 04:30 UTC on 1 December is still 30 November in Eastern time.
    expect(ledgerMonth(new Date('2026-12-01T04:30:00Z'))).toBe('2026-12');
    expect(ledgerMonth(new Date('2026-11-30T23:59:59.999Z'))).toBe('2026-11');
  });
});
