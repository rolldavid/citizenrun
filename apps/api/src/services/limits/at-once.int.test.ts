import {
  conversations,
  follows,
  helpOffers,
  reports,
  roomInvitations,
  roomMembers,
  roomMessages,
  rooms,
  users,
} from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertFollow,
  insertHelpOffer,
  insertOffice,
  insertPerson,
  insertRoom,
  insertRoomMessageRow,
  insertUser,
  makeReport,
} from '@citizenrun/db/testing';
import {
  DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT,
  DISCUSS_JOINS_PER_DAY,
  FIRST_CONTACTS_PER_DAY,
  GROUPS_PER_DAY,
  LIMITS,
  newId,
} from '@citizenrun/shared';
import type { ApiError } from '@citizenrun/shared';
import { count, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { makeGroup } from '../rooms/groups.ts';
import { tryGroup } from '../rooms/testing/groups.ts';
import { ask, discussionOf, errorOf, personOf, trySend, turn } from '../rooms/testing/world.ts';
import type { Answer, Person } from '../rooms/testing/world.ts';

// The daily limits of the chats, with the requests of one person sent at the same moment.

let testApp: TestApp;
let fresh: Person;

const db = () => testApp.deps.db;
const MINUTE_MS = 60_000;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  fresh = await personOf(testApp, { ageMs: MINUTE_MS });
});

const several = <T>(many: number, make: (index: number) => Promise<T>): Promise<T[]> =>
  Promise.all(Array.from({ length: many }, (_, index) => make(index)));

/** How many went through; every other one says that the day is used up. */
function through(answers: readonly Answer[]): number {
  const refused = answers.filter(({ status }) => status >= 300);
  for (const answer of refused) {
    expect(errorOf(answer)).toEqual([429, 'daily_limit_reached']);
  }
  return answers.length - refused.length;
}

const start = (from: Person, to: Person): Promise<Answer> =>
  ask(
    testApp.request.post('/v1/conversations', {
      auth: from.auth,
      body: { userId: to.id, message: { id: newId(), body: 'Hello' } },
    }),
  );
const join = (who: Person, officeId: string): Promise<Answer> =>
  ask(testApp.request.post(`/v1/discussions/office/${officeId}/join`, { auth: who.auth }));

