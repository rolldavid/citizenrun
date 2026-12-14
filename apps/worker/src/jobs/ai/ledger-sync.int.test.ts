import { usageCounters } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  getTestObject,
  insertAiSpend,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { AiMonthTotalSchema } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { aiLedgerSyncJob } from './ledger-sync.ts';

// J-ai.ledger-sync (D-283, D-460): the worker's month total to the ledger file, the pipeline's
// settled total into `ai.pipeline.month`, set and never added.

const NOW = new Date('2027-03-20T10:20:00.000Z');
const MONTH = '2027-03';
const PERIOD = '2027-03-01';

beforeEach(async () => {
  await resetStorage();
});

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

async function putRunFile(month: string, run: string, entries: unknown[]): Promise<void> {
  await putTestObject(
    'data',
    `ai-ledger/${month}/pipeline/${run}.json`,
    json({ run, entries }),
    'application/json',
  );
}

async function putTotal(body: Uint8Array): Promise<void> {
  await putTestObject('data', `ai-ledger/${MONTH}/pipeline-total.json`, body, 'application/json');
}

async function run(now: Date = NOW) {
  const result = await runJob(aiLedgerSyncJob, {}, { clock: new FakeClock(now) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

async function counter(period: string = PERIOD): Promise<number | null> {
  const [row] = await getTestDb()
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(and(eq(usageCounters.name, 'ai.pipeline.month'), eq(usageCounters.period, period)));
  return row?.count ?? null;
}

describe('J-ai.ledger-sync', () => {
  it("worker.json holds the month's settled and open reserved amounts and parses with AiMonthTotalSchema", async () => {
    const db = getTestDb();
    const ctx = { now: NOW };
    await insertAiSpend(db, { settled: true, reservedMicroUsd: 1_500 }, ctx);
    await insertAiSpend(db, { settled: true, reservedMicroUsd: 2_000, costMicroUsd: 700 }, ctx);
    await insertAiSpend(db, { reservedMicroUsd: 4_000 }, ctx);
    // Another month counts for neither amount.
    await insertAiSpend(
      db,
      { settled: true, reservedMicroUsd: 9_000 },
      { now: new Date('2027-02-27T00:00:00.000Z') },
    );
    await insertAiSpend(
      db,
      { reservedMicroUsd: 9_000 },
      { now: new Date('2027-04-01T00:00:00.000Z') },
    );

    await run();
    const bytes = await getTestObject('data', `ai-ledger/${MONTH}/worker.json`);
    const parsed = AiMonthTotalSchema.parse(
      JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')),
    );
    expect(parsed).toEqual({
      month: MONTH,
      settled_micro_usd: 2_200,
      reserved_micro_usd: 4_000,
      updated_at: NOW.toISOString(),
    });
  });

  it('a month with three pipeline run files and no total file gives their settled sum', async () => {
    await putRunFile(MONTH, 'run-1', [
      { kind: 'reserve', micro_usd: 5_000 },
      { kind: 'settle', micro_usd: 1_200, model: 'fixture' },
    ]);
    await putRunFile(MONTH, 'run-2', [{ kind: 'settle', micro_usd: 300 }]);
    await putRunFile(MONTH, 'run-3', [
      { kind: 'reserve', micro_usd: 900 },
      { kind: 'settle', micro_usd: 45 },
      { kind: 'settle', micro_usd: 5 },
    ]);
    const result = await run();
    expect(await counter()).toBe(1_550);
    const done = result.logs.find((line) => line.parsed.event === 'ai.ledger_sync.done');
    expect(done?.parsed).toMatchObject({ source: 'runs', skippedRunFiles: 0 });
  });

  it('a pipeline-total.json is used when present, whatever the run files hold', async () => {
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 999_999 }]);
    await putTotal(
      json({
        month: MONTH,
        settled_micro_usd: 42_000,
        reserved_micro_usd: 7_000,
        updated_at: '2027-03-20T09:00:00.000Z',
      }),
    );
    await run();
    expect(await counter()).toBe(42_000);
  });

  it('an unparsable total file falls back to the run files', async () => {
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 800 }]);
    await putTotal(new TextEncoder().encode('{"month": "2027-03", "settled_micro_usd": -1'));
    const result = await run();
    expect(await counter()).toBe(800);
    const invalid = result.logs.filter((line) => line.parsed.event === 'index_file.invalid');
    expect(invalid.map((line) => line.parsed['objectKey'])).toEqual([
      `ai-ledger/${MONTH}/pipeline-total.json`,
    ]);
  });

  it('a run file that fails to parse is skipped and counted', async () => {
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 600 }]);
    await putRunFile(MONTH, 'run-2', [{ kind: 'settle', micro_usd: -5 }]);
    await putTestObject(
      'data',
      `ai-ledger/${MONTH}/pipeline/run-3.json`,
      json('x'),
      'application/json',
    );
    const result = await run();
    expect(await counter()).toBe(600);
    const done = result.logs.find((line) => line.parsed.event === 'ai.ledger_sync.done');
    expect(done?.parsed['skippedRunFiles']).toBe(2);
  });

  it('a second run sets the same value', async () => {
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 2_500 }]);
    await run();
    await run(new Date(NOW.getTime() + 60 * 60 * 1000));
    expect(await counter()).toBe(2_500);
  });

  it('a run file of another month is not counted', async () => {
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 100 }]);
    await putRunFile('2027-02', 'run-1', [{ kind: 'settle', micro_usd: 70_000 }]);
    await run();
    expect(await counter()).toBe(100);
    expect(await counter('2027-02-01')).toBeNull();
  });

  it('a month with no ledger sets the counter to zero', async () => {
    await run();
    expect(await counter()).toBe(0);
  });

  it('at 80% of the labels cap one cost alert with line labels', async () => {
    await putTestObject(
      'data',
      `ai-ledger/${MONTH}/labels-total.json`,
      json({
        month: MONTH,
        settled_micro_usd: 4_000_000,
        reserved_micro_usd: 0,
        cap_micro_usd: 5_000_000,
        updated_at: '2027-03-20T09:00:00.000Z',
      }),
      'application/json',
    );
    await run();
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toEqual([
      {
        kind: 'cost_projection',
        values: { line: 'labels', value: 4_000_000, projected: 4_000_000, threshold: 5_000_000 },
      },
    ]);
  });

  it('a store that refuses the write is retried', async () => {
    const data = await getTestBucket('data');
    const result = await runJob(
      aiLedgerSyncJob,
      {},
      {
        clock: new FakeClock(NOW),
        storage: { data: { client: data.client, bucket: `${data.bucket}_gone` } },
      },
    );
    expect(result.outcome).toBe('failed');
    expect(await counter()).toBeNull();
  });

  it('is idempotent', async () => {
    await insertAiSpend(getTestDb(), { settled: true, reservedMicroUsd: 900 }, { now: NOW });
    await putRunFile(MONTH, 'run-1', [{ kind: 'settle', micro_usd: 1_100 }]);
    await run();
    const first = await getTestObject('data', `ai-ledger/${MONTH}/worker.json`);
    await run();
    expect(await getTestObject('data', `ai-ledger/${MONTH}/worker.json`)).toEqual(first);
    expect(await counter()).toBe(1_100);
  });
});
