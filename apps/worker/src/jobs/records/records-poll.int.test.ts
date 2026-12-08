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
import { MONEY_POINTER_KEY } from './money-poll.ts';
import { RECORDS_POINTER_KEY, recordsPoll } from './records-poll.ts';

// TEST-record-jobs: J-records.poll.

const NOW = new Date('2026-11-16T13:00:00Z');
const HOUR_MS = 3_600_000;
const NEWER = '20261116T070000Z-records';
const OLDER = '20261115T070000Z-records';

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
      published_at: '2026-11-16T07:30:00.000Z',
    }),
  );
}

async function point(version: string, kind = 'records', key = RECORDS_POINTER_KEY): Promise<void> {
  await putTestObject('data', key, pointerBytes(kind, version), 'application/json');
}

async function poll(clock = new FakeClock(NOW)): Promise<void> {
  const result = await runJob(recordsPoll, {}, { clock });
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

async function loadedRecords(version: string, loadedAt: Date): Promise<void> {
  await insertDataBundle(getTestDb(), { version, kind: 'records', status: 'loaded', loadedAt });
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-records.poll', () => {
  it('a newer pointer inserts one loading row and one job', async () => {
    await point(NEWER);
    await poll();
    const rows = await bundles();
    expect(rows.map(({ version, kind, status }) => ({ version, kind, status }))).toEqual([
      { version: NEWER, kind: 'records', status: 'loading' },
    ]);
    const jobs = await peekQueue('records.load');
    expect(jobs.map((job) => ({ data: job.data, singletonKey: job.singletonKey }))).toEqual([
      { data: { bundleId: rows[0]?.id, mode: 'new' }, singletonKey: `records:${NEWER}` },
    ]);
    // Neither the full nor the money bundle's job is started by this one.
    expect(await peekQueue('bundle.load')).toEqual([]);
    expect(await peekQueue('money.load')).toEqual([]);
  });

  it('the same pointer later inserts nothing', async () => {
    await point(NEWER);
    await poll();
    await poll(new FakeClock(new Date(NOW.getTime() + HOUR_MS)));
    expect(await bundles()).toHaveLength(1);
    expect(await peekQueue('records.load')).toHaveLength(1);
  });

  it('is idempotent', async () => {
    await point(NEWER);
    await poll();
    await poll();
    const rows = await bundles();
    expect(rows.map(({ version, status }) => ({ version, status }))).toEqual([
      { version: NEWER, status: 'loading' },
    ]);
    expect(await peekQueue('records.load')).toHaveLength(1);
  });

  it('an older pointer inserts nothing', async () => {
    await loadedRecords(NEWER, NOW);
    await point(OLDER);
    await poll();
    expect((await bundles()).map((row) => row.version)).toEqual([NEWER]);
    expect(await peekQueue('records.load')).toEqual([]);
  });

  it('a version of any status counts', async () => {
    await insertDataBundle(getTestDb(), {
      version: NEWER,
      kind: 'records',
      status: 'reverted',
      loadedAt: NOW,
    });
    await point(NEWER);
    await poll();
    expect((await bundles()).map((row) => row.status)).toEqual(['reverted']);
    expect(await peekQueue('records.load')).toEqual([]);
  });

  it('a newer money bundle does not block a records pointer', async () => {
    await insertDataBundle(getTestDb(), {
      version: '20261231T000000Z-money',
      kind: 'money',
      status: 'loaded',
      loadedAt: NOW,
    });
    await point(NEWER);
    await poll();
    expect(await peekQueue('records.load')).toHaveLength(1);
  });

  it('a loaded sample version does not block a real pointer', async () => {
    await loadedRecords('sample-20991231T000000Z-records', NOW);
    await point(NEWER);
    await poll();
    expect((await bundles()).map(({ version, status }) => ({ version, status }))).toEqual([
      { version: NEWER, status: 'loading' },
      { version: 'sample-20991231T000000Z-records', status: 'loaded' },
    ]);
    expect(await peekQueue('records.load')).toHaveLength(1);
  });

  it('only records.json is read', async () => {
    await point('20261116T120000Z-full', 'full', FULL_POINTER_KEY);
    await point('20261116T120000Z-money', 'money', MONEY_POINTER_KEY);
    await poll();
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('records.load')).toEqual([]);
    expect(await peekQueue('money.load')).toEqual([]);
    expect(await peekQueue('bundle.load')).toEqual([]);
    expect(warnings()).toEqual([]);
  });

  it('an invalid pointer is absent', async () => {
    // A valid pointer of another kind, written to the records key.
    await point('20261116T070000Z-money', 'money');
    await poll();
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['bundle.pointer_invalid', RECORDS_POINTER_KEY],
    ]);

    const garbled = 'fixture-not-json {';
    await putTestObject(
      'data',
      RECORDS_POINTER_KEY,
      new TextEncoder().encode(garbled),
      'application/json',
    );
    await poll();
    // A sample version is never a pointer's: the schema refuses it.
    await putTestObject(
      'data',
      RECORDS_POINTER_KEY,
      pointerBytes('records', 'sample-20261116T070000Z-records'),
      'application/json',
    );
    await poll();
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['bundle.pointer_invalid', RECORDS_POINTER_KEY],
      ['index_file.invalid', RECORDS_POINTER_KEY],
      ['index_file.invalid', RECORDS_POINTER_KEY],
    ]);
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('records.load')).toEqual([]);
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain(garbled);
    expect(raw).not.toContain('sample-20261116T070000Z-records');
  });

  it('an invalid pointer still runs the age alarm', async () => {
    await loadedRecords(OLDER, new Date(NOW.getTime() - 72 * HOUR_MS));
    await point('20261116T070000Z-money', 'money');
    await poll();
    expect(await staleAlerts()).toEqual([
      {
        data: { kind: 'bundle_stale', values: { kind: 'records', hoursSince: 72 } },
        singletonKey: 'stale:records',
      },
    ]);
  });

  it('the alarm fires after 48 hours, once a day', async () => {
    const db = getTestDb();
    await loadedRecords(OLDER, new Date(NOW.getTime() - 48 * HOUR_MS));
    await poll();
    expect(await staleAlerts()).toEqual([]);

    await db.execute(
      sql`update data_bundles set loaded_at = ${new Date(NOW.getTime() - 49 * HOUR_MS).toISOString()}::timestamptz
          where version = ${OLDER}`,
    );
    await poll();
    expect(await staleAlerts()).toEqual([
      {
        data: { kind: 'bundle_stale', values: { kind: 'records', hoursSince: 49 } },
        singletonKey: 'stale:records',
      },
    ]);
    // A second run inside the day is throttled.
    await poll(new FakeClock(new Date(NOW.getTime() + HOUR_MS)));
    expect(await staleAlerts()).toHaveLength(1);
  });

  it('no alarm when no records bundle was ever loaded', async () => {
    await insertDataBundle(getTestDb(), {
      version: OLDER,
      kind: 'records',
      status: 'rejected',
      loadedAt: null,
    });
    await insertDataBundle(getTestDb(), {
      version: '20261001T000000Z-money',
      kind: 'money',
      status: 'loaded',
      loadedAt: new Date(NOW.getTime() - 30 * 24 * HOUR_MS),
    });
    await poll();
    expect(await staleAlerts()).toEqual([]);
  });

  it('an invalid payload is a permanent failure', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(recordsPoll, extra as JobPayload<'records.poll'>, {
      clock: new FakeClock(NOW),
    });
    expect(result.outcome).toBe('permanent');
    expect(await bundles()).toEqual([]);
  });

  it('a bucket error is retried', async () => {
    await point(NEWER);
    const data = await getTestBucket('data');
    const missing = { ...data, bucket: 'fixture-missing-bucket' };
    const result = await runJob(
      recordsPoll,
      {},
      { clock: new FakeClock(NOW), storage: { data: missing } },
    );
    expect(result.outcome).toBe('failed');
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('records.load')).toEqual([]);
  });
});
