import type { Enqueue } from '@citizenrun/db';
import { emptyStats } from '@citizenrun/db/bundle';
import { captureLogs, fixtureEnqueue, getTestDb, insertDataBundle } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { JobDefinition } from '../types.ts';
import { bundleLoad } from './load.ts';
import { LOAD_FAILED_GATE, emptyKindStats, rejectLoadFailed } from './load-failed.ts';

// The final failure of a load job: the guarded rejection of a `loading` row and its alert.

const NOW = new Date('2027-01-15T06:00:00Z');

class FixtureSendError extends Error {
  override readonly name = 'FixtureSendError';
}

/** Runs rejectLoadFailed inside a job context of `bundle.load`; returns what it returned. */
async function rejectThroughJob(
  bundleId: string,
  detail: string,
  enqueue?: Enqueue,
): Promise<{ outcome: string; rejected: boolean | null }> {
  let rejected: boolean | null = null;
  const definition: JobDefinition<'bundle.load'> = {
    ...bundleLoad,
    async handle(payload, ctx) {
      rejected = await rejectLoadFailed(ctx, payload.bundleId, detail);
    },
  };
  const result = await runJob(
    definition,
    { bundleId, mode: 'new' },
    { clock: new FakeClock(NOW), ...(enqueue === undefined ? {} : { enqueue }) },
  );
  return { outcome: result.outcome, rejected };
}

async function rowOf(bundleId: string): Promise<{ status: string; stats: unknown }> {
  const [found] = await getTestDb().execute<{ status: string; stats: unknown }>(
    sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No such bundle.');
  }
  return found;
}

async function alerts(): Promise<unknown[]> {
  return (await peekQueue('ops.alert')).map((job) => job.data);
}

describe('rejectLoadFailed', () => {
  it('rejects a loading row, appends the gate and sends one alert', async () => {
    const row = await insertDataBundle(getTestDb(), { status: 'loading', loadedAt: null });
    expect(await rejectThroughJob(row.id, 'TypeError')).toEqual({
      outcome: 'completed',
      rejected: true,
    });
    expect(await rowOf(row.id)).toEqual({
      status: 'rejected',
      stats: {
        ...emptyStats(),
        gates: [{ name: LOAD_FAILED_GATE, passed: false, detail: 'TypeError' }],
      },
    });
    expect(await alerts()).toEqual([
      {
        kind: 'bundle_rejected',
        values: { bundleId: row.id, version: row.version, gate: 'load_failed' },
      },
    ]);
    // A second final failure finds the row settled.
    expect((await rejectThroughJob(row.id, 'TypeError')).rejected).toBe(false);
    expect(await alerts()).toHaveLength(1);
    const logged = captureLogs().lines.filter((line) => line.parsed.event === 'bundle.rejected');
    expect(logged).toHaveLength(1);
  });

  it('gives a money row the money stats and alert', async () => {
    const version = '20270101T000000Z-money';
    const row = await insertDataBundle(getTestDb(), {
      kind: 'money',
      version,
      status: 'loading',
      loadedAt: null,
    });
    expect((await rejectThroughJob(row.id, 'Error')).rejected).toBe(true);
    expect(await rowOf(row.id)).toEqual({
      status: 'rejected',
      stats: {
        ...emptyKindStats(),
        gates: [{ name: LOAD_FAILED_GATE, passed: false, detail: 'Error' }],
      },
    });
    expect(await peekQueue('ops.alert')).toMatchObject([
      {
        data: {
          kind: 'bundle_rejected',
          values: { kind: 'money', bundleId: row.id, version, gate: 'load_failed' },
        },
        singletonKey: `money:${row.id}`,
      },
    ]);
  });

  it('leaves a row that is not loading alone', async () => {
    for (const status of ['loaded', 'held', 'rejected', 'reverted']) {
      const row = await insertDataBundle(getTestDb(), { status });
      expect((await rejectThroughJob(row.id, 'Error')).rejected, status).toBe(false);
      expect(await rowOf(row.id), status).toEqual({ status, stats: null });
    }
    expect(await alerts()).toEqual([]);
  });

  it('keeps the row loading when the alert cannot be sent', async () => {
    const row = await insertDataBundle(getTestDb(), { status: 'loading', loadedAt: null });
    const send = await fixtureEnqueue();
    const refusing: Enqueue = (name, payload, options) =>
      name === 'ops.alert'
        ? Promise.reject(new FixtureSendError('fixture send refused'))
        : send(name, payload, options);
    expect((await rejectThroughJob(row.id, 'Error', refusing)).outcome).toBe('failed');
    expect(await rowOf(row.id)).toEqual({ status: 'loading', stats: null });
    expect(captureLogs().lines.some((line) => line.parsed.event === 'bundle.rejected')).toBe(false);
  });
});
