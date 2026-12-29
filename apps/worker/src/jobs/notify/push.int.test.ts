import {
  accountNoticeRow,
  adminAlertRow,
  claimDecisionRow,
  followRow,
  helpOfferRow,
  likeRow,
  notifications,
  pushTickets,
  pushTokens,
  replyRow,
  commentRow,
  reportOutcomeRow,
  tagRow,
  users,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import type { UserOverrides } from '@citizenrun/db/testing';
import {
  captureLogs,
  getTestDb,
  insertBlock,
  insertComment,
  insertConversation,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertHelpOffer,
  insertJurisdiction,
  insertMessage,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPost,
  insertPushToken,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbForPushes } from '../../lib/db.ts';
import { createCapturePushClient } from '../../lib/push.ts';
import type { PushClient, PushMessage } from '../../lib/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PUSH_RECEIPTS_DELAY_SECONDS } from './batching.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// J-notify.push: TEST-push-receipts' ticket cases, quiet hours by type, INV-46 and CTL-29.

// The brand's support address as a case sets it: null, as brand.json holds it until the owner
// gives it, or the fixture brand's.
const brand = vi.hoisted(() => ({ supportEmail: null as string | null }));

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      get contacts() {
        return { ...real.BRAND.contacts, supportEmail: brand.supportEmail };
      },
    },
  };
});

beforeEach(() => {
  brand.supportEmail = 'support@example.test';
});

// A daytime instant in every zone the fixtures use (13:00 in New York, 10:00 in Los Angeles).
const DAY = '2027-03-02T18:00:00.000Z';
// Group cases use a clock earlier than any build date (rows stay inside the 24-hour read).
const GROUP_NOON = '2026-03-02T18:00:00.000Z';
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

/** A public run of the user's for the office, which a push about a run needs to be open. */
async function runOf(userId: string, officeId: string): Promise<string> {
  return (await insertDeclaration(getTestDb(), { userId, officeId, public: true })).id;
}