describe('requests sent at once', () => {
  it('make no more groups than a day has', async () => {
    // Made at once, so that the connections are there for what follows.
    const [other = fresh] = await several(8, () => personOf(testApp));
    // Past the line of the person in one server, as two servers would.
    const now = testApp.deps.clock.now();
    const actor = { userId: fresh.id, createdAt: new Date(now.getTime() - MINUTE_MS) };
    const outcomes = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        makeGroup(testApp.deps, {
          actor,
          body: { createKey: newId(), name: 'Fixture group', inviteeIds: [other.id] },
          now,
        }),
      ),
    );
    const refused = outcomes.flatMap((one) => (one.status === 'rejected' ? [one.reason] : []));
    expect(refused.map((reason) => (reason as ApiError).code)).toEqual(
      refused.map(() => 'daily_limit_reached'),
    );
    expect(outcomes.length - refused.length).toBe(GROUPS_PER_DAY.newAccount);
    expect(await db().select().from(rooms)).toHaveLength(GROUPS_PER_DAY.newAccount);
    // A group is never left without the invitations it was made with.
    expect(await db().select().from(roomInvitations)).toHaveLength(GROUPS_PER_DAY.newAccount);
  });

  it('make one group for one key', async () => {
    const other = await personOf(testApp);
    const createKey = newId();
    const answers = await several(4, () => tryGroup(testApp, fresh, [other], { createKey }));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 200, 201]);
    expect(await db().select().from(roomInvitations)).toHaveLength(1);
  });

  it('reach no more new people than a day has, by a message, a group or an invitation', async () => {
    const people = await several(10, () => personOf(testApp));
    const [groupA, groupB] = [
      await insertRoom(db(), { kind: 'group', members: [fresh.id] }),
      await insertRoom(db(), { kind: 'group', members: [fresh.id] }),
    ];
    const answers = await several(10, (index) => {
      const person = people[index] ?? fresh;
      const group = [groupA, groupB][index % 4];
      return group === undefined
        ? start(fresh, person)
        : ask(
            testApp.request.post(`/v1/rooms/${group.id}/invitations`, {
              auth: fresh.auth,
              body: { inviteeIds: [person.id] },
            }),
          );
    });
    expect(through(answers)).toBe(FIRST_CONTACTS_PER_DAY.newAccount);
    const [talks, asked] = [
      await db().select().from(conversations),
      await db().select().from(roomInvitations),
    ];
    expect(talks.length + asked.length).toBe(FIRST_CONTACTS_PER_DAY.newAccount);
  });

  it('join no more discussions than a day has, and a repeat is no second one', async () => {
    for (let n = 1; n < DISCUSS_JOINS_PER_DAY.newAccount; n += 1) {
      const room = await insertRoom(db());
      await db().insert(roomMembers).values({
        roomId: room.id,
        userId: fresh.id,
        role: 'member',
        entry: 'discuss',
        joinedAt: testApp.deps.clock.now(),
      });
    }
    const offices = await several(4, () => insertOffice(db()));
    const answers = await several(4, (index) => join(fresh, offices[index]?.id ?? ''));
    expect(through(answers)).toBe(1);
    const [mine] = await db()
      .select({ n: count() })
      .from(roomMembers)
      .where(eq(roomMembers.userId, fresh.id));
    expect(mine?.n).toBe(DISCUSS_JOINS_PER_DAY.newAccount);

    // The last one of the day, pressed twice.
    const other = await personOf(testApp, { ageMs: MINUTE_MS });
    for (let n = 1; n < DISCUSS_JOINS_PER_DAY.newAccount; n += 1) {
      const room = await insertRoom(db());
      await db().insert(roomMembers).values({
        roomId: room.id,
        userId: other.id,
        role: 'member',
        entry: 'discuss',
        joinedAt: testApp.deps.clock.now(),
      });
    }
    const office = await insertOffice(db());
    expect(through(await several(3, () => join(other, office.id)))).toBe(3);
  });

  it('follow no more offices than a day has', async () => {
    for (let n = 1; n < LIMITS.followsPerDay.newAccount; n += 1) {
      await insertFollow(db(), {
        followerId: fresh.id,
        targetType: 'office',
        targetId: newId(),
        createdAt: testApp.deps.clock.now(),
      });
    }
    const offices = await several(4, () => insertOffice(db()));
    const answers = await several(4, (index) =>
      ask(
        testApp.request.post(`/v1/offices/${offices[index]?.id ?? ''}/follow`, {
          auth: fresh.auth,
        }),
      ),
    );
    expect(through(answers)).toBe(1);
    const mine = await db().select().from(follows).where(eq(follows.followerId, fresh.id));
    expect(mine).toHaveLength(LIMITS.followsPerDay.newAccount);
  });

  it('report no more than a day has, a person, a discussion or a message', async () => {
    const now = testApp.deps.clock.now();
    await db()
      .insert(reports)
      .values(
        Array.from({ length: LIMITS.reportsPerDay - 1 }, () =>
          makeReport({ reporterId: fresh.id, targetId: newId(), createdAt: now }),
        ),
      );
    const other = await personOf(testApp);
    const room = await insertRoom(db(), { members: [fresh.id, other.id] });
    const message = await insertRoomMessageRow(db(), { roomId: room.id, senderId: other.id });
    const offices = await several(2, () => insertOffice(db()));
    const people = await several(3, () => personOf(testApp));
    const report = (path: string, body: Record<string, unknown>) =>
      ask(testApp.request.post(path, { auth: fresh.auth, body: { reason: 'spam', ...body } }));
    const answers = await Promise.all([
      ...people.map(({ id }) => report('/v1/reports', { targetType: 'user', targetId: id })),
      ...offices.map(({ id }) => report(`/v1/discussions/office/${id}/report`, {})),
      report('/v1/reports', { targetType: 'room_message', targetId: message.id }),
    ]);
    expect(through(answers)).toBe(1);
    const mine = await db().select().from(reports).where(eq(reports.reporterId, fresh.id));
    expect(mine).toHaveLength(LIMITS.reportsPerDay);
  });

  it('offer help to no more candidates than a day has, and to one of them once', async () => {
    const offerTo = (candidate: Person) =>
      ask(testApp.request.post(`/v1/users/${candidate.id}/help`, { auth: fresh.auth }));
    const candidates = await several(4, async () => {
      const candidate = await personOf(testApp);
      await db().update(users).set({ dmPolicy: 'everyone' }).where(eq(users.id, candidate.id));
      const office = await insertOffice(db());
      const election = await insertElection(db(), { officeId: office.id });
      const person = await insertPerson(db(), { claimedBy: candidate.id });
      await insertCandidacy(db(), { personId: person.id, electionId: election.id });
      return candidate;
    });
    for (let n = 1; n < LIMITS.helpOffersPerDay; n += 1) {
      await insertHelpOffer(db(), {
        userId: fresh.id,
        candidateUserId: (await insertUser(db())).id,
        createdAt: testApp.deps.clock.now(),
      });
    }
    const answers = await Promise.all(candidates.map(offerTo));
    expect(through(answers)).toBe(1);
    const mine = () => db().select().from(helpOffers).where(eq(helpOffers.userId, fresh.id));
    expect(await mine()).toHaveLength(LIMITS.helpOffersPerDay);

    // The last one of the day, pressed three times.
    const chosen = candidates.find((_, index) => answers[index]?.status === 200) ?? fresh;
    await db().delete(helpOffers).where(eq(helpOffers.candidateUserId, chosen.id));
    expect(through(await several(3, () => offerTo(chosen)))).toBe(3);
    expect(await mine()).toHaveLength(LIMITS.helpOffersPerDay);
  });

  it('send no more words of a new account than a day has, in two discussions', async () => {
    const [one, two] = [await discussionOf(testApp, [fresh]), await discussionOf(testApp, [fresh])];
    for (let n = 1; n < DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT; n += 1) {
      await insertRoomMessageRow(db(), {
        roomId: one.roomId,
        senderId: fresh.id,
        createdAt: testApp.deps.clock.now(),
      });
    }
    const answers = await several(4, (index) =>
      trySend(testApp, fresh, [one, two][index % 2]?.roomId ?? '', { body: 'Hello' }),
    );
    expect(through(answers)).toBe(1);
    const mine = await db().select().from(roomMessages).where(eq(roomMessages.senderId, fresh.id));
    expect(mine).toHaveLength(DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT);
  });
});
