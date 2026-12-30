import {
  blocks,
  bookmarks,
  follows,
  roomMembers,
  roomMessages,
  rooms,
  users,
} from '@citizenrun/db';
import { insertRoomMessageRow } from '@citizenrun/db/testing';
import { RoomChangesSchema, RoomMessagesPageSchema, newId } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { roomGateOf } from './gate.ts';
import { ask, discussionOf, errorOf, pass, personOf, say, turn } from './testing/world.ts';
import type { Answer, Person } from './testing/world.ts';

let testApp: TestApp;

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
});

const people = (count: number): Promise<Person[]> =>
  Promise.all(Array.from({ length: count }, () => personOf(testApp)));

const get = (who: Person, path: string): Promise<Answer> =>
  ask(testApp.request.get(`/v1/rooms/${path}`, { auth: who.auth }));

/** Asks all at one moment: the room's turn to be read comes only when every question is there. */
async function atOnce(roomId: string, asks: (() => Promise<Answer>)[]): Promise<Answer[]> {
  const gate = roomGateOf(db());
  let release: () => void = () => undefined;
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held = [gate.ofRoom(roomId), `marks:${gate.ofRoom(roomId)}`].map((line) =>
    gate.run('read', line, () => until),
  );
  const answers = asks.map((one) => one());
  await new Promise((resolve) => {
    setTimeout(resolve, 400);
  });
  release();
  await Promise.all(held);
  return Promise.all(answers);
}

/** A discussion with every kind of reader and message in it. */
async function variedRoom() {
  const [author, second, plain, blocker, blocked, late, follower, gone, holder] = await people(9);
  if (
    author === undefined ||
    second === undefined ||
    plain === undefined ||
    blocker === undefined ||
    blocked === undefined ||
    late === undefined ||
    follower === undefined ||
    gone === undefined ||
    holder === undefined
  ) {
    throw new Error('A person is missing.');
  }
  const { roomId, officeId } = await discussionOf(testApp, [
    author,
    second,
    plain,
    blocker,
    blocked,
    late,
    follower,
    gone,
    holder,
  ]);
  const first = await say(testApp, author, roomId, 'The first');
  await say(testApp, second, roomId, { body: 'An answer', replyToId: first.id });
  const office = { type: 'office', id: officeId } as const;
  await say(testApp, author, roomId, { body: 'Look at this', shared: office });
  await insertRoomMessageRow(db(), {
    roomId,
    senderId: holder.id,
    body: 'Held for a look',
    status: 'held',
  });
  await insertRoomMessageRow(db(), {
    roomId,
    senderId: second.id,
    body: null,
    deletedAt: testApp.deps.clock.now(),
    removedBy: 'author',
  });
  await insertRoomMessageRow(db(), { roomId, senderId: plain.id, status: 'blocked', body: null });
  await say(testApp, gone, roomId, 'From somebody who is suspended later');
  await db()
    .update(users)
    .set({ status: 'suspended', suspendedAt: testApp.deps.clock.now() })
    .where(eq(users.id, gone.id));

  await db()
    .insert(blocks)
    .values([
      { blockerId: blocker.id, blockedId: author.id },
      { blockerId: author.id, blockedId: blocked.id },
    ]);
  await db()
    .insert(follows)
    .values([
      { followerId: follower.id, targetType: 'user', targetId: author.id },
      { followerId: follower.id, targetType: 'office', targetId: officeId },
    ]);
  await db().insert(bookmarks).values({ userId: plain.id, officeId });
  await db()
    .update(roomMembers)
    .set({ historyFloor: 2 })
    .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, late.id)));
  pass(testApp, 1);
  const stranger = await personOf(testApp);
  return {
    roomId,
    author,
    readers: { author, second, plain, blocker, blocked, late, follower, holder, stranger },
  };
}

