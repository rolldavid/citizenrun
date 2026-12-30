import {
  conversations,
  roomBackfills,
  roomInvitations,
  roomJoinIntents,
  roomMembers,
  rooms,
  users,
} from '@citizenrun/db';
import { insertFollow, insertOffice } from '@citizenrun/db/testing';
import { ChatsPageSchema, ChatsUnreadSchema, newId } from '@citizenrun/shared';
import type { ChatThread, ChatsPage, ChatsUnread } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { groupWith, tryGroup } from '../../services/rooms/testing/groups.ts';
import {
  ask,
  block,
  discussionOf,
  errorOf,
  followPerson,
  pageOf,
  pass,
  personOf,
  say,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

let testApp: TestApp;
let me: Person;
let other: Person;

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  me = await personOf(testApp);
  other = await personOf(testApp);
  await followPerson(testApp, me, other);
});

async function chats(query = '', person = me): Promise<ChatsPage> {
  const answer = await ask(testApp.request.get(`/v1/chats${query}`, { auth: person.auth }));
  expect(answer.status).toBe(200);
  return ChatsPageSchema.parse(answer.json);
}

async function unread(person = me): Promise<ChatsUnread> {
  const answer = await ask(testApp.request.get('/v1/chats/unread', { auth: person.auth }));
  expect(answer.status).toBe(200);
  return ChatsUnreadSchema.parse(answer.json);
}

/** The other person writes to me; the conversation's id. */
async function write(from: Person, to: Person, body: string): Promise<string> {
  const answer = await ask(
    testApp.request.post('/v1/conversations', {
      auth: from.auth,
      body: { userId: to.id, message: { id: newId(), body } },
    }),
  );
  expect(answer.status).toBeLessThan(300);
  const { conversation } = answer.json as { conversation: { id: string } };
  await movedAt(conversation.id, testApp.deps.clock.now());
  pass(testApp, 1);
  return conversation.id;
}

/** Direct messages take the time of the database, which stands behind the clock of the test. */
async function movedAt(conversationId: string, lastMessageAt: Date): Promise<void> {
  await db()
    .update(conversations)
    .set({ lastMessageAt })
    .where(eq(conversations.id, conversationId));
}

const ids = (page: ChatsPage): string[] => page.threads.map((thread) => thread.id);
const threadOf = (page: ChatsPage, id: string): ChatThread | undefined =>
  page.threads.find((thread) => thread.id === id);

