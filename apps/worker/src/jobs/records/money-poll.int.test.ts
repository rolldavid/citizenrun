import {
  captureLogs,
  getTestBucket,
  getTestDb,
  insertDataBundle,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { FULL_POINTER_KEY } from '../bundle/poll.ts';
import { MONEY_POINTER_KEY, moneyPoll } from './money-poll.ts';

// TEST-record-jobs: J-money.poll.

const NOW = new Date('2026-11-16T13:00:00Z');
const DAY_MS = 86_400_000;
const NEWER = '20261116T120000Z-money';
const OLDER = '20261109T120000Z-money';

type BundleRow = { id: string; version: string; kind: string; status: string };

async function bundles(): Promise<BundleRow[]> {
  return getTestDb().execute<BundleRow>(
    sql`select id, version, kind, status from data_bundles order by version`,
    'objects',
  );
}

function pointerBytes(kind: string, version: string): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      kind,
      version,
      manifest: `bundles/${version}/manifest.json`,
      published_at: '2026-11-16T12:30:00.000Z',
    }),
  );
}

async function point(version: string, kind = 'money'): Promise<void> {
  await putTestObject('data', MONEY_POINTER_KEY, pointerBytes(kind, version), 'application/json');
}

async function poll(clock = new FakeClock(NOW)): Promise<void> {
  const result = await runJob(moneyPoll, {}, { clock });
  expect(result.outcome).toBe('completed');
}

function warnings(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.level === 'warn')
    .map((line) => line.parsed);
}

async function staleAlerts(): Promise<{ data: unknown; singletonKey: string | null }[]> {
  return (await peekQueue('ops.alert'))
    .filter(
      (job) =>
        typeof job.data === 'object' &&
        job.data !== null &&
        'kind' in job.data &&
        job.data.kind === 'bundle_stale',
    )
    .map((job) => ({ data: job.data, singletonKey: job.singletonKey }));
}