describe('what many readers ask at one moment', () => {
  it('is answered to each as if they had asked alone', async () => {
    const { roomId, readers } = await variedRoom();
    const asks = Object.values(readers).flatMap((who) =>
      [
        'changes?after=0',
        'changes?after=3',
        'changes?after=0&limit=2',
        'changes?after=0&epoch=7',
        'messages',
        'messages?limit=2',
      ].map((path) => () => get(who, `${roomId}/${path}`)),
    );
    const alone: Answer[] = [];
    for (const one of asks) {
      alone.push(await one());
    }
    const together = await atOnce(roomId, asks);
    const told = (answer: Answer) => (answer.status === 200 ? [200, answer.json] : errorOf(answer));
    expect(together.map(told)).toEqual(alone.map(told));

    // And what they see does differ, so the comparison says something.
    const seen = Object.fromEntries(
      Object.keys(readers).map((name, index) => {
        const answer = together[index * 6];
        return [
          name,
          answer?.status === 200
            ? RoomChangesSchema.parse(answer.json).changed.map((message) => [
                message.position,
                message.body,
                message.own,
                message.replyTo?.text ?? null,
                message.author?.viewer.following ?? null,
              ])
            : answer?.status,
        ];
      }),
    );
    const firstOf = (own: boolean, following: boolean) => [1, 'The first', own, null, following];
    const answered = (text: string | null) => [2, 'An answer', false, text, false];
    const looked = (own: boolean, following: boolean) => [3, 'Look at this', own, null, following];
    const removed = [5, null, false, null, null];
    expect(seen).toEqual({
      author: [firstOf(true, false), answered('The first'), looked(true, false), removed],
      second: [
        firstOf(false, false),
        [2, 'An answer', true, 'The first', false],
        looked(false, false),
        [5, null, true, null, null],
      ],
      // Their own refused message has no place, and nobody else hears of it.
      plain: [
        firstOf(false, false),
        answered('The first'),
        looked(false, false),
        removed,
        [null, null, true, null, false],
      ],
      blocker: [answered(null), removed],
      blocked: [answered(null), removed],
      late: [looked(false, false), removed],
      follower: [firstOf(false, true), answered('The first'), looked(false, true), removed],
      holder: [
        firstOf(false, false),
        answered('The first'),
        looked(false, false),
        [4, 'Held for a look', true, null, false],
        removed,
      ],
      stranger: 404,
    });
    const officeOf = (name: keyof typeof readers): unknown => {
      const answer = together[Object.keys(readers).indexOf(name) * 6 + 4];
      const { messages } = RoomMessagesPageSchema.parse(answer?.json);
      const shared = messages.find(({ shared: item }) => item !== null)?.shared;
      return shared?.type === 'office' ? shared.office?.viewer : null;
    };
    const none = { following: false, bookmarked: false, running: false, declarationId: null };
    expect(officeOf('author')).toEqual(none);
    expect(officeOf('plain')).toEqual({ ...none, bookmarked: true });
    expect(officeOf('follower')).toEqual({ ...none, following: true });
  });

  it('costs the database the same for one reader as for thirty', async () => {
    const members = await people(30);
    const { roomId } = await discussionOf(testApp, members);
    const [first] = members;
    if (first === undefined) {
      throw new Error('Nobody is in the room.');
    }
    await say(testApp, first, roomId, 'Hello');
    // Each request asks for its session and its count as well; the rest is the read of the room.
    const costOf = async (asks: (() => Promise<Answer>)[]): Promise<number> => {
      testApp.resetStatementCount();
      let most = 0;
      const answers = await atOnce(
        roomId,
        asks.map((one) => async () => {
          const answer = await one();
          most = Math.max(most, testApp.statementCount());
          return answer;
        }),
      );
      expect(answers.every(({ status }) => status === 200)).toBe(true);
      return most;
    };
    const changes = (who: Person) => () => get(who, `${roomId}/changes?after=0`);
    const alone = await costOf([changes(first)]);
    const all = await costOf(members.map(changes));
    expect(all - alone).toBeLessThanOrEqual(2 * members.length);
  });

  it('tells nothing to somebody who left while the room was read', async () => {
    const [stays, leaves, writes] = await people(3);
    if (stays === undefined || leaves === undefined || writes === undefined) {
      throw new Error('A person is missing.');
    }
    const { roomId } = await discussionOf(testApp, [stays, leaves, writes]);
    await say(testApp, writes, roomId, 'Something said');
    // The read is stopped at the blocks, after the messages; meanwhile one of the two leaves.
    let release: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isHeld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      isHeld = resolve;
    });
    const stopped = db().transaction(async (tx) => {
      await tx.execute(sql`lock table blocks in access exclusive mode`);
      isHeld();
      await until;
      await tx
        .update(roomMembers)
        .set({ status: 'left', endedAt: testApp.deps.clock.now() })
        .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, leaves.id)));
    });
    await held;
    const answers = [stays, leaves].map((who) => get(who, `${roomId}/changes?after=0`));
    await expect
      .poll(async () => {
        const [row] = await db().execute<{ count: string }>(
          sql`select count(*) from pg_locks where not granted and relation = 'blocks'::regclass`,
          'objects',
        );
        return Number(row?.count);
      })
      .toBeGreaterThan(0);
    release();
    await stopped;
    const [stayed, left] = await Promise.all(answers);
    expect(stayed?.status).toBe(200);
    expect(left === undefined ? null : errorOf(left)).toEqual([404, 'not_found']);
  });

  it('moves the marks of many together, each their own and none back', async () => {
    const [a, b, c] = await people(3);
    if (a === undefined || b === undefined || c === undefined) {
      throw new Error('A person is missing.');
    }
    const { roomId } = await discussionOf(testApp, [a, b]);
    await say(testApp, a, roomId, 'One');
    await say(testApp, a, roomId, 'Two');
    const mark =
      (who: Person, position: number, epoch = 1) =>
      () =>
        ask(
          testApp.request.post(`/v1/rooms/${roomId}/read`, {
            auth: who.auth,
            body: { epoch, position },
          }),
        );
    const answers = await atOnce(roomId, [
      mark(a, 1),
      mark(b, 1),
      mark(b, 2),
      mark(b, 1, 9),
      mark(c, 1),
    ]);
    expect(answers[0]?.json).toEqual({ position: 2 });
    expect(answers[1]?.json).toEqual({ position: 2 });
    expect(answers[2]?.json).toEqual({ position: 2 });
    expect(answers.slice(3).map(errorOf)).toEqual([
      [409, 'membership_changed'],
      [404, 'not_found'],
    ]);
  });
});

