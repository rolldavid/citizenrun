import type { LedgerObject } from '@citizenrun/ai';
import { AiDonorsTotalSchema, AiLabelsTotalSchema, AiMonthTotalSchema } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  LedgerObjectExists,
  aiDonorsStoppedKey,
  aiDonorsTotalKey,
  donorsCapOf,
  labelsCapOf,
  readDonorsStopped,
  writeDonorsStopped,
  ledgerMonth,
  readLabelsStopped,
  readLedgerObjects,
  readStopped,
  writeLabelsStopped,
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
      line: 'pages',
    },
    {
      kind: 'reserve',
      reservation_id: R2,
      custom_id: `${'b'.repeat(40)}A`,
      batch_id: 'msgbatch_1',
      micro_usd: 700,
      line: 'labels',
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
      line: 'pages',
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
    const total = await writeMonthTotal(bucket, '2026-11', NOW, null);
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
    expect(await writeMonthTotal(bucket, '2026-11', NOW, null)).toMatchObject({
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

  it('labels-total.json is written beside the month total when the cap is known', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', COLLECT);
    const total = await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000);
    // Both lines in the pipeline total; only the labels reservation of 700 in the labels total.
    expect(total).toMatchObject({ settled_micro_usd: 300, reserved_micro_usd: 700 });
    expect(await bucket.getJson(bucketKeys.aiLabelsTotal('2026-11'), AiLabelsTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 0,
      reserved_micro_usd: 700,
      cap_micro_usd: 5_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
  });

  it('without the cap no labels total is written and the run says so', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    await writeMonthTotal(bucket, '2026-11', NOW, null, log);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline-total.json']);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'info', event: 'labels_total.cap_unknown' }),
    ]);
  });

  it('labelsCapOf reads AI_LABELS_BUDGET_USD and invents nothing', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(labelsCapOf(loadEnv(base, log))).toBeNull();
    expect(labelsCapOf(loadEnv({ ...base, AI_LABELS_BUDGET_USD: '5' }, log))).toBe(5_000_000);
  });

  it('the labels stopped file round-trips', async () => {
    const bucket = createMemoryBucket();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
    await writeLabelsStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/labels-stopped.json']);
    expect(await readLabelsStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'labels_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
  });

  it('ledgerMonth is the UTC month', () => {
    // 04:30 UTC on 1 December is still 30 November in Eastern time.
    expect(ledgerMonth(new Date('2026-12-01T04:30:00Z'))).toBe('2026-12');
    expect(ledgerMonth(new Date('2026-11-30T23:59:59.999Z'))).toBe('2026-11');
  });
});

describe('the donors line files', () => {
  const R3 = '01900000-0000-7000-8000-000000000003';
  const DONORS: LedgerObject = {
    run_id: 'run-1-donors',
    workflow: 'ai-submit',
    created_at: '2026-11-20T10:00:00.000Z',
    entries: [
      {
        kind: 'reserve',
        reservation_id: R3,
        custom_id: `D${'b'.repeat(40)}`,
        batch_id: 'msgbatch_d',
        micro_usd: 1200,
        line: 'donors',
      },
    ],
  };

  it('donors-total.json is written beside the month total when the donors cap is known', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', DONORS);
    const total = await writeMonthTotal(bucket, '2026-11', NOW, null, undefined, 10_000_000);
    expect(total).toMatchObject({ reserved_micro_usd: 900 + 700 + 1200 });
    expect(await bucket.getJson(aiDonorsTotalKey('2026-11'), AiDonorsTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 0,
      reserved_micro_usd: 1200,
      cap_micro_usd: 10_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    // Without the labels cap the labels total is still left out.
    expect(await bucket.head(bucketKeys.aiLabelsTotal('2026-11'))).toBeNull();
  });

  it('without the donors cap no donors total is written', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', DONORS);
    await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000);
    expect(await bucket.head(aiDonorsTotalKey('2026-11'))).toBeNull();
    expect(await bucket.head(bucketKeys.aiLabelsTotal('2026-11'))).not.toBeNull();
  });

  it('the donors stopped file round-trips and stops nothing else', async () => {
    const bucket = createMemoryBucket();
    expect(await readDonorsStopped(bucket, '2026-11')).toBeNull();
    await writeDonorsStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/donors-stopped.json']);
    expect(await readDonorsStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'donors_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
  });

  it('the donors keys take a ledger month only', () => {
    expect(aiDonorsTotalKey('2026-11')).toBe('ai-ledger/2026-11/donors-total.json');
    expect(aiDonorsStoppedKey('2026-11')).toBe('ai-ledger/2026-11/donors-stopped.json');
    expect(() => aiDonorsTotalKey('2026-13')).toThrow(RangeError);
    expect(() => aiDonorsStoppedKey('../x')).toThrow(RangeError);
  });

  it('donorsCapOf reads AI_DONORS_BUDGET_USD and invents nothing', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(donorsCapOf(loadEnv(base, log))).toBeNull();
    expect(donorsCapOf(loadEnv({ ...base, AI_DONORS_BUDGET_USD: '10' }, log))).toBe(10_000_000);
  });
});
