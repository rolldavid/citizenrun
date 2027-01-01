import { DISCUSSION_MEMBER_LIMIT, DISCUSSIONS_PER_PERSON, idTime, newId } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Tx } from '../client.ts';
import {
  chatPeople,
  chatQueues,
  follows,
  people,
  roomJoinIntents,
  roomMembers,
  roomSanctions,
  roomSeats,
  rooms,
  users,
} from '../schema/index.ts';
import {
  captureOsEvents,
  getTestDb,
  insertChatQueue,
  insertOffice,
  insertPerson,
  insertPersonMerge,
  insertRoom,
  insertSuppression,
  insertUser,
} from '../testing/index.ts';
import { insertInvitation } from '../room-body.ts';
import { enterDiscussion } from './enter.ts';
import type { EnterInput, EnterResult } from './enter.ts';
import { expireJoinIntents, noteJoinIntent, sweepJoinIntents } from './intents.ts';
import {
  acceptInvitation,
  handOnOneGroup,
  leaveGroup,
  removeGroupMember,
  setGroupRole,
  transferGroup,
} from './groups.ts';
import { applySanction } from './sanctions.ts';
import { isInAnyRoom, leaveDiscussion, reconcileSeats, releaseMemberships } from './leave.ts';
import type { LeaveOutcome } from './leave.ts';
import type { DiscussionSubjectRef } from './subjects.ts';
import {
  readDiscussionCards,
  readMemberStanding,
  readRoomAtDoor,
  readViewerDiscussions,
} from './state.ts';
import type { ViewerDiscussion } from './state.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const db = () => getTestDb();
const later = (ms: number): Date => new Date(NOW.getTime() + ms);

async function user(): Promise<string> {
  return (await insertUser(db())).id;
}

async function officeSubject(): Promise<DiscussionSubjectRef> {
  return { kind: 'office', id: (await insertOffice(db())).id };
}

async function personSubject(
  overrides: Parameters<typeof insertPerson>[1] = {},
): Promise<DiscussionSubjectRef> {
  return { kind: 'person', id: (await insertPerson(db(), overrides)).id };
}

async function enter(
  subject: DiscussionSubjectRef,
  userId: string,
  input: Partial<EnterInput> = {},
): Promise<EnterResult> {
  const results = await db().transaction((tx) =>
    enterDiscussion(tx, {
      subject,
      userIds: [userId],
      source: 'discuss',
      joinsOpen: true,
      now: NOW,
      ...input,
    }),
  );
  const result = results?.get(userId);
  if (result === undefined) {
    throw new Error('The join gave no result.');
  }
  return result;
}

function leave(roomId: string | null, userId: string, epoch: number): Promise<LeaveOutcome> {
  if (roomId === null) {
    throw new Error('There is no room.');
  }
  return db().transaction((tx) => leaveDiscussion(tx, { roomId, userId, epoch, now: NOW }));
}

async function stateOf(
  subject: DiscussionSubjectRef,
  viewerId: string,
  joinsOpen = true,
): Promise<ViewerDiscussion | undefined> {
  const states = await readViewerDiscussions(db(), {
    viewerId,
    subjects: [subject],
    joinsOpen,
    now: NOW,
  });
  return states.get(`${subject.kind}:${subject.id}`);
}

async function seats(roomId: string | null): Promise<number> {
  const [row] = await db()
    .select()
    .from(roomSeats)
    .where(eq(roomSeats.roomId, roomId ?? ''));
  const [counted] = await db().execute<{ n: number }>(
    sql`select count(*)::int as n from room_members where room_id = ${roomId}::uuid and status = 'active'`,
    'objects',
  );
  expect(row?.activeCount).toBe(counted?.n);
  return row?.activeCount ?? -1;
}

async function member(roomId: string | null, userId: string) {
  const [row] = await db()
    .select()
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, roomId ?? ''), eq(roomMembers.userId, userId)));
  return row;
}

async function merge(from: string, to: string): Promise<void> {
  await db().update(people).set({ mergedInto: to }).where(eq(people.id, from));
  await insertPersonMerge(db(), { fromPersonId: from, toPersonId: to, kind: 'merge' });
}

// As a load takes a join back: the page points nowhere again, and the parting is a row the other way.
async function part(from: string, to: string): Promise<void> {
  await db().update(people).set({ mergedInto: null }).where(eq(people.id, from));
  await insertPersonMerge(db(), { fromPersonId: to, toPersonId: from, kind: 'split' });
}

async function ban(roomId: string | null, userId: string): Promise<string> {
  const id = newId();
  await db()
    .insert(roomSanctions)
    .values({ id, roomId: roomId ?? '', userId, kind: 'ban', reason: 'abuse' });
  await db()
    .update(roomMembers)
    .set({ status: 'removed', endedAt: NOW })
    .where(
      and(
        eq(roomMembers.roomId, roomId ?? ''),
        eq(roomMembers.userId, userId),
        eq(roomMembers.status, 'active'),
      ),
    );
  await reconcileSeats(db());
  return id;
}

async function intentsOf(userId: string) {
  return db().select().from(roomJoinIntents).where(eq(roomJoinIntents.userId, userId));
}

