import type { Db } from '@citizenrun/db';
import { captureLogs, getTestDb, monthPartitionName } from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PermanentJobError } from '../types.ts';
import {
  PARTITIONED_TABLES,
  PARTITION_MONTHS_AHEAD,
  createPartitionsEnsureJob,
  partitionsEnsureJob,
} from './partitions-ensure.ts';

// J-partitions.ensure and TEST-retention's partitions part. The worker's test database is reused
// by later files, so only the three months the job re-creates are ever dropped.

type Table = (typeof PARTITIONED_TABLES)[number];

// The first instant of the UTC month `offset` months after the database's current month.
async function monthStart(db: Db, offset: number): Promise<Date> {
  const [row] = await db.execute<{ ms: number }>(
    sql`select (extract(epoch from (date_trunc('month', now() at time zone 'utc')
                + make_interval(months => ${offset}::int)) at time zone 'utc') * 1000)::float8 as ms`,
    'objects',
  );
  return new Date(Math.round(row?.ms ?? Number.NaN));
}

async function partitionNames(db: Db, table: Table): Promise<string[]> {
  const names: string[] = [];
  for (let offset = 0; offset <= PARTITION_MONTHS_AHEAD; offset += 1) {
    names.push(monthPartitionName(table, await monthStart(db, offset)));
  }
  return names;
}

async function exists(db: Db, name: string): Promise<boolean> {
  const [row] = await db.execute<{ reg: string | null }>(
    sql`select to_regclass(${name})::text as reg`,
    'objects',
  );
  return row?.reg !== null && row?.reg !== undefined;
}

async function drop(db: Db, name: string): Promise<void> {
  await db.execute(sql`drop table if exists ${sql.identifier(name)}`);
}

function doneLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'partitions.ensure.done')
    .map((line) => line.parsed);
}

describe('J-partitions.ensure', () => {
  it('creates this month and the next two', async () => {
    const db = getTestDb();
    const all: string[] = [];
    for (const table of PARTITIONED_TABLES) {
      for (const name of await partitionNames(db, table)) {
        await drop(db, name);
        all.push(name);
      }
    }
    expect(all).toHaveLength(9);
    for (const name of all) {
      expect(await exists(db, name), name).toBe(false);
    }

    const result = await runJob(partitionsEnsureJob, {});
    expect(result.outcome).toBe('completed');
    for (const name of all) {
      expect(await exists(db, name), name).toBe(true);
    }
    expect(doneLines().at(-1)).toMatchObject({ created: 9 });
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('a second run creates nothing', async () => {
    const db = getTestDb();
    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    const counts: number[] = [];
    for (const table of PARTITIONED_TABLES) {
      const [row] = await db.execute<{ made: number }>(
        sql`select os_ensure_month_partitions(${table}::regclass, ${PARTITION_MONTHS_AHEAD}::int) as made`,
        'objects',
      );
      counts.push(row?.made ?? -1);
    }
    expect(counts).toEqual([0, 0, 0]);
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('is idempotent', async () => {
    const db = getTestDb();
    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    expect(doneLines().at(-1)).toMatchObject({ created: 0 });
    for (const table of PARTITIONED_TABLES) {
      for (const name of await partitionNames(db, table)) {
        expect(await exists(db, name), name).toBe(true);
      }
    }
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('a dropped next-month partition is re-created', async () => {
    const db = getTestDb();
    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    const next = monthPartitionName('feed_features', await monthStart(db, 1));
    await drop(db, next);
    expect(await exists(db, next)).toBe(false);

    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    expect(await exists(db, next)).toBe(true);
    expect(doneLines().at(-1)).toMatchObject({ created: 1 });
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('the alert fires only when creation fails', async () => {
    const db = getTestDb();
    expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    const next = monthPartitionName('app_events', await monthStart(db, 1));
    await drop(db, next);
    try {
      const failing = createPartitionsEnsureJob({ ensure: () => Promise.resolve(0) });
      const result = await runJob(failing, {});
      expect(result.outcome).toBe('completed');
      const alerts = await peekQueue('ops.alert');
      expect(alerts.map((alert) => ({ data: alert.data, key: alert.singletonKey }))).toEqual([
        {
          data: { kind: 'partition_missing', values: { table: 'app_events' } },
          key: 'partition_missing:app_events',
        },
      ]);
      const missing = captureLogs().lines.filter(
        (line) => line.parsed.event === 'partitions.missing',
      );
      expect(missing.map((line) => [line.parsed.level, line.parsed.table])).toEqual([
        ['error', 'app_events'],
      ]);
    } finally {
      // Put the partition back for the files that follow in this database.
      expect((await runJob(partitionsEnsureJob, {})).outcome).toBe('completed');
    }
    expect(await exists(db, next)).toBe(true);
  });

  it('an invalid payload is a permanent failure', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(partitionsEnsureJob, extra as JobPayload<'partitions.ensure'>);
    expect(result.outcome).toBe('permanent');
    expect(result.error).toBeInstanceOf(PermanentJobError);
    expect(await peekQueue('ops.dead')).toEqual([]);
  });

  it('a failed creation is retried', async () => {
    const failing = createPartitionsEnsureJob({
      ensure: () => Promise.reject(new Error('fixture failure')),
    });
    const result = await runJob(failing, {});
    expect(result.outcome).toBe('failed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });
});