function changedTarget(officeId: string, declarationId: string) {
  return {
    type: 'office',
    id: officeId,
    office_id: officeId,
    declaration_id: declarationId,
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

/** The target of a public run, which Activity lists while the run stands. */
async function declarationTarget(officeId: string) {
  const run = await insertDeclaration(getTestDb(), { officeId, public: true });
  return { type: 'declaration', id: run.id, office_id: officeId };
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
  const ownRun = await runOf(user.id, target.id);
  const notification = await row(
    user.id,
    'deadline_changed',
    changedTarget(target.id, ownRun),
    DAY,
  );
  return { office: target, user, device, ownRun, notification };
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
    const ownRun = await runOf(user.id, target.id);
    for (const code of ['InvalidCredentials', 'InvalidCredentials', 'MismatchSenderId'] as const) {
      const notification = await row(
        user.id,
        'deadline_changed',
        changedTarget(target.id, ownRun),
        DAY,
      );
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
    const { ownRun, notification } = await changedScene('America/Chicago');
    const push = new FakePush();
    await run(single(notification.id), '2027-03-02T03:30:00.000Z', push);
    expect(push.messages).toHaveLength(1);
    expect(push.messages[0]).toMatchObject({
      priority: 'high',
      ttl: 604_800,
      collapseId: `n:deadline_changed:${ownRun}`,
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
      await declarationTarget(target.id),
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

  it('two jobs of one group that are due together send one push', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Chicago');
    const actor = await recipient({ handle: 'fixture_actor' });
    const declaration = await declarationTarget(target.id);
    await row(user.id, 'public_declaration', declaration, GROUP_NOON, { actorId: actor.id });
    const push = new FakePush();
    await Promise.all([1, 2, 3].map(() => run(group(user.id), GROUP_NOON, push)));
    expect(push.messages).toHaveLength(1);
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
      await declarationTarget(target.id),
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
      await declarationTarget(target.id),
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
    const ownRun = await runOf(user.id, target.id);
    const notification = await row(
      user.id,
      'deadline_changed',
      changedTarget(target.id, ownRun),
      DAY,
    );
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    expect(push.messages).toEqual([]);
    expect(await pushedAt(notification.id)).toBeNull();
  });

  it('what was read in Activity is not pushed, nor sent again after the quiet hours', async () => {
    const target = await office();
    const user = await recipient();
    const device = await token(user.id);
    const ownRun = await runOf(user.id, target.id);
    const notification = await row(
      user.id,
      'deadline_changed',
      changedTarget(target.id, ownRun),
      DAY,
    );
    await getTestDb().execute(sql`update notifications set read_at = now()`);
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    await run({ ...single(notification.id), sessionIds: [device.sessionId] }, DAY, push);
    expect(push.messages).toEqual([]);
  });

  it('the push jobs share a part of the connections', () => {
    const share = dbForPushes(getTestDb());
    expect(share).not.toBe(getTestDb());
    expect(dbForPushes(getTestDb())).toBe(share);
  });

  it('a device the service refuses by itself is forgotten, and the row counts as pushed', async () => {
    const target = await office();
    const user = await recipient();
    const kept = await token(user.id);
    const foreign = await token(user.id);
    const ownRun = await runOf(user.id, target.id);
    const notification = await row(
      user.id,
      'deadline_changed',
      changedTarget(target.id, ownRun),
      DAY,
    );
    const push = new FakePush();
    push.setTicket(foreign.token, 'TokenRefused');
    await run(single(notification.id), DAY, push);
    const left = await getTestDb().execute<{ token: string }>(
      sql`select token from push_tokens`,
      'objects',
    );
    expect(left.map((each) => each.token)).toEqual([kept.token]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('a pushed row is not pushed again', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id);
    const ownRun = await runOf(user.id, target.id);
    const notification = await row(
      user.id,
      'deadline_changed',
      changedTarget(target.id, ownRun),
      DAY,
      {
        pushedAt: new Date('2027-03-02T14:00:00Z'),
      },
    );
    const push = new FakePush();
    await run(single(notification.id), DAY, push);
    expect(push.messages).toEqual([]);
  });

  it('an inactive recipient or actor gets nothing', async () => {
    const db = getTestDb();
    const target = await office();

    const suspended = await recipient(SUSPENDED);
    await token(suspended.id);
    const ownRun = await runOf(suspended.id, target.id);
    const own = await row(suspended.id, 'deadline_changed', changedTarget(target.id, ownRun), DAY);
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
      await declarationTarget(target.id),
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
      const own = await insertDeclaration(db, {
        userId: user.id,
        officeId: target.id,
        nameInAlerts,
      });
      await token(user.id, 'America/Los_Angeles');
      const push = new FakePush();

      await row(user.id, 'public_declaration', await declarationTarget(target.id), GROUP_NIGHT, {
        actorId: actor.id,
      });
      await run(group(user.id), GROUP_NIGHT, push);
      const reminder = await row(user.id, 'deadline_reminder', reminderTarget(target.id), DAY);
      await run(single(reminder.id), DAY, push);
      const changed = await row(user.id, 'deadline_changed', changedTarget(target.id, own.id), DAY);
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

  it('a reminder counts to the deadline as it stands when it is sent', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    // The deadline moved a week later after the reminder was written.
    const election = await insertElection(getTestDb(), {
      officeId: target.id,
      filingDeadline: '2027-03-23',
    });
    const reminder = await row(
      user.id,
      'deadline_reminder',
      { ...reminderTarget(target.id), id: election.id },
      DAY,
    );
    const push = new FakePush();
    await run(single(reminder.id), DAY, push);
    expect(push.messages[0]?.body).toBe(`Filing for ${target.title} closes in 21 days.`);
  });

  it('a reminder is not pushed when no row states its deadline any more', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const election = await insertElection(getTestDb(), { officeId: target.id });
    const reminder = await row(
      user.id,
      'deadline_reminder',
      { ...reminderTarget(target.id), id: election.id },
      DAY,
    );
    const push = new FakePush();
    const result = await run(single(reminder.id), DAY, push);
    expect(result.outcome).toBe('completed');
    expect(push.messages).toEqual([]);
    expect(lines('notify.push.skipped').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ reason: 'deadline_unknown' }),
    ]);
    expect(await pushedAt(reminder.id)).toBeNull();
  });

  it("a reminder of a moved track names its new day, never a closed track's", async () => {
    const db = getTestDb();
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const election = await insertElection(db, { officeId: target.id });
    // DAY is 2027-03-02: the own track has closed and the incumbent track moved to 03-08.
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: null,
      closesOn: '2027-02-01',
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'incumbent',
      opensOn: null,
      closesOn: '2027-03-08',
    });
    const own = await insertDeclaration(db, {
      userId: user.id,
      officeId: target.id,
      nameInAlerts: true,
    });
    const reminder = await row(
      user.id,
      'deadline_reminder',
      { ...reminderTarget(target.id, '2027-03-05'), id: election.id },
      DAY,
    );
    const push = new FakePush();
    await run(single(reminder.id), DAY, push);
    expect(push.messages.map((message) => [message.body, message.collapseId])).toEqual([
      [`Filing for ${target.title} closes in 6 days.`, `n:deadline:${own.id}:2027-03-08`],
    ]);
  });

  it('data holds ids only', async () => {
    const target = await office();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    const declared = await row(
      user.id,
      'public_declaration',
      await declarationTarget(target.id),
      GROUP_NIGHT,
      {
        actorId: actor.id,
      },
    );
    const push = new FakePush();
    await run(group(user.id), GROUP_NIGHT, push);
    const reminder = await row(user.id, 'deadline_reminder', reminderTarget(target.id), DAY);
    await run(single(reminder.id), DAY, push);
    const ownRun = await runOf(user.id, target.id);
    const changed = await row(user.id, 'deadline_changed', changedTarget(target.id, ownRun), DAY);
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

  it('a message job reaches pushMessage', async () => {
    const sender = await recipient();
    const user = await recipient();
    const device = await token(user.id);
    const conversation = await insertConversation(getTestDb(), { users: [sender.id, user.id] });
    const message = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: sender.id,
    });
    const push = new FakePush();
    const result = await run(
      { kind: 'message', messageId: message.id, recipientId: user.id, sessionIds: null },
      DAY,
      push,
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(push.messages.map((sent) => [sent.to, sent.collapseId])).toEqual([
      [device.token, `m:${conversation.id}`],
    ]);
    expect((await tickets()).map((stored) => stored.notificationId)).toEqual([null]);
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

// A stored row written through its builder, as J-notify.event writes it.
async function stored(userId: string, row: NotificationRowInput, at: string) {
  return insertNotification(getTestDb(), { ...row, userId, createdAt: new Date(at) });
}

function groupOf(userId: string, type: 'like' | 'comment' | 'reply' | 'follow' | 'tag') {
  return { kind: 'group', userId, type, sessionIds: null } as const;
}

/** A live post of the user, by id. */
async function postOf(authorId: string): Promise<string> {
  return (await insertPost(getTestDb(), { authorId })).id;
}

const SOCIAL_DAY = GROUP_NIGHT.slice(0, 10);

// An instant shortly before the group clock, so rows of one case have ordered ids.
function minutesBefore(minutes: number): string {
  return new Date(Date.parse(GROUP_NIGHT) - minutes * 60_000).toISOString();
}

describe('J-notify.push, the social and account notice types', () => {
  it('follows by a blocked actor are never pushed, and those of another are', async () => {
    const db = getTestDb();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const blocked = await recipient({ handle: 'fixture_blocked' });
    const other = await recipient({ handle: 'fixture_other' });
    const followOf = (actorId: string) =>
      stored(
        user.id,
        followRow({ recipientId: user.id, actorId, utcDate: SOCIAL_DAY }),
        GROUP_NIGHT,
      );
    const hidden = await followOf(blocked.id);
    // The recipient blocks the actor after the row was written.
    await insertBlock(db, { blockerId: user.id, blockedId: blocked.id });
    const push = new FakePush();
    await run(single(hidden.id), GROUP_NIGHT, push);
    expect(push.messages).toEqual([]);

    const shown = await followOf(other.id);
    await run(groupOf(user.id, 'follow'), GROUP_NIGHT, push);
    expect(push.messages.map((message) => [message.body, message.data.nid])).toEqual([
      ['@fixture_other followed you.', shown.id],
    ]);
    expect(await pushedAt(hidden.id)).toBeNull();
  });

  itWithFeedOpen('rows of a blocked actor are never pushed', async () => {
    const db = getTestDb();
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const blocked = await recipient({ handle: 'fixture_blocked' });
    const other = await recipient({ handle: 'fixture_other' });
    const postId = await postOf(user.id);
    const blockedLike = await stored(
      user.id,
      likeRow({ postId, actorId: blocked.id, utcDate: SOCIAL_DAY }),
      GROUP_NIGHT,
    );
    // The recipient blocks the actor after the row was written.
    await insertBlock(db, { blockerId: user.id, blockedId: blocked.id });
    const push = new FakePush();
    await run(single(blockedLike.id), GROUP_NIGHT, push);
    expect(push.messages).toEqual([]);
    expect(await pushedAt(blockedLike.id)).toBeNull();

    const otherLike = await stored(
      user.id,
      likeRow({ postId, actorId: other.id, utcDate: SOCIAL_DAY }),
      GROUP_NIGHT,
    );
    await run(groupOf(user.id, 'like'), GROUP_NIGHT, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      '@fixture_other liked your post.',
    ]);
    expect(push.messages[0]?.data.nid).toBe(otherLike.id);
    expect(await pushedAt(blockedLike.id)).toBeNull();

    // A block the other way is the same.
    const blocker = await recipient({ handle: 'fixture_blocker' });
    await insertBlock(db, { blockerId: blocker.id, blockedId: user.id });
    const theirs = await stored(
      user.id,
      followRow({ recipientId: user.id, actorId: blocker.id, utcDate: SOCIAL_DAY }),
      GROUP_NIGHT,
    );
    await run(single(theirs.id), GROUP_NIGHT, push);
    await run(groupOf(user.id, 'follow'), GROUP_NIGHT, push);
    expect(push.messages).toHaveLength(1);
  });

  it('a group of follows renders the grouped text', async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const a = await recipient({ handle: 'fixture_a' });
    const b = await recipient({ handle: 'fixture_b' });
    const followOf = (actorId: string, utcDate: string, minutes: number) =>
      stored(
        user.id,
        followRow({ recipientId: user.id, actorId, utcDate }),
        minutesBefore(minutes),
      );
    // Three follows by two actors (A's on two days), B's the newest.
    await followOf(a.id, '2026-03-01', 3);
    await followOf(a.id, SOCIAL_DAY, 2);
    const newest = await followOf(b.id, SOCIAL_DAY, 1);
    const push = new FakePush();
    await run(groupOf(user.id, 'follow'), GROUP_NIGHT, push);
    expect(push.messages.map((message) => [message.body, message.data.nid])).toEqual([
      ['@fixture_b and 1 other person followed you.', newest.id],
    ]);
  });

  itWithFeedOpen('a group of likes renders the grouped text', async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const a = await recipient({ handle: 'fixture_a' });
    const b = await recipient({ handle: 'fixture_b' });
    const postId = await postOf(user.id);
    const day = '2026-03-01';
    // Three likes by two actors on one post (A's on two days), B's the newest.
    await stored(user.id, likeRow({ postId, actorId: a.id, utcDate: day }), minutesBefore(3));
    await stored(
      user.id,
      likeRow({ postId, actorId: a.id, utcDate: SOCIAL_DAY }),
      minutesBefore(2),
    );
    const newest = await stored(
      user.id,
      likeRow({ postId, actorId: b.id, utcDate: SOCIAL_DAY }),
      minutesBefore(1),
    );
    const push = new FakePush();
    await run(groupOf(user.id, 'like'), GROUP_NIGHT, push);
    expect(push.messages).toEqual([
      expect.objectContaining({
        title: null,
        body: '@fixture_b and 1 other person liked your post.',
        data: { url: `/p/${postId}`, nid: newest.id, t: 'like' },
        collapseId: 'n:like',
        channelId: 'social',
        ttl: 3600,
      }),
    ]);

    // Likes on two posts: the pushMany sentence.
    const other = await recipient();
    await token(other.id, 'America/Los_Angeles');
    await stored(
      other.id,
      likeRow({ postId, actorId: a.id, utcDate: SOCIAL_DAY }),
      minutesBefore(2),
    );
    await stored(
      other.id,
      likeRow({ postId: await postOf(other.id), actorId: b.id, utcDate: SOCIAL_DAY }),
      minutesBefore(1),
    );
    await run(groupOf(other.id, 'like'), GROUP_NIGHT, push);
    expect(push.messages[1]?.body).toBe('@fixture_b and 1 other person liked your posts.');
  });

  it("a follow pushes to the follower's profile", async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const follower = await recipient({ handle: 'fixture_follower' });
    const row = await stored(
      user.id,
      followRow({ recipientId: user.id, actorId: follower.id, utcDate: SOCIAL_DAY }),
      GROUP_NIGHT,
    );
    const push = new FakePush();
    await run(groupOf(user.id, 'follow'), GROUP_NIGHT, push);
    expect(push.messages).toEqual([
      expect.objectContaining({
        title: null,
        body: '@fixture_follower followed you.',
        data: { url: '/u/fixture_follower', nid: row.id, t: 'follow' },
        collapseId: 'n:follow',
        channelId: 'social',
        ttl: 3600,
        priority: 'normal',
      }),
    ]);
  });

  it('an admin alert is never pushed', async () => {
    const admin = await recipient({ role: 'admin' });
    await token(admin.id, 'America/Los_Angeles');
    const alert = await stored(
      admin.id,
      adminAlertRow({
        kind: 'child_safety_report',
        subjectType: 'report',
        subjectId: newId(),
        utcDate: DAY.slice(0, 10),
        window: null,
      }),
      DAY,
    );
    const push = new FakePush();
    const result = await run(single(alert.id), DAY, push);
    expect(result.outcome).toBe('completed');
    expect(push.messages).toEqual([]);
    expect(await pushedAt(alert.id)).toBeNull();
    expect(await tickets()).toEqual([]);
    expect(lines('notify.push.skipped').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ reason: 'admin_alert' }),
    ]);
  });

  it('a report outcome uses the account channel', async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const reportId = newId();
    const row = await stored(user.id, reportOutcomeRow({ reportId, outcome: 'actioned' }), DAY);
    const push = new FakePush();
    await run(single(row.id), DAY, push);
    expect(push.messages).toEqual([
      expect.objectContaining({
        title: null,
        body: 'Thanks for your report. We took action on the content or the account.',
        data: { url: '/activity', nid: row.id, t: 'report_outcome' },
        ttl: 86_400,
        collapseId: `n:report:${reportId}`,
        channelId: 'account',
      }),
    ]);
  });

  function suspendedRow(userId: string) {
    return accountNoticeRow({
      recipientId: userId,
      kind: 'suspended',
      subjectType: 'user',
      subjectId: userId,
      utcDate: DAY.slice(0, 10),
    });
  }

  it('a suspended user gets no push', async () => {
    const user = await recipient({ ...SUSPENDED, suspendedReason: 'spam' });
    await token(user.id, 'America/Los_Angeles');
    const row = await stored(user.id, suspendedRow(user.id), DAY);
    const push = new FakePush();
    await run(single(row.id), DAY, push);
    expect(push.messages).toEqual([]);
    expect(await pushedAt(row.id)).toBeNull();
  });

  it('a suspension sentence needs the support address', async () => {
    // An active test recipient holding a suspension notice, so only the address can stop it.
    const user = await recipient({ suspendedReason: 'spam' });
    await token(user.id, 'America/Los_Angeles');
    const row = await stored(user.id, suspendedRow(user.id), DAY);
    brand.supportEmail = null;
    const push = new FakePush();
    await run(single(row.id), DAY, push);
    expect(push.messages).toEqual([]);
    expect(lines('notify.push.skipped').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ reason: 'no_support_email' }),
    ]);
    // The in-app row stays.
    expect(
      await getTestDb()
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.id, row.id)),
    ).toHaveLength(1);

    brand.supportEmail = 'support@example.test';
    await run(single(row.id), DAY, push);
    expect(push.messages.map((message) => message.body)).toEqual([
      'Your account is suspended for spam. To appeal, email support@example.test.',
    ]);
    expect(push.messages[0]?.data).toEqual({ url: '/settings', nid: row.id, t: 'account_notice' });
    expect(push.messages[0]?.collapseId).toBe('n:account:suspended');
  });

  itWithFeedOpen('data holds ids only for every new type', () =>
    idsOnly(['like', 'comment', 'reply', 'follow', 'tag', 'report_outcome', 'account_notice']),
  );

  it('data holds ids only for every new type that is told without the feed', () =>
    idsOnly(['follow', 'report_outcome', 'account_notice']));

  /** Stores and pushes a row of every new type; `told` are the types that reach the device. */
  async function idsOnly(told: readonly string[]): Promise<void> {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    const postId = await postOf(user.id);
    const comment = { postId, authorId: actor.id };
    const commentId = (await insertComment(getTestDb(), comment)).id;
    const answer = { ...comment, parentId: commentId };
    const replyId = (await insertComment(getTestDb(), answer)).id;
    const push = new FakePush();
    const singles = [
      likeRow({ postId, actorId: actor.id, utcDate: SOCIAL_DAY }),
      commentRow({ commentId, postId, actorId: actor.id, utcDate: SOCIAL_DAY }),
      replyRow({
        replyId,
        postId,
        parentId: commentId,
        actorId: actor.id,
        utcDate: SOCIAL_DAY,
      }),
      followRow({ recipientId: user.id, actorId: actor.id, utcDate: SOCIAL_DAY }),
      tagRow({ postId, authorId: actor.id }),
      reportOutcomeRow({ reportId: newId(), outcome: 'dismissed' }),
      accountNoticeRow({
        recipientId: user.id,
        kind: 'content_removed',
        subjectType: 'post',
        subjectId: postId,
        utcDate: SOCIAL_DAY,
      }),
    ];
    for (const row of singles) {
      const written = await stored(user.id, row, GROUP_NIGHT);
      await run(single(written.id), GROUP_NIGHT, push);
    }
    expect(push.messages.map((message) => message.data.t)).toEqual(told);
    for (const message of push.messages) {
      expect(Object.keys(message.data).sort()).toEqual(['nid', 't', 'url']);
      expect(message.data.url).toMatch(/^\/(p\/[0-9a-f-]{36}|u\/fixture_actor|activity)$/);
      expect(JSON.stringify(message.data)).not.toContain('Fixture');
    }
  }

  itWithFeedOpen('the capture client runs every step for a like group push', async () => {
    const user = await recipient();
    const postId = await postOf(user.id);
    await everyStep(user.id, 'like', (actorId) =>
      likeRow({ postId, actorId, utcDate: SOCIAL_DAY }),
    );
  });

  it('the capture client runs every step for a follow group push', async () => {
    const user = await recipient();
    await everyStep(user.id, 'follow', (actorId) =>
      followRow({ recipientId: user.id, actorId, utcDate: SOCIAL_DAY }),
    );
  });

  async function everyStep(
    userId: string,
    type: 'like' | 'follow',
    rowBy: (actorId: string) => NotificationRowInput,
  ): Promise<void> {
    const device = await token(userId, 'America/Los_Angeles');
    const actor = await recipient({ handle: 'fixture_actor' });
    await stored(userId, rowBy(actor.id), GROUP_NIGHT);
    const capture = createCapturePushClient();
    const result = await runJob(notifyPush, groupOf(userId, type), {
      clock: new FakeClock(GROUP_NIGHT),
      push: capture,
      env: { EXPO_ACCESS_TOKEN: undefined },
    });
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(result.ctx.env.EXPO_ACCESS_TOKEN).toBeNull();
    expect(capture.held.map((message) => message.to)).toEqual([device.token]);
    const stored_ = await tickets();
    expect(stored_).toHaveLength(1);
    expect(stored_[0]?.ticketId).toMatch(/^capture-/);
    expect((await peekQueue('notify.push-receipts')).map((job) => job.data)).toEqual([
      { ticketRowIds: [stored_[0]?.id], attempt: 1 },
    ]);
  }
});

