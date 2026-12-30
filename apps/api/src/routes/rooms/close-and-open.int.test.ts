import { appFlags, setRoomState, sweepJoinIntents, adminActions, rooms } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import {
  ChatsPageSchema,
  DiscussionDoorSchema,
  OfficeFollowStateSchema,
  RoomAccessSchema,
  newId,
} from '@citizenrun/shared';
import type { SendState } from '@citizenrun/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  changesOf,
  discussionOf,
  errorOf,
  followPerson,
  pageOf,
  pass,
  personOf,
  say,
  trySend,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The chats closed and opened again, one room or all of them, as people in them meet it.

const SWITCHES = ['room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on'];

let testApp: TestApp;
let ann: Person;
let ben: Person;

const db = () => testApp.deps.db;
const now = () => testApp.deps.clock.now();

/** All four at once, as the command and the admin's page leave them. */
async function turnAll(enabled: boolean): Promise<void> {
  await db().update(appFlags).set({ enabled }).where(inArray(appFlags.key, SWITCHES));
  pass(testApp, 31_000);
}

beforeEach(async () => {
  testApp = await createTestApp();
  await turnAll(true);
  ann = await personOf(testApp);
  ben = await personOf(testApp);
});

const get = async (person: Person, path: string): Promise<Answer> =>
  ask(testApp.request.get(path, { auth: person.auth }));

async function sendStateOf(person: Person, roomId: string): Promise<SendState | null> {
  const access = RoomAccessSchema.parse((await get(person, `/v1/rooms/${roomId}`)).json);
  return access.access === 'member' ? access.room.send : null;
}

async function bodiesOf(person: Person, roomId: string): Promise<(string | null)[]> {
  return (await pageOf(testApp, person, roomId)).messages.map(({ body }) => body);
}

async function listed(person: Person): Promise<string[]> {
  const page = ChatsPageSchema.parse((await get(person, '/v1/chats')).json);
  return page.threads.map(({ id }) => id);
}

async function byAnAdmin(roomId: string, state: 'open' | 'read_only'): Promise<void> {
  const adminId = (await insertUser(db())).id;
  await db().transaction(async (tx) => {
    const call = { adminId, now: now(), enqueue: testApp.deps.queue.enqueue };
    expect(await setRoomState(tx, call, { roomId, state })).toBe('set');
  });
  expect(await db().select().from(adminActions)).not.toEqual([]);
}

/** What stands in the steps for a night without the admin's page. */
async function byStatement(roomId: string, state: 'open' | 'read_only'): Promise<void> {
  const from = state === 'open' ? 'read_only' : 'open';
  const set = await db().execute<never>(
    sql`update rooms set state = ${state}, revision = revision + 1, updated_at = now()
        where id = ${roomId}::uuid and state = ${from}`,
  );
  expect(set.rowCount).toBe(1);
}

describe('one room to read-only and back', () => {
  it.each([
    ['by an admin', byAnAdmin],
    ['by the statement', byStatement],
  ])('%s: it is read, not written in, and goes on where it stopped', async (_, set) => {
    const { roomId, officeId } = await discussionOf(testApp, [ann, ben]);
    const other = await discussionOf(testApp, [ann]);
    const first = await say(testApp, ann, roomId, 'Before it was closed');
    const seen = (await pageOf(testApp, ben, roomId)).revision;

    await set(roomId, 'read_only');

    expect(errorOf(await trySend(testApp, ben, roomId, { body: 'No' }))).toEqual([
      403,
      'room_read_only',
    ]);
    expect(await sendStateOf(ben, roomId)).toEqual({
      can: false,
      reason: 'read_only',
      until: null,
    });
    // Everything written stays, for who was in it and for who comes now, and nobody's place goes.
    expect(await bodiesOf(ben, roomId)).toEqual(['Before it was closed']);
    expect(await listed(ben)).toEqual([roomId]);
    const cam = await personOf(testApp);
    const door = await ask(
      testApp.request.post(`/v1/discussions/office/${officeId}/join`, { auth: cam.auth }),
    );
    expect(DiscussionDoorSchema.parse(door.json)).toMatchObject({ state: 'joined', roomId });
    expect(await bodiesOf(cam, roomId)).toEqual(['Before it was closed']);
    const read = await ask(
      testApp.request.post(`/v1/rooms/${roomId}/read`, {
        auth: ben.auth,
        body: { epoch: 1, position: 1 },
      }),
    );
    expect(read.status).toBe(200);
    const left = await ask(
      testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth: cam.auth, body: { epoch: 1 } }),
    );
    expect(left.status).toBe(200);
    // Only that room.
    await say(testApp, ann, other.roomId, 'Elsewhere all goes on');

    await set(roomId, 'open');

    expect(await sendStateOf(ben, roomId)).toMatchObject({ can: true });
    const answer = await say(testApp, ben, roomId, { body: 'After', replyToId: first.id });
    expect(answer.position).toBe(2);
    expect(await bodiesOf(ann, roomId)).toEqual(['Before it was closed', 'After']);
    // An app that was open all the while gets what is new, and need not begin again.
    const changes = await changesOf(testApp, ben, roomId, seen);
    expect(changes).toMatchObject({ reset: false, more: false, removedIds: [] });
    expect(changes.changed.map(({ body }) => body)).toEqual(['After']);
  });
});

describe('all the chats closed and opened again', () => {
  it('loses nothing: people read, write to each other and follow meanwhile', async () => {
    const { roomId } = await discussionOf(testApp, [ann, ben]);
    const waiting = await discussionOf(testApp, [ann]);
    await say(testApp, ann, roomId, 'Before it was closed');
    await followPerson(testApp, ben, ann);

    await turnAll(false);

    expect(errorOf(await trySend(testApp, ben, roomId, { body: 'No' }))).toEqual([
      503,
      'room_paused',
    ]);
    expect(await sendStateOf(ben, roomId)).toEqual({ can: false, reason: 'paused', until: null });
    expect(await bodiesOf(ben, roomId)).toEqual(['Before it was closed']);
    const direct = await ask(
      testApp.request.post('/v1/conversations', {
        auth: ann.auth,
        body: { userId: ben.id, message: { id: newId(), body: 'A direct word' } },
      }),
    );
    expect(direct.status).toBeLessThan(300);
    expect(await listed(ben)).toHaveLength(2);
    expect((await get(ben, '/v1/explore')).status).toBe(200);
    // The follow counts at once, and says that its chat waits.
    const follow = await ask(
      testApp.request.post(`/v1/offices/${waiting.officeId}/follow`, { auth: ben.auth }),
    );
    expect(OfficeFollowStateSchema.parse(follow.json)).toMatchObject({
      following: true,
      chat: { state: 'paused', roomId: null },
    });
    expect(await db().select().from(rooms).where(eq(rooms.state, 'open'))).toHaveLength(2);

    await turnAll(true);

    const answer = await say(testApp, ben, roomId, 'After');
    expect(answer.position).toBe(2);
    expect(await bodiesOf(ann, roomId)).toEqual(['Before it was closed', 'After']);
    // The job of every minute brings who followed meanwhile.
    expect(await sweepJoinIntents(db(), now())).toMatchObject({ joined: 1 });
    expect(await listed(ben)).toContain(waiting.roomId);
    await turn(testApp, 'room_sends_open', false);
    expect(await sendStateOf(ben, waiting.roomId)).toMatchObject({ reason: 'paused' });
  });
});
