import { pushTickets, pushTokens, users } from '@citizenrun/db';
import type { PushTokenRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertMessage,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import type { MessageOverrides, UserOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createCapturePushClient } from '../../lib/push.ts';
import type { PushClient } from '../../lib/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { notifyPush } from './push.ts';

// L-message-push: J-notify.push for one message, checks P-01 to P-07, quiet hours by device, the
// newest-unread rule for a deferred push, and the content of the message row of the type registry.

// A daytime instant in every zone the fixtures use (12:00 in Chicago, 08:00 in Honolulu).
const DAY = '2027-03-02T18:00:00.000Z';
// 21:30 in Chicago, 22:30 in New York, 17:30 in Honolulu.
const NIGHT = '2027-03-02T03:30:00.000Z';
const SUSPENDED = { status: 'suspended', suspendedAt: new Date('2027-02-01T00:00:00Z') };

type Scene = {
  sender: UserRow;
  recipient: UserRow;
  conversationId: string;
  messageId: string;
  device: PushTokenRow;
};

/** A sender, a recipient with one device in Chicago, their conversation and one sent message. */
async function scene(
  options: {
    status?: 'active' | 'request';
    message?: Partial<Omit<MessageOverrides, 'conversationId' | 'senderId'>>;
    sender?: UserOverrides;
    recipient?: UserOverrides;
    timezone?: string | null;
  } = {},
): Promise<Scene> {
  const db = getTestDb();
  const sender = await insertUser(db, options.sender ?? {});
  const recipient = await insertUser(db, options.recipient ?? {});
  const conversation = await insertConversation(db, {
    users: [sender.id, recipient.id],
    status: options.status ?? 'active',
  });
  const message = await insertMessage(db, {
    conversationId: conversation.id,
    senderId: sender.id,
    ...options.message,
  });
  const device = await insertPushToken(db, {
    userId: recipient.id,
    timezone: options.timezone === undefined ? 'America/Chicago' : options.timezone,
  });
  return {
    sender,
    recipient,
    conversationId: conversation.id,
    messageId: message.id,
    device,
  };
}

function payloadOf(
  fixture: Scene,
  sessionIds: string[] | null = null,
  messageId = fixture.messageId,
): JobPayload<'notify.push'> {
  return { kind: 'message', messageId, recipientId: fixture.recipient.id, sessionIds };
}

async function run(
  payload: JobPayload<'notify.push'>,
  at: string = DAY,
  push: PushClient = new FakePush(),
): Promise<RunJobResult> {
  const result = await runJob(notifyPush, payload, { clock: new FakeClock(at), push });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

/** Runs the job with a new FakePush and answers what it sent. */
async function sent(payload: JobPayload<'notify.push'>, at: string = DAY): Promise<FakePush> {
  const push = new FakePush();
  await run(payload, at, push);
  return push;
}

async function tickets() {
  return getTestDb()
    .select({
      id: pushTickets.id,
      ticketId: pushTickets.ticketId,
      notificationId: pushTickets.notificationId,
    })
    .from(pushTickets);
}

function handleOf(user: UserRow): string {
  if (user.handle === null) {
    throw new Error('The fixture user has no handle.');
  }
  return user.handle;
}

async function suspend(userId: string): Promise<void> {
  await getTestDb().update(users).set(SUSPENDED).where(eq(users.id, userId));
}

describe('J-notify.push for a message', () => {
  it('a message push carries the handle and the preview', async () => {
    const body = `ab\ncd${'e'.repeat(145)}`;
    expect(Array.from(body)).toHaveLength(150);
    const fixture = await scene({ message: { body } });

    const push = await sent(payloadOf(fixture));

    expect(push.messages).toEqual([
      {
        to: fixture.device.token,
        title: `@${handleOf(fixture.sender)}`,
        body: `ab cd${'e'.repeat(95)}`,
        data: { url: `/messages/${fixture.conversationId}`, nid: null, t: 'message' },
        ttl: 3600,
        priority: 'high',
        collapseId: `m:${fixture.conversationId}`,
        channelId: 'messages',
        sound: 'default',
      },
    ]);
  });

  it('previews off sends the generic sentence', async () => {
    const body = `Fixture private words ${marker()}`;
    const fixture = await scene({
      message: { body },
      recipient: { notificationSettings: { message_previews: false } },
    });

    const push = await sent(payloadOf(fixture));

    expect(push.messages.map((message) => [message.title, message.body])).toEqual([
      [`@${handleOf(fixture.sender)}`, 'Sent you a message.'],
    ]);
    expect(JSON.stringify(push.messages)).not.toContain('Fixture private words');
  });

  it('a photo and a card are named, and a caption is shown', async () => {
    const photo = await scene({ message: { photo: true } });
    expect((await sent(payloadOf(photo))).messages.map((message) => message.body)).toEqual([
      'Sent a photo.',
    ]);

    const card = await scene({ message: { body: null, shared: { type: 'post', id: newId() } } });
    expect((await sent(payloadOf(card))).messages.map((message) => message.body)).toEqual([
      'Shared a card.',
    ]);

    const caption = await scene({ message: { photo: true, body: 'Fixture caption' } });
    expect((await sent(payloadOf(caption))).messages.map((message) => message.body)).toEqual([
      'Fixture caption',
    ]);
  });

  it('a removed, a blocked and a missing message send nothing', async () => {
    const removed = await scene({ message: { deletedAt: new Date('2027-03-01T00:00:00Z') } });
    expect((await sent(payloadOf(removed))).messages).toEqual([]);

    const blocked = await scene({ message: { photo: true, status: 'blocked' } });
    expect((await sent(payloadOf(blocked))).messages).toEqual([]);

    const processing = await scene({ message: { photo: true, status: 'processing' } });
    expect((await sent(payloadOf(processing))).messages).toEqual([]);

    const missing = await scene();
    expect((await sent(payloadOf(missing, null, newId()))).messages).toEqual([]);
    expect(await tickets()).toEqual([]);
  });

  it('a message in a request sends nothing', async () => {
    const fixture = await scene({ status: 'request' });
    expect((await sent(payloadOf(fixture))).messages).toEqual([]);
  });

  it('a block either way, a suspended sender and a suspended recipient send nothing', async () => {
    const byRecipient = await scene();
    await insertBlock(getTestDb(), {
      blockerId: byRecipient.recipient.id,
      blockedId: byRecipient.sender.id,
    });
    expect((await sent(payloadOf(byRecipient))).messages).toEqual([]);

    const bySender = await scene();
    await insertBlock(getTestDb(), {
      blockerId: bySender.sender.id,
      blockedId: bySender.recipient.id,
    });
    expect((await sent(payloadOf(bySender))).messages).toEqual([]);

    const suspendedSender = await scene({ sender: SUSPENDED });
    expect((await sent(payloadOf(suspendedSender))).messages).toEqual([]);

    const suspendedRecipient = await scene({ recipient: SUSPENDED });
    expect((await sent(payloadOf(suspendedRecipient))).messages).toEqual([]);

    // The same scene with nothing in the way is pushed.
    const clear = await scene();
    expect((await sent(payloadOf(clear))).messages).toHaveLength(1);
  });

  it('a muted conversation sends nothing', async () => {
    const fixture = await scene();
    await insertConversationMember(getTestDb(), {
      conversationId: fixture.conversationId,
      userId: fixture.recipient.id,
      muted: true,
    });
    expect((await sent(payloadOf(fixture))).messages).toEqual([]);
  });

  it('the message push setting off sends nothing', async () => {
    const fixture = await scene({
      recipient: { notificationSettings: { message: { push: false } } },
    });
    expect((await sent(payloadOf(fixture))).messages).toEqual([]);
  });

  it('an already read message sends nothing', async () => {
    const fixture = await scene();
    await insertConversationMember(getTestDb(), {
      conversationId: fixture.conversationId,
      userId: fixture.recipient.id,
      lastReadId: fixture.messageId,
    });
    expect((await sent(payloadOf(fixture))).messages).toEqual([]);
  });

  it('a recipient with no token gets nothing and no ticket is written', async () => {
    const fixture = await scene();
    await getTestDb().delete(pushTokens).where(eq(pushTokens.userId, fixture.recipient.id));

    const push = await sent(payloadOf(fixture));

    expect(push.messages).toEqual([]);
    expect(await tickets()).toEqual([]);
    expect(await peekQueue('notify.push-receipts')).toEqual([]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('quiet hours defer per device', async () => {
    const fixture = await scene({ timezone: 'Pacific/Honolulu' });
    const chicago = await insertPushToken(getTestDb(), {
      userId: fixture.recipient.id,
      timezone: 'America/Chicago',
    });
    const unzoned = await insertPushToken(getTestDb(), {
      userId: fixture.recipient.id,
      timezone: null,
    });

    const push = await sent(payloadOf(fixture), NIGHT);

    expect(push.messages.map((message) => message.to)).toEqual([fixture.device.token]);
    const deferred = (await peekQueue('notify.push'))
      .map((job) => ({ data: job.data, startAfter: job.startAfter.toISOString() }))
      .sort((a, b) => a.startAfter.localeCompare(b.startAfter));
    expect(deferred).toEqual([
      // A null zone uses New York: 22:30 there, quiet until 08:00 (13:00 UTC).
      {
        data: payloadOf(fixture, [unzoned.sessionId]),
        startAfter: '2027-03-02T13:00:00.000Z',
      },
      {
        data: payloadOf(fixture, [chicago.sessionId]),
        startAfter: '2027-03-02T14:00:00.000Z',
      },
    ]);
  });

  it('a deferred push sends only the newest unread message from its sender', async () => {
    const fixture = await scene();
    const newer = await insertMessage(getTestDb(), {
      conversationId: fixture.conversationId,
      senderId: fixture.sender.id,
    });
    const sessions = [fixture.device.sessionId];

    expect((await sent(payloadOf(fixture, sessions))).messages).toEqual([]);
    expect((await sent(payloadOf(fixture, sessions, newer.id))).messages).toHaveLength(1);
    // A push that was never deferred is not held back by a newer message.
    expect((await sent(payloadOf(fixture))).messages).toHaveLength(1);
  });

  it('a deferred push checks everything again', async () => {
    const suspended = await scene();
    await suspend(suspended.sender.id);
    expect((await sent(payloadOf(suspended, [suspended.device.sessionId]))).messages).toEqual([]);

    const read = await scene();
    await insertConversationMember(getTestDb(), {
      conversationId: read.conversationId,
      userId: read.recipient.id,
      lastReadId: read.messageId,
    });
    expect((await sent(payloadOf(read, [read.device.sessionId]))).messages).toEqual([]);

    const muted = await scene();
    await insertConversationMember(getTestDb(), {
      conversationId: muted.conversationId,
      userId: muted.recipient.id,
      muted: true,
    });
    expect((await sent(payloadOf(muted, [muted.device.sessionId]))).messages).toEqual([]);
  });

  it('with no access token the capture client holds the push', async () => {
    const fixture = await scene();
    const capture = createCapturePushClient();

    const result = await runJob(notifyPush, payloadOf(fixture), {
      clock: new FakeClock(DAY),
      push: capture,
      env: { EXPO_ACCESS_TOKEN: undefined },
    });

    expect(result.outcome, String(result.error)).toBe('completed');
    expect(result.ctx.env.EXPO_ACCESS_TOKEN).toBeNull();
    expect(capture.held.map((message) => message.to)).toEqual([fixture.device.token]);
    const stored = await tickets();
    expect(stored).toEqual([
      {
        id: expect.any(String) as unknown,
        ticketId: expect.stringMatching(/^capture-/) as unknown,
        notificationId: null,
      },
    ]);
    expect((await peekQueue('notify.push-receipts')).map((job) => job.data)).toEqual([
      { ticketRowIds: [stored[0]?.id], attempt: 1 },
    ]);
  });

  it('the preview reaches no log line, job payload or ticket', async () => {
    // The marker for the always-on log scan, and a phrase no token or id holds.
    const phrase = `preview-${newId()}`;
    const words = `Fixture ${phrase} ${marker()}`;
    const fixture = await scene({ message: { body: words } });
    const night = await insertPushToken(getTestDb(), {
      userId: fixture.recipient.id,
      timezone: 'America/Chicago',
    });

    const push = await sent(payloadOf(fixture), NIGHT);

    // Sent to the awake device; the quiet one is deferred by ids only.
    expect(push.messages.map((message) => message.body)).toEqual([]);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      payloadOf(fixture, [fixture.device.sessionId, night.sessionId].sort()),
    ]);
    const daytime = await sent(payloadOf(fixture, [fixture.device.sessionId]), DAY);
    expect(daytime.messages.map((message) => message.body)).toEqual([words]);

    for (const line of captureLogs().lines) {
      expect(line.raw).not.toContain(phrase);
      expect(line.raw).not.toContain(marker());
    }
    const jobs = await getTestDb().execute<{ data: unknown }>(
      sql`select data from pgboss.job`,
      'objects',
    );
    expect(jobs.length).toBeGreaterThan(0);
    expect(JSON.stringify(jobs)).not.toContain(phrase);
    const ticketRows = await getTestDb().select().from(pushTickets);
    expect(ticketRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(ticketRows)).not.toContain(phrase);
  });
});

// TEST-notify-rules' message rows: a message in an active conversation is pushed unless muted and
// never makes a notifications row or an email; a request makes the requests badge only.
describe('TEST-notify-rules messages', () => {
  async function notificationRows(): Promise<number> {
    const [row] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from notifications`,
      'objects',
    );
    return row?.n ?? 0;
  }

  /** Runs the job through the capture client, as a deployment with no Expo token does. */
  async function captured(payload: JobPayload<'notify.push'>) {
    const capture = createCapturePushClient();
    const result = await runJob(notifyPush, payload, {
      clock: new FakeClock(DAY),
      push: capture,
      env: { EXPO_ACCESS_TOKEN: undefined },
    });
    expect(result.outcome, String(result.error)).toBe('completed');
    return capture;
  }

  it('message in an active conversation', async () => {
    const fixture = await scene();
    const capture = await captured(payloadOf(fixture));
    expect(capture.held.map((message) => message.to)).toEqual([fixture.device.token]);
    expect(capture.held[0]?.title).toBe(`@${handleOf(fixture.sender)}`);
    expect(await notificationRows()).toBe(0);
    expect(await peekQueue('notify.email')).toEqual([]);

    // Muted, none.
    const muted = await scene();
    await insertConversationMember(getTestDb(), {
      conversationId: muted.conversationId,
      userId: muted.recipient.id,
      muted: true,
    });
    expect((await captured(payloadOf(muted))).held).toEqual([]);
    expect(await notificationRows()).toBe(0);
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('message request', async () => {
    const fixture = await scene({ status: 'request' });
    expect((await sent(payloadOf(fixture))).messages).toEqual([]);
    expect((await captured(payloadOf(fixture))).held).toEqual([]);
    expect(await notificationRows()).toBe(0);
    expect(await peekQueue('notify.email')).toEqual([]);
    // The requests badge counts it, and the messages badge does not (L-unread-count's statement).
    const [badges] = await getTestDb().execute<{ messages: number; requests: number }>(
      sql`select count(*) filter (where c.status = 'active')::int as messages,
                 count(*) filter (where c.status = 'request')::int as requests
          from conversation_members cm
          join conversations c on c.id = cm.conversation_id
          where cm.user_id = ${fixture.recipient.id}::uuid
            and (c.status = 'active' or (c.status = 'request' and c.requested_by <> cm.user_id))
            and c.last_message_id is not null
            and c.last_sender_id <> cm.user_id
            and c.last_message_id > coalesce(cm.last_read_id, '00000000-0000-0000-0000-000000000000'::uuid)`,
      'objects',
    );
    expect(badges).toEqual({ messages: 0, requests: 1 });
  });
});
