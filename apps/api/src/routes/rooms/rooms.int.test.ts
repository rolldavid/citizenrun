import {
  follows,
  people,
  roomJoinIntents,
  roomMembers,
  roomSanctions,
  roomSeats,
  rooms,
} from '@citizenrun/db';
import {
  insertJurisdiction,
  insertOffice,
  insertPersonMerge,
  insertSuppression,
} from '@citizenrun/db/testing';
import {
  DISCUSS_JOINS_PER_DAY,
  DiscussionDoorSchema,
  ErrorEnvelopeSchema,
  LeftRoomSchema,
  OfficeFollowStateSchema,
  RoomAccessSchema,
  newId,
} from '@citizenrun/shared';
import type { DiscussionDoor, FollowChat } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { candidateIn, memberOf } from '../../services/people/testing/candidates.ts';
import { roomGateOf } from '../../services/rooms/gate.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

const FLAG_CACHE_MS = 31_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn('room_joins_open', true);
});

const db = () => testApp.deps.db;

type Seat = { id: string; slug: string; title: string; place: string; officeTypeId: string };

async function office(): Promise<Seat> {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture Town' });
  const row = await insertOffice(db(), { jurisdictionId: jurisdiction.id, title: 'Fixture Seat' });
  const { id, slug, officeTypeId } = row;
  return { id, slug, officeTypeId, title: 'Fixture Seat', place: 'Fixture Town' };
}

async function turn(key: string, enabled: boolean): Promise<void> {
  await db().execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
  testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + FLAG_CACHE_MS));
}

type Answer = { status: number; headers: Headers; json: unknown };

async function ask(sent: Promise<TestResponse>): Promise<Answer> {
  const response = await sent;
  return { status: response.status, headers: response.headers, json: await response.json() };
}

function doorOf(response: Answer): DiscussionDoor {
  expect(response.status).toBe(200);
  return DiscussionDoorSchema.parse(response.json);
}

const read = async (auth: TestAuth, kind: string, id: string): Promise<Answer> =>
  ask(testApp.request.get(`/v1/discussions/${kind}/${id}`, { auth }));
const join = async (auth: TestAuth, kind: string, id: string): Promise<Answer> =>
  ask(testApp.request.post(`/v1/discussions/${kind}/${id}/join`, { auth }));
const leave = async (auth: TestAuth, id: string | null, epoch: number): Promise<Answer> =>
  ask(testApp.request.post(`/v1/rooms/${id ?? ''}/leave`, { auth, body: { epoch } }));
const rejoin = async (auth: TestAuth, id: string | null, epoch: number): Promise<Answer> =>
  ask(testApp.request.post(`/v1/rooms/${id ?? ''}/rejoin`, { auth, body: { epoch } }));
const follow = async (auth: TestAuth, id: string): Promise<Answer> =>
  ask(testApp.request.post(`/v1/offices/${id}/follow`, { auth }));
const unfollow = async (auth: TestAuth, id: string): Promise<Answer> =>
  ask(testApp.request.delete(`/v1/offices/${id}/follow`, { auth }));

function chatOf(response: Answer): FollowChat | undefined {
  expect(response.status).toBe(200);
  return OfficeFollowStateSchema.parse(response.json).chat;
}

function errorOf(response: Answer): [number, string] {
  return [response.status, ErrorEnvelopeSchema.parse(response.json).error.code];
}

