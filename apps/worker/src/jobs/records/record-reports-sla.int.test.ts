import { notifications } from '@citizenrun/db';
import {
  getTestDb,
  insertRecordHold,
  insertRecordReport,
  insertUser,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { recordReportsSla } from './record-reports-sla.ts';

// TEST-record-jobs: J-record-reports.sla, the dispute clock's alerts (CTL-105).

const NOW = new Date('2027-03-05T09:15:00.000Z');
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;

function at(offsetMs: number): Date {
  return new Date(NOW.getTime() + offsetMs);
}

async function runAt(now: Date) {
  const clock = new FakeClock(now);
  const result = await runJob(recordReportsSla, {}, { clock });
  expect(result.outcome, String(result.error)).toBe('completed');
  return clock;
}

async function queuedAlerts() {
  return (await peekQueue('notify.event')).map((job) => ({
    data: job.data,
    singletonKey: job.singletonKey,
  }));
}

async function alertRows() {
  return getTestDb()
    .select({
      userId: notifications.userId,
      type: notifications.type,
      target: notifications.target,
      dedupeKey: notifications.dedupeKey,
    })
    .from(notifications)
    .where(eq(notifications.type, 'admin_alert'))
    .orderBy(asc(notifications.dedupeKey), asc(notifications.userId));
}

async function counts(): Promise<{ reports: number; holds: number }> {
  const [row] = await getTestDb().execute<{ reports: number; holds: number }>(
    sql`select (select count(*)::int from record_reports) as reports,
               (select count(*)::int from record_holds) as holds`,
    'objects',
  );
  return { reports: row?.reports ?? 0, holds: row?.holds ?? 0 };
}

describe('J-record-reports.sla', () => {
  it('a report due in 24 hours gets one due alert', async () => {
    const db = getTestDb();
    const due = await insertRecordReport(db, { dueAt: at(DAY_MS) });
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      dueAt: at(DAY_MS + SECOND_MS),
    });
    await runAt(NOW);
    expect(await queuedAlerts()).toEqual([
      {
        data: {
          event: 'admin_alert',
          kind: 'record_report_due',
          subjectType: 'record_report',
          subjectId: due.id,
        },
        singletonKey: `record_report_due:${due.id}`,
      },
    ]);
  });

  it('a report past due gets one overdue alert a day', async () => {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    const report = await insertRecordReport(db, { dueAt: at(-HOUR_MS) });

    const clock = await runAt(NOW);
    await runQueued({ queues: ['notify.event'], clock });
    await runAt(at(HOUR_MS));
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(at(HOUR_MS)) });
    let rows = await alertRows();
    expect(rows).toHaveLength(admins.length);
    for (const row of rows) {
      expect(row.dedupeKey).toBe(`admin_alert:record_report_overdue:${report.id}:2027-03-05`);
    }

    const tomorrow = at(DAY_MS);
    await runAt(tomorrow);
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(tomorrow) });
    rows = await alertRows();
    expect(rows).toHaveLength(2 * admins.length);
    expect(new Set(rows.map((row) => row.dedupeKey))).toEqual(
      new Set([
        `admin_alert:record_report_overdue:${report.id}:2027-03-05`,
        `admin_alert:record_report_overdue:${report.id}:2027-03-06`,
      ]),
    );
  });

  it('a due alert is sent once', async () => {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    await insertUser(db);
    const report = await insertRecordReport(db, { dueAt: at(12 * HOUR_MS) });

    await runAt(NOW);
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(NOW) });
    await runAt(at(HOUR_MS));
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(at(HOUR_MS)) });

    const rows = await alertRows();
    expect(rows.map((row) => row.userId).sort()).toEqual(admins.map((admin) => admin.id).sort());
    for (const row of rows) {
      expect(row.dedupeKey).toBe(`admin_alert:record_report_due:${report.id}`);
      expect(row.target).toEqual({
        type: 'queue',
        id: report.id,
        alert: 'record_report_due',
        subject_type: 'record_report',
      });
    }
  });

  it('a hold past its due date is still active after the run', async () => {
    const db = getTestDb();
    await insertUser(db, { role: 'admin' });
    const report = await insertRecordReport(db, { dueAt: at(-3 * DAY_MS) });
    const hold = await insertRecordHold(db, { reportId: report.id, placedBy: 'report' });
    await runAt(NOW);
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(NOW) });
    const [row] = await db.execute<{ status: string; report_status: string }>(
      sql`select h.status, r.status as report_status
          from record_holds h join record_reports r on r.id = h.report_id
          where h.id = ${hold.id}::uuid`,
      'objects',
    );
    expect(row).toEqual({ status: 'active', report_status: 'open' });
  });

  it('a decided report gets no further alert', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    await insertRecordReport(db, {
      dueAt: at(-HOUR_MS),
      status: 'upheld',
      decidedAt: at(-2 * HOUR_MS),
      decidedBy: admin.id,
    });
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      dueAt: at(HOUR_MS),
      status: 'rejected',
      decidedAt: at(-2 * HOUR_MS),
      decidedBy: admin.id,
    });
    await runAt(NOW);
    expect(await queuedAlerts()).toEqual([]);
  });

  it('the job writes no row', async () => {
    const db = getTestDb();
    await insertUser(db, { role: 'admin' });
    const overdue = await insertRecordReport(db, { dueAt: at(-HOUR_MS) });
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      dueAt: at(HOUR_MS),
    });
    await insertRecordHold(db, { reportId: overdue.id, placedBy: 'report' });
    const before = await counts();
    const [snapshot] = await db.execute<{ rows: unknown }>(
      sql`select json_agg(r order by r.id) as rows from record_reports r`,
      'objects',
    );
    await runAt(NOW);
    expect(await counts()).toEqual(before);
    const [after] = await db.execute<{ rows: unknown }>(
      sql`select json_agg(r order by r.id) as rows from record_reports r`,
      'objects',
    );
    expect(after?.rows).toEqual(snapshot?.rows);
    expect(await queuedAlerts()).toHaveLength(2);
  });

  it('a run that cannot send fails and is retried', async () => {
    await insertRecordReport(getTestDb(), { dueAt: at(-HOUR_MS) });
    const result = await runJob(
      recordReportsSla,
      {},
      {
        clock: new FakeClock(NOW),
        enqueue: () => Promise.reject(new Error('fixture enqueue failure')),
      },
    );
    expect(result.outcome).toBe('failed');
  });

  // The same payload twice writes each alert once.
  it('is idempotent', async () => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const report = await insertRecordReport(getTestDb(), { dueAt: at(-HOUR_MS) });
    await runAt(NOW);
    await runAt(NOW);
    await runQueued({ queues: ['notify.event'], clock: new FakeClock(NOW) });
    expect(await alertRows()).toEqual([
      {
        userId: admin.id,
        type: 'admin_alert',
        target: {
          type: 'queue',
          id: report.id,
          alert: 'record_report_overdue',
          subject_type: 'record_report',
        },
        dedupeKey: `admin_alert:record_report_overdue:${report.id}:2027-03-05`,
      },
    ]);
  });
});