describe('entering a discussion', () => {
  it('makes one room for a record, and its id does not carry the time', async () => {
    const subject = await officeSubject();
    const first = await user();
    const second = await user();

    const a = await enter(subject, first);
    const b = await enter(subject, second);

    expect(a).toEqual({ state: 'joined', roomId: b.roomId, epoch: 1, entered: true });
    expect(b.state).toBe('joined');
    expect(a.roomId?.[14]).toBe('4');
    expect(Math.abs(idTime(a.roomId ?? '') - Date.now())).toBeGreaterThan(DAY_MS);
    expect(await seats(a.roomId)).toBe(2);
    const [seatRow] = await db()
      .select()
      .from(roomSeats)
      .where(eq(roomSeats.roomId, a.roomId ?? ''));
    expect(seatRow?.memberLimit).toBe(DISCUSSION_MEMBER_LIMIT);
  });

  it('two first joins at the same time meet in one room', async () => {
    const subject = await personSubject();
    const [first, second] = [await user(), await user()];
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let entered: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const input = { subject, source: 'discuss', joinsOpen: true, now: NOW } as const;
    const holding = db().transaction(async (tx) => {
      const result = await enterDiscussion(tx, { ...input, userIds: [first] });
      entered();
      await gate;
      return result;
    });
    await inside;
    const waiting = db().transaction((tx) => enterDiscussion(tx, { ...input, userIds: [second] }));
    open();
    const [a, b] = await Promise.all([holding, waiting]);

    expect(a?.get(first)?.state).toBe('joined');
    expect(b?.get(second)).toEqual({ ...a?.get(first), epoch: 1 });
    const made = await db().select().from(rooms).where(eq(rooms.subjectId, subject.id));
    expect(made).toHaveLength(1);
    expect(await seats(made[0]?.id ?? null)).toBe(2);
  });

  it('a hundred tries of one person make one membership, and reset nothing', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    await db()
      .update(roomMembers)
      .set({ muted: true, lastReadPosition: 7 })
      .where(eq(roomMembers.userId, viewer));

    for (let round = 0; round < 20; round += 1) {
      const answers = await Promise.all(
        Array.from({ length: 5 }, (_, n) =>
          enter(subject, viewer, { source: n % 2 === 0 ? 'discuss' : 'follow' }),
        ),
      );
      for (const answer of answers) {
        expect(answer).toEqual({ state: 'joined', roomId, epoch: 1, entered: false });
      }
    }

    expect(await member(roomId, viewer)).toMatchObject({
      muted: true,
      lastReadPosition: 7,
      epoch: 1,
    });
    expect(await seats(roomId)).toBe(1);
  });

  it('the last seat goes to one of two, and a member still comes in when it is full', async () => {
    const subject = await officeSubject();
    const old = await user();
    const { roomId } = await enter(subject, old);
    await db()
      .update(roomSeats)
      .set({ memberLimit: 2 })
      .where(eq(roomSeats.roomId, roomId ?? ''));
    const [first, second] = [await user(), await user()];

    const states = await Promise.all([enter(subject, first), enter(subject, second)]);

    expect(states.map(({ state }) => state).sort()).toEqual(['full', 'joined']);
    expect(await seats(roomId)).toBe(2);
    expect((await enter(subject, old)).state).toBe('joined');
    expect((await stateOf(subject, await user()))?.state).toBe('full');

    await leave(roomId, old, 1);
    const third = states[0].state === 'full' ? first : second;
    expect((await enter(subject, third)).state).toBe('joined');
    expect(await seats(roomId)).toBe(2);
  });

  it('gives the seats of a batch in the order asked for', async () => {
    const subject = await officeSubject();
    const { roomId } = await enter(subject, await user());
    await db()
      .update(roomSeats)
      .set({ memberLimit: 3 })
      .where(eq(roomSeats.roomId, roomId ?? ''));
    const batch = [await user(), await user(), await user(), await user()].reverse();

    const results = await db().transaction((tx) =>
      enterDiscussion(tx, {
        subject,
        userIds: batch,
        source: 'fill_in',
        joinsOpen: true,
        now: NOW,
      }),
    );

    expect(batch.map((id) => results?.get(id)?.state)).toEqual([
      'joined',
      'joined',
      'full',
      'full',
    ]);
    expect(await seats(roomId)).toBe(3);
  });

  it('a failure after the room was made leaves no room', async () => {
    const subject = await officeSubject();
    const viewer = await user();

    await expect(
      db().transaction(async (tx: Tx) => {
        await enterDiscussion(tx, {
          subject,
          userIds: [viewer],
          source: 'discuss',
          joinsOpen: true,
          now: NOW,
        });
        throw new Error('fixture failure');
      }),
    ).rejects.toThrow('fixture failure');

    expect(await db().select().from(rooms).where(eq(rooms.subjectId, subject.id))).toEqual([]);
  });

  it('refuses new people while joining is paused, and lets members be', async () => {
    const subject = await officeSubject();
    const old = await user();
    await enter(subject, old);

    expect((await enter(subject, await user(), { joinsOpen: false })).state).toBe('paused');
    expect((await enter(subject, old, { joinsOpen: false })).state).toBe('joined');
    expect((await stateOf(subject, await user(), false))?.state).toBe('paused');
  });

  it('a person in as many discussions as allowed gets no further one', async () => {
    const viewer = await user();
    await db().execute(
      sql`with made as (
            insert into rooms (id, kind, subject_kind, subject_id)
            select gen_random_uuid(), 'discussion', 'office', gen_random_uuid()
            from generate_series(1, ${DISCUSSIONS_PER_PERSON}) returning id)
          insert into room_members (room_id, user_id, entry) select id, ${viewer}::uuid, 'follow' from made`,
    );
    const subject = await officeSubject();

    expect((await enter(subject, viewer)).state).toBe('chat_limit');
    expect((await stateOf(subject, viewer))?.state).toBe('chat_limit');
    expect(await db().select().from(rooms).where(eq(rooms.subjectId, subject.id))).toEqual([]);
  });

  it.each([['suspended'], ['deleting']] as const)(
    'a %s account comes into no room',
    async (status) => {
      const viewer = await user();
      await db()
        .update(users)
        .set(
          status === 'suspended'
            ? { status, suspendedAt: NOW }
            : { status, deletionRequestedAt: NOW },
        )
        .where(eq(users.id, viewer));

      expect(await enter(await officeSubject(), viewer)).toEqual({
        state: 'inactive',
        roomId: null,
        epoch: null,
        entered: false,
      });
    },
  );

  it('offices of the same title in two places have two rooms', async () => {
    const viewer = await user();
    const one = await insertOffice(db(), { title: 'School Board' });
    const two = await insertOffice(db(), { title: 'School Board' });

    const a = await enter({ kind: 'office', id: one.id }, viewer);
    const b = await enter({ kind: 'office', id: two.id }, viewer);

    expect(a.roomId).not.toBe(b.roomId);
  });

  it('a subject that names nothing gives null', async () => {
    const viewer = await user();
    const none = await db().transaction((tx) =>
      enterDiscussion(tx, {
        subject: { kind: 'person', id: newId() },
        userIds: [viewer],
        source: 'discuss',
        joinsOpen: true,
        now: NOW,
      }),
    );
    expect(none).toBeNull();
  });
});

