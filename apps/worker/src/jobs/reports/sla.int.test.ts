import { notifications } from '@citizenrun/db';
import {
  getTestDb,
  insertClaim,
  insertLegalHold,
  insertModerationFlag,
  insertPost,
  insertRecordHold,
  insertRecordReport,
  insertReport,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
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

// The distinct dedupe keys: each admin holds its own row under the same key.
async function distinctAlertKeys(): Promise<string[]> {
  return [...new Set(await alertKeys())];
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

// The admin_alert rows of `kind`, counted per admin.
async function rowsPerAdmin(kind: string): Promise<Map<string, number>> {
  const rows = await getTestDb().execute<{ user_id: string; n: number }>(
    sql`select user_id, count(*)::int as n from notifications
        where type = 'admin_alert' and dedupe_key like ${`admin_alert:${kind}:%`}
        group by user_id`,
    'objects',
  );
  return new Map(rows.map((row) => [row.user_id, row.n]));
}

async function hourlyAndDrain(now: Date): Promise<void> {
  await run('hourly', now);
  await runQueued({ queues: ['notify.event'], clock: new FakeClock(now) });
}

describe('J-reports.sla, the report, CyberTipline and deletion clocks', () => {
  it('a report open 20 hours and 1 minute alerts once per admin and one open 19 hours 59 minutes does not', async () => {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    const late = await insertReport(db, { createdAt: at(-(20 * HOUR_MS + MINUTE_MS)) });
    const early = await insertReport(db, { createdAt: at(-(20 * HOUR_MS - MINUTE_MS)) });
    await hourlyAndDrain(NOW);
    const keys = await distinctAlertKeys();
    expect(keys).toEqual([`admin_alert:report_sla:${late.id}`]);
    expect(keys.join(' ')).not.toContain(early.id);
    const counts = await rowsPerAdmin('report_sla');
    expect(admins.map((admin) => counts.get(admin.id))).toEqual([1, 1]);
  });

  it('a second hourly run adds no notification', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    await insertReport(getTestDb(), { createdAt: at(-21 * HOUR_MS) });
    await hourlyAndDrain(NOW);
    const first = await alertKeys();
    await hourlyAndDrain(at(HOUR_MS));
    expect(await alertKeys()).toEqual(first);
    expect(first).toHaveLength(1);
  });

  it('a decided report raises no clock', async () => {
    await insertReport(getTestDb(), { createdAt: at(-30 * HOUR_MS), status: 'dismissed' });
    await run('hourly');
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a request due in 90 minutes that was first seen 11 hours before its due time has exactly two removal_due rows per admin (:12h and :2h), and a later run adds none', async () => {
    const db = getTestDb();
    const admins = [
      await insertUser(db, { role: 'admin' }),
      await insertUser(db, { role: 'admin' }),
    ];
    const id = await insertRemovalRequest('photo', at(90 * MINUTE_MS));
    await hourlyAndDrain(at(90 * MINUTE_MS - 11 * HOUR_MS));
    await hourlyAndDrain(NOW);
    await hourlyAndDrain(at(30 * MINUTE_MS));
    const counts = await rowsPerAdmin('removal_due');
    expect(admins.map((admin) => counts.get(admin.id))).toEqual([2, 2]);
    expect(await distinctAlertKeys()).toEqual([
      `admin_alert:removal_due:${id}:12h`,
      `admin_alert:removal_due:${id}:2h`,
    ]);
  });

  it('an overdue request alerts once a day', async () => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const id = await insertRemovalRequest('address', at(-HOUR_MS));
    await hourlyAndDrain(NOW);
    await hourlyAndDrain(at(10 * MINUTE_MS));
    await hourlyAndDrain(at(24 * HOUR_MS));
    expect((await rowsPerAdmin('removal_overdue')).get(admin.id)).toBe(2);
    expect(await alertKeys()).toEqual([
      `admin_alert:removal_overdue:${id}:2027-03-05`,
      `admin_alert:removal_overdue:${id}:2027-03-06`,
    ]);
  });

  it('an unfiled ncmec hold older than 24 hours alerts once a day', async () => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const hold = await insertLegalHold(getTestDb(), {
      reason: 'ncmec_report',
      createdAt: at(-(24 * HOUR_MS + MINUTE_MS)),
    });
    // One made within the day is not due yet.
    await insertLegalHold(getTestDb(), { reason: 'ncmec_report', createdAt: at(-23 * HOUR_MS) });
    await hourlyAndDrain(NOW);
    await hourlyAndDrain(at(HOUR_MS));
    await hourlyAndDrain(at(24 * HOUR_MS));
    // A day later the younger hold is due too.
    const keys = await alertKeys();
    expect(keys.filter((key) => key.includes(hold.id))).toEqual([
      `admin_alert:cybertip_task:${hold.id}:2027-03-05`,
      `admin_alert:cybertip_task:${hold.id}:2027-03-06`,
    ]);
    expect(keys).toHaveLength(3);
    expect((await rowsPerAdmin('cybertip_task')).get(admin.id)).toBe(3);
  });

  it('a reported one does not', async () => {
    await insertUser(getTestDb(), { role: 'admin' });
    await insertLegalHold(getTestDb(), {
      reason: 'ncmec_report',
      createdAt: at(-48 * HOUR_MS),
      reportedAt: at(-30 * HOUR_MS),
      reportRef: 'fixture-report-ref',
    });
    // A preservation request never opens the task.
    await insertLegalHold(getTestDb(), {
      reason: 'preservation_request',
      createdAt: at(-48 * HOUR_MS),
    });
    await run('hourly');
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a deleting account older than 24 hours with no open report raises stuck_items once in 6 hours', async () => {
    const db = getTestDb();
    await insertUser(db, {
      status: 'deleting',
      deletionRequestedAt: at(-(24 * HOUR_MS + MINUTE_MS)),
    });
    // Not stuck yet.
    await insertUser(db, { status: 'deleting', deletionRequestedAt: at(-23 * HOUR_MS) });
    await run('hourly');
    await run('hourly', at(MINUTE_MS));
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toEqual([
      { kind: 'stuck_items', values: { what: 'deletion', count: 1 } },
    ]);
  });

  it('one whose reported content is held does not, until 30 days have passed', async () => {
    const db = getTestDb();
    // What J-account.delete leaves while a report is open: no email and no age record.
    const held = async (hoursAgo: number, overrides: object): Promise<{ id: string }> =>
      insertUser(db, {
        status: 'deleting',
        deletionRequestedAt: at(-hoursAgo * HOUR_MS),
        ...overrides,
      });
    const bare = {
      email: null,
      ageMethod: null,
      ageResult: null,
      ageSourceTier: null,
      ageCheckedAt: null,
    };
    const onUser = await held(30, bare);
    await insertReport(db, { targetType: 'user', targetId: onUser.id });
    const onPost = await held(30, bare);
    const post = await insertPost(db, { authorId: onPost.id });
    await insertReport(db, { targetType: 'post', targetId: post.id });
    // Decided half an hour ago: J-account.delete has not looked again yet.
    const justDecided = await held(30, bare);
    await insertReport(db, {
      targetType: 'user',
      targetId: justDecided.id,
      status: 'actioned',
      decidedAt: at(-30 * MINUTE_MS),
    });
    // A report of child abuse on a whole chat, with a photo of theirs in its copy.
    const inChat = await held(30, bare);
    const { id: roomId } = await insertRoom(db);
    const message = await insertRoomMessageRow(db, {
      roomId,
      senderId: inChat.id,
      deletedAt: at(-30 * HOUR_MS),
      removedBy: 'author',
    });
    await insertReport(db, {
      targetType: 'room',
      targetId: roomId,
      reason: 'child_safety',
      context: {
        room_id: roomId,
        messages: [
          {
            id: message.id,
            position: message.position,
            sender_id: inChat.id,
            body: null,
            shared: null,
            attachment: {
              kind: 'photo',
              name: null,
              object_key: 'chats/fixture/1080.jpg',
              thumb_key: null,
              poster_key: null,
            },
            status: 'sent',
            removed_by: null,
            created_at: message.createdAt.toISOString(),
          },
        ],
        reported_message_id: null,
      },
    });
    await run('hourly');
    expect(await peekQueue('ops.alert')).toEqual([]);

    // An open report does not excuse an account that was never emptied, nor content
    // past its 30 days; nor does a decision made hours ago.
    const notEmptied = await held(30, {});
    await insertReport(db, { targetType: 'user', targetId: notEmptied.id });
    const late = await held(32 * 24, bare);
    await insertReport(db, { targetType: 'user', targetId: late.id });
    const missed = await held(30, bare);
    await insertReport(db, {
      targetType: 'user',
      targetId: missed.id,
      status: 'actioned',
      decidedAt: at(-3 * HOUR_MS),
    });
    await run('hourly');
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toEqual([
      { kind: 'stuck_items', values: { what: 'deletion', count: 3 } },
    ]);
  });
});

