import { dataBlockers, dataOpsRuns, dataOpsSnapshots } from '@citizenrun/db';
import { captureLogs, getTestDb, putTestObject, resetStorage } from '@citizenrun/db/testing';
import { OPS_JOB_ALARMS_KEY, newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import {
  fixtureBlocker,
  fixtureRunRecord,
  fixtureSnapshot,
  jsonBytes,
} from './data-ops.fixtures.ts';
import { OPS_LATEST_KEY, dataOpsIngest } from './ingest.ts';

const NOW = new Date('2027-01-11T11:35:00.000Z');
const GENERATED = new Date('2027-01-11T10:43:00.000Z');
const DAY_MS = 86_400_000;

async function putData(key: string, bytes: Uint8Array): Promise<void> {
  await putTestObject('data', key, bytes, 'application/json');
}

function recordKey(day: string, recordId: string): string {
  return `reports/runs/${day}/${recordId}.json`;
}

async function counts(): Promise<{ runs: number; snapshots: number; blockers: number }> {
  const [row] = await getTestDb().execute<{ runs: number; snapshots: number; blockers: number }>(
    sql`select (select count(*)::int from ${dataOpsRuns}) as runs,
               (select count(*)::int from ${dataOpsSnapshots}) as snapshots,
               (select count(*)::int from ${dataBlockers}) as blockers`,
    'objects',
  );
  return row ?? { runs: 0, snapshots: 0, blockers: 0 };
}

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

describe('J-data-ops.ingest', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('snapshot and records', async () => {
    const clock = new FakeClock(NOW);
    await putData(
      OPS_LATEST_KEY,
      jsonBytes(
        fixtureSnapshot(GENERATED, {
          blockers: [
            fixtureBlocker('owner_file:zz-roster'),
            fixtureBlocker('policy:fixture.example.test'),
          ],
        }),
      ),
    );
    const records = [
      fixtureRunRecord(new Date(NOW.getTime() - 3_600_000)),
      fixtureRunRecord(new Date(NOW.getTime() - DAY_MS), { outcome: 'failure', exit_code: 1 }),
      fixtureRunRecord(new Date(NOW.getTime() - 2 * DAY_MS), { trigger: 'hand' }),
    ];
    const days = ['2027-01-11', '2027-01-10', '2027-01-09'];
    for (const [index, record] of records.entries()) {
      await putData(recordKey(days[index] ?? '', record.record_id), jsonBytes(record));
    }
    // Three days back is not listed; an invalid record and a record under another id are skipped.
    const old = fixtureRunRecord(new Date(NOW.getTime() - 3 * DAY_MS));
    await putData(recordKey('2027-01-08', old.record_id), jsonBytes(old));
    const brokenKey = recordKey('2027-01-11', newId());
    await putData(brokenKey, new TextEncoder().encode('{"version":1,'));
    const otherKey = recordKey('2027-01-11', newId());
    await putData(otherKey, jsonBytes(fixtureRunRecord(NOW)));
    const strayKey = 'reports/runs/2027-01-11/notes.txt';
    await putData(strayKey, new TextEncoder().encode('fixture'));

    const first = await runJob(dataOpsIngest, {}, { clock });
    expect(first.outcome).toBe('completed');
    expect(await counts()).toEqual({ runs: 3, snapshots: 1, blockers: 2 });
    const stored = await getTestDb().select({ recordId: dataOpsRuns.recordId }).from(dataOpsRuns);
    expect(stored.map((row) => row.recordId).sort()).toEqual(
      records.map((record) => record.record_id).sort(),
    );
    expect(lines('data_ops.ingest.invalid').map((line) => line.objectKey)).toEqual(
      expect.arrayContaining([brokenKey, otherKey, strayKey]),
    );
    expect(lines('data_ops.ingest.invalid')).toHaveLength(3);
    expect(lines('data_ops.ingest.done')).toEqual([
      expect.objectContaining({
        snapshot: 'new',
        blockers: 2,
        blockersAdded: 2,
        runsListed: 5,
        runsStored: 3,
        runsInvalid: 3,
        runsLeft: 0,
      }),
    ]);

    // A second run stores nothing new.
    captureLogs().clear();
    const second = await runJob(dataOpsIngest, {}, { clock });
    expect(second.outcome).toBe('completed');
    expect(await counts()).toEqual({ runs: 3, snapshots: 1, blockers: 2 });
    expect(lines('data_ops.ingest.done')).toEqual([
      expect.objectContaining({ snapshot: 'current', runsStored: 0, runsInvalid: 3 }),
    ]);
  });

  it('raises no job alarm while the data engine is off', async () => {
    const alarms = {
      version: 1,
      generated_at: GENERATED.toISOString(),
      status: 'not_checked',
      not_checked_reason: 'fixture',
      alarms: [],
    };
    await putData(OPS_JOB_ALARMS_KEY, jsonBytes(alarms));
    const setEngine = (on: boolean) =>
      getTestDb().execute(sql`update app_flags set enabled = ${on} where key = 'data_engine_on'`);
    const ingest = async () => {
      const { outcome } = await runJob(dataOpsIngest, {}, { clock: new FakeClock(NOW) });
      expect(outcome).toBe('completed');
      return (await peekQueue('ops.alert')).length;
    };
    await setEngine(false);
    expect(await ingest()).toBe(0);
    await setEngine(true);
    expect(await ingest()).toBe(1);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock(NOW);
    await putData(
      OPS_LATEST_KEY,
      jsonBytes(
        fixtureSnapshot(GENERATED, { blockers: [fixtureBlocker('policy:a.example.test')] }),
      ),
    );
    const record = fixtureRunRecord(NOW);
    await putData(recordKey('2027-01-11', record.record_id), jsonBytes(record));
    expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
    const [blocker] = await getTestDb().select().from(dataBlockers);
    expect((await runJob(dataOpsIngest, {}, { clock, retryCount: 1 })).outcome).toBe('completed');
    expect(await counts()).toEqual({ runs: 1, snapshots: 1, blockers: 1 });
    expect(await getTestDb().select().from(dataBlockers)).toEqual([blocker]);
  });

  it('a newer snapshot clears the blockers it no longer lists', async () => {
    const clock = new FakeClock(NOW);
    await putData(
      OPS_LATEST_KEY,
      jsonBytes(
        fixtureSnapshot(new Date(GENERATED.getTime() - DAY_MS), {
          blockers: [
            fixtureBlocker('policy:a.example.test'),
            fixtureBlocker('policy:b.example.test'),
          ],
        }),
      ),
    );
    expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
    await putData(
      OPS_LATEST_KEY,
      jsonBytes(
        fixtureSnapshot(GENERATED, { blockers: [fixtureBlocker('policy:a.example.test')] }),
      ),
    );
    expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
    const rows = await getTestDb()
      .select({ key: dataBlockers.key, clearedAt: dataBlockers.clearedAt })
      .from(dataBlockers)
      .orderBy(dataBlockers.key);
    expect(rows).toEqual([
      { key: 'policy:a.example.test', clearedAt: null },
      { key: 'policy:b.example.test', clearedAt: GENERATED },
    ]);
    expect((await counts()).snapshots).toBe(2);
  });

  it('an invalid or missing snapshot is skipped and the records are still read', async () => {
    const clock = new FakeClock(NOW);
    const record = fixtureRunRecord(NOW);
    await putData(recordKey('2027-01-11', record.record_id), jsonBytes(record));
    expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
    expect(lines('data_ops.ingest.done')).toEqual([
      expect.objectContaining({ snapshot: 'none', runsStored: 1 }),
    ]);

    captureLogs().clear();
    await putData(OPS_LATEST_KEY, jsonBytes({ version: 1, generated_at: 'not an instant' }));
    expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
    expect(lines('data_ops.ingest.invalid').map((line) => line.objectKey)).toEqual([
      OPS_LATEST_KEY,
    ]);
    expect(lines('data_ops.ingest.done')).toEqual([
      expect.objectContaining({ snapshot: 'invalid' }),
    ]);
    expect(await counts()).toEqual({ runs: 1, snapshots: 0, blockers: 0 });
  });
});