describe('Discuss', () => {
  it('reads the door without making anything, joins once, and names the record', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();

    expect(doorOf(await read(auth, 'office', seat.id))).toEqual({
      subject: {
        kind: 'office',
        id: seat.id,
        slug: seat.slug,
        name: seat.title,
        place: seat.place,
        photo: null,
        photoCredit: null,
        standing: 'current',
        officeTypeId: seat.officeTypeId,
      },
      state: 'none',
      roomId: null,
      epoch: null,
    });
    expect(await db().select().from(rooms)).toEqual([]);

    const first = doorOf(await join(auth, 'office', seat.id));
    expect(first).toMatchObject({ state: 'joined', epoch: 1 });
    expect(doorOf(await join(auth, 'office', seat.id))).toEqual(first);
    expect(doorOf(await read(auth, 'office', seat.id))).toEqual(first);
    expect(await db().select().from(roomMembers)).toHaveLength(1);
    // Discuss is no follow.
    expect(await db().select().from(follows)).toEqual([]);
  });

  it('names a person as their page does, with the place of the office they run for', async () => {
    const { auth } = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { name: 'DOE, JANE' });
    const door = doorOf(await join(auth, 'person', person.id));
    expect(door.subject).toMatchObject({ kind: 'person', id: person.id, name: 'Jane Doe' });
    expect(door.subject.place).not.toBeNull();
  });

  it('answers 404 for what has no public page, and refuses a visitor', async () => {
    const { auth } = await memberOf(testApp);
    const hidden = await candidateIn(testApp, 'ZZ', { rosterOnly: true });
    for (const [kind, id] of [
      ['office', newId()],
      ['person', newId()],
      ['person', hidden.id],
    ] as const) {
      expect(errorOf(await read(auth, kind, id))).toEqual([404, 'not_found']);
      expect(errorOf(await join(auth, kind, id))).toEqual([404, 'not_found']);
    }
    const seat = await office();
    expect((await ask(testApp.request.get(`/v1/discussions/office/${seat.id}`))).status).toBe(401);
    expect((await ask(testApp.request.post(`/v1/discussions/office/${seat.id}/join`))).status).toBe(
      401,
    );
  });

  it('is limited for each day, and a follow’s chat does not count', async () => {
    const { user, auth } = await memberOf(testApp, { ageMs: 60_000 });
    const now = testApp.deps.clock.now().toISOString();
    await db().execute(
      sql`with made as (
            insert into rooms (id, kind, subject_kind, subject_id)
            select gen_random_uuid(), 'discussion', 'office', gen_random_uuid()
            from generate_series(1, ${DISCUSS_JOINS_PER_DAY.newAccount}) returning id)
          insert into room_members (room_id, user_id, entry, joined_at)
          select id, ${user.id}::uuid, 'discuss', ${now}::timestamptz from made`,
    );
    const seat = await office();
    const refused = await join(auth, 'office', seat.id);
    expect(errorOf(refused)).toEqual([429, 'daily_limit_reached']);

    await db().update(roomMembers).set({ entry: 'follow' }).where(eq(roomMembers.userId, user.id));
    expect(doorOf(await join(auth, 'office', seat.id)).state).toBe('joined');
  });

  it('a busy room answers 503 with a time to wait, and leaves nothing waiting', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const { roomId } = doorOf(await join((await memberOf(testApp)).auth, 'office', seat.id));
    let release: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Who presses Discuss waits in a line of their own; everybody else's is that of the room.
    const held = Promise.all(
      (['join', 'other'] as const).map((lane) =>
        roomGateOf(db()).run(lane, roomGateOf(db()).ofRoom(roomId ?? ''), () => until),
      ),
    );

    const refused = await join(auth, 'office', seat.id);
    const waiting = chatOf(await follow(auth, seat.id));
    // Who only looks waits for no row of the room, so it does not hold them up.
    const looked = await ask(testApp.request.get(`/v1/rooms/${roomId ?? ''}`, { auth }));
    release();
    await held;

    expect(errorOf(refused)).toEqual([503, 'unavailable']);
    expect(looked.status).toBe(200);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    // The follow is saved, and only it left a join behind.
    expect(waiting).toEqual({ state: 'pending', roomId: null });
    expect(await db().select().from(roomJoinIntents)).toHaveLength(1);
    expect(doorOf(await read(auth, 'office', seat.id)).state).toBe('pending');
  }, 30_000);
});