describe('J-reports.sla digest counts', () => {
  it('the digest carries counts and no text', async () => {
    const db = getTestDb();
    // Two open reports with marked notes on marked captions, and a decided one.
    const first = await insertReport(db);
    await insertReport(db, { reason: 'threat' });
    await insertReport(db, { status: 'actioned' });
    expect(first.note).toContain(marker());
    // Held media, held text, a resolved hold and a reports-sourced hold.
    await insertModerationFlag(db, { targetType: 'post_media', field: null, source: 'image' });
    await insertModerationFlag(db, { targetType: 'post', source: 'keyword' });
    await insertModerationFlag(db, { targetType: 'comment', source: 'ai' });
    // A chat message is text when the word list holds it, and media when the check of its photo does.
    await insertModerationFlag(db, { targetType: 'room_message', field: null, source: 'keyword' });
    await insertModerationFlag(db, { targetType: 'room_message', field: null, source: 'image' });
    await insertModerationFlag(db, { targetType: 'post', resolution: 'released' });
    await insertModerationFlag(db, { targetType: 'post', source: 'reports' });
    await insertRemovalRequest('photo', at(24 * HOUR_MS));
    await run('digest');
    const alerts = await peekQueue('ops.alert');
    expect(alerts).toHaveLength(1);
    const data = alerts[0]?.data as { kind: string; values: Record<string, unknown> }; // peekQueue hands back the stored payload untyped
    expect(data.kind).toBe('moderation_digest');
    expect(data.values).toMatchObject({
      reports: 2,
      heldMedia: 2,
      heldText: 3,
      claims: 0,
      removals: 1,
    });
    for (const [key, value] of Object.entries(data.values)) {
      expect(Number.isInteger(value), key).toBe(true);
    }
    expect(Object.keys(data.values).sort()).toEqual(
      [
        'reports',
        'heldMedia',
        'heldText',
        'claims',
        'filings',
        'fieldReports',
        'removals',
        'links',
        'recordReports',
        'recordReportsOverdue',
        'recordHolds',
      ].sort(),
    );
    expect(JSON.stringify(data)).not.toContain(marker());
  });

  it("the digest's claims counts pending claims", async () => {
    const db = getTestDb();
    await insertClaim(db);
    await insertClaim(db);
    await insertClaim(db, { status: 'approved', decidedAt: NOW });
    await insertClaim(db, { status: 'rejected', decidedAt: NOW });
    await run('digest');
    const alerts = await peekQueue('ops.alert');
    expect(alerts).toHaveLength(1);
    const data = alerts[0]?.data as { kind: string; values: Record<string, unknown> }; // peekQueue hands back the stored payload untyped
    expect(data.values).toMatchObject({ claims: 2 });
  });
});
