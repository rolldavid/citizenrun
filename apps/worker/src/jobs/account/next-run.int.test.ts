import { adminActions, createEnqueue, markAccountDeleting, reports, users } from '@citizenrun/db';
import {
  createTestBoss,
  getTestDb,
  insertPost,
  insertReport,
  insertUser,
  noJobs,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { reportsSla } from '../reports/sla.ts';
import { accountDelete } from './delete.ts';
import { REPORT_HOLD_MAX_DAYS } from './report-hold.ts';

// The runs of one deletion follow each other until nothing is held, whatever ends one of them.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** An account being deleted since the clock's time, with one post under an open report. */
async function heldAccount(clock: FakeClock): Promise<{ userId: string; reportId: string }> {
  const author = await insertUser(getTestDb());
  const post = await insertPost(getTestDb(), { authorId: author.id });
  const report = await insertReport(getTestDb(), { targetType: 'post', targetId: post.id });
  await getTestDb().transaction((tx) => markAccountDeleting(tx, author.id, noJobs));
  await getTestDb()
    .update(users)
    .set({ deletionRequestedAt: clock.now() })
    .where(eq(users.id, author.id));
  const first = await runJob(accountDelete, { userId: author.id, skipDeferral: false }, { clock });
  expect(first.outcome).toBe('completed');
  return { userId: author.id, reportId: report.id };
}

async function sla(clock: FakeClock): Promise<void> {
  expect((await runJob(reportsSla, { scope: 'hourly' }, { clock })).outcome).toBe('completed');
}

async function userExists(userId: string): Promise<boolean> {
  return (await getTestDb().select().from(users).where(eq(users.id, userId))).length === 1;
}

// Ends every queued run as a third failure does; pg-boss keeps the row for a day.
async function deadLetterRuns(): Promise<void> {
  await getTestDb().execute(
    sql`update pgboss.job set state = 'failed', completed_on = now()
        where name = 'account.delete' and state in ('created', 'retry')`,
  );
}

// The queue drops a finished run after a day.
async function dropFinishedRuns(): Promise<void> {
  await getTestDb().execute(
    sql`delete from pgboss.job where name = 'account.delete' and state in ('completed', 'failed')`,
  );
}

/** An account suspended as `under_18` and being deleted, with an open report on its profile. */
async function minorAccount(clock: FakeClock, under13: boolean): Promise<string> {
  const minor = await insertUser(getTestDb());
  await insertReport(getTestDb(), { targetType: 'user', targetId: minor.id });
  await getTestDb()
    .insert(adminActions)
    .values({
      id: newId(),
      adminId: newId(),
      action: 'user.suspend',
      target: {
        type: 'user',
        id: minor.id,
        reason: 'under_18',
        ...(under13 ? { under_13: true } : {}),
      },
    });
  await getTestDb()
    .update(users)
    .set({ suspendedAt: new Date(), suspendedReason: 'under_18' })
    .where(eq(users.id, minor.id));
  await getTestDb().transaction((tx) => markAccountDeleting(tx, minor.id, noJobs));
  await getTestDb()
    .update(users)
    .set({ deletionRequestedAt: clock.now() })
    .where(eq(users.id, minor.id));
  return minor.id;
}

/** Hours from now to the start of each queued run. */
async function hoursToStart(): Promise<number[]> {
  return (await peekQueue('account.delete')).map(
    (job) => (job.startAfter.getTime() - Date.now()) / HOUR_MS,
  );
}

async function startNow(): Promise<void> {
  await getTestDb().execute(
    sql`update pgboss.job set start_after = now() - interval '1 second'
        where name = 'account.delete' and state = 'created'`,
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('the runs of a deletion', () => {
  it('a chain that failed for good is restarted and ends by the 30-day limit', async () => {
    const clock = new FakeClock();
    const { userId } = await heldAccount(clock);
    await deadLetterRuns();
    expect(await peekQueue('account.delete')).toEqual([]);

    clock.advance(3 * DAY_MS);
    await sla(clock);
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
      { userId, skipDeferral: false },
    ]);
    // The restarted run looks, keeps the post and queues the next.
    await startNow();
    expect(await runQueued({ queues: ['account.delete'], clock })).toHaveLength(1);
    expect(await userExists(userId)).toBe(true);
    expect(await peekQueue('account.delete')).toHaveLength(1);

    // It fails for good again, and at 30 days the content still goes.
    await deadLetterRuns();
    clock.advance((REPORT_HOLD_MAX_DAYS - 3) * DAY_MS);
    await sla(clock);
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toContainEqual({
      kind: 'stuck_items',
      values: { what: 'deletion', count: 1 },
    });
    await startNow();
    expect(await runQueued({ queues: ['account.delete'], clock })).toHaveLength(1);
    expect(await userExists(userId)).toBe(false);
    expect(await peekQueue('account.delete')).toEqual([]);
  });

  it('a chain that failed for good runs again a day later, not every hour', async () => {
    const clock = new FakeClock();
    await heldAccount(clock);
    for (let day = 0; day < 2; day += 1) {
      await deadLetterRuns();
      for (let hour = 0; hour < 3; hour += 1) {
        await sla(clock);
        // Nothing runs now, so nothing can fail and alert again.
        expect(await runQueued({ queues: ['account.delete'], clock })).toEqual([]);
      }
      const starts = await hoursToStart();
      expect(starts).toHaveLength(1);
      expect(starts[0]).toBeGreaterThan(23);
      expect(starts[0]).toBeLessThan(24.1);
    }
  });

  it('a failed chain does not wait past the 30-day limit', async () => {
    const clock = new FakeClock();
    await heldAccount(clock);
    await deadLetterRuns();
    clock.advance(REPORT_HOLD_MAX_DAYS * DAY_MS - 5 * HOUR_MS);
    await sla(clock);
    const starts = await hoursToStart();
    expect(starts).toHaveLength(1);
    expect(starts[0]).toBeGreaterThan(4.9);
    expect(starts[0]).toBeLessThan(5.1);
  });

  it('a chain lost without a failure starts at once', async () => {
    const clock = new FakeClock();
    const { userId, reportId } = await heldAccount(clock);
    await getTestDb().execute(sql`delete from pgboss.job where name = 'account.delete'`);
    await getTestDb().update(reports).set({ status: 'dismissed' }).where(eq(reports.id, reportId));
    await sla(clock);
    expect(await runQueued({ queues: ['account.delete'], clock })).toHaveLength(1);
    expect(await userExists(userId)).toBe(false);
  });

  it('a healthy chain gets no second run', async () => {
    const clock = new FakeClock();
    const { userId } = await heldAccount(clock);
    for (let hour = 0; hour < 3; hour += 1) {
      await sla(clock);
      expect(await peekQueue('account.delete')).toHaveLength(1);
      await startNow();
      expect(await runQueued({ queues: ['account.delete'], clock })).toHaveLength(1);
      clock.advance(HOUR_MS);
    }
    expect(await userExists(userId)).toBe(true);
    expect(await peekQueue('account.delete')).toHaveLength(1);
    // A run repeated after its commit finds the next one queued.
    await runJob(accountDelete, { userId, skipDeferral: false }, { clock });
    expect(await peekQueue('account.delete')).toHaveLength(1);
  });

  it('an overdue run gets one more, never a pile', async () => {
    const clock = new FakeClock();
    const { userId, reportId } = await heldAccount(clock);
    await getTestDb().execute(
      sql`update pgboss.job set start_after = now() - interval '3 hours'
          where name = 'account.delete' and state = 'created'`,
    );
    for (let hour = 0; hour < 3; hour += 1) {
      await sla(clock);
    }
    expect(await peekQueue('account.delete')).toHaveLength(2);
    // Served, the two become one chain again.
    expect(await runQueued({ queues: ['account.delete'], clock })).toHaveLength(2);
    expect(await peekQueue('account.delete')).toHaveLength(1);
    await getTestDb().update(reports).set({ status: 'dismissed' }).where(eq(reports.id, reportId));
    await startNow();
    await runQueued({ queues: ['account.delete'], clock });
    expect(await userExists(userId)).toBe(false);
  });

  it("an under-13 account's restarted run still keeps nothing", async () => {
    const clock = new FakeClock();
    const minor = await insertUser(getTestDb());
    await insertReport(getTestDb(), { targetType: 'user', targetId: minor.id });
    await getTestDb().transaction((tx) => markAccountDeleting(tx, minor.id, noJobs));
    await createEnqueue(await createTestBoss())('account.delete', {
      userId: minor.id,
      skipDeferral: true,
    });
    await deadLetterRuns();
    await sla(clock);
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
      { userId: minor.id, skipDeferral: true },
    ]);
    await startNow();
    await runQueued({ queues: ['account.delete'], clock });
    expect(await userExists(minor.id)).toBe(false);
  });

  it('an under-13 account whose runs left the queue still keeps nothing', async () => {
    const clock = new FakeClock();
    const userId = await minorAccount(clock, true);
    await sla(clock);
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
      { userId, skipDeferral: true },
    ]);
    await runQueued({ queues: ['account.delete'], clock });
    expect(await userExists(userId)).toBe(false);
  });

  it("a store signal's under-13 account whose runs left the queue still keeps nothing", async () => {
    const clock = new FakeClock();
    // No admin acted, so no audit row says it: the finding is on the account.
    const minor = await insertUser(getTestDb());
    await insertReport(getTestDb(), { targetType: 'user', targetId: minor.id });
    await getTestDb()
      .update(users)
      .set({ suspendedAt: clock.now(), suspendedReason: 'under_18', under13: true })
      .where(eq(users.id, minor.id));
    await getTestDb().transaction((tx) => markAccountDeleting(tx, minor.id, noJobs));
    await sla(clock);
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
      { userId: minor.id, skipDeferral: true },
    ]);
    await runQueued({ queues: ['account.delete'], clock });
    expect(await userExists(minor.id)).toBe(false);
  });

  it('a run that keeps nothing is carried on while it waits a day', async () => {
    const clock = new FakeClock();
    const minor = await insertUser(getTestDb());
    await getTestDb().transaction((tx) => markAccountDeleting(tx, minor.id, noJobs));
    await createEnqueue(await createTestBoss())('account.delete', {
      userId: minor.id,
      skipDeferral: true,
    });
    for (let day = 0; day < 3; day += 1) {
      await deadLetterRuns();
      await sla(clock);
      await dropFinishedRuns();
      await sla(clock);
      expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
        { userId: minor.id, skipDeferral: true },
      ]);
    }
  });

  it("a 13 to 17 year old's reported content is kept", async () => {
    const clock = new FakeClock();
    const userId = await minorAccount(clock, false);
    await sla(clock);
    expect((await peekQueue('account.delete')).map((job) => job.data)).toEqual([
      { userId, skipDeferral: false },
    ]);
    await runQueued({ queues: ['account.delete'], clock });
    expect(await userExists(userId)).toBe(true);
  });
});
