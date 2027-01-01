import {
  accountNoticeRow,
  conversationMembers,
  discussionAddedRow,
  groupInvitedRow,
  insertNotificationRows,
  newChatRow,
  notifications,
  roomReplyRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  captureOsEvents,
  insertConversation,
  insertMessage,
  updateRoomMember,
} from '@citizenrun/db/testing';
import { MeSchema, NotificationsPageSchema, newId } from '@citizenrun/shared';
import type { NotificationView } from '@citizenrun/shared';
import { eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { accept, groupOf, groupWith, invitationOf, tryGroup } from '../rooms/testing/groups.ts';
import { ask, discussionOf, followPerson, personOf, say, turn } from '../rooms/testing/world.ts';
import type { Person } from '../rooms/testing/world.ts';

// What the rows of Activity about chats say, and what reads them: the chat, never the other way round.

const CLIENT = 'ios/1.4.0';

let testApp: TestApp;
let me: Person;
let other: Person;

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.chatsClientMin = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  me = await personOf(testApp);
  other = await personOf(testApp);
  await followPerson(testApp, me, other);
});

async function write(row: NotificationRowInput, userId = me.id): Promise<string> {
  const id = newId();
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  return id;
}

async function activity(): Promise<{ items: NotificationView[]; unread: number }> {
  const sent = { auth: me.auth, client: CLIENT };
  const list = await ask(testApp.request.get('/v1/notifications', sent));
  const own = await ask(testApp.request.get('/v1/me', sent));
  return {
    items: NotificationsPageSchema.parse(list.json).items,
    unread: MeSchema.parse(own.json).unreadNotifications,
  };
}

const readChat = (path: string, body: object) =>
  ask(testApp.request.post(`/v1/${path}/read`, { auth: me.auth, body }));

/** Somebody else answers a message of mine; the row that tells me. */
async function answered(roomId: string, by = other) {
  const mine = await say(testApp, me, roomId, 'Fixture question');
  const reply = await say(testApp, by, roomId, { body: 'Fixture answer', replyToId: mine.id });
  const position = reply.position ?? 0;
  const id = await write(roomReplyRow({ messageId: reply.id, roomId, position, senderId: by.id }));
  return { id, messageId: reply.id, position };
}

describe('what the rows about chats say', () => {
  it('a new chat names who it is with and which conversation it opens', async () => {
    const { id } = await insertConversation(db(), { users: [me.id, other.id] });
    await insertMessage(db(), { conversationId: id, senderId: other.id });
    const row = await write(newChatRow({ conversationId: id, otherId: other.id }));
    const { items } = await activity();
    expect(items).toEqual([
      expect.objectContaining({ id: row, type: 'new_chat', conversationId: id, actorCount: 1 }),
    ]);
    expect(items[0]?.actors.map((actor) => actor.id)).toEqual([other.id]);
  });

  it('an invitation has the name the group had when it was sent, and goes when it is accepted', async () => {
    const { room } = groupOf(await tryGroup(testApp, other, [me], { name: 'Fixture canvassers' }));
    const invitationId = await invitationOf(testApp, me);
    await write(
      groupInvitedRow({
        invitationId,
        roomId: room.id,
        inviterId: other.id,
        day: '2027-01-21',
      }),
    );
    const renamed = await ask(
      testApp.request.patch(`/v1/rooms/${room.id}`, {
        auth: other.auth,
        body: { name: 'Fixture new name' },
      }),
    );
    expect(renamed.status).toBeLessThan(300);
    const { items } = await activity();
    expect(items).toEqual([
      expect.objectContaining({
        type: 'group_invited',
        invitationId,
        groupName: 'Fixture canvassers',
        actorCount: 1,
      }),
    ]);
    expect((await accept(testApp, me, invitationId)).status).toBe(200);
    expect(await activity()).toEqual({ items: [], unread: 0 });
    const [row] = await db().select({ readAt: notifications.readAt }).from(notifications);
    expect(row?.readAt).not.toBeNull();
  });

  it('the discussions of a day are one row with the newest, and those that were left are not counted', async () => {
    const first = await discussionOf(testApp, [me]);
    testApp.deps.clock.advance(1000);
    const second = await discussionOf(testApp, [me]);
    await db().execute(
      `update room_members set entry = 'follow', joined_at = '2027-01-21T10:00:00Z'`,
    );
    await db().execute(
      `update room_members set joined_at = '2027-01-21T11:00:00Z' where room_id = '${second.roomId}'`,
    );
    await write(discussionAddedRow({ day: '2027-01-21' }));
    const added = { type: 'discussion_added', actorCount: 0 };
    expect((await activity()).items).toEqual([
      expect.objectContaining({
        ...added,
        room: {
          id: second.roomId,
          kind: 'discussion',
          name: null,
          subject: expect.objectContaining({
            kind: 'office',
            id: second.officeId,
            name: 'Fixture Seat',
            place: 'Fixture Town',
          }) as unknown,
        },
        discussionCount: 2,
      }),
    ]);
    const left = await ask(
      testApp.request.post(`/v1/rooms/${second.roomId}/leave`, {
        auth: me.auth,
        body: { epoch: 1 },
      }),
    );
    expect(left.status).toBeLessThan(300);
    const { items } = await activity();
    expect(items).toEqual([expect.objectContaining({ ...added, discussionCount: 1 })]);
    expect(items[0]).toMatchObject({ room: { id: first.roomId } });
  });

  it('the answers in a room are one row with the newest message and everybody who answered', async () => {
    const third = await personOf(testApp);
    await followPerson(testApp, third, me);
    await followPerson(testApp, other, me);
    const roomId = await groupWith(testApp, me, [other, third]);
    await answered(roomId);
    testApp.deps.clock.advance(1000);
    const newest = await answered(roomId, third);
    const { items, unread } = await activity();
    expect(items).toEqual([
      expect.objectContaining({
        id: newest.id,
        type: 'room_reply',
        room: { id: roomId, kind: 'group', name: 'Fixture group', subject: null },
        messageId: newest.messageId,
        position: newest.position,
        count: 2,
        actorCount: 2,
        read: false,
      }),
    ]);
    expect(unread).toBe(2);
    expect(JSON.stringify(items)).not.toContain('Fixture answer');
  });

  it('a removed message is told with the name of the room, and a group only while the person is in it', async () => {
    const removedIn = (roomId: string) =>
      write(
        accountNoticeRow({
          recipientId: me.id,
          kind: 'content_removed',
          subjectType: 'room',
          subjectId: roomId,
          utcDate: '2027-01-01',
          occasionId: newId(),
        }),
      );
    const { roomId: discussion } = await discussionOf(testApp, [me]);
    const group = await groupWith(testApp, me, [other]);
    await removedIn(discussion);
    await removedIn(group);
    const rooms = async () =>
      (await activity()).items.flatMap((item) =>
        item.type === 'account_notice' ? [{ about: item.subjectId, room: item.room }] : [],
      );
    expect(await rooms()).toEqual([
      { about: group, room: expect.objectContaining({ id: group, kind: 'group' }) as unknown },
      {
        about: discussion,
        room: expect.objectContaining({ id: discussion, kind: 'discussion' }) as unknown,
      },
    ]);
    await updateRoomMember(db(), group, me.id, { status: 'left', endedAt: new Date() });
    expect((await rooms())[0]).toEqual({ about: group, room: null });
  });
});