describe('a wait for the row of the room', () => {
  it('ends before the statement does, so the answer says when to come back', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const { roomId } = doorOf(await join((await memberOf(testApp)).auth, 'office', seat.id));
    let release: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const begun = new Promise<void>((resolve) => {
      started = resolve;
    });
    const holder = db().transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from room_seats where room_id = ${roomId}::uuid for no key update`,
      );
      started();
      await until;
    });
    await begun;
    const refused = await join(auth, 'office', seat.id);
    release();
    await holder;
    expect(errorOf(refused)).toEqual([503, 'unavailable']);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
  });

  it('an id in capitals is the same id everywhere', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const capitals = seat.id.toUpperCase();
    expect(doorOf(await read(auth, 'office', capitals)).state).toBe('none');
    expect(chatOf(await follow(auth, capitals))?.state).toBe('joined');
    expect(await db().select().from(roomJoinIntents)).toEqual([]);
    expect(doorOf(await join(auth, 'office', capitals)).state).toBe('joined');
    expect(chatOf(await unfollow(auth, capitals))?.state).toBe('joined');
  });
});

describe('what a join tells the notifications', () => {
  it('a follow that adds a discussion, once in five minutes, and nothing else', async () => {
    const [ann, ben] = [await memberOf(testApp), await memberOf(testApp)];
    const [first, second] = [await office(), await office()];
    const { roomId } = chatOf(await follow(ann.auth, first.id)) ?? {};
    await follow(ann.auth, second.id);
    await follow(ann.auth, first.id);
    const told = async () => (await queuedJobs(db(), 'notify.event')).map((job) => job.data);
    const once = [{ event: 'discussion_added', userId: ann.user.id, roomId }];
    expect(await told()).toEqual(once);
    // Discuss is the person's own press, and nobody in a room is told of somebody who came.
    await join(ben.auth, 'office', first.id);
    expect(await told()).toEqual(once);
  });
});

describe('leaving and coming back', () => {
  it('carries the membership the person saw', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const { roomId } = doorOf(await join(auth, 'office', seat.id));

    expect(errorOf(await leave(auth, roomId, 2))).toEqual([409, 'membership_changed']);
    const left = await leave(auth, roomId, 1);
    expect(LeftRoomSchema.parse(left.json)).toEqual({ state: 'left', epoch: 1 });
    expect((await leave(auth, roomId, 1)).json).toEqual(left.json);

    expect(doorOf(await join(auth, 'office', seat.id))).toMatchObject({
      state: 'left',
      roomId,
      epoch: 1,
    });
    const back = doorOf(await rejoin(auth, roomId, 1));
    expect(back).toMatchObject({ state: 'joined', roomId, epoch: 2 });
    expect(doorOf(await rejoin(auth, roomId, 1))).toEqual(back);
    expect(errorOf(await leave(auth, roomId, 1))).toEqual([409, 'membership_changed']);
    expect((await leave(auth, roomId, 2)).status).toBe(200);
    expect(errorOf(await rejoin(auth, roomId, 1))).toEqual([409, 'membership_changed']);

    const [seats] = await db().select().from(roomSeats);
    expect(seats?.activeCount).toBe(0);
  });

  it('works on the page of the record whose room it is, also when the person came for another', async () => {
    const [x, p] = [(await candidateIn(testApp)).id, (await candidateIn(testApp)).id];
    await join((await memberOf(testApp)).auth, 'person', x);
    await db().update(people).set({ mergedInto: p }).where(eq(people.id, x));
    await insertPersonMerge(db(), { fromPersonId: x, toPersonId: p, kind: 'merge' });
    const { auth } = await memberOf(testApp);
    const came = doorOf(await join(auth, 'person', p));
    await db().update(people).set({ mergedInto: null }).where(eq(people.id, x));
    await insertPersonMerge(db(), { fromPersonId: p, toPersonId: x, kind: 'split' });

    // The room calls itself moved for them, so the page offers Discuss and not Open chat.
    expect(doorOf(await read(auth, 'person', x))).toMatchObject({ state: 'none', roomId: null });
    expect((await leave(auth, came.roomId, 1)).status).toBe(200);
    const left = doorOf(await read(auth, 'person', x));
    expect(left).toMatchObject({ state: 'left', roomId: came.roomId, epoch: 1 });
    expect(doorOf(await rejoin(auth, left.roomId, 1))).toMatchObject({
      state: 'joined',
      roomId: came.roomId,
      epoch: 2,
    });
    const room = await ask(testApp.request.get(`/v1/rooms/${came.roomId ?? ''}`, { auth }));
    expect(RoomAccessSchema.parse(room.json)).toMatchObject({ room: { movedTo: null } });
  });

  it('is 404 for a room that is not the person’s, whatever the id is', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const { roomId } = doorOf(await join((await memberOf(testApp)).auth, 'office', seat.id));
    for (const id of [roomId, newId(), 'no-id']) {
      expect(errorOf(await leave(auth, id, 1))).toEqual([404, 'not_found']);
      expect(errorOf(await rejoin(auth, id, 1))).toEqual([404, 'not_found']);
    }
  });
});

describe('follow and unfollow', () => {
  it('a follow adds the chat, an unfollow keeps it and says so', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();

    const added = chatOf(await follow(auth, seat.id));
    expect(added?.state).toBe('joined');
    expect(typeof added?.roomId).toBe('string');
    expect(chatOf(await follow(auth, seat.id))).toEqual(added);
    expect(chatOf(await unfollow(auth, seat.id))).toEqual(added);
    expect(chatOf(await unfollow(auth, seat.id))).toEqual(added);
    expect(await db().select().from(roomJoinIntents)).toEqual([]);
    expect(await db().select().from(roomMembers)).toHaveLength(1);
  });

  it('a follow never brings back a chat the person left', async () => {
    const { auth } = await memberOf(testApp);
    const seat = await office();
    const added = chatOf(await follow(auth, seat.id));
    await leave(auth, added?.roomId ?? null, 1);
    await unfollow(auth, seat.id);

    expect(chatOf(await follow(auth, seat.id))).toEqual({ state: 'left', roomId: added?.roomId });
    expect(chatOf(await follow(auth, seat.id))).toEqual({ state: 'left', roomId: added?.roomId });
  });

  it('is saved while chats are not open yet, and the chat waits', async () => {
    const { user, auth } = await memberOf(testApp);
    const seat = await office();
    await turn('room_joins_open', false);

    expect(chatOf(await follow(auth, seat.id))).toEqual({ state: 'paused', roomId: null });
    expect(await db().select().from(follows).where(eq(follows.followerId, user.id))).toHaveLength(
      1,
    );
    expect(await db().select().from(roomJoinIntents)).toHaveLength(1);
    // The page of the record says so too, and not that the chat is on its way.
    expect(doorOf(await read(auth, 'office', seat.id)).state).toBe('paused');
    expect(doorOf(await join(auth, 'office', seat.id)).state).toBe('paused');
    await turn('room_joins_open', true);
    expect(doorOf(await read(auth, 'office', seat.id)).state).toBe('pending');
  });

  it('a full discussion leaves the follow and nothing waiting', async () => {
    const { user, auth } = await memberOf(testApp);
    const seat = await office();
    await follow((await memberOf(testApp)).auth, seat.id);
    await db().update(roomSeats).set({ memberLimit: 1 });

    expect(chatOf(await follow(auth, seat.id))).toEqual({ state: 'full', roomId: null });
    expect(await db().select().from(follows).where(eq(follows.followerId, user.id))).toHaveLength(
      1,
    );
    expect(await db().select().from(roomJoinIntents)).toEqual([]);

    // Once there is room, following again asks again.
    await db().update(roomSeats).set({ memberLimit: 2 });
    expect(chatOf(await follow(auth, seat.id))?.state).toBe('joined');
  });

  it('an unfollow of something unknown says nothing about a chat', async () => {
    const { auth } = await memberOf(testApp);
    expect((await unfollow(auth, newId())).json).toEqual({ following: false });
  });

  it('a person’s follow and unfollow say the same of the person they lead to', async () => {
    const { auth } = await memberOf(testApp);
    const [older, person] = [await candidateIn(testApp), await candidateIn(testApp)];
    await db().update(people).set({ mergedInto: person.id }).where(eq(people.id, older.id));
    await insertPersonMerge(db(), { fromPersonId: older.id, toPersonId: person.id, kind: 'merge' });

    const added = await ask(testApp.request.post(`/v1/people/${older.id}/follow`, { auth }));
    expect(added.json).toMatchObject({ following: true, chat: { state: 'joined' } });
    const gone = await ask(testApp.request.delete(`/v1/people/${older.id}/follow`, { auth }));
    expect(gone.json).toEqual({ ...(added.json as object), following: false });
    const [room] = await db().select().from(rooms);
    expect(room?.subjectId).toBe(person.id);
  });
});

describe('a room by its link', () => {
  it('is whole for its member and only its record for everybody else', async () => {
    const { user, auth } = await memberOf(testApp);
    const stranger = await memberOf(testApp);
    const seat = await office();
    const { roomId, subject } = doorOf(await join(auth, 'office', seat.id));
    const path = `/v1/rooms/${roomId ?? ''}`;

    const mine = await ask(testApp.request.get(path, { auth }));
    expect(RoomAccessSchema.parse(mine.json)).toEqual({
      access: 'member',
      room: {
        id: roomId,
        kind: 'discussion',
        title: seat.title,
        subject,
        movedTo: null,
        audience: 'any_member_signed_in',
        epoch: 1,
        role: 'member',
        muted: false,
        lastReadPosition: 0,
        latestPosition: 0,
        revision: 0,
        send: { can: false, reason: 'paused', until: null },
        memberCount: null,
      },
    });

    const about = {
      access: 'none',
      subject: {
        kind: 'office',
        id: seat.id,
        slug: seat.slug,
        name: seat.title,
        place: seat.place,
      },
    };
    expect((await ask(testApp.request.get(path))).json).toEqual(about);
    expect((await ask(testApp.request.get(path, { auth: stranger.auth }))).json).toEqual(about);
    await leave(auth, roomId, 1);
    expect((await ask(testApp.request.get(path, { auth }))).json).toEqual(about);
    await db()
      .insert(roomSanctions)
      .values({ id: newId(), roomId: roomId ?? '', userId: user.id, kind: 'ban', reason: 'abuse' });
    expect((await ask(testApp.request.get(path, { auth }))).json).toEqual(about);
  });

  it('gives one 404 for everything that is not to be known', async () => {
    const { user, auth } = await memberOf(testApp);
    const seat = await office();
    const closed = doorOf(await join(auth, 'office', seat.id)).roomId ?? '';
    const other = doorOf(await join(auth, 'office', (await office()).id)).roomId ?? '';
    const groupId = newId();
    await db().insert(rooms).values({ id: groupId, kind: 'group', name: 'Fixture group' });
    await db().insert(roomSeats).values({ roomId: groupId, memberLimit: 256, activeCount: 0 });
    await db().execute(sql`update offices set retired_at = now() where id = ${seat.id}::uuid`);
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, other));

    const stranger = await memberOf(testApp);
    const answers: Answer[] = [];
    for (const id of [closed, other, groupId, newId(), 'not-an-id']) {
      answers.push(await ask(testApp.request.get(`/v1/rooms/${id}`)));
      answers.push(await ask(testApp.request.get(`/v1/rooms/${id}`, { auth: stranger.auth })));
    }
    const shape = (response: Answer) => {
      const { error } = ErrorEnvelopeSchema.parse(response.json);
      return { status: response.status, error: { ...error, requestId: '' } };
    };
    for (const answer of answers) {
      expect(shape(answer)).toEqual(shape(answers[0] ?? answer));
      expect(answer.status).toBe(404);
    }

    // A member keeps the closed discussion, and gets the hidden one as nobody else does.
    const kept = RoomAccessSchema.parse(
      (await ask(testApp.request.get(`/v1/rooms/${closed}`, { auth }))).json,
    );
    expect(kept).toMatchObject({
      access: 'member',
      room: { subject: { standing: 'ended' }, send: { can: false, reason: 'archived' } },
    });
    expect((await ask(testApp.request.get(`/v1/rooms/${other}`, { auth }))).status).toBe(404);
    expect((await leave(auth, other, 1)).status).toBe(200);
    const rows = await db()
      .select()
      .from(roomMembers)
      .where(and(eq(roomMembers.userId, user.id), eq(roomMembers.status, 'active')));
    expect(rows).toHaveLength(1);
  });

  it('of a joined person leads to the one that stands, calmly also when the page is retired', async () => {
    const { auth } = await memberOf(testApp);
    const [older, person] = [await candidateIn(testApp), await candidateIn(testApp)];
    const frozen = doorOf(await join(auth, 'person', older.id)).roomId ?? '';
    await join((await memberOf(testApp)).auth, 'person', person.id);
    await db().update(people).set({ mergedInto: person.id }).where(eq(people.id, older.id));
    await insertPersonMerge(db(), { fromPersonId: older.id, toPersonId: person.id, kind: 'merge' });

    const path = `/v1/rooms/${frozen}`;
    expect((await ask(testApp.request.get(path, { auth }))).json).toMatchObject({
      access: 'member',
      room: { movedTo: { id: person.id }, send: { can: false, reason: 'moved' } },
    });
    expect((await ask(testApp.request.get(path))).json).toMatchObject({
      access: 'none',
      subject: { id: person.id },
    });

    // The join is taken back, and the older page is retired with it.
    await db()
      .update(people)
      .set({ mergedInto: null, retiredAt: testApp.deps.clock.now() })
      .where(eq(people.id, older.id));
    await insertPersonMerge(db(), { fromPersonId: person.id, toPersonId: older.id, kind: 'split' });
    expect((await ask(testApp.request.get(path, { auth }))).json).toMatchObject({
      access: 'member',
      room: { movedTo: null, send: { can: false, reason: 'archived', until: null } },
    });
    expect(doorOf(await read(auth, 'person', older.id))).toMatchObject({
      state: 'joined',
      roomId: frozen,
    });
  });

  it('of a person taken down is gone for its members too', async () => {
    const { auth } = await memberOf(testApp);
    const person = await candidateIn(testApp);
    const roomId = doorOf(await join(auth, 'person', person.id)).roomId ?? '';
    await insertSuppression(db(), {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: '*',
    });
    expect((await ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth }))).status).toBe(404);
    expect((await read(auth, 'person', person.id)).status).toBe(404);
    expect((await leave(auth, roomId, 1)).status).toBe(200);
  });
});
