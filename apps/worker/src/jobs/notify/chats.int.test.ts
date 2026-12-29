import {
  applySanction,
  declineInvitation,
  discussionAddedRow,
  groupInvitedRow,
  newChatRow,
  notifications,
  revokeInvitation,
  roomReplyRow,
  users,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBlock,
  insertConversation,
  insertConversationMember,
  insertDeclaration,
  insertDiscussion,
  insertGroup,
  insertJurisdiction,
  insertMessage,
  insertOffice,
  insertPushToken,
  insertRoomInvitation,
  insertRoomMember,
  insertRoomMessage,
  insertUser,
  updateRoomMember,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PushMessage } from '../../lib/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// What is told of chats: the rows of J-notify.event, and the pushes of J-notify.push.

// Before today: a push of several rows reads those from its last 24 hours on, and rows take the real time.
const DAY = '2026-03-02T18:00:00.000Z';
const NEXT_DAY = '2026-03-03T18:00:00.000Z';
// 21:30 in Chicago, where the devices are; the quiet hours end at 14:00Z.
const NIGHT = '2026-03-02T03:30:00.000Z';
const MIN = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
const LEFT = { status: 'left', endedAt: new Date(DAY) } as const;

type ChatEvent = Extract<
  JobPayload<'notify.event'>,
  { event: 'chat_started' | 'discussion_added' | 'group_invited' | 'room_reply' | 'group_active' }
>;

const db = () => getTestDb();

beforeEach(async () => {
  await db().execute(
    sql`update app_flags set enabled = true where key in ('activity_reader_on', 'records_on')`,
  );
});

async function person(settings: unknown = {}): Promise<{ id: string; handle: string }> {
  const user = await insertUser(db(), { notificationSettings: settings as never });
  await insertPushToken(db(), {
    userId: user.id,
    timezone: 'America/Chicago',
    platform: 'ios',
    clientVersion: '1.4.0',
  });
  return { id: user.id, handle: user.handle ?? '' };
}

async function run(event: ChatEvent, at = DAY): Promise<void> {
  const result = await runJob(notifyEvent, event, { clock: new FakeClock(at) });
  expect(result.outcome, String(result.error)).toBe('completed');
}

/** The reason of the last event that wrote nothing, and that nothing was written. */
async function droppedAs(event: ChatEvent, at = DAY): Promise<unknown> {
  await run(event, at);
  expect(await rows()).toEqual([]);
  expect(await peekQueue('notify.push')).toEqual([]);
  const lines = captureLogs().lines.filter((line) => line.parsed.event === 'notify.event.dropped');
  return lines.at(-1)?.parsed.reason;
}

async function rows() {
  const { userId, type, actorId, target, groupKey, dedupeKey, pinned } = notifications;
  return db()
    .select({ userId, type, actorId, target, groupKey, dedupeKey, pinned })
    .from(notifications)
    .orderBy(asc(notifications.id));
}

const stored = (userId: string, row: NotificationRowInput) => ({ userId, ...row });

async function office(title = 'Fixture Seat') {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture Town', state: 'ZZ' });
  return insertOffice(db(), { jurisdictionId: jurisdiction.id, title });
}