describe('leaving and coming back', () => {
  it('is not the way out of a group', async () => {
    const [roomId, ann] = [newId(), await user()];
    await db().insert(rooms).values({ id: roomId, kind: 'group', name: 'Fixture group' });
    await db().insert(roomSeats).values({ roomId, memberLimit: 10, activeCount: 1 });
    await db().insert(roomMembers).values({ roomId, userId: ann, role: 'owner', entry: 'created' });
    expect(await leave(roomId, ann, 1)).toEqual({ outcome: 'not_member' });
    expect(await seats(roomId)).toBe(1);
  });

  it('frees the seat once, however often it is asked', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    await enter(subject, await user());

    expect(await leave(roomId, viewer, 1)).toEqual({ outcome: 'left', epoch: 1 });
    expect(await leave(roomId, viewer, 1)).toEqual({ outcome: 'left', epoch: 1 });

    expect(await seats(roomId)).toBe(1);
    expect(await leave(roomId, await user(), 1)).toEqual({ outcome: 'not_member' });
  });

  it('tells the person’s own open apps, once, and nobody else', async () => {
    const subject = await officeSubject();
    const [viewer, other] = [await user(), await user()];
    const { roomId } = await enter(subject, viewer);
    await enter(subject, other);
    const live = await captureOsEvents(db());
    try {
      expect(await leave(roomId, viewer, 7)).toEqual({ outcome: 'changed' });
      await live.flush();
      expect(live.events).toEqual([]);
      for (let n = 0; n < 3; n += 1) {
        expect(await leave(roomId, viewer, 1)).toEqual({ outcome: 'left', epoch: 1 });
      }
      await live.flush();
      expect(live.events).toEqual([{ u: viewer, t: 'room_out', r: roomId }]);
    } finally {
      await live.stop();
    }
  });

  it('neither a follow, the fill-in nor a plain Discuss brings back who left', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    await leave(roomId, viewer, 1);

    for (const source of ['follow', 'fill_in', 'discuss'] as const) {
      expect(await enter(subject, viewer, { source })).toEqual({
        state: 'left',
        roomId,
        epoch: 1,
        entered: false,
      });
    }
    expect(await stateOf(subject, viewer)).toMatchObject({ state: 'left', roomId, epoch: 1 });
    expect(await seats(roomId)).toBe(0);
  });

  it('Rejoin takes the epoch it saw; an old Leave and an old Rejoin do nothing', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    await db().update(roomMembers).set({ muted: true }).where(eq(roomMembers.userId, viewer));
    await db()
      .update(rooms)
      .set({ headPosition: 9, revision: 12 })
      .where(eq(rooms.id, roomId ?? ''));
    await leave(roomId, viewer, 1);

    expect(await enter(subject, viewer, { rejoinEpoch: 1, now: later(DAY_MS) })).toEqual({
      state: 'joined',
      roomId,
      epoch: 2,
      entered: true,
    });
    expect(await member(roomId, viewer)).toMatchObject({
      status: 'active',
      epoch: 2,
      endedAt: null,
      muted: true,
      lastReadPosition: 9,
      historyFloor: 0,
      joinedAt: later(DAY_MS),
      roleSince: later(DAY_MS),
      role: 'member',
    });
    expect(await leave(roomId, viewer, 1)).toEqual({ outcome: 'changed' });
    expect(await seats(roomId)).toBe(1);

    await leave(roomId, viewer, 2);
    expect((await enter(subject, viewer, { rejoinEpoch: 1 })).state).toBe('left');
    expect(await seats(roomId)).toBe(0);
  });

  it('a join that waits for the seats finds the Leave that came before it', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    await db().delete(roomMembers).where(eq(roomMembers.userId, viewer));
    await reconcileSeats(db());

    // The person is not a member when the follow looks, comes and goes while it waits for the seats.
    const other = db().transaction(async (tx) => {
      await enterDiscussion(tx, {
        subject,
        userIds: [viewer],
        source: 'discuss',
        joinsOpen: true,
        now: NOW,
      });
      await leaveDiscussion(tx, { roomId: roomId ?? '', userId: viewer, epoch: 1, now: NOW });
      held();
      await gate;
    });
    await holding;
    const late = enter(subject, viewer, { source: 'follow' });
    setTimeout(open, 100);
    await other;

    expect((await late).state).toBe('left');
    expect(await seats(roomId)).toBe(0);
  });
});

