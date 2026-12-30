import {
  issues,
  people,
  roomJoinIntents,
  roomMembers,
  roomSeats,
  rooms,
  sweepJoinIntents,
} from '@citizenrun/db';
import {
  insertClaim,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import {
  DISCUSSION_MEMBER_LIMIT,
  DiscussionDoorSchema,
  MeSchema,
  OfficeFollowStateSchema,
} from '@citizenrun/shared';
import type { DiscussionDoor } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  errorOf,
  pageOf,
  pass,
  personOf,
  say,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// Who is in a chat follows from what they asked for themselves, whatever else happens to the account, the
// page or its follow.

const HOUR_MS = 3_600_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
});

const db = () => testApp.deps.db;

async function office(): Promise<string> {
  const jurisdiction = await insertJurisdiction(db(), { name: 'Fixture Town' });
  return (await insertOffice(db(), { jurisdictionId: jurisdiction.id })).id;
}

const door = ({ auth }: Person, kind: string, id: string): Promise<Answer> =>
  ask(testApp.request.get(`/v1/discussions/${kind}/${id}`, { auth }));
const discuss = ({ auth }: Person, kind: string, id: string): Promise<Answer> =>
  ask(testApp.request.post(`/v1/discussions/${kind}/${id}/join`, { auth }));
const follow = ({ auth }: Person, id: string): Promise<Answer> =>
  ask(testApp.request.post(`/v1/offices/${id}/follow`, { auth }));
const unfollow = ({ auth }: Person, id: string): Promise<Answer> =>
  ask(testApp.request.delete(`/v1/offices/${id}/follow`, { auth }));
const access = ({ auth }: Person, roomId: string): Promise<Answer> =>
  ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth }));

function doorOf(answer: Answer): DiscussionDoor {
  expect(answer.status).toBe(200);
  return DiscussionDoorSchema.parse(answer.json);
}

async function joined(person: Person, kind: string, id: string): Promise<string> {
  const { state, roomId } = doorOf(await discuss(person, kind, id));
  expect(state).toBe('joined');
  return roomId ?? '';
}

const chatOf = (answer: Answer) => OfficeFollowStateSchema.parse(answer.json).chat;

/** Everything stored about who is in which room. */
async function memberships(): Promise<unknown> {
  return {
    rooms: await db().select().from(rooms).orderBy(rooms.id),
    seats: await db().select().from(roomSeats).orderBy(roomSeats.roomId),
    members: await db().select().from(roomMembers).orderBy(roomMembers.roomId, roomMembers.userId),
    waiting: await db().select().from(roomJoinIntents),
  };
}

const NOBODY = { rooms: [], seats: [], members: [], waiting: [] };

describe('a setup that is broken off', () => {
  it('after Discuss was pressed joins nobody, then or later, until the person presses again', async () => {
    const seat = await office();
    const person = await personOf(testApp, {
      overrides: { handle: null, onboardingStep: 'handle', onboardedAt: null },
    });
    const refused = [403, 'onboarding_incomplete'];
    expect(errorOf(await discuss(person, 'office', seat))).toEqual(refused);
    expect(errorOf(await follow(person, seat))).toEqual(refused);

    // One more step, the press again, and then nothing for days.
    const sent = { auth: person.auth, body: { handle: 'fixture_setup' } };
    expect((await testApp.request.put('/v1/me/handle', sent)).status).toBe(200);
    expect(errorOf(await discuss(person, 'office', seat))).toEqual(refused);
    pass(testApp, 72 * HOUR_MS);
    await sweepJoinIntents(db(), testApp.deps.clock.now());
    expect(await memberships()).toEqual(NOBODY);

    // The end of the setup brings nobody in either.
    const { auth } = person;
    const some = await db().select({ issueId: issues.id }).from(issues).limit(3);
    const picks = { issues: some.map(({ issueId }) => ({ issueId, starred: false })) };
    expect((await testApp.request.put('/v1/me/issues', { auth, body: picks })).status).toBe(200);
    const last = { auth, body: { step: 'location' } };
    const done = await ask(testApp.request.post('/v1/me/onboarding/skip', last));
    expect(MeSchema.parse(done.json).onboardingStep).toBe('done');
    await sweepJoinIntents(db(), testApp.deps.clock.now());
    expect(await memberships()).toEqual(NOBODY);
    expect(doorOf(await door(person, 'office', seat)).state).toBe('none');
    await joined(person, 'office', seat);
  });
});