// The candidate types through the capture client with EXPO_ACCESS_TOKEN unset (OI-expo-push):
// claim decisions, help offers and the links notices.
describe('J-notify.push, the candidate types', () => {
  // The capture client stands in for Expo; it holds each message's token, title, body and data,
  // and this wrapper records the whole message it was handed (ttl, priority, channel, collapse id).
  async function captured(payload: JobPayload<'notify.push'>, at: string) {
    const capture = createCapturePushClient();
    const sent: PushMessage[] = [];
    const client: PushClient = {
      mode: capture.mode,
      send(messages, signal) {
        sent.push(...messages);
        return capture.send(messages, signal);
      },
      receipts: (ticketIds, signal) => capture.receipts(ticketIds, signal),
    };
    const result = await runJob(notifyPush, payload, {
      clock: new FakeClock(at),
      push: client,
      env: { EXPO_ACCESS_TOKEN: undefined },
    });
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(result.ctx.env.EXPO_ACCESS_TOKEN).toBeNull();
    expect(capture.held.map((message) => [message.to, message.body, message.data])).toEqual(
      sent.map((message) => [message.to, message.body, message.data]),
    );
    return sent;
  }

  it('a claim decision push has the approved text, /c/<slug>, the account channel and ttl 86400', async () => {
    const user = await recipient();
    const device = await token(user.id, 'America/Los_Angeles');
    const person = await insertPerson(getTestDb(), { name: 'Fixture Candidate' });
    const claimId = newId();
    const row = await stored(
      user.id,
      claimDecisionRow({ claimId, personId: person.id, decision: 'approved' }),
      DAY,
    );

    const held = await captured(single(row.id), DAY);

    expect(held).toEqual([
      expect.objectContaining({
        to: device.token,
        title: null,
        body: 'Your claim to the profile of Fixture Candidate was approved.',
        data: { url: `/c/${person.slug}`, nid: row.id, t: 'claim_decision' },
        ttl: 86_400,
        priority: 'normal',
        collapseId: `n:claim:${claimId}`,
        channelId: 'account',
      }),
    ]);
    expect(await tickets()).toHaveLength(1);
  });

  it('three help offers within 10 minutes queue one push job with the debounce key <user id>:help_offer and render the grouped text', async () => {
    const candidate = await recipient();
    await token(candidate.id, 'America/Los_Angeles');
    const handles = ['fixture_helper_a', 'fixture_helper_b', 'fixture_helper_c'];
    for (const [index, handle] of handles.entries()) {
      const offerer = await recipient({ handle });
      await insertHelpOffer(getTestDb(), { userId: offerer.id, candidateUserId: candidate.id });
      const result = await runJob(
        notifyEvent,
        { event: 'help_offer', userId: offerer.id, candidateUserId: candidate.id },
        { clock: new FakeClock(minutesBefore(9 - index * 4)) },
      );
      expect(result.outcome, String(result.error)).toBe('completed');
    }
    const jobs = await peekQueue('notify.push');
    // One push per user and type in a 900-second slot; a later row waits under the same key.
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.length).toBeLessThanOrEqual(2);
    for (const job of jobs) {
      expect(job.data).toEqual({
        kind: 'group',
        userId: candidate.id,
        type: 'help_offer',
        sessionIds: null,
      });
      expect(job.singletonKey).toBe(`${candidate.id}:help_offer`);
    }

    const held = await captured(
      { kind: 'group', userId: candidate.id, type: 'help_offer', sessionIds: null },
      GROUP_NIGHT,
    );

    expect(held).toEqual([
      expect.objectContaining({
        title: null,
        body: '@fixture_helper_c and 2 other people offered to help your campaign.',
        data: expect.objectContaining({ url: '/profile', t: 'help_offer' }) as unknown,
        collapseId: 'n:help_offer',
        channelId: 'social',
        ttl: 3600,
      }),
    ]);
  });

  it('a links notice push names the person', async () => {
    const owner = await recipient();
    await token(owner.id, 'America/Los_Angeles');
    const person = await insertPerson(getTestDb(), {
      name: 'Fixture Candidate',
      claimedBy: owner.id,
    });
    const approved = await stored(
      owner.id,
      accountNoticeRow({
        recipientId: owner.id,
        kind: 'links_approved',
        subjectType: 'person',
        subjectId: person.id,
        utcDate: DAY.slice(0, 10),
      }),
      DAY,
    );
    const rejected = await stored(
      owner.id,
      accountNoticeRow({
        recipientId: owner.id,
        kind: 'links_rejected',
        subjectType: 'person',
        subjectId: person.id,
        utcDate: DAY.slice(0, 10),
      }),
      DAY,
    );

    const first = await captured(single(approved.id), DAY);
    const second = await captured(single(rejected.id), DAY);

    expect(first).toEqual([
      expect.objectContaining({
        body: 'The new links for Fixture Candidate are now on the profile.',
        data: { url: `/c/${person.slug}`, nid: approved.id, t: 'account_notice' },
        collapseId: 'n:account:links_approved',
        channelId: 'account',
        ttl: 86_400,
      }),
    ]);
    expect(second[0]?.body).toBe(
      'The links you sent for Fixture Candidate were not approved. The earlier links stay on the profile.',
    );
  });

  it('push data holds url, nid and t only', async () => {
    const user = await recipient();
    await token(user.id, 'America/Los_Angeles');
    const person = await insertPerson(getTestDb(), { claimedBy: user.id });
    const offerer = await recipient({ handle: 'fixture_helper' });
    const rows = [
      await stored(
        user.id,
        claimDecisionRow({ claimId: newId(), personId: person.id, decision: 'revoked' }),
        DAY,
      ),
      await stored(
        user.id,
        accountNoticeRow({
          recipientId: user.id,
          kind: 'links_rejected',
          subjectType: 'person',
          subjectId: person.id,
          utcDate: DAY.slice(0, 10),
        }),
        DAY,
      ),
    ];
    const held = [];
    for (const row of rows) {
      held.push(...(await captured(single(row.id), DAY)));
    }
    await stored(
      user.id,
      helpOfferRow({ offererId: offerer.id, utcDate: SOCIAL_DAY }),
      GROUP_NIGHT,
    );
    held.push(
      ...(await captured(
        { kind: 'group', userId: user.id, type: 'help_offer', sessionIds: null },
        GROUP_NIGHT,
      )),
    );
    expect(held).toHaveLength(3);
    for (const message of held) {
      expect(Object.keys(message.data).sort()).toEqual(['nid', 't', 'url']);
    }
  });
});