describe('J-notify.event chat_started', () => {
  async function scene() {
    const [me, other] = [await person(), await person()];
    const { id } = await insertConversation(db(), { users: [me.id, other.id] });
    const message = await insertMessage(db(), { conversationId: id, senderId: other.id });
    const event = { event: 'chat_started', conversationId: id, userId: me.id } as const;
    return { me, other, id, messageId: message.id, event };
  }

  it('writes one row with the other member, and no push beside that of the message', async () => {
    const { me, other, id, event } = await scene();
    await run(event);
    await run(event);
    expect(await rows()).toEqual([
      stored(me.id, newChatRow({ conversationId: id, otherId: other.id })),
    ]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('waits for a message that the person can see, and goes when the only one is removed', async () => {
    const { me, other, id, messageId, event } = await scene();
    const become = (change: SQL) =>
      db().execute(sql`update messages set ${change} where id = ${messageId}::uuid`);
    for (const change of [
      sql`status = 'processing', media_key = 'fixture'`,
      sql`status = 'blocked', media_key = 'fixture'`,
      sql`status = 'sent', deleted_at = now()`,
    ]) {
      await become(change);
      expect(await droppedAs(event)).toBe('not_listed');
    }
    await become(sql`status = 'sent', deleted_at = null`);
    await run(event);
    expect(await rows()).toEqual([
      stored(me.id, newChatRow({ conversationId: id, otherId: other.id })),
    ]);
  });

  it('says nothing of a conversation that was read meanwhile', async () => {
    const { me, id, messageId, event } = await scene();
    await insertConversationMember(db(), {
      conversationId: id,
      userId: me.id,
      lastReadId: messageId,
    });
    expect(await droppedAs(event)).toBe('already_read');
  });

  it('says nothing across a block, of a muted conversation or to somebody who is not in it', async () => {
    const { me, other, id, event } = await scene();
    const third = await person();
    expect(await droppedAs({ ...event, userId: third.id })).toBe('gone');
    await insertConversationMember(db(), { conversationId: id, userId: me.id, muted: true });
    expect(await droppedAs(event)).toBe('not_listed');
    await insertConversationMember(db(), { conversationId: id, userId: me.id });
    await insertBlock(db(), { blockerId: other.id, blockedId: me.id });
    expect(await droppedAs(event)).toBe('not_listed');
  });
});

describe('J-notify.event group_invited', () => {
  async function scene(silent = false) {
    const [me, owner] = [await person(), await person()];
    const room = await insertGroup(db());
    await insertRoomMember(db(), room.id, owner.id, { role: 'owner', entry: 'created' });
    const from = { roomId: room.id, inviterId: owner.id };
    const { id } = await insertRoomInvitation(db(), { ...from, inviteeId: me.id, silent });
    const event = { event: 'group_invited', invitationId: id } as const;
    return { me, owner, from, id, event };
  }

  it('writes one row and its push', async () => {
    const { me, from, id, event } = await scene();
    await run(event);
    await run(event);
    expect(await rows()).toEqual([
      stored(me.id, groupInvitedRow({ ...from, invitationId: id, day: DAY.slice(0, 10) })),
    ]);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      expect.objectContaining({ kind: 'notification' }),
    ]);
  });

  it('tells once a day of the invitations of one person, whatever the group is and is called', async () => {
    const { me, owner, from, id, event } = await scene();
    await run(event);
    const ids = [id];
    for (const name of ['Fixture Walkers', 'Fixture Readers']) {
      await db().execute(sql`update room_invitations set status = 'revoked', decided_at = now()`);
      await db().execute(sql`update rooms set name = ${name} where id = ${from.roomId}::uuid`);
      const again = await insertRoomInvitation(db(), { ...from, inviteeId: me.id });
      await run({ event: 'group_invited', invitationId: again.id });
      ids.push(again.id);
    }
    const second = await insertGroup(db());
    await insertRoomMember(db(), second.id, owner.id, { role: 'owner', entry: 'created' });
    const other = { roomId: second.id, inviterId: owner.id };
    const elsewhere = await insertRoomInvitation(db(), { ...other, inviteeId: me.id });
    await run({ event: 'group_invited', invitationId: elsewhere.id });
    // The row names the last one that took the place of one taken back, and stays there while it is open.
    expect(ids).toHaveLength(3);
    expect((await rows()).map((row) => row.target)).toEqual([
      { type: 'invitation', id: ids.at(-1), room_id: from.roomId },
    ]);
    expect(await peekQueue('notify.push')).toHaveLength(1);

    // The next day, and an invitation of somebody else on the same day, are told.
    await run({ event: 'group_invited', invitationId: elsewhere.id }, NEXT_DAY);
    const stranger = await person();
    const third = await insertGroup(db());
    const theirs = await insertRoomInvitation(db(), {
      roomId: third.id,
      inviterId: stranger.id,
      inviteeId: me.id,
    });
    await run({ event: 'group_invited', invitationId: theirs.id });
    expect(await rows()).toHaveLength(3);
  });

  it('shows the invitation that follows one taken back, as unread unless it had been read', async () => {
    const { me, owner, from, id, event } = await scene();
    const readAt = async () =>
      (await db().select({ readAt: notifications.readAt }).from(notifications)).map(
        (row) => row.readAt,
      );
    const revoke = (invitationId: string) =>
      db().transaction((tx) =>
        revokeInvitation(tx, { invitationId, actorId: owner.id, now: new Date() }),
      );
    await run(event);
    await revoke(id);
    expect(await readAt()).toEqual([expect.any(Date)]);
    const second = await insertRoomInvitation(db(), { ...from, inviteeId: me.id });
    await run({ event: 'group_invited', invitationId: second.id });
    expect((await rows()).map((row) => row.target)).toEqual([
      { type: 'invitation', id: second.id, room_id: from.roomId },
    ]);
    expect(await readAt()).toEqual([null]);
    expect(await peekQueue('notify.push')).toHaveLength(1);

    const seen = new Date(Date.now() - 3_600_000);
    await db().update(notifications).set({ readAt: seen });
    await revoke(second.id);
    const third = await insertRoomInvitation(db(), { ...from, inviteeId: me.id });
    await run({ event: 'group_invited', invitationId: third.id });
    expect((await rows())[0]?.target).toMatchObject({ id: third.id });
    expect(await readAt()).toEqual([seen]);
    expect(await peekQueue('notify.push')).toHaveLength(1);
  });

  it.each([
    ['taken back', 'unread'],
    ['taken back', 'read'],
    ['declined', 'unread'],
    ['ended by a ban', 'unread'],
  ])(
    'names the newest open one when its own is %s, and goes with the last (%s)',
    async (how, state) => {
      const { me, owner, from, id, event } = await scene();
      const invited = [{ id, roomId: from.roomId }];
      await run(event);
      for (let n = 0; n < 2; n += 1) {
        const { id: roomId } = await insertGroup(db());
        await insertRoomMember(db(), roomId, owner.id, { role: 'owner', entry: 'created' });
        const more = { roomId, inviterId: owner.id, inviteeId: me.id };
        const next = await insertRoomInvitation(db(), more);
        await run({ event: 'group_invited', invitationId: next.id });
        invited.push({ id: next.id, roomId });
      }
      const seen = state === 'read' ? new Date(Date.now() - 3_600_000) : null;
      await db().update(notifications).set({ readAt: seen });
      const end = (invitation: { id: string; roomId: string }) =>
        db().transaction(async (tx) => {
          const now = new Date();
          if (how === 'taken back') {
            await revokeInvitation(tx, { invitationId: invitation.id, actorId: owner.id, now });
          } else if (how === 'declined') {
            await declineInvitation(tx, { invitationId: invitation.id, userId: me.id, now });
          } else {
            const banned = { roomId: invitation.roomId, userId: me.id, reason: 'spam', now };
            await applySanction(tx, { ...banned, sanction: { kind: 'ban' }, adminId: null });
          }
        });
      const row = async () => {
        const { target, readAt } = notifications;
        return (await db().select({ target, readAt }).from(notifications))[0];
      };
      const [first, second, newest] = invited;
      if (first === undefined || second === undefined || newest === undefined) {
        throw new Error('Three invitations were expected.');
      }
      for (const [ended, left] of [
        [first, newest],
        [newest, second],
      ] as const) {
        await end(ended);
        const target = { type: 'invitation', id: left.id, room_id: left.roomId };
        expect(await row()).toEqual({ target, readAt: seen });
      }
      await end(second);
      expect(await row()).toMatchObject({
        target: { id: second.id },
        readAt: seen ?? (expect.any(Date) as Date),
      });
      expect(await rows()).toHaveLength(1);
      expect(await peekQueue('notify.push')).toHaveLength(1);
    },
  );

  it('says nothing of a silent one, of one that was answered, or across a block', async () => {
    expect(await droppedAs((await scene(true)).event)).toBe('not_listed');
    const answered = await scene();
    await db().execute(
      sql`update room_invitations set status = 'declined', decided_at = now()
          where id = ${answered.id}::uuid`,
    );
    expect(await droppedAs(answered.event)).toBe('not_listed');
    const blocked = await scene();
    await insertBlock(db(), { blockerId: blocked.me.id, blockedId: blocked.owner.id });
    expect(await droppedAs(blocked.event)).toBe('not_listed');
  });
});

describe('J-notify.event discussion_added', () => {
  const JOINED = new Date('2026-03-02T17:50:00.000Z');

  async function added(userId: string, joinedAt = JOINED, entry = 'follow') {
    const room = await insertDiscussion(db(), { kind: 'office', id: (await office()).id });
    await insertRoomMember(db(), room.id, userId, { entry, joinedAt });
    return { event: 'discussion_added', userId, roomId: room.id } as const;
  }

  it('several follows of a day are one row without a push', async () => {
    const me = await person();
    await run(await added(me.id));
    await run(await added(me.id));
    expect(await rows()).toEqual([stored(me.id, discussionAddedRow({ day: '2026-03-02' }))]);
    expect(await peekQueue('notify.push')).toEqual([]);
  });

  it('waits until five minutes after the follow', async () => {
    const me = await person();
    const event = await added(me.id);
    await run(event, '2026-03-02T17:54:59.000Z');
    expect(await rows()).toEqual([]);
    const [later] = await peekQueue('notify.event');
    expect(later?.data).toEqual(event);
    expect(later?.startAfter.toISOString()).toBe('2026-03-02T17:55:00.000Z');
    await run(event, '2026-03-02T17:55:00.000Z');
    expect(await rows()).toHaveLength(1);
  });

  it('says nothing when every one of them was opened, and one row while one was not', async () => {
    const [me, other] = [await person(), await person()];
    const event = await added(me.id);
    await insertRoomMember(db(), event.roomId, other.id);
    const at = new Date('2026-03-02T17:51:00.000Z');
    const { position } = await insertRoomMessage(db(), {
      roomId: event.roomId,
      senderId: other.id,
      at,
    });
    await db().execute(
      sql`update room_members set last_read_position = ${position}
          where user_id = ${me.id}::uuid`,
    );
    expect(await droppedAs(event)).toBe('already_read');
    await added(me.id);
    await run(event);
    expect(await rows()).toHaveLength(1);
  });

  it('a follow after midnight has the row of its own day, five minutes after it', async () => {
    const me = await person();
    const event = await added(me.id, new Date('2026-03-01T23:59:59.000Z'));
    const second = await added(me.id, new Date('2026-03-02T00:03:00.000Z'));
    await run(event, '2026-03-02T00:05:00.000Z');
    expect(await rows()).toEqual([stored(me.id, discussionAddedRow({ day: '2026-03-01' }))]);
    const [later, ...more] = await peekQueue('notify.event');
    expect(more).toEqual([]);
    expect(later?.data).toEqual(second);
    expect(later?.startAfter.toISOString()).toBe('2026-03-02T00:08:00.000Z');
    await run(second, '2026-03-02T00:08:00.000Z');
    expect((await rows()).map((row) => row.dedupeKey)).toEqual([
      'discussion_added:2026-03-01',
      'discussion_added:2026-03-02',
    ]);
  });

  it('tells of the next follow when the first one was left again', async () => {
    const me = await person();
    const event = await added(me.id);
    await added(me.id, new Date('2026-03-02T17:52:00.000Z'));
    await updateRoomMember(db(), event.roomId, me.id, LEFT);
    await run(event, '2026-03-02T17:57:00.000Z');
    expect(await rows()).toHaveLength(1);
  });

  it('says nothing of a discussion that was left, joined by hand or filled in', async () => {
    const me = await person();
    const event = await added(me.id);
    await updateRoomMember(db(), event.roomId, me.id, LEFT);
    expect(await droppedAs(event)).toBe('gone');
    for (const entry of ['discuss', 'fill_in']) {
      expect(await droppedAs(await added(me.id, JOINED, entry)), entry).toBe('gone');
    }
  });
});

/** A room of two with a message of `me` and the other one's answer. */
async function answeredScene(
  options: { settings?: unknown; kind?: 'group' | 'discussion'; officeId?: string } = {},
) {
  const [me, other] = [await person(options.settings), await person()];
  const room =
    options.kind === 'group'
      ? await insertGroup(db())
      : await insertDiscussion(db(), {
          kind: 'office',
          id: options.officeId ?? (await office()).id,
        });
  await insertRoomMember(db(), room.id, me.id);
  await insertRoomMember(db(), room.id, other.id);
  const said = await insertRoomMessage(db(), { roomId: room.id, senderId: me.id });
  const answer = await insertRoomMessage(db(), {
    roomId: room.id,
    senderId: other.id,
    replyToId: said.id,
  });
  const event = { event: 'room_reply', messageId: answer.id } as const;
  return { me, other, roomId: room.id, said, answer, event };
}

describe('J-notify.event room_reply', () => {
  it('writes one row to the author, and a push for all answers', async () => {
    const { me, other, roomId, answer, event } = await answeredScene();
    await run(event);
    await run(event);
    const row = { messageId: answer.id, position: answer.position, roomId, senderId: other.id };
    expect(await rows()).toEqual([stored(me.id, roomReplyRow(row))]);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      { kind: 'group', userId: me.id, type: 'room_reply', sessionIds: null },
    ]);
  });

  it('says nothing of an answer that was read, removed or held, or to somebody who left or muted', async () => {
    const cases: [string, (made: Awaited<ReturnType<typeof answeredScene>>) => Promise<unknown>][] =
      [
        [
          'already_read',
          ({ me, answer }) =>
            db().execute(sql`update room_members set last_read_position = ${answer.position}
              where user_id = ${me.id}::uuid`),
        ],
        [
          'not_listed',
          ({ answer }) =>
            db().execute(sql`update room_messages set deleted_at = now(), removed_by = 'author'
              where id = ${answer.id}::uuid`),
        ],
        [
          'not_listed',
          ({ answer }) =>
            db().execute(
              sql`update room_messages set status = 'held' where id = ${answer.id}::uuid`,
            ),
        ],
        ['not_listed', ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, LEFT)],
        ['not_listed', ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, { muted: true })],
        [
          'not_listed',
          ({ me, other }) => insertBlock(db(), { blockerId: me.id, blockedId: other.id }),
        ],
      ];
    for (const [reason, change] of cases) {
      const made = await answeredScene();
      await change(made);
      expect(await droppedAs(made.event)).toBe(reason);
    }
  });
});

