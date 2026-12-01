import { notifications, pushTickets, pushTokens, users } from '@citizenrun/db';
import type { UserOverrides } from '@citizenrun/db/testing';
import {
  captureLogs,
  getTestDb,
  insertDeclaration,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createCapturePushClient } from '../../lib/push.ts';
import type { PushClient } from '../../lib/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PUSH_RECEIPTS_DELAY_SECONDS } from './batching.ts';
import { notifyPush } from './push.ts';

// J-notify.push: TEST-push-receipts' ticket cases, quiet hours by type, INV-46 and CTL-29.

// A daytime instant in every zone the fixtures use (13:00 in New York, 10:00 in Los Angeles).
const DAY = '2027-03-02T18:00:00.000Z';
// Group cases use a clock earlier than any build date (rows stay inside the 24-hour read).
const GROUP_NIGHT = '2026-03-02T03:30:00.000Z';
const SLACK_MS = 5000;
const SUSPENDED = { status: 'suspended', suspendedAt: new Date('2027-02-01T00:00:00Z') };

type Office = { id: string; slug: string; title: string };

async function office(timezone = 'America/New_York'): Promise<Office> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone,
  });
  const row = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  return { id: row.id, slug: row.slug, title: row.title };
}

async function recipient(overrides: UserOverrides = {}) {
  return insertUser(getTestDb(), overrides);
}

async function token(userId: string, timezone: string | null = 'America/Chicago') {
  return insertPushToken(getTestDb(), { userId, timezone });
}

function changedTarget(officeId: string) {
  return {
    type: 'office',
    id: officeId,
    office_id: officeId,
    declaration_id: newId(),
    bundle_id: null,
    fields: ['fee_cents'],
    old: [5000],
    new: [7500],
  };
}

function reminderTarget(officeId: string, closesOn = '2027-03-16') {
  return {
    type: 'election',
    id: newId(),
    office_id: officeId,
    declaration_id: null,
    days: 14,
    threshold: 14,
    closes_on: closesOn,
    closes_time: null,
  };
}

function declarationTarget(officeId: string) {
  return { type: 'declaration', id: newId(), office_id: officeId };
}

async function row(
  userId: string,
  type: 'deadline_changed' | 'deadline_reminder' | 'public_declaration',
  target: Record<string, unknown>,
  at: string,
  extra: { actorId?: string; pushedAt?: Date } = {},
) {
  return insertNotification(getTestDb(), {
    userId,
    type,
    target,
    createdAt: new Date(at),
    ...extra,
  });
}

async function run(
  payload: JobPayload<'notify.push'>,
  at: string,
  push: PushClient = new FakePush(),
) {
  return runJob(notifyPush, payload, { clock: new FakeClock(at), push });
}

function single(notificationId: string, sessionIds: string[] | null = null) {
  return { kind: 'notification', notificationId, sessionIds } as const;
}

function group(userId: string) {
  return { kind: 'group', userId, type: 'public_declaration', sessionIds: null } as const;
}

async function pushedAt(id: string): Promise<Date | null> {
  const [found] = await getTestDb()
    .select({ pushedAt: notifications.pushedAt })
    .from(notifications)
    .where(eq(notifications.id, id));
  return found?.pushedAt ?? null;
}

async function tickets() {
  return getTestDb()
    .select({
      id: pushTickets.id,
      ticketId: pushTickets.ticketId,
      token: pushTickets.token,
      notificationId: pushTickets.notificationId,
      sentAt: pushTickets.sentAt,
    })
    .from(pushTickets);
}

function lines(event: string) {
  return captureLogs().lines.filter((line) => line.parsed.event === event);
}

// A recipient with a device, and a changed-deadline row about an office.
async function changedScene(timezone = 'America/Chicago') {
  const target = await office();
  const user = await recipient();
  const device = await token(user.id, timezone);
  const notification = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY);
  return { office: target, user, device, notification };
}

