import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertUser,
  insertUserAffinity,
  makeUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PermanentJobError, RetryableJobError } from '../types.ts';
import { AFFINITY_DECAY_BATCH, AFFINITY_DECAY_MARKER, affinityDecayJob } from './affinity-decay.ts';

// TEST-affinity-decay: J-affinity.decay, 2% a day, once a UTC day, personalised users only.

const NOW = '2027-03-05T10:25:00.000Z';
const NEXT_DAY = '2027-03-06T10:25:00.000Z';

async function weightOf(db: Db, userId: string, key: string): Promise<number | null> {
  const [row] = await db.execute<{ weight: number }>(
    sql`select weight from user_affinities where user_id = ${userId}::uuid and key = ${key}`,
    'objects',
  );
  return row === undefined ? null : row.weight;
}

async function decay(at: string = NOW): Promise<void> {
  const result = await runJob(affinityDecayJob, {}, { clock: new FakeClock(at) });
  expect(result.outcome).toBe('completed');
}

function lastLine(event: string): Record<string, unknown> | undefined {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed)
    .at(-1);
}

describe('J-affinity.decay', () => {
  it('0.5 becomes 0.49', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: 'schools', weight: 0.5 });
    await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: 'housing', weight: -0.5 });

    await decay();
    expect(await weightOf(db, user.id, 'schools')).toBeCloseTo(0.49, 6);
    expect(await weightOf(db, user.id, 'housing')).toBeCloseTo(-0.49, 6);
    expect(lastLine('affinity.decay.done')).toMatchObject({ users: 1, updated: 2, deleted: 0 });
  });

  it('weights under 0.001 are deleted', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const weights = { a: 0.0009, b: -0.0009, c: 0.00101, d: 0.0011 };
    for (const [key, weight] of Object.entries(weights)) {
      await insertUserAffinity(db, { userId: user.id, kind: 'issue', key, weight });
    }

    await decay();
    expect(await weightOf(db, user.id, 'a')).toBeNull();
    expect(await weightOf(db, user.id, 'b')).toBeNull();
    // 0.00101 is 0.00099 after the decay.
    expect(await weightOf(db, user.id, 'c')).toBeNull();
    expect(await weightOf(db, user.id, 'd')).toBeCloseTo(0.0011 * 0.98, 6);
    expect(lastLine('affinity.decay.done')).toMatchObject({ users: 1, updated: 4, deleted: 3 });
  });

  it("a non-personalised user's weights stay", async () => {
    const db = getTestDb();
    const off = await insertUser(db, { personalize: false });
    await insertUserAffinity(db, { userId: off.id, kind: 'issue', key: 'schools', weight: 0.5 });
    const on = await insertUser(db);
    await insertUserAffinity(db, { userId: on.id, kind: 'issue', key: 'schools', weight: 0.5 });

    await decay();
    expect(await weightOf(db, off.id, 'schools')).toBeCloseTo(0.5, 6);
    expect(await weightOf(db, on.id, 'schools')).toBeCloseTo(0.49, 6);
  });

  it("an opted-out user's zero and sub-threshold weights stay", async () => {
    const db = getTestDb();
    const off = await insertUser(db, { personalize: false });
    // 5.96e-9 is what the run, share and hide nudges leave in real precision.
    const small = { zero: 0, tiny: 5.96e-9, low: 0.0009, negative: -0.0009 };
    for (const [key, weight] of Object.entries(small)) {
      await insertUserAffinity(db, { userId: off.id, kind: 'issue', key, weight });
    }
    const on = await insertUser(db);
    await insertUserAffinity(db, { userId: on.id, kind: 'issue', key: 'low', weight: 0.0009 });
    await insertUserAffinity(db, { userId: on.id, kind: 'issue', key: 'zero', weight: 0 });

    await decay();
    for (const [key, weight] of Object.entries(small)) {
      expect(await weightOf(db, off.id, key), key).toBeCloseTo(weight, 12);
    }
    expect(await weightOf(db, on.id, 'low')).toBeNull();
    expect(await weightOf(db, on.id, 'zero')).toBeNull();
    expect(lastLine('affinity.decay.done')).toMatchObject({ users: 1, updated: 2, deleted: 2 });
  });

  it('is idempotent', async () => {
    // Running twice on one day decays once.
    const db = getTestDb();
    const user = await insertUser(db);
    await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: 'schools', weight: 0.5 });

    await decay();
    await decay();
    expect(await weightOf(db, user.id, 'schools')).toBeCloseTo(0.49, 6);
    const markers = await db.execute<{ period: string; count: number }>(
      sql`select period::text as period, count::int as count from usage_counters
          where name = ${AFFINITY_DECAY_MARKER}`,
      'objects',
    );
    expect(markers).toEqual([{ period: '2027-03-05', count: 1 }]);
    expect(lastLine('affinity.decay.skipped')).toMatchObject({ day: '2027-03-05' });
  });

  it('the next day decays again', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: 'schools', weight: 0.5 });

    await decay(NOW);
    await decay(NEXT_DAY);
    expect(await weightOf(db, user.id, 'schools')).toBeCloseTo(0.4802, 6);
  });

  it('more users than one batch holds', { timeout: 120_000 }, async () => {
    const db = getTestDb();
    const count = AFFINITY_DECAY_BATCH + 1;
    const made = await db
      .insert(users)
      .values(Array.from({ length: count }, () => makeUser()))
      .returning({ id: users.id });
    const ids = made.map((row) => row.id);
    await db.execute(
      sql`insert into user_affinities (user_id, kind, key, weight)
          select u, 'issue', 'schools', 0.5 from unnest(${sql.param(ids)}::uuid[]) u`,
    );

    await decay();
    const [row] = await db.execute<{ n: number; decayed: number }>(
      sql`select count(*)::int as n,
                 count(*) filter (where abs(weight - 0.49) < 0.000001)::int as decayed
          from user_affinities`,
      'objects',
    );
    expect(row).toEqual({ n: count, decayed: count });
    expect(lastLine('affinity.decay.done')).toMatchObject({ users: count, updated: count });
  });

  it('an invalid payload is a permanent failure', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(affinityDecayJob, extra as JobPayload<'affinity.decay'>);
    expect(result.outcome).toBe('permanent');
    expect(result.error).toBeInstanceOf(PermanentJobError);
    expect(await peekQueue('ops.dead')).toEqual([]);
  });

  it('a shutdown between batches is retried', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: 'schools', weight: 0.5 });
    const controller = new AbortController();
    controller.abort();
    const result = await runJob(
      affinityDecayJob,
      {},
      { clock: new FakeClock(NOW), signal: controller.signal },
    );
    expect(result.outcome).toBe('failed');
    expect(result.error).toBeInstanceOf(RetryableJobError);
    expect((result.error as RetryableJobError).reason).toBe('shutdown');
  });
});