describe('reading a chat reads its rows', () => {
  it('a conversation that is read settles its row, also when nothing was new in it', async () => {
    const { id } = await insertConversation(db(), { users: [me.id, other.id] });
    const message = await insertMessage(db(), { conversationId: id, senderId: me.id });
    await db()
      .update(conversationMembers)
      .set({ lastReadId: message.id })
      .where(eq(conversationMembers.conversationId, id));
    await write(newChatRow({ conversationId: id, otherId: other.id }));
    expect((await activity()).unread).toBe(1);
    expect((await readChat(`conversations/${id}`, { messageId: message.id })).status).toBe(204);
    const { items, unread } = await activity();
    expect(unread).toBe(0);
    expect(items).toEqual([expect.objectContaining({ type: 'new_chat', read: true })]);
  });

  it('a room settles the answers up to the place that was read, and no others', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    const elsewhere = await discussionOf(testApp, [me, other]);
    const first = await answered(roomId);
    testApp.deps.clock.advance(1000);
    const second = await answered(roomId);
    await answered(elsewhere.roomId);
    expect((await activity()).unread).toBe(3);
    const read = (position: number) => readChat(`rooms/${roomId}`, { epoch: 1, position });
    expect((await read(first.position)).status).toBeLessThan(300);
    expect((await activity()).unread).toBe(1 + 1);
    expect((await read(second.position)).status).toBeLessThan(300);
    const { items, unread } = await activity();
    expect(unread).toBe(1);
    expect(items.map((item) => item.read)).toEqual([false, true]);
  });

  it('two who read at one moment settle their own answers, each up to their own place', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    const first = await answered(roomId);
    testApp.deps.clock.advance(1000);
    const second = await answered(roomId);
    for (const { messageId, position } of [first, second]) {
      await write(roomReplyRow({ messageId, roomId, position, senderId: me.id }), other.id);
    }
    const read = ({ auth }: Person, position: number) =>
      ask(testApp.request.post(`/v1/rooms/${roomId}/read`, { auth, body: { epoch: 1, position } }));
    await Promise.all([read(me, first.position), read(other, second.position)]);
    const unread = await db()
      .select({ userId: notifications.userId, target: notifications.target })
      .from(notifications)
      .where(isNull(notifications.readAt));
    expect(unread).toEqual([
      { userId: me.id, target: expect.objectContaining({ position: second.position }) },
    ]);
  });

  it('reading the row leaves the chat unread', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    const { id } = await answered(roomId);
    const threads = async () =>
      (await ask(testApp.request.get('/v1/chats/unread', { auth: me.auth }))).json;
    const before = await threads();
    expect(before).toMatchObject({ threads: 1 });
    const marked = await ask(
      testApp.request.post('/v1/notifications/read', {
        auth: me.auth,
        client: CLIENT,
        body: { ids: [id] },
      }),
    );
    expect(marked.json).toEqual({ unread: 0 });
    expect(await threads()).toEqual(before);
  });

  it('the open apps of the person are told only when a row was settled', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    const { position } = await answered(roomId);
    const live = await captureOsEvents(db());
    const told = async () => {
      expect((await readChat(`rooms/${roomId}`, { epoch: 1, position })).status).toBeLessThan(300);
      await live.flush();
      return live.events.filter((event) => event.t === 'notification');
    };
    expect(await told()).toEqual([{ u: me.id, t: 'notification' }]);
    expect(await told()).toHaveLength(1);
    await live.stop();
  });
});
