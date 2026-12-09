import { notifications } from '@citizenrun/db';
import {
  getTestDb,
  insertRecordHold,
  insertRecordReport,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { reportsSla } from './sla.ts';

// J-reports.sla: the removal requests' reminders and the daily moderation digest.

const NOW = new Date('2027-03-05T09:10:00.000Z');
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function at(offsetMs: number): Date {
  return new Date(NOW.getTime() + offsetMs);
}

// An open removal request of `kind` due at `dueAt`; the requester is a fixture.
async function insertRemovalRequest(kind: string, dueAt: Date): Promise<string> {
  const id = newId();
  await getTestDb().execute(
    sql`insert into removal_requests
          (id, kind, requester_name, requester_contact, received_at, due_at)
        values (${id}::uuid, ${kind}, 'Fixture requester', 'fixture@example.test',
                ${at(-48 * HOUR_MS).toISOString()}::timestamptz, ${dueAt.toISOString()}::timestamptz)`,
  );
  return id;
}

async function run(scope: 'hourly' | 'digest', now: Date = NOW) {
  const result = await runJob(reportsSla, { scope }, { clock: new FakeClock(now) });
  expect(result.outcome, String(result.error)).toBe('completed');
}

async function alertKeys(): Promise<string[]> {
  const rows = await getTestDb()
    .select({ dedupeKey: notifications.dedupeKey })
    .from(notifications)
    .where(eq(notifications.type, 'admin_alert'))
    .orderBy(asc(notifications.dedupeKey));
  return rows.map((row) => row.dedupeKey ?? '');
}

describe('J-reports.sla hourly', () => {
  it('a request due within 12 hours gets a reminder, and within 2 hours a second one', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    const id = await insertRemovalRequest('photo', at(90 * MINUTE_MS));
    // First seen 11 hours before its due time: the 12-hour reminder.
    const early = at(90 * MINUTE_MS - 11 * HOUR_MS);
    await run('hourly', early);
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(early) });
    await run('hourly');
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(NOW) });
    await run('hourly', at(10 * MINUTE_MS));
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(at(10 * MINUTE_MS)) });
    expect(await alertKeys()).toEqual([
      `admin_alert:removal_due:${id}:12h`,
      `admin_alert:removal_due:${id}:2h`,
    ]);
  });

  it('a request past due gets one overdue alert a day', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    const id = await insertRemovalRequest('address', at(-HOUR_MS));
    await run('hourly');
    await run('hourly', at(HOUR_MS));
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(at(HOUR_MS)) });
    expect(await alertKeys()).toEqual([`admin_alert:removal_overdue:${id}:2027-03-05`]);
  });

  // The same payload twice writes each alert once.
  it('is idempotent', async () => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const id = await insertRemovalRequest('photo', at(5 * HOUR_MS));
    await run('hourly');
    await run('hourly');
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(NOW) });
    const rows = await getTestDb()
      .select({ userId: notifications.userId, dedupeKey: notifications.dedupeKey })
      .from(notifications)
      .where(eq(notifications.type, 'admin_alert'));
    expect(rows).toEqual([{ userId: admin.id, dedupeKey: `admin_alert:removal_due:${id}:12h` }]);
  });

  it('a request due later than 12 hours raises nothing', async () => {
    await insertRemovalRequest('photo', at(12 * HOUR_MS + MINUTE_MS));
    await run('hourly');
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a money removal request raises no removal alert', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    await insertRemovalRequest('money', at(HOUR_MS));
    await insertRemovalRequest('money', at(-HOUR_MS));
    await run('hourly');
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a record removal request raises no removal alert', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    await insertRemovalRequest('record', at(HOUR_MS));
    await insertRemovalRequest('record', at(-HOUR_MS));
    // A request of another kind beside them still gets its reminder.
    const photo = await insertRemovalRequest('photo', at(HOUR_MS));
    await run('hourly');
    expect((await peekQueue('notify.event')).map((job) => job.singletonKey)).toEqual([
      `removal_due:${photo}:2h`,
    ]);
  });
});

describe('J-reports.sla digest', () => {
  it('the digest carries the record counts', async () => {
    const db = getTestDb();
    await insertRemovalRequest('photo', at(24 * HOUR_MS));
    await insertRecordReport(db, { dueAt: at(-HOUR_MS) });
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      dueAt: at(24 * HOUR_MS),
    });
    await insertRecordHold(db);
    await run('digest');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => alert.data)).toEqual([
      {
        kind: 'moderation_digest',
        values: {
          reports: 0,
          heldMedia: 0,
          heldText: 0,
          claims: 0,
          filings: 0,
          fieldReports: 0,
          removals: 1,
          links: 0,
          recordReports: 2,
          recordReportsOverdue: 1,
          recordHolds: 1,
        },
      },
    ]);
  });

  it('the digest carries counts and no text, once a day', async () => {
    await run('digest');
    await run('digest', at(HOUR_MS));
    const alerts = await peekQueue('ops.alert');
    expect(alerts).toHaveLength(1);
    const values = (alerts[0]?.data as { values: Record<string, unknown> }).values;
    for (const value of Object.values(values)) {
      expect(typeof value).toBe('number');
    }
  });
});