describe('an approved claim', () => {
  it('changes nothing of who is in a chat, and nothing of what anybody may do there', async () => {
    const page = (await insertPerson(db())).id;
    const seat = await office();
    await insertOfficeholder(db(), { personId: page, officeId: seat, since: '2021-01-04' });
    const [claimant, member] = [await personOf(testApp), await personOf(testApp)];
    const ownRoom = await joined(member, 'person', page);
    const seatRoom = await joined(claimant, 'office', seat);
    await joined(member, 'office', seat);
    const word = await say(testApp, member, seatRoom, 'Fixture word');

    const seen = async () => ({
      stored: await memberships(),
      ownDoor: (await door(claimant, 'person', page)).json,
      ownRoom: (await access(claimant, ownRoom)).json,
      seatRoom: (await access(claimant, seatRoom)).json,
      membersRoom: (await access(member, ownRoom)).json,
      words: await pageOf(testApp, claimant, seatRoom),
      // A claim gives no power over what others write.
      removal: errorOf(
        await ask(testApp.request.delete(`/v1/room-messages/${word.id}`, { auth: claimant.auth })),
      ),
    });
    const before = await seen();
    expect(before.removal[0]).toBe(404);

    const claim = { userId: claimant.id, personId: page };
    await insertClaim(db(), { ...claim, status: 'approved', decidedAt: testApp.deps.clock.now() });
    await db().update(people).set({ claimedBy: claimant.id }).where(eq(people.id, page));
    pass(testApp, HOUR_MS);
    await sweepJoinIntents(db(), testApp.deps.clock.now());
    expect(await seen()).toEqual(before);

    // The way in is the same as for everybody: the person's own Discuss.
    expect(await joined(claimant, 'person', page)).toBe(ownRoom);
    await say(testApp, member, ownRoom, 'Fixture word');
  });
});

describe('a new holder of a seat', () => {
  it('leaves the room of the seat to its members, and each person keeps a room of their own', async () => {
    const seat = await office();
    const [old, next] = [(await insertPerson(db())).id, (await insertPerson(db())).id];
    const term = await insertOfficeholder(db(), {
      personId: old,
      officeId: seat,
      since: '2021-01-04',
    });
    const member = await personOf(testApp);
    const [seatRoom, oldRoom, nextRoom] = [
      await joined(member, 'office', seat),
      await joined(member, 'person', old),
      await joined(member, 'person', next),
    ];
    expect(new Set([seatRoom, oldRoom, nextRoom]).size).toBe(3);
    const word = await say(testApp, member, seatRoom, 'Fixture word');
    const before = await memberships();

    await db().execute(sql`delete from officeholders where id = ${term.id}::uuid`);
    await insertOfficeholder(db(), { personId: next, officeId: seat, since: '2027-01-04' });

    expect(await memberships()).toEqual(before);
    const doors = [
      ['office', seat, seatRoom],
      ['person', old, oldRoom],
      ['person', next, nextRoom],
    ] as const;
    const newcomer = await personOf(testApp);
    for (const [kind, id, roomId] of doors) {
      expect(doorOf(await door(member, kind, id))).toMatchObject({ state: 'joined', roomId });
      expect(await joined(newcomer, kind, id)).toBe(roomId);
    }
    const { messages } = await pageOf(testApp, newcomer, seatRoom);
    expect(messages.map(({ id }) => id)).toEqual([word.id]);
    await say(testApp, member, seatRoom, 'Fixture word');
  });
});

describe('the follow of a page', () => {
  it('once ended in a full room keeps the seat and the count, and frees nothing for others', async () => {
    const seat = await office();
    const person = await personOf(testApp);
    const roomId = chatOf(await follow(person, seat))?.roomId ?? '';
    // All other seats are taken, as the count says.
    await db().update(roomSeats).set({ activeCount: DISCUSSION_MEMBER_LIMIT });
    const before = await memberships();

    expect(chatOf(await unfollow(person, seat))).toEqual({ state: 'joined', roomId });
    expect(await memberships()).toEqual(before);
    const [seats] = await db().select().from(roomSeats);
    expect(seats).toMatchObject({ activeCount: 100_000, memberLimit: 100_000 });
    await say(testApp, person, roomId, 'Fixture word');

    const other = await personOf(testApp);
    expect(chatOf(await follow(other, seat))).toEqual({ state: 'full', roomId: null });
    // Only leaving frees the seat.
    const left = { auth: person.auth, body: { epoch: 1 } };
    expect((await testApp.request.post(`/v1/rooms/${roomId}/leave`, left)).status).toBe(200);
    expect(chatOf(await follow(other, seat))).toEqual({ state: 'joined', roomId });
  });

  it('stays as it is after Leave, and neither it nor a new one brings the chat back', async () => {
    const seat = await office();
    const person = await personOf(testApp);
    const roomId = chatOf(await follow(person, seat))?.roomId ?? '';
    const left = { auth: person.auth, body: { epoch: 1 } };
    expect((await testApp.request.post(`/v1/rooms/${roomId}/leave`, left)).status).toBe(200);

    const state = await ask(testApp.request.get(`/v1/offices/${seat}`, { auth: person.auth }));
    expect(state.json).toMatchObject({ viewer: { following: true } });
    const out = await memberships();
    expect(chatOf(await follow(person, seat))).toEqual({ state: 'left', roomId });
    await unfollow(person, seat);
    expect(chatOf(await follow(person, seat))).toEqual({ state: 'left', roomId });
    pass(testApp, HOUR_MS);
    await sweepJoinIntents(db(), testApp.deps.clock.now());
    expect(await memberships()).toEqual(out);
  });
});