describe('a page for one who sees few of the newest messages', () => {
  it('is read for them alone, and is full', async () => {
    const [a, b, reader] = await people(3);
    if (a === undefined || b === undefined || reader === undefined) {
      throw new Error('A person is missing.');
    }
    const { roomId } = await discussionOf(testApp, [a, b, reader]);
    for (let n = 1; n <= 3; n += 1) {
      await insertRoomMessageRow(db(), { roomId, senderId: b.id, body: `Kept ${String(n)}` });
    }
    await db()
      .insert(roomMessages)
      .values(
        Array.from({ length: 40 }, (_, index) => ({
          id: newId(),
          roomId,
          senderId: a.id,
          sendKey: newId(),
          body: `Loud ${String(index)}`,
          position: 4 + index,
          revision: 4 + index,
          sentRevision: 4 + index,
          status: 'sent' as const,
          postedAt: testApp.deps.clock.now(),
        })),
      );
    await db().update(rooms).set({ headPosition: 43, revision: 43 }).where(eq(rooms.id, roomId));
    await db().insert(blocks).values({ blockerId: reader.id, blockedId: a.id });
    const page = RoomMessagesPageSchema.parse(
      (await get(reader, `${roomId}/messages?limit=2`)).json,
    );
    expect(page.messages.map(({ body }) => body)).toEqual(['Kept 2', 'Kept 3']);
    expect(page.hasBefore).toBe(true);
  });
});