describe('the list of chats', () => {
  it('joins direct messages, groups and discussions by when each last moved', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    pass(testApp, 1);
    const groupId = await groupWith(testApp, me, [other]);
    const dm = await write(other, me, 'A direct word');
    await say(testApp, other, roomId, 'In the discussion');

    const page = await chats();
    expect(ids(page)).toEqual([roomId, dm, groupId]);
    expect(page).toMatchObject({ nextCursor: null, headChanged: false, addedByFollowsAt: null });
    expect(page.refreshSeconds).toBe(30);
    expect(threadOf(page, roomId)).toMatchObject({
      kind: 'discussion',
      title: 'Fixture Seat',
      subtitle: 'Fixture Town',
      unread: true,
      muted: false,
      subject: { kind: 'office' },
      personId: null,
      preview: { own: false, text: 'In the discussion', attachment: null, shared: false },
    });
    expect(threadOf(page, roomId)?.preview?.author).not.toBeNull();
    expect(threadOf(page, dm)).toMatchObject({
      kind: 'dm',
      subtitle: `@${other.handle}`,
      personId: other.id,
      unread: true,
      preview: { author: null, text: 'A direct word' },
    });
    expect(threadOf(page, groupId)).toMatchObject({
      kind: 'group',
      title: 'Fixture group',
      subtitle: null,
      personId: null,
      preview: null,
      unread: false,
    });

    expect(ids(await chats('?filter=dm'))).toEqual([dm]);
    expect(ids(await chats('?filter=group'))).toEqual([groupId]);
    expect(ids(await chats('?filter=discussion'))).toEqual([roomId]);

    // Somebody without a name is written as everywhere, by the handle.
    await db().update(users).set({ name: null }).where(eq(users.id, other.id));
    expect(threadOf(await chats(), roomId)?.preview?.author).toBe(`@${other.handle}`);
  });

  it('puts who opens it before everybody else while older follows are filled in', async () => {
    const officeId = (await insertOffice(db())).id;
    await insertFollow(db(), { followerId: me.id, targetType: 'office', targetId: officeId });
    await chats();
    expect(await db().select().from(roomJoinIntents)).toEqual([]);
    await db().insert(roomBackfills).values({ id: newId(), mode: 'run' });
    await chats('?filter=dm');
    expect(await db().select().from(roomJoinIntents)).toEqual([]);
    await chats();
    expect(await db().select().from(roomJoinIntents)).toMatchObject([
      { userId: me.id, subjectKind: 'office', subjectId: officeId, source: 'fill_in' },
    ]);
  });

  it('reads on without a double or a gap, and says when something moved meanwhile', async () => {
    const made: string[] = [];
    for (let n = 0; n < 5; n += 1) {
      made.unshift((await discussionOf(testApp, [me, other])).roomId);
      pass(testApp, 1);
    }
    const dm = await write(other, me, 'Hello');
    const first = await chats('?limit=2');
    expect(ids(first)).toEqual([dm, made[0]]);
    // The oldest moves to the head: it is not on a later page, and the page says so.
    pass(testApp, 1);
    await say(testApp, other, made[4] ?? '', 'Moved');
    const second = await chats(`?limit=2&cursor=${first.nextCursor ?? ''}`);
    expect(ids(second)).toEqual([made[1], made[2]]);
    expect(second.headChanged).toBe(true);
    const third = await chats(`?limit=2&cursor=${second.nextCursor ?? ''}`);
    expect(ids(third)).toEqual([made[3]]);
    expect(third.nextCursor).toBeNull();
    expect(ids(await chats('?limit=2'))).toEqual([made[4], dm]);
  });

  it('reads on without a gap when several moved in one moment', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    await say(testApp, other, roomId, 'In the discussion');
    const [room] = await db().select().from(rooms).where(eq(rooms.id, roomId));
    const moment = room?.lastMessageAt ?? new Date(0);
    const all = [roomId];
    for (let n = 0; n < 4; n += 1) {
      const dm = await write(await personOf(testApp), me, 'Hello');
      await db().update(conversations).set({ status: 'active' }).where(eq(conversations.id, dm));
      await movedAt(dm, moment);
      all.push(dm);
    }
    for (const limit of [1, 2, 3]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: ChatsPage = await chats(
          `?limit=${String(limit)}${cursor === null ? '' : `&cursor=${cursor}`}`,
        );
        seen.push(...ids(page));
        cursor = page.nextCursor;
      } while (cursor !== null && seen.length < 10);
      expect(seen).toHaveLength(5);
      expect([...seen].sort()).toEqual([...all].sort());
    }
  });

  it('says whether people are let into rooms', async () => {
    expect((await chats()).joinsOpen).toBe(true);
    await turn(testApp, 'room_joins_open', false);
    expect((await chats()).joinsOpen).toBe(false);
  });

  it('takes a cursor only from the person and the filter it was made for', async () => {
    await discussionOf(testApp, [me, other]);
    await discussionOf(testApp, [me, other]);
    const { nextCursor } = await chats('?limit=1');
    expect(nextCursor).not.toBeNull();
    for (const [auth, filter] of [
      [other.auth, 'all'],
      [me.auth, 'discussion'],
    ] as const) {
      const answer = await ask(
        testApp.request.get(`/v1/chats?filter=${filter}&cursor=${nextCursor ?? ''}`, { auth }),
      );
      expect(errorOf(answer)).toEqual([400, 'invalid_cursor']);
    }
  });

  it('goes by the newest message the reader may see', async () => {
    const third = await personOf(testApp);
    const { roomId } = await discussionOf(testApp, [me, other, third]);
    await say(testApp, third, roomId, 'Seen by me');
    await say(testApp, other, roomId, 'Not seen by me');
    await block(testApp, me, other);

    const [thread] = (await chats()).threads;
    expect(thread).toMatchObject({ unread: true, preview: { text: 'Seen by me' } });
    await ask(
      testApp.request.post(`/v1/rooms/${roomId}/read`, {
        auth: me.auth,
        body: { epoch: 1, position: 1 },
      }),
    );
    expect((await chats()).threads[0]?.unread).toBe(false);
    await say(testApp, other, roomId, 'Still not seen');
    expect((await chats()).threads[0]?.unread).toBe(false);
    expect((await unread()).discussions).toBe(0);
  });

  it('leaves out a room that is hidden or was left, and names a fill-in once', async () => {
    const hidden = await discussionOf(testApp, [me]);
    const left = await discussionOf(testApp, [me]);
    const filled = await discussionOf(testApp, [me]);
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, hidden.roomId));
    await ask(
      testApp.request.post(`/v1/rooms/${left.roomId}/leave`, { auth: me.auth, body: { epoch: 1 } }),
    );
    await db()
      .update(roomMembers)
      .set({ entry: 'fill_in' })
      .where(and(eq(roomMembers.roomId, filled.roomId), eq(roomMembers.userId, me.id)));
    const page = await chats();
    expect(ids(page)).toEqual([filled.roomId]);
    expect(page.addedByFollowsAt).toBe(page.threads[0]?.activityAt);
  });

  it('asks the database a fixed number of times, however many chats there are', async () => {
    const count = async (): Promise<number> => {
      await chats();
      return testApp.statementCount();
    };
    await discussionOf(testApp, [me, other]);
    const one = await count();
    for (let n = 0; n < 6; n += 1) {
      const { roomId } = await discussionOf(testApp, [me, other]);
      await say(testApp, other, roomId, 'Something');
    }
    expect(await count()).toBeLessThanOrEqual(one + 2);
  });
});