async function loadedMoney(version: string, loadedAt: Date): Promise<void> {
  await insertDataBundle(getTestDb(), { version, kind: 'money', status: 'loaded', loadedAt });
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-money.poll', () => {
  it('a newer pointer inserts one loading row and one job', async () => {
    await point(NEWER);
    await poll();
    const rows = await bundles();
    expect(rows.map(({ version, kind, status }) => ({ version, kind, status }))).toEqual([
      { version: NEWER, kind: 'money', status: 'loading' },
    ]);
    const jobs = await peekQueue('money.load');
    expect(jobs.map((job) => ({ data: job.data, singletonKey: job.singletonKey }))).toEqual([
      { data: { bundleId: rows[0]?.id, mode: 'new' }, singletonKey: `money:${NEWER}` },
    ]);
    // The full bundle's job is never started by this one.
    expect(await peekQueue('bundle.load')).toEqual([]);
  });

  it('the same pointer later inserts nothing', async () => {
    await point(NEWER);
    await poll();
    await poll(new FakeClock(new Date(NOW.getTime() + 3_600_000)));
    expect(await bundles()).toHaveLength(1);
    expect(await peekQueue('money.load')).toHaveLength(1);
  });

  it('is idempotent', async () => {
    await point(NEWER);
    await poll();
    await poll();
    const rows = await bundles();
    expect(rows.map(({ version, status }) => ({ version, status }))).toEqual([
      { version: NEWER, status: 'loading' },
    ]);
    expect(await peekQueue('money.load')).toHaveLength(1);
  });

  it('an older pointer inserts nothing', async () => {
    await loadedMoney(NEWER, NOW);
    await point(OLDER);
    await poll();
    expect((await bundles()).map((row) => row.version)).toEqual([NEWER]);
    expect(await peekQueue('money.load')).toEqual([]);
  });

  it('a version of any status counts', async () => {
    await insertDataBundle(getTestDb(), {
      version: NEWER,
      kind: 'money',
      status: 'reverted',
      loadedAt: NOW,
    });
    await point(NEWER);
    await poll();
    expect((await bundles()).map((row) => row.status)).toEqual(['reverted']);
    expect(await peekQueue('money.load')).toEqual([]);
  });

  it('a loaded sample version does not block a real pointer', async () => {
    await loadedMoney('sample-20991231T000000Z-money', NOW);
    await point(NEWER);
    await poll();
    expect((await bundles()).map(({ version, status }) => ({ version, status }))).toEqual([
      { version: NEWER, status: 'loading' },
      { version: 'sample-20991231T000000Z-money', status: 'loaded' },
    ]);
    expect(await peekQueue('money.load')).toHaveLength(1);
  });

  it('only money.json is read', async () => {
    const full = '20261116T120000Z-full';
    await putTestObject('data', FULL_POINTER_KEY, pointerBytes('full', full), 'application/json');
    await poll();
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('money.load')).toEqual([]);
    expect(await peekQueue('bundle.load')).toEqual([]);
    expect(warnings()).toEqual([]);
  });

  it('an invalid pointer is absent', async () => {
    await point('20261116T120000Z-records', 'records');
    await poll();
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['bundle.pointer_invalid', MONEY_POINTER_KEY],
    ]);

    const garbled = 'fixture-not-json {';
    await putTestObject(
      'data',
      MONEY_POINTER_KEY,
      new TextEncoder().encode(garbled),
      'application/json',
    );
    await poll();
    // A sample version is never a pointer's: the schema refuses it.
    await putTestObject(
      'data',
      MONEY_POINTER_KEY,
      pointerBytes('money', 'sample-20261116T120000Z-money'),
      'application/json',
    );
    await poll();
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['bundle.pointer_invalid', MONEY_POINTER_KEY],
      ['index_file.invalid', MONEY_POINTER_KEY],
      ['index_file.invalid', MONEY_POINTER_KEY],
    ]);
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('money.load')).toEqual([]);
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain(garbled);
    expect(raw).not.toContain('sample-20261116T120000Z-money');
  });

  it('the alarm fires after 14 days, once a day', async () => {
    const db = getTestDb();
    await loadedMoney(OLDER, new Date(NOW.getTime() - 14 * DAY_MS));
    await poll();
    expect(await staleAlerts()).toEqual([]);

    await db.execute(
      sql`update data_bundles set loaded_at = ${new Date(NOW.getTime() - 15 * DAY_MS).toISOString()}::timestamptz
          where version = ${OLDER}`,
    );
    await poll();
    expect(await staleAlerts()).toEqual([
      {
        data: { kind: 'bundle_stale', values: { kind: 'money', hoursSince: 360 } },
        singletonKey: 'stale:money',
      },
    ]);
    // A second run inside the day is throttled.
    await poll(new FakeClock(new Date(NOW.getTime() + 3_600_000)));
    expect(await staleAlerts()).toHaveLength(1);
  });

  it('no alarm when no money bundle was ever loaded', async () => {
    await insertDataBundle(getTestDb(), {
      version: OLDER,
      kind: 'money',
      status: 'rejected',
      loadedAt: null,
    });
    await insertDataBundle(getTestDb(), {
      version: '20261001T000000Z-full',
      status: 'loaded',
      loadedAt: new Date(NOW.getTime() - 30 * DAY_MS),
    });
    await poll();
    expect(await staleAlerts()).toEqual([]);
  });

  it('an invalid payload is a permanent failure', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(moneyPoll, extra as JobPayload<'money.poll'>, {
      clock: new FakeClock(NOW),
    });
    expect(result.outcome).toBe('permanent');
    expect(await bundles()).toEqual([]);
  });

  it('a bucket error is retried', async () => {
    const data = await getTestBucket('data');
    const missing = { ...data, bucket: 'fixture-missing-bucket' };
    const result = await runJob(
      moneyPoll,
      {},
      { clock: new FakeClock(NOW), storage: { data: missing } },
    );
    expect(result.outcome).toBe('failed');
    expect(await bundles()).toEqual([]);
  });
});