describe('bans', () => {
  it('hold through every way in, and once lifted only Discuss leads back', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    const sanction = await ban(roomId, viewer);

    for (const source of ['follow', 'fill_in', 'discuss'] as const) {
      expect(await enter(subject, viewer, { source, rejoinEpoch: 1 })).toEqual({
        state: 'unavailable',
        roomId: null,
        epoch: null,
        entered: false,
      });
    }
    expect(await stateOf(subject, viewer)).toMatchObject({ state: 'unavailable', roomId: null });

    await db().update(roomSanctions).set({ liftedAt: NOW }).where(eq(roomSanctions.id, sanction));
    expect((await enter(subject, viewer, { source: 'follow' })).state).toBe('unavailable');
    expect(await enter(subject, viewer)).toEqual({
      state: 'joined',
      roomId,
      epoch: 2,
      entered: true,
    });
  });
});

describe('records that are joined and parted', () => {
  it('when both have a room, the older record’s one is frozen and nobody is moved', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const [fan, other] = [await user(), await user()];
    const roomX = (await enter(x, fan)).roomId;
    const roomP = (await enter(p, other)).roomId;

    await merge(x.id, p.id);

    const door = await readRoomAtDoor(db(), roomX ?? '', fan);
    const standing = door === null ? null : await readMemberStanding(db(), door, NOW);
    expect(standing).toMatchObject({ frozen: true, own: { id: p.id } });
    expect(await stateOf(x, fan)).toMatchObject({
      state: 'none',
      roomId: null,
      record: { id: p.id },
    });
    expect((await enter(x, fan)).roomId).toBe(roomP);
    expect(await seats(roomX)).toBe(1);
    expect(await seats(roomP)).toBe(2);

    await part(x.id, p.id);
    const again = await readRoomAtDoor(db(), roomX ?? '', fan);
    expect(again === null ? null : await readMemberStanding(db(), again, NOW)).toMatchObject({
      frozen: false,
      own: { id: x.id },
    });
  });

  it('when only the older one has a room it stands for both, until they are parted', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const [fan, newcomer] = [await user(), await user()];
    const roomX = (await enter(x, fan)).roomId;
    await merge(x.id, p.id);

    expect((await enter(p, newcomer)).roomId).toBe(roomX);
    expect((await member(roomX, newcomer))?.viaSubjectId).toBe(p.id);

    await part(x.id, p.id);
    const seen = async (userId: string) => {
      const door = await readRoomAtDoor(db(), roomX ?? '', userId);
      return door === null ? null : readMemberStanding(db(), door, NOW);
    };
    // Who came for the other person is shown the way to that one's own discussion.
    expect(await seen(newcomer)).toMatchObject({ frozen: true, own: { id: p.id } });
    expect(await seen(fan)).toMatchObject({ frozen: false, own: { id: x.id } });
    const own = await enter(p, newcomer);
    expect(own.state).toBe('joined');
    expect(own.roomId).not.toBe(roomX);

    // The same person asking for X means X from then on.
    expect((await enter(x, newcomer)).roomId).toBe(roomX);
    expect(await seen(newcomer)).toMatchObject({ frozen: false, own: { id: x.id } });
  });

  it('a page that is retired once parted keeps its members, and opens when it is listed again', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const [fan, newcomer] = [await user(), await user()];
    const roomX = (await enter(x, fan)).roomId;
    await merge(x.id, p.id);
    await enter(p, newcomer);
    await part(x.id, p.id);
    await db().update(people).set({ retiredAt: NOW }).where(eq(people.id, x.id));

    const seen = async (userId: string) => {
      const door = await readRoomAtDoor(db(), roomX ?? '', userId);
      return door === null ? null : readMemberStanding(db(), door, NOW);
    };
    expect(await stateOf(x, fan)).toMatchObject({ state: 'joined', roomId: roomX, epoch: 1 });
    expect(await seen(fan)).toMatchObject({
      frozen: false,
      record: { standing: 'ended' },
      own: { id: x.id, standing: 'ended' },
    });
    expect(await seen(newcomer)).toMatchObject({
      frozen: true,
      own: { id: p.id, standing: 'current' },
    });
    expect((await enter(x, await user())).state).toBe('closed');
    // The page that stands has not become a part of the parted one.
    expect((await enter(p, await user())).roomId).not.toBe(roomX);

    await db().update(people).set({ retiredAt: null }).where(eq(people.id, x.id));
    expect(await enter(x, await user())).toMatchObject({ state: 'joined', roomId: roomX });
  });

  it('a pair marked as different people never shares a room', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const roomX = (await enter(x, await user())).roomId;
    await insertPersonMerge(db(), { fromPersonId: x.id, toPersonId: p.id, kind: 'split' });
    expect((await enter(p, await user())).roomId).not.toBe(roomX);

    // Nor does a join of which only the row is left.
    const [y, q] = [await personSubject(), await personSubject()];
    const roomY = (await enter(y, await user())).roomId;
    await insertPersonMerge(db(), { fromPersonId: y.id, toPersonId: q.id, kind: 'merge' });
    expect((await enter(q, await user())).roomId).not.toBe(roomY);
  });

  it('a ban and an own exit hold for the joined record too', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const [banned, gone] = [await user(), await user()];
    const roomX = (await enter(x, banned)).roomId;
    await enter(x, gone);
    await enter(p, await user());
    await ban(roomX, banned);
    await leave(roomX, gone, 1);
    await merge(x.id, p.id);

    expect((await enter(p, banned)).state).toBe('unavailable');
    expect((await enter(p, gone, { source: 'follow' })).state).toBe('left');
    expect((await enter(p, gone)).state).toBe('joined');
  });

  it('once parted, an exit holds for the record the person came for', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const roomX = (await enter(x, await user())).roomId;
    await merge(x.id, p.id);
    const ann = await user();
    expect((await enter(p, ann, { source: 'follow' })).roomId).toBe(roomX);
    expect((await leave(roomX, ann, 1)).outcome).toBe('left');
    await part(x.id, p.id);
    for (const source of ['follow', 'fill_in'] as const) {
      expect((await enter(p, ann, { source })).state).toBe('left');
      expect((await enter(x, ann, { source })).state).toBe('left');
    }
    expect(await seats(roomX)).toBe(1);
    // Discuss is their own act, and leads to the record's own room.
    const own = await enter(p, ann);
    expect(own).toMatchObject({ state: 'joined', epoch: 1 });
    expect(own.roomId).not.toBe(roomX);
  });

  it('a batch with a parted member waits for the seats before it touches a member', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const roomX = (await enter(x, await user())).roomId;
    await merge(x.id, p.id);
    const [ann, ben] = [await user(), await user()];
    await enter(p, ann);
    await part(x.id, p.id);
    let batch: Promise<unknown> = Promise.resolve();
    // As a Leave does: the seats first, then the member.
    await db().transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from room_seats where room_id = ${roomX}::uuid for no key update`,
      );
      batch = db().transaction((other) =>
        enterDiscussion(other, {
          subject: x,
          userIds: [ann, ben],
          source: 'follow',
          joinsOpen: true,
          now: NOW,
        }),
      );
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      await tx.execute(
        sql`update room_members set status = 'left', ended_at = now()
            where room_id = ${roomX}::uuid and user_id = ${ann}::uuid`,
      );
      await tx.execute(
        sql`update room_seats set active_count = active_count - 1 where room_id = ${roomX}::uuid`,
      );
    });
    await batch;
    expect((await member(roomX, ann))?.status).toBe('left');
    expect((await member(roomX, ben))?.status).toBe('active');
    expect(await seats(roomX)).toBe(2);
  });

  it('the page of a parted record does not call a member theirs who came for the other one', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const roomX = (await enter(x, await user())).roomId;
    await merge(x.id, p.id);
    const ann = await user();
    await enter(p, ann);
    expect(await stateOf(x, ann)).toMatchObject({ state: 'joined', roomId: roomX });
    await part(x.id, p.id);
    expect(await stateOf(x, ann)).toMatchObject({ state: 'none', roomId: null, epoch: null });
    expect(await stateOf(p, ann)).toMatchObject({ state: 'none', roomId: null, epoch: null });
    // Discuss there makes it the record they came for, in the membership they have.
    expect(await enter(x, ann)).toMatchObject({ state: 'joined', roomId: roomX, epoch: 1 });
    expect(await stateOf(x, ann)).toMatchObject({ state: 'joined', roomId: roomX, epoch: 1 });
    expect(await seats(roomX)).toBe(2);
  });

  it('the closed page of a parted record keeps who came for the other one as they are', async () => {
    const [x, p] = [await personSubject(), await personSubject()];
    const roomX = (await enter(x, await user())).roomId;
    await merge(x.id, p.id);
    const ann = await user();
    await enter(p, ann);
    await part(x.id, p.id);
    const closed = { state: 'closed', roomId: null, epoch: null };
    const ways = [
      async () => db().update(people).set({ retiredAt: NOW }).where(eq(people.id, x.id)),
      async () => {
        await db().update(people).set({ retiredAt: null }).where(eq(people.id, x.id));
        await db()
          .update(rooms)
          .set({ state: 'archived' })
          .where(eq(rooms.id, roomX ?? ''));
      },
    ];
    for (const close of ways) {
      await close();
      expect(await stateOf(x, await user())).toMatchObject(closed);
      expect(await stateOf(x, ann)).toMatchObject(closed);
      expect(await enter(x, ann)).toEqual({ ...closed, entered: false });
      expect(await member(roomX, ann)).toMatchObject({ status: 'active', viaSubjectId: p.id });
    }
    expect(await seats(roomX)).toBe(2);
  });

  it('the room of a joined record that was taken down stands for nobody', async () => {
    const x = await personSubject({ sourceKey: 'fixture:x-gone' });
    const p = await personSubject({ sourceKey: 'fixture:p-stays' });
    const [ann, ben, cal] = [await user(), await user(), await user()];
    const roomX = (await enter(x, ben)).roomId;
    await enter(x, cal);
    await ban(roomX, cal);
    await leave(roomX, ben, 1);
    await merge(x.id, p.id);
    await insertSuppression(db(), {
      targetTable: 'people',
      targetKey: 'fixture:x-gone',
      field: '*',
    });
    expect(await stateOf(p, ann)).toMatchObject({ state: 'none', roomId: null });
    const came = await enter(p, ann);
    expect(came.state).toBe('joined');
    expect(came.roomId).not.toBe(roomX);
    const room = await readRoomAtDoor(db(), came.roomId ?? '', ann);
    expect(room).not.toBeNull();
    if (room !== null) {
      expect(await readMemberStanding(db(), room, NOW)).toMatchObject({
        record: { id: p.id, standing: 'current' },
        frozen: false,
      });
    }
    // What was decided in the room that is shut holds: an exit, and a ban.
    expect((await enter(p, ben, { source: 'follow' })).state).toBe('left');
    expect(await enter(p, cal)).toMatchObject({ state: 'unavailable', roomId: null });
    expect((await stateOf(p, cal))?.state).toBe('unavailable');
  });

  it('a person taken down hides every room, claimed or not, and that of who was joined to them', async () => {
    const [x, p] = [await personSubject(), await personSubject({ claimedBy: await user() })];
    const [fan, other] = [await user(), await user()];
    await enter(x, fan);
    await enter(p, other);
    await merge(x.id, p.id);
    const [row] = await db().select().from(people).where(eq(people.id, p.id));
    await insertSuppression(db(), {
      targetTable: 'people',
      targetKey: row?.sourceKey ?? '',
      field: '*',
    });

    for (const [subject, viewer] of [
      [x, fan],
      [p, other],
    ] as const) {
      expect(await stateOf(subject, viewer)).toMatchObject({
        state: 'unavailable',
        roomId: null,
        record: { standing: 'gone' },
      });
      expect((await enter(subject, await user())).state).toBe('unavailable');
    }
  });

  it('a retired office keeps its members and takes nobody new', async () => {
    const subject: DiscussionSubjectRef = {
      kind: 'office',
      id: (await insertOffice(db(), { retiredAt: NOW })).id,
    };
    expect((await enter(subject, await user())).state).toBe('closed');
    expect((await stateOf(subject, await user()))?.state).toBe('closed');
  });
});

describe('the numbers of a room', () => {
  it('a reset is no newer than the room, and a sent message has the revision it was sent at', async () => {
    const { roomId } = await enter(await officeSubject(), await user());
    const reset = (to: number) =>
      db().execute(sql`update rooms set reset_revision = ${to} where id = ${roomId}::uuid`);
    await expect(reset(1)).rejects.toMatchObject({
      cause: { constraint: 'rooms_reset_check' },
    });
    await expect(reset(-1)).rejects.toMatchObject({ cause: { constraint: 'rooms_reset_check' } });
    await db().execute(
      sql`update rooms set revision = revision + 1, reset_revision = revision + 1
          where id = ${roomId}::uuid`,
    );
    const send = (sent: number | null) =>
      db().execute(
        sql`insert into room_messages (id, room_id, position, revision, sent_revision, send_key,
                                       status, posted_at)
            values (${newId()}::uuid, ${roomId}::uuid, 1, 1, ${sent}, ${newId()}::uuid, 'sent', now())`,
      );
    await expect(send(null)).rejects.toMatchObject({
      cause: { constraint: 'room_messages_sent_check' },
    });
    await send(1);
  });
});

describe('waiting joins', () => {
  const note = (userId: string, subject: DiscussionSubjectRef, now = NOW): Promise<void> =>
    db().transaction((tx) => noteJoinIntent(tx, { userId, subject, source: 'follow', now }));

  async function sweepAll(now: Date) {
    const total = { joined: 0, settled: 0, waiting: 0 };
    for (;;) {
      const counts = await sweepJoinIntents(db(), now);
      if (counts === null) {
        return total;
      }
      total.joined += counts.joined;
      total.settled += counts.settled;
      total.waiting += counts.waiting;
    }
  }

  it('are joined by the sweep, also after an unfollow, and are noted once', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    await note(viewer, subject);
    await note(viewer, subject);
    expect((await stateOf(subject, viewer))?.state).toBe('pending');
    await db().delete(follows).where(eq(follows.followerId, viewer));

    expect(await sweepAll(NOW)).toEqual({ joined: 1, settled: 0, waiting: 0 });

    expect((await stateOf(subject, viewer))?.state).toBe('joined');
    expect(await intentsOf(viewer)).toEqual([]);
  });

  it('are not noted for who is or was in the room', async () => {
    const subject = await officeSubject();
    const [present, gone] = [await user(), await user()];
    const { roomId } = await enter(subject, present);
    await enter(subject, gone);
    await leave(roomId, gone, 1);

    await note(present, subject);
    await note(gone, subject);

    expect(await intentsOf(present)).toEqual([]);
    expect(await intentsOf(gone)).toEqual([]);
  });

  it('end without a chat for a person who left, a full room and a record that is over', async () => {
    const [left, full, over] = [
      await officeSubject(),
      await officeSubject(),
      await officeSubject(),
    ];
    const [a, b, c] = [await user(), await user(), await user()];
    await note(a, left);
    await note(b, full);
    await note(c, over);
    const { roomId } = await enter(left, a);
    await note(a, left);
    await leave(roomId, a, 1);
    const other = await enter(full, await user());
    await db()
      .update(roomSeats)
      .set({ memberLimit: 1 })
      .where(eq(roomSeats.roomId, other.roomId ?? ''));
    await db().execute(sql`update offices set retired_at = now() where id = ${over.id}::uuid`);

    expect(await sweepAll(NOW)).toEqual({ joined: 0, settled: 2, waiting: 0 });

    expect((await stateOf(left, a))?.state).toBe('left');
    expect((await stateOf(full, b))?.state).toBe('full');
    expect(await intentsOf(b)).toEqual([]);
    expect(await intentsOf(c)).toEqual([]);
  });

  it('of a suspended account come round again, later each time, and end after a week', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    await note(viewer, subject);
    await db()
      .update(users)
      .set({ status: 'suspended', suspendedAt: NOW })
      .where(eq(users.id, viewer));

    expect(await sweepAll(NOW)).toEqual({ joined: 0, settled: 0, waiting: 1 });
    expect((await intentsOf(viewer))[0]?.nextAt).toEqual(later(MINUTE_MS));
    expect(await sweepAll(later(MINUTE_MS))).toEqual({ joined: 0, settled: 0, waiting: 1 });
    expect((await intentsOf(viewer))[0]?.nextAt).toEqual(later(3 * MINUTE_MS));

    expect(await expireJoinIntents(db(), later(7 * DAY_MS))).toBe(0);
    expect(await expireJoinIntents(db(), later(7 * DAY_MS + 1))).toBe(1);
  });
});

describe('the end of an account and the count', () => {
  it('frees every seat in batches and leaves other people alone', async () => {
    const viewer = await user();
    const other = await user();
    const subjects = [await officeSubject(), await officeSubject(), await officeSubject()];
    const ids: (string | null)[] = [];
    for (const subject of subjects) {
      ids.push((await enter(subject, viewer)).roomId);
      await enter(subject, other);
    }
    await leave(ids[0] ?? null, viewer, 1);

    const counts: number[] = [];
    for (let gone = -1; gone !== 0;) {
      gone = await db().transaction((tx) => releaseMemberships(tx, viewer, 2));
      counts.push(gone);
    }

    expect(counts).toEqual([2, 1, 0]);
    for (const id of ids) {
      expect(await seats(id)).toBe(1);
    }
  });

  it('keeps the owner of a group in it until it is handed on', async () => {
    const [going, member] = [await user(), await user()];
    const group = await insertRoom(db(), { kind: 'group', members: [going, member] });
    const other = await insertRoom(db(), { kind: 'group', members: [member, going] });

    // As if the group had been handed to them after they last looked for one of theirs.
    const release = () => db().transaction((tx) => releaseMemberships(tx, going, 10));
    expect(await release()).toBe(1);
    expect(await seats(other.id)).toBe(1);
    expect(await seats(group.id)).toBe(2);
    expect(await isInAnyRoom(db(), going)).toBe(true);
    expect(await release()).toBe(0);

    await db().transaction((tx) => handOnOneGroup(tx, going, NOW));
    expect(await release()).toBe(1);
    expect(await isInAnyRoom(db(), going)).toBe(false);
    expect(await seats(group.id)).toBe(1);
    const [owner] = await db()
      .select({ userId: roomMembers.userId })
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, group.id), eq(roomMembers.role, 'owner')));
    expect(owner).toEqual({ userId: member });
  });

  it('is set right again from the rows', async () => {
    const subject = await officeSubject();
    const viewer = await user();
    const { roomId } = await enter(subject, viewer);
    await enter(subject, await user());
    await db().delete(users).where(eq(users.id, viewer));

    expect(await reconcileSeats(db())).toBe(1);
    expect(await reconcileSeats(db())).toBe(0);
    expect(await seats(roomId)).toBe(1);
  });
});

describe('what others learn', () => {
  it('a stranger’s state is the same with a silent member and without', async () => {
    const [quiet, empty] = [await officeSubject(), await officeSubject()];
    await enter(quiet, await user(), { source: 'follow' });
    const stranger = await user();
    const [a, b] = [await stateOf(quiet, stranger), await stateOf(empty, stranger)];
    expect(a).toEqual({ ...b, record: { ...b?.record, id: quiet.id } });
  });

  it('a card has the name, the page name and the place of an office and a person', async () => {
    const office = await insertOffice(db(), { title: 'Fixture Seat' });
    const person = await insertPerson(db(), { name: 'Fixture Person' });
    const cards = await readDiscussionCards(db(), [
      { kind: 'office', id: office.id },
      { kind: 'person', id: person.id },
    ]);
    expect(cards.get(`office:${office.id}`)).toMatchObject({
      slug: office.slug,
      name: 'Fixture Seat',
    });
    expect(typeof cards.get(`office:${office.id}`)?.place).toBe('string');
    expect(cards.get(`person:${person.id}`)).toEqual({
      slug: person.slug,
      name: 'Fixture Person',
      place: null,
      officeTypeId: null,
    });
  });
});

describe('the private chat of a group', () => {
  type Group = { id: string; people: Record<'owner' | 'admin' | 'member' | 'guest', string> };
  async function group(): Promise<Group> {
    const people = {
      ...{ owner: await user(), admin: await user(), member: await user(), guest: await user() },
    };
    const { id } = await insertRoom(db(), {
      kind: 'group',
      members: [people.owner, people.admin, people.member],
    });
    await db()
      .update(roomMembers)
      .set({ role: 'admin' })
      .where(and(eq(roomMembers.roomId, id), eq(roomMembers.userId, people.admin)));
    await insertChatQueue(db(), { of: { roomId: id }, devices: [], texts: 0, now: NOW });
    return { id, people };
  }
  const listsOf = async (roomId: string): Promise<number | undefined> =>
    (await db().select().from(chatQueues).where(eq(chatQueues.roomId, roomId)))[0]?.lists;
  const refOf = async (roomId: string, userId: string): Promise<string> => {
    const [row] = await db()
      .select()
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)));
    return row?.ref ?? '';
  };

  const ways: [string, (tx: Tx, of: Group) => Promise<unknown>][] = [
    [
      'accepts',
      async (tx, { id, people }) => {
        const invitationId = newId();
        await insertInvitation(tx, {
          ...{ id: invitationId, roomId: id, inviterId: people.owner, inviteeId: people.guest },
          ...{ status: 'pending', silent: false, now: NOW, expiresAt: later(DAY_MS) },
        });
        return acceptInvitation(tx, {
          ...{ invitationId, userId: people.guest, joinsOpen: true, now: NOW },
        });
      },
    ],
    [
      'leaves',
      (tx, { id, people }) =>
        leaveGroup(tx, { roomId: id, userId: people.member, epoch: 1, now: NOW }),
    ],
    [
      'is taken out',
      async (tx, { id, people }) =>
        removeGroupMember(tx, {
          ...{ roomId: id, actorId: people.admin, ref: await refOf(id, people.member), now: NOW },
        }),
    ],
    [
      'becomes an admin',
      async (tx, { id, people }) =>
        setGroupRole(tx, {
          ...{ roomId: id, actorId: people.owner, ref: await refOf(id, people.member) },
          ...{ role: 'admin', now: NOW },
        }),
    ],
    [
      'gets the group',
      async (tx, { id, people }) =>
        transferGroup(tx, {
          ...{ roomId: id, actorId: people.owner, toRef: await refOf(id, people.admin), now: NOW },
        }),
    ],
    ['closes the account that owns it', (tx, { people }) => handOnOneGroup(tx, people.owner, NOW)],
    ['closes the account', (tx, { people }) => releaseMemberships(tx, people.member, 10)],
    [
      'is banned',
      (tx, { id, people }) =>
        applySanction(tx, {
          ...{ roomId: id, userId: people.member, sanction: { kind: 'ban' }, reason: 'spam' },
          ...{ adminId: null, now: NOW },
        }),
    ],
  ];
  it.each(ways)('hears of it when somebody %s, and only when that is stored', async (_way, act) => {
    const of = await group();
    const other = await group();
    await expect(
      db().transaction(async (tx) => {
        await act(tx, of);
        throw new Error('fixture failure');
      }),
    ).rejects.toThrow('fixture failure');
    expect(await listsOf(of.id)).toBe(1);
    await db().transaction((tx) => act(tx, of));
    expect(await listsOf(of.id)).toBe(2);
    expect(await listsOf(other.id)).toBe(1);
  });

  it('hears nothing of a role that stays as it is', async () => {
    const { id, people } = await group();
    const ref = await refOf(id, people.admin);
    await db().transaction((tx) =>
      setGroupRole(tx, { roomId: id, actorId: people.owner, ref, role: 'admin', now: NOW }),
    );
    expect(await listsOf(id)).toBe(1);
  });

  it('goes on under whoever has been an admin longest, also while suspended, else a member', async () => {
    const { id, people } = await group();
    const since = (userId: string, role: 'admin' | 'member', minutes: number) =>
      db()
        .update(roomMembers)
        .set({ role, roleSince: later(minutes * MINUTE_MS), joinedAt: later(-minutes * MINUTE_MS) })
        .where(and(eq(roomMembers.roomId, id), eq(roomMembers.userId, userId)));
    await since(people.admin, 'admin', 1);
    await since(people.member, 'admin', 2);
    await db()
      .update(users)
      .set({ status: 'suspended', suspendedAt: NOW })
      .where(eq(users.id, people.admin));
    const ownerAfter = async (ownerId: string): Promise<string | undefined> => {
      await db().transaction((tx) => handOnOneGroup(tx, ownerId, NOW));
      const [owner] = await db()
        .select()
        .from(roomMembers)
        .where(and(eq(roomMembers.roomId, id), eq(roomMembers.role, 'owner')));
      return owner?.userId;
    };
    expect(await ownerAfter(people.owner)).toBe(people.admin);
    // Of two members the one whose role is older, whoever came first.
    await insertGroupMember(id, people.guest);
    await since(people.member, 'member', 5);
    await since(people.guest, 'member', 4);
    expect(await ownerAfter(people.admin)).toBe(people.guest);
  });

  it('goes to whom the keys name, whatever the times of the room say', async () => {
    const { id, people } = await group();
    const [queue] = await db().select().from(chatQueues).where(eq(chatQueues.roomId, id));
    // The room made an admin of one of them, and no change of the keys says so yet.
    await db()
      .insert(chatPeople)
      .values(
        (
          [
            ['owner', 'owner', 1],
            ['admin', 'member', 3],
            ['member', 'member', 2],
          ] as const
        ).map(([who, role, since]) => ({
          ...{ queueId: queue?.id ?? '', accountId: people[who], role, since },
        })),
      );
    await db().transaction((tx) => handOnOneGroup(tx, people.owner, NOW));
    const [owner] = await db()
      .select()
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, id), eq(roomMembers.role, 'owner')));
    expect(owner?.userId).toBe(people.member);
  });

  const insertGroupMember = (roomId: string, userId: string) =>
    db().transaction(async (tx) => {
      await tx.insert(roomMembers).values({ roomId, userId, entry: 'invite' });
      await tx
        .update(roomSeats)
        .set({ activeCount: sql`${roomSeats.activeCount} + 1` })
        .where(eq(roomSeats.roomId, roomId));
    });
});