describe('the badges', () => {
  it('counts threads, by kind, without the muted ones and the person’s own words', async () => {
    const { roomId } = await discussionOf(testApp, [me, other]);
    const groupId = await groupWith(testApp, other, [me]);
    await write(other, me, 'Hello');
    await say(testApp, other, roomId, 'One');
    await say(testApp, other, roomId, 'Two');
    await say(testApp, other, groupId, 'Three');
    const third = await personOf(testApp);
    expect((await tryGroup(testApp, third, [me])).status).toBe(201);

    expect(await unread()).toMatchObject({
      dms: 1,
      groups: 1,
      discussions: 1,
      requests: 0,
      invitations: 1,
      threads: 3,
    });
    await ask(
      testApp.request.patch(`/v1/rooms/${groupId}/me`, { auth: me.auth, body: { muted: true } }),
    );
    await say(testApp, me, roomId, 'An answer');
    expect(await unread()).toMatchObject({ groups: 0, discussions: 0, threads: 1 });
    // The muted group still shows its mark in the list.
    expect(threadOf(await chats(), groupId)).toMatchObject({ unread: true, muted: true });
    expect(await db().select().from(roomInvitations)).toHaveLength(2);
  });

  it('nothing from before somebody came in is unread, only what follows', async () => {
    const { roomId, officeId } = await discussionOf(testApp, [other]);
    await say(testApp, other, roomId, 'Before I came');
    await ask(testApp.request.post(`/v1/discussions/office/${officeId}/join`, { auth: me.auth }));
    expect((await pageOf(testApp, me, roomId)).messages).toHaveLength(1);
    expect((await unread()).discussions).toBe(0);
    await say(testApp, other, roomId, 'After I came');
    expect((await unread()).discussions).toBe(1);
    const groupId = await groupWith(testApp, other, [me]);
    expect(threadOf(await chats(), groupId)?.unread).toBe(false);
  });
});