async function pushed(payload: JobPayload<'notify.push'>, at = DAY): Promise<PushMessage[]> {
  const push = new FakePush();
  const deps = { clock: new FakeClock(at), push, chatsClientMin: MIN };
  const result = await runJob(notifyPush, payload, deps);
  expect(result.outcome, String(result.error)).toBe('completed');
  return [...push.messages];
}

/** Runs the event and what it sends to the push job; what the devices get. */
async function told(event: ChatEvent): Promise<PushMessage[]> {
  await run(event);
  const messages: PushMessage[] = [];
  for (const job of await peekQueue('notify.push')) {
    messages.push(...(await pushed(job.data as JobPayload<'notify.push'>)));
  }
  return messages;
}

const PREVIEWS_OFF = { message_previews: false };
const MESSAGES_OFF = { message: { push: false } };

describe('J-notify.push of the rows about chats', () => {
  it('an answer names the discussion as it is called now, and never what was written', async () => {
    const { other, roomId, event } = await answeredScene();
    const [message, ...more] = await told(event);
    expect(more).toEqual([]);
    expect(message?.body).toBe(`@${other.handle} replied to you in Fixture Seat.`);
    expect(message?.data.url).toBe(`/chats/discussion/${roomId}`);
    expect(JSON.stringify(message)).not.toContain('Fixture message');
  });

  it('with the text of messages kept out of the notices no chat is named', async () => {
    const { other, event } = await answeredScene({ settings: PREVIEWS_OFF, kind: 'group' });
    expect((await told(event)).map(({ body }) => body)).toEqual([
      `@${other.handle} replied to you in a chat.`,
    ]);
  });

  it.each([
    [{ public: false, nameInAlerts: false }, 'a chat'],
    [{ public: false, nameInAlerts: true }, 'Fixture Seat'],
    [{ public: true, nameInAlerts: false }, 'Fixture Seat'],
  ])('the discussion of an office somebody runs for with %j is "%s"', async (own, name) => {
    const { id: officeId } = await office();
    const { me, other, event } = await answeredScene({ officeId });
    await insertDeclaration(db(), { userId: me.id, officeId, ...own });
    expect((await told(event)).map(({ body }) => body)).toEqual([
      `@${other.handle} replied to you in ${name}.`,
    ]);
  });

  it.each([{}, PREVIEWS_OFF])(
    'and while it has no name nothing in the push leads to the office, with %j',
    async (settings) => {
      const { id: officeId } = await office();
      const { me, roomId, event } = await answeredScene({ officeId, settings });
      await insertDeclaration(db(), {
        userId: me.id,
        officeId,
        public: false,
        nameInAlerts: false,
      });
      const [message] = await told(event);
      expect(message?.data.url).toBe('/chats');
      expect(JSON.stringify(message)).not.toContain(roomId);
      expect(JSON.stringify(message)).not.toContain(officeId);
    },
  );

  it('with the switch of messages off the row is written and nothing is pushed', async () => {
    const { event } = await answeredScene({ settings: MESSAGES_OFF });
    expect(await told(event)).toEqual([]);
    expect(await rows()).toHaveLength(1);
  });

  it('an answer that was read since is not pushed', async () => {
    const { event } = await answeredScene();
    await run(event);
    await db().execute(sql`update notifications set read_at = now()`);
    const [job] = await peekQueue('notify.push');
    expect(await pushed(job?.data as JobPayload<'notify.push'>)).toEqual([]);
  });

  it('what changed between the row and its push counts', async () => {
    type Made = Awaited<ReturnType<typeof answeredScene>>;
    const cases: ((made: Made) => Promise<unknown>)[] = [
      ({ me, other }) => insertBlock(db(), { blockerId: other.id, blockedId: me.id }),
      ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, { muted: true }),
      ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, LEFT),
      ({ answer }) =>
        db().execute(sql`update room_messages set deleted_at = now(), removed_by = 'author'
          where id = ${answer.id}::uuid`),
      ({ roomId }) =>
        db().execute(sql`update rooms set state = 'hidden' where id = ${roomId}::uuid`),
    ];
    for (const [index, change] of cases.entries()) {
      const made = await answeredScene();
      await run(made.event);
      const payload = {
        kind: 'group',
        userId: made.me.id,
        type: 'room_reply',
        sessionIds: null,
      } as const;
      await change(made);
      expect(await pushed(payload), String(index)).toEqual([]);
    }
  });

  it('a device whose app has no chats gets no push', async () => {
    const { me, event } = await answeredScene();
    await db().execute(
      sql`update push_tokens set client_version = '1.3.9' where user_id = ${me.id}::uuid`,
    );
    expect(await told(event)).toEqual([]);
  });
});