describe('J-notify.push', () => {
  it('an ok ticket writes one ticket row and one receipts job', async () => {
    const { device, notification } = await changedScene();
    const result = await run(single(notification.id), DAY);
    expect(result.outcome, String(result.error)).toBe('completed');
    const stored = await tickets();
    expect(stored).toEqual([
      {
        id: expect.any(String) as unknown,
        ticketId: 'fake-ticket-1',
        token: device.token,
        notificationId: notification.id,
        sentAt: new Date(DAY),
      },
    ]);
    const receipts = await peekQueue('notify.push-receipts');
    expect(receipts.map((job) => job.data)).toEqual([
      { ticketRowIds: [stored[0]?.id], attempt: 1 },
    ]);
    const due = Date.now() + PUSH_RECEIPTS_DELAY_SECONDS * 1000;
    expect(Math.abs((receipts[0]?.startAfter.getTime() ?? 0) - due)).toBeLessThan(SLACK_MS);
    // Tickets are stored, payloads hold ids.
    for (const name of ['notify.push', 'notify.push-receipts', 'ops.alert'] as const) {
      expect(JSON.stringify(await peekQueue(name))).not.toContain(device.token);
    }
    expect((await pushedAt(notification.id))?.toISOString()).toBe(DAY);
    expect(lines('push.sent').map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        type: 'deadline_changed',
        messages: 1,
        ok: 1,
        errors: 0,
        deferred: 0,
      }),
    ]);
  });

  it('dead on the ticket', async () => {
    const { device, notification } = await changedScene();
    const push = new FakePush();
    push.setTicket(device.token, 'DeviceNotRegistered');
    await run(single(notification.id), DAY, push);
    expect(
      await getTestDb().select().from(pushTokens).where(eq(pushTokens.token, device.token)),
    ).toEqual([]);
    expect(await tickets()).toEqual([]);
    expect(await peekQueue('notify.push-receipts')).toEqual([]);
  });

  it('credential errors alert once a day', async () => {
    const target = await office();
    const user = await recipient();
    const device = await token(user.id);
    for (const code of ['InvalidCredentials', 'InvalidCredentials', 'MismatchSenderId'] as const) {
      const notification = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY);
      const push = new FakePush();
      push.setTicket(device.token, code);
      const result = await run(single(notification.id), DAY, push);
      expect(result.outcome).toBe('completed');
    }
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toEqual([
      { kind: 'push_credentials', values: {} },
    ]);
    // The token stays: the credentials are the app's, not the device's.
    expect(await getTestDb().select().from(pushTokens)).toHaveLength(1);
  });

  it('other ticket errors are logged by code', async () => {
    const { device, notification } = await changedScene();
    const push = new FakePush();
    push.setTicket(device.token, 'MessageTooBig');
    await run(single(notification.id), DAY, push);
    const errors = lines('push.ticket_error');
    expect(errors.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'warn', errorCode: 'MessageTooBig' }),
    ]);
    expect(errors[0]?.raw).not.toContain(device.token);
    expect(await tickets()).toEqual([]);
  });

  it('changed deadlines ignore quiet hours', async () => {
    const { office: target, notification } = await changedScene('America/Chicago');
    const push = new FakePush();
    await run(single(notification.id), '2027-03-02T03:30:00.000Z', push);
    expect(push.messages).toHaveLength(1);
    expect(push.messages[0]).toMatchObject({
      priority: 'high',
      ttl: 604_800,
      collapseId: `n:deadline_changed:${target.id}`,
      channelId: 'deadlines',
    });
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('a group defers whole when every device is quiet', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Chicago');
    const actor = await recipient({ handle: 'fixture_actor' });
    const notification = await row(
      user.id,
      'public_declaration',
      declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    const push = new FakePush();
    await run(group(user.id), GROUP_NIGHT, push);
    expect(push.messages).toEqual([]);
    const deferred = await peekQueue('notify.push');
    expect(deferred.map((job) => job.data)).toEqual([group(user.id)]);
    expect(deferred[0]?.startAfter.toISOString()).toBe('2026-03-02T14:00:00.000Z');
    expect(await pushedAt(notification.id)).toBeNull();
  });

  it('a group sends only to the awake devices', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/New_York');
    const awake = await token(user.id, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    const notification = await row(
      user.id,
      'public_declaration',
      declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    const push = new FakePush();
    await run(group(user.id), GROUP_NIGHT, push);
    expect(push.messages.map((message) => message.to)).toEqual([awake.token]);
    expect(push.messages[0]).toMatchObject({
      ttl: 3600,
      collapseId: 'n:public_declaration',
      priority: 'normal',
      channelId: 'civic',
      title: null,
      body: `@fixture_actor says they're running for ${target.title}. Not verified.`,
    });
    expect((await pushedAt(notification.id))?.toISOString()).toBe(GROUP_NIGHT);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('the setting turns the push off', async () => {
    const target = await office();
    const user = await recipient({
      notificationSettings: { public_declaration: { push: false, email: false } },
    });
    await token(user.id, 'America/Los_Angeles');
    const actor = await recipient();
    const notification = await row(
      user.id,
      'public_declaration',
      declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    const push = new FakePush();
    await run(group(user.id), GROUP_NIGHT, push);
    expect(push.messages).toEqual([]);
    expect(await pushedAt(notification.id)).toBeNull();
  });

  it('no token, no push', async () => {
    const target = await office();
    const user = await recipient();
    const notification = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY);
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    expect(push.messages).toEqual([]);
    expect(await pushedAt(notification.id)).toBeNull();
  });

  it('a pushed row is not pushed again', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id);
    const notification = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY, {
      pushedAt: new Date('2027-03-02T14:00:00Z'),
    });
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    expect(push.messages).toEqual([]);
  });

  it('an inactive recipient or actor gets nothing', async () => {
    const db = getTestDb();
    const target = await office();

    const suspended = await recipient(SUSPENDED);
    await token(suspended.id);
    const own = await row(suspended.id, 'deadline_changed', changedTarget(target.id), DAY);
    const first = new FakePush();
    await run(single(own.id), DAY, first);
    expect(first.messages).toEqual([]);

    // The declarer is suspended after the row was written: neither the group nor the row is sent.
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    const declared = await row(
      user.id,
      'public_declaration',
      declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    await db.update(users).set(SUSPENDED).where(eq(users.id, actor.id));
    const second = new FakePush();
    await run(group(user.id), GROUP_NIGHT, second);
    await run(single(declared.id), GROUP_NIGHT, second);
    expect(second.messages).toEqual([]);
    expect(await pushedAt(declared.id)).toBeNull();
  });

  it("a private declaration's alerts are generic", async () => {
    const db = getTestDb();
    for (const nameInAlerts of [false, true]) {
      const target = await office();
      const actor = await recipient({ handle: `fixture_${String(nameInAlerts)}` });
      const user = await recipient();
      await insertDeclaration(db, { userId: user.id, officeId: target.id, nameInAlerts });
      await token(user.id, 'America/Los_Angeles');
      const push = new FakePush();

      await row(user.id, 'public_declaration', declarationTarget(target.id), GROUP_NIGHT, {
        actorId: actor.id,
      });
      await run(group(user.id), GROUP_NIGHT, push);
      const reminder = await row(user.id, 'deadline_reminder', reminderTarget(target.id), DAY);
      await run(single(reminder.id), DAY, push);
      const changed = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY);
      await run(single(changed.id), DAY, push);

      const [declaration, remind, change] = push.messages;
      if (!nameInAlerts) {
        expect(declaration?.body).toBe(
          "Someone says they're running for an office you're running for. Not verified.",
        );
        expect(remind?.body).toBe(
          "A filing deadline for an office you're running for is in 14 days.",
        );
        expect(change?.body).toBe(
          "Filing details changed for an office you're running for. Check your run plan.",
        );
        for (const message of push.messages) {
          expect(message.data.url).toBe('/profile');
          const json = JSON.stringify(message);
          expect(json).not.toContain(target.title);
          expect(json).not.toContain(target.slug);
        }
      } else {
        expect(declaration?.body).toBe(
          `@fixture_true says they're running for ${target.title}. Not verified.`,
        );
        expect(declaration?.data.url).toBe(`/office/${target.slug}`);
        expect(remind?.body).toBe(`Filing for ${target.title} closes in 14 days.`);
        expect(remind?.data.url).toBe(`/office/${target.slug}/run`);
        expect(change?.body).toBe(
          `The filing details for ${target.title} changed. Check your run plan.`,
        );
        expect(change?.data.url).toBe(`/office/${target.slug}/run`);
      }
      expect(push.messages).toHaveLength(3);
    }
  });

  it('a follower gets the named reminder', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const reminder = await row(user.id, 'deadline_reminder', reminderTarget(target.id), DAY);
    const push = new FakePush();
    await run(single(reminder.id), DAY, push);
    expect(push.messages[0]?.body).toBe(`Filing for ${target.title} closes in 14 days.`);
    expect(push.messages[0]?.data.url).toBe(`/office/${target.slug}`);
  });

  it('data holds ids only', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    const declared = await row(
      user.id,
      'public_declaration',
      declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    const push = new FakePush();
    await run(group(user.id), GROUP_NIGHT, push);
    const reminder = await row(user.id, 'deadline_reminder', reminderTarget(target.id), DAY);
    await run(single(reminder.id), DAY, push);
    const changed = await row(user.id, 'deadline_changed', changedTarget(target.id), DAY);
    await run(single(changed.id), DAY, push);
    expect(push.messages.map((message) => message.data)).toEqual([
      { url: `/office/${target.slug}`, nid: declared.id, t: 'public_declaration' },
      { url: `/office/${target.slug}`, nid: reminder.id, t: 'deadline_reminder' },
      { url: `/office/${target.slug}/run`, nid: changed.id, t: 'deadline_changed' },
    ]);
    for (const message of push.messages) {
      expect(Object.keys(message.data).sort()).toEqual(['nid', 't', 'url']);
    }
  });

  it('a reminder whose deadline passed is not pushed', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const reminder = await row(
      user.id,
      'deadline_reminder',
      reminderTarget(target.id, '2027-03-01'),
      DAY,
    );
    const push = new FakePush();
    const result = await run(single(reminder.id), DAY, push);
    expect(result.outcome).toBe('completed');
    expect(push.messages).toEqual([]);
    expect(lines('notify.push.skipped').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ reason: 'deadline_passed' }),
    ]);
    expect(await pushedAt(reminder.id)).toBeNull();
  });

  it('an outage is retried and writes nothing', async () => {
    const { notification } = await changedScene();
    const push = new FakePush();
    push.failNext();
    const failed = await run(single(notification.id), DAY, push);
    expect(failed.outcome).toBe('failed');
    expect(await tickets()).toEqual([]);
    expect(await pushedAt(notification.id)).toBeNull();
    const retried = await run(single(notification.id), DAY, push);
    expect(retried.outcome).toBe('completed');
    expect(push.messages).toHaveLength(1);
  });

  // The same job twice pushes once.
  it('is idempotent', async () => {
    const { notification } = await changedScene();
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    await run(single(notification.id), DAY, push);
    expect(push.messages).toHaveLength(1);
    expect(await tickets()).toHaveLength(1);
  });

  it('an export notice opens settings', async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const notification = await insertNotification(getTestDb(), {
      userId: user.id,
      type: 'account_notice',
      createdAt: new Date(DAY),
      target: {
        type: 'user',
        id: user.id,
        notice: 'export_ready',
        subject_type: 'export',
        subject_id: newId(),
      },
    });
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    expect(push.messages).toEqual([
      expect.objectContaining({
        title: null,
        body: 'Your data export is ready. Download it from Settings within 24 hours.',
        data: { url: '/settings', nid: notification.id, t: 'account_notice' },
        collapseId: 'n:account:export_ready',
        channelId: 'account',
      }),
    ]);
  });

  it('the capture client runs every step', async () => {
    const { device, notification } = await changedScene();
    const capture = createCapturePushClient();
    const result = await runJob(notifyPush, single(notification.id), {
      clock: new FakeClock(DAY),
      push: capture,
      env: { EXPO_ACCESS_TOKEN: undefined },
    });
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(result.ctx.env.EXPO_ACCESS_TOKEN).toBeNull();
    expect(capture.held.map((message) => message.to)).toEqual([device.token]);
    const stored = await tickets();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.ticketId).toMatch(/^capture-/);
    expect((await peekQueue('notify.push-receipts')).map((job) => job.data)).toEqual([
      { ticketRowIds: [stored[0]?.id], attempt: 1 },
    ]);
  });
});
