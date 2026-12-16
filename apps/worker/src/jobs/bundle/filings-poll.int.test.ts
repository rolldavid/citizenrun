import {
  captureLogs,
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureVersion,
  getTestBucket,
  getTestDb,
  insertDataBundle,
  putTestObject,
  resetStorage,
  writeFixtureBundle,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { FILINGS_POINTER_KEY, filingsPoll } from './filings-poll.ts';

// TEST-bundle-poll: J-filings.poll.

const NOW = new Date('2027-01-15T08:00:00Z');
const NEWER = fixtureVersion('2027-01-15T07:00:00Z', 'filings');
const OLDER = fixtureVersion('2027-01-15T06:00:00Z', 'filings');

type BundleRow = { id: string; version: string; kind: string; status: string };

async function bundles(): Promise<BundleRow[]> {
  return getTestDb().execute<BundleRow>(
    sql`select id, version, kind, status from data_bundles order by version`,
    'objects',
  );
}

async function publish(version: string): Promise<void> {
  await writeFixtureBundle({
    version,
    kind: 'filings',
    files: { filings: [fixtureFilingRow()] },
    filingSources: [fixtureFilingSource('zz-list', 1)],
    pointer: true,
  });
}

async function poll(overrides: Parameters<typeof runJob>[2] = {}): Promise<RunJobResult> {
  return runJob(filingsPoll, {}, { clock: new FakeClock(NOW), ...overrides });
}

function warnings(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.level === 'warn')
    .map((line) => line.parsed);
}

async function putPointer(body: string): Promise<void> {
  await putTestObject(
    'data',
    FILINGS_POINTER_KEY,
    new TextEncoder().encode(body),
    'application/json',
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-filings.poll', () => {
  it('a newer pointer inserts one loading row and one load job', async () => {
    await publish(NEWER);
    expect((await poll()).outcome).toBe('completed');
    const rows = await bundles();
    expect(rows.map(({ version, kind, status }) => ({ version, kind, status }))).toEqual([
      { version: NEWER, kind: 'filings', status: 'loading' },
    ]);
    const jobs = await peekQueue('bundle.load');
    expect(jobs.map((job) => ({ data: job.data, singletonKey: job.singletonKey }))).toEqual([
      { data: { bundleId: rows[0]?.id, mode: 'new' }, singletonKey: `bundle:${NEWER}` },
    ]);
  });

  it('the same pointer next run inserts nothing', async () => {
    await publish(NEWER);
    await poll();
    await poll();
    expect(await bundles()).toHaveLength(1);
    expect(await peekQueue('bundle.load')).toHaveLength(1);
  });

  it('an older or equal pointer, of a row of any status, does nothing', async () => {
    const rejected = await insertDataBundle(getTestDb(), {
      version: NEWER,
      kind: 'filings',
      status: 'rejected',
    });
    await publish(OLDER);
    await poll();
    await publish(NEWER);
    await poll();
    expect((await bundles()).map((row) => row.id)).toEqual([rejected.id]);
    expect(await peekQueue('bundle.load')).toEqual([]);
  });

  it('a full bundle of a later version does not hold a filings bundle back', async () => {
    await insertDataBundle(getTestDb(), {
      version: fixtureVersion('2027-01-15T07:30:00Z', 'full'),
      status: 'loaded',
      loadedAt: NOW,
    });
    await publish(NEWER);
    await poll();
    expect((await bundles()).filter((row) => row.kind === 'filings')).toHaveLength(1);
  });

  it('a missing pointer does nothing', async () => {
    expect((await poll()).outcome).toBe('completed');
    expect(await bundles()).toEqual([]);
    expect(await peekQueue('bundle.load')).toEqual([]);
    expect(warnings()).toEqual([]);
  });

  it('an invalid pointer is logged as index_file.invalid', async () => {
    const garbled = 'fixture-not-json {';
    await putPointer(garbled);
    expect((await poll()).outcome).toBe('completed');
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['index_file.invalid', FILINGS_POINTER_KEY],
    ]);
    expect(await bundles()).toEqual([]);
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain(garbled);
  });

  it('a full version in the filings pointer is bundle.pointer_invalid', async () => {
    const full = fixtureVersion('2027-01-15T07:00:00Z', 'full');
    await putPointer(
      JSON.stringify({
        kind: 'full',
        version: full,
        manifest: `bundles/${full}/manifest.json`,
        published_at: '2027-01-15T07:00:00.000Z',
      }),
    );
    expect((await poll()).outcome).toBe('completed');
    expect(warnings().map((line) => [line.event, line.objectKey])).toEqual([
      ['bundle.pointer_invalid', FILINGS_POINTER_KEY],
    ]);
    expect(await bundles()).toEqual([]);
  });

  it('sample- rows are left out', async () => {
    await insertDataBundle(getTestDb(), {
      version: 'sample-20270101T000000Z-filings',
      kind: 'filings',
      status: 'loaded',
      loadedAt: NOW,
    });
    await publish(NEWER);
    await poll();
    expect((await bundles()).map(({ version, status }) => ({ version, status }))).toEqual([
      { version: NEWER, status: 'loading' },
      { version: 'sample-20270101T000000Z-filings', status: 'loaded' },
    ]);
    expect(await peekQueue('bundle.load')).toHaveLength(1);
  });

  it('a bucket error is retried', async () => {
    const data = await getTestBucket('data');
    const result = await poll({
      storage: { data: { client: data.client, bucket: `${data.bucket}-gone` } },
    });
    expect(result.outcome).toBe('failed');
    expect(await bundles()).toEqual([]);
  });

  it('is idempotent', async () => {
    await publish(NEWER);
    const first = await poll();
    const second = await poll();
    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    expect(await bundles()).toHaveLength(1);
  });
});
