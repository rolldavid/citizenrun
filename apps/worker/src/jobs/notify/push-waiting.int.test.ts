import { conversationMembers, chatCursors, users } from '@citizenrun/db';
import {
  getTestDb,
  insertChatDevice,
  insertChatQueue,
  insertConversation,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyPush } from './push.ts';

// The push of a protected chat: that there is a new message, to the devices that have not fetched it.

const DAY = '2026-03-02T18:00:00.000Z';
const NIGHT = '2026-03-03T06:00:00.000Z';
const db = () => getTestDb();

/** The recipient on two phones, and one text from somebody else that neither has fetched. */
async function scene() {
  const now = new Date(DAY);
  const [me, other] = [await insertUser(db()), await insertUser(db())];
  const phone = async () => {
    const token = await insertPushToken(db(), {
      userId: me.id,
      timezone: 'America/Chicago',
      platform: 'ios',
      clientVersion: '1.4.0',
    });
    const id = await insertChatDevice(db(), { userId: me.id, sessionId: token.sessionId, now });
    return { ...token, device: id };
  };
  const phones = [await phone(), await phone()];
  const between = await insertConversation(db(), { users: [me.id, other.id] });
  await insertChatQueue(db(), {
    of: { conversationId: between.id },
    devices: phones.map(({ device }) => ({ id: device, fetched: 1 })),
    texts: 1,
    now,
  });
  return { me, other, phones, conversationId: between.id };
}

async function sent(
  userId: string,
  options: { at?: string; sessionIds?: string[] } = {},
): Promise<FakePush['messages']> {
  const payload = { kind: 'waiting', userId, sessionIds: options.sessionIds ?? null } as const;
  const push = new FakePush();
  const deps = { clock: new FakeClock(options.at ?? DAY), push };
  const result = await runJob(notifyPush, payload satisfies JobPayload<'notify.push'>, deps);
  expect(result.outcome, String(result.error)).toBe('completed');
  return push.messages;
}

describe('pushWaiting', () => {
  it('tells each phone that has not fetched it, and names nobody', async () => {
    const { me, other, phones, conversationId } = await scene();
    const messages = await sent(me.id);
    expect(messages.map(({ to }) => to).sort()).toEqual(phones.map(({ token }) => token).sort());
    const said = JSON.stringify(messages.map((message) => ({ ...message, to: null })));
    expect(messages[0]).toMatchObject({ title: null, body: 'New message' });
    for (const secret of [other.id, other.handle, conversationId]) {
      expect(said).not.toContain(secret);
    }
  });

  it('wakes nobody for what was fetched meanwhile', async () => {
    const { me, phones } = await scene();
    const [first, second] = phones;
    await db()
      .update(chatCursors)
      .set({ fetchedPlace: 2 })
      .where(eq(chatCursors.deviceId, first?.device ?? ''));
    expect((await sent(me.id)).map(({ to }) => to)).toEqual([second?.token]);
    expect(await sent(me.id, { sessionIds: [first?.sessionId ?? ''] })).toEqual([]);
  });

  it('says nothing of a muted chat, with messages turned off, or to somebody suspended', async () => {
    const muted = await scene();
    await db()
      .update(conversationMembers)
      .set({ muted: true })
      .where(eq(conversationMembers.userId, muted.me.id));
    expect(await sent(muted.me.id)).toEqual([]);

    const off = await scene();
    await db()
      .update(users)
      .set({ notificationSettings: { message: { push: false } } })
      .where(eq(users.id, off.me.id));
    expect(await sent(off.me.id)).toEqual([]);

    const out = await scene();
    await db()
      .update(users)
      .set({ status: 'suspended', suspendedAt: new Date(DAY), suspendedReason: 'spam' })
      .where(eq(users.id, out.me.id));
    expect(await sent(out.me.id)).toEqual([]);
  });

  it('waits for the morning at night, once', async () => {
    const { me } = await scene();
    expect(await sent(me.id, { at: NIGHT })).toEqual([]);
    expect(await sent(me.id, { at: NIGHT })).toEqual([]);
    const later = (await peekQueue('notify.push')).map(({ data }) => data);
    expect(later).toEqual([expect.objectContaining({ kind: 'waiting', userId: me.id })]);
  });
});
