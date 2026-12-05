import { accountNoticeRow, insertNotificationRows } from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import { idAt, insertNotification, insertUser } from '@citizenrun/db/testing';
import { MeSchema, NotificationsPageSchema, newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// TEST-record-jobs, the Activity half: a record report alert reaches the admins by email only, and
// Activity never lists the `admin_alert` type (D-801).

const MINUTE_MS = 60 * 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function db() {
  return testApp.deps.db;
}

function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Writes the row J-notify.event writes for an overdue record report, as its `admin_alert` branch shapes it. */
async function writeOverdueAlert(userId: string, reportId: string, at: Date): Promise<string> {
  const row = await insertNotification(db(), {
    userId,
    type: 'admin_alert',
    actorId: null,
    target: {
      type: 'queue',
      id: reportId,
      alert: 'record_report_overdue',
      subject_type: 'record_report',
    },
    groupKey: null,
    dedupeKey: `admin_alert:record_report_overdue:${reportId}:${utcDate(at)}`,
    pinned: false,
    createdAt: at,
  });
  return row.id;
}

async function write(userId: string, row: NotificationRowInput, at: Date): Promise<string> {
  const id = idAt(at);
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  return id;
}

describe('record report alerts in Activity', () => {
  it("an admin's activity never lists a record report alert", async () => {
    const admin = await insertUser(db(), { role: 'admin' });
    const auth = await signIn(db(), admin, 'bearer');
    const now = testApp.deps.clock.now();
    const reportId = newId();
    const alertId = await writeOverdueAlert(admin.id, reportId, now);
    // A notice the admin receives as any user, so the listing is shown to work.
    const noticeId = await write(
      admin.id,
      accountNoticeRow({
        recipientId: admin.id,
        kind: 'export_ready',
        subjectType: 'export',
        subjectId: newId(),
        utcDate: utcDate(now),
      }),
      new Date(now.getTime() - MINUTE_MS),
    );
    const [stored] = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from notifications
          where id = ${alertId}::uuid and type = 'admin_alert'`,
      'objects',
    );
    expect(stored?.n).toBe(1);

    const response = await testApp.request.get('/v1/notifications', { auth });
    expect(response.status).toBe(200);
    const text = await response.text();
    const page = NotificationsPageSchema.parse(JSON.parse(text));
    const ids = [...page.pinned, ...page.items].flatMap((item) => ('id' in item ? [item.id] : []));
    expect(ids).toContain(noticeId);
    expect(text).not.toContain(alertId);
    expect(text).not.toContain(reportId);
    expect(text).not.toContain('record_report');

    const me = await testApp.request.get('/v1/me', { auth });
    expect(me.status).toBe(200);
    expect(MeSchema.parse(await me.json()).unreadNotifications).toBe(1);
  });

  it('a user who is not an admin has no such row', async () => {
    const user = await insertUser(db());
    const auth = await signIn(db(), user, 'bearer');
    const admin = await insertUser(db(), { role: 'admin' });
    const now = testApp.deps.clock.now();
    const reportId = newId();
    await writeOverdueAlert(admin.id, reportId, now);

    const [rows] = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from notifications
          where user_id = ${user.id}::uuid and type = 'admin_alert'`,
      'objects',
    );
    expect(rows?.n).toBe(0);
    const response = await testApp.request.get('/v1/notifications', { auth });
    expect(response.status).toBe(200);
    const text = await response.text();
    const page = NotificationsPageSchema.parse(JSON.parse(text));
    expect([...page.pinned, ...page.items]).toEqual([]);
    expect(text).not.toContain(reportId);
  });
});