describe('J-notify.event and J-notify.push group_active', () => {
  async function scene(settings: unknown = {}) {
    const [me, other] = [await person(settings), await person()];
    const room = await insertGroup(db(), 'Fixture canvassers');
    await insertRoomMember(db(), room.id, me.id);
    await insertRoomMember(db(), room.id, other.id);
    const message = await insertRoomMessage(db(), { roomId: room.id, senderId: other.id });
    const event = { event: 'group_active', roomId: room.id } as const;
    const payload = {
      kind: 'group_active',
      roomId: room.id,
      recipientId: me.id,
      sessionIds: null,
    } as const;
    return { me, other, roomId: room.id, message, event, payload };
  }

  it('asks one push for each member who has not read it, and writes no row', async () => {
    const { other, roomId, event, payload } = await scene();
    const muted = await person();
    await insertRoomMember(db(), roomId, muted.id, { muted: true });
    const gone = await person();
    await insertRoomMember(db(), roomId, gone.id, LEFT);
    const reader = await person();
    await insertRoomMember(db(), roomId, reader.id, { lastReadPosition: 1 });
    const { id: deviceless } = await insertUser(db());
    await insertRoomMember(db(), roomId, deviceless);
    await run(event);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([payload]);
    expect(await rows()).toEqual([]);
    expect(other.id).not.toBe(payload.recipientId);
  });

  it('a discussion never tells its members', async () => {
    const { roomId } = await answeredScene();
    expect(await droppedAs({ event: 'group_active', roomId })).toBe('no_recipient');
  });

  it('names the group and nobody in it, and stays silent about it with previews off', async () => {
    const { other, payload } = await scene();
    const [message] = await pushed(payload);
    expect(message?.body).toBe('New messages in Fixture canvassers.');
    expect(JSON.stringify(message)).not.toContain(other.handle);
    expect((await pushed((await scene(PREVIEWS_OFF)).payload)).map(({ body }) => body)).toEqual([
      'New messages in a group chat.',
    ]);
    expect(await pushed((await scene(MESSAGES_OFF)).payload)).toEqual([]);
  });

  it('is not sent to a device whose app has no chats', async () => {
    const { me, payload } = await scene();
    await db().execute(
      sql`update push_tokens set client_version = '1.3.9' where user_id = ${me.id}::uuid`,
    );
    expect(await pushed(payload)).toEqual([]);
  });

  it('is not sent for what the member read, may not see or gets told as an answer', async () => {
    type Made = Awaited<ReturnType<typeof scene>>;
    const cases: ((made: Made) => Promise<unknown>)[] = [
      ({ me }) =>
        db().execute(
          sql`update room_members set last_read_position = 1 where user_id = ${me.id}::uuid`,
        ),
      ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, { muted: true }),
      ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, LEFT),
      ({ me, roomId }) => updateRoomMember(db(), roomId, me.id, { historyFloor: 1 }),
      ({ me, other }) => insertBlock(db(), { blockerId: other.id, blockedId: me.id }),
      ({ message }) =>
        db().execute(sql`update room_messages set deleted_at = now(), removed_by = 'author'
          where id = ${message.id}::uuid`),
      ({ roomId }) =>
        db().execute(sql`update rooms set state = 'hidden' where id = ${roomId}::uuid`),
      ({ me }) =>
        db()
          .update(users)
          .set({ status: 'suspended', suspendedAt: new Date(DAY) })
          .where(eq(users.id, me.id)),
    ];
    for (const [index, change] of cases.entries()) {
      const made = await scene();
      await change(made);
      expect(await pushed(made.payload), String(index)).toEqual([]);
    }
    const made = await scene();
    const said = await insertRoomMessage(db(), { roomId: made.roomId, senderId: made.me.id });
    await insertRoomMessage(db(), {
      roomId: made.roomId,
      senderId: made.other.id,
      replyToId: said.id,
    });
    expect(await pushed(made.payload)).toEqual([]);
    await insertRoomMessage(db(), { roomId: made.roomId, senderId: made.other.id });
    expect(await pushed(made.payload)).toHaveLength(1);
  });

  it('a quiet night ends with one push for the group, however much was written', async () => {
    const { payload } = await scene();
    expect(await pushed(payload, NIGHT)).toEqual([]);
    expect(await pushed(payload, '2026-03-02T05:30:00.000Z')).toEqual([]);
    const waiting = await peekQueue('notify.push');
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.data).toMatchObject({ kind: 'group_active', roomId: payload.roomId });
    const at = waiting[0]?.startAfter.toISOString() ?? '';
    expect(await pushed(waiting[0]?.data as JobPayload<'notify.push'>, at)).toHaveLength(1);
  });
});

describe('the logs of the chats', () => {
  it('hold no person, no chat and no word of one', async () => {
    const { me, other, roomId, answer, event } = await answeredScene({ kind: 'group' });
    await insertRoomMessage(db(), { roomId, senderId: other.id });
    expect((await told(event)).length).toBeGreaterThan(0);
    await run({ event: 'group_active', roomId });
    const payload = {
      kind: 'group_active',
      roomId,
      recipientId: me.id,
      sessionIds: null,
    } as const;
    expect(await pushed(payload)).toHaveLength(1);
    const { lines } = captureLogs();
    expect(lines.length).toBeGreaterThan(0);
    const [token] = await db().execute<{ token: string }>(
      sql`select token from push_tokens where user_id = ${me.id}::uuid`,
      'objects',
    );
    const said = JSON.stringify(lines);
    for (const secret of [
      me.id,
      other.id,
      other.handle,
      roomId,
      answer.id,
      token?.token ?? 'no token',
      'Fixture group',
      'Fixture message',
    ]) {
      expect(said, secret).not.toContain(secret);
    }
  });
});
