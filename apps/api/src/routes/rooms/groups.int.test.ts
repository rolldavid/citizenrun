import {
  conversations,
  roomInvitations,
  roomMembers,
  roomMessages,
  roomSeats,
  rooms,
  users,
} from '@citizenrun/db';
import { insertBlock, insertConversation, insertFollow, insertUser } from '@citizenrun/db/testing';
import {
  FIRST_CONTACTS_PER_DAY,
  GROUPS_PER_DAY,
  GroupMembersPageSchema,
  InvitationsPageSchema,
  RoomViewSchema,
  SentInvitationsPageSchema,
  SentInvitationsSchema,
  newId,
} from '@citizenrun/shared';
import type { GroupMember } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import {
  accept,
  groupOf,
  groupWith,
  invitationOf,
  tryGroup,
} from '../../services/rooms/testing/groups.ts';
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
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

const DAY_MS = 24 * 60 * 60_000;

let testApp: TestApp;
let crew: Person[] = [];

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  crew = [];
  for (let n = 0; n < 4; n += 1) {
    crew.push(await personOf(testApp));
  }
});

function people(): [Person, Person, Person, Person] {
  const [a, b, c, d] = crew;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new Error('The people of the test are missing.');
  }
  return [a, b, c, d];
}

const invite = async (by: Person, roomId: string, invited: readonly Person[]): Promise<Answer> =>
  ask(
    testApp.request.post(`/v1/rooms/${roomId}/invitations`, {
      auth: by.auth,
      body: { inviteeIds: invited.map((person) => person.id) },
    }),
  );
const sentOf = (answer: Answer) => {
  expect(answer.status).toBe(200);
  return SentInvitationsSchema.parse(answer.json).invitations;
};
const listed = async (by: Person, roomId: string) =>
  sentOf(await ask(testApp.request.get(`/v1/rooms/${roomId}/invitations`, { auth: by.auth })));
const inbox = async (person: Person) => {
  const answer = await ask(testApp.request.get('/v1/invitations', { auth: person.auth }));
  return InvitationsPageSchema.parse(answer.json).invitations;
};
const decline = async (person: Person, id: string) =>
  ask(testApp.request.post(`/v1/invitations/${id}/decline`, { auth: person.auth }));
const members = async (person: Person, roomId: string): Promise<GroupMember[]> => {
  const answer = await ask(
    testApp.request.get(`/v1/rooms/${roomId}/members`, { auth: person.auth }),
  );
  expect(answer.status).toBe(200);
  return GroupMembersPageSchema.parse(answer.json).members;
};
const refOf = async (by: Person, roomId: string, person: Person): Promise<string> =>
  (await members(by, roomId)).find((member) => member.user?.id === person.id)?.ref ?? newId();
const roleTo = async (by: Person, roomId: string, person: Person, role: string) =>
  ask(
    testApp.request.put(`/v1/rooms/${roomId}/members/${await refOf(by, roomId, person)}/role`, {
      auth: by.auth,
      body: { role },
    }),
  );
const takeOut = async (by: Person, roomId: string, ref: string) =>
  ask(testApp.request.delete(`/v1/rooms/${roomId}/members/${ref}`, { auth: by.auth }));
const leave = async (person: Person, roomId: string, epoch = 1) =>
  ask(testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth: person.auth, body: { epoch } }));
const seatsMatch = async (roomId: string, count: number) => {
  const [seats] = await db().select().from(roomSeats).where(eq(roomSeats.roomId, roomId));
  const active = await db()
    .select()
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.status, 'active')));
  expect([seats?.activeCount, active.length]).toEqual([count, count]);
};
const policy = async (person: Person, dmPolicy: 'everyone' | 'following' | 'none') =>
  db().update(users).set({ dmPolicy }).where(eq(users.id, person.id));

describe('making a group', () => {
  it('has its owner in it and nobody else until they say yes', async () => {
    const [a, b] = people();
    const made = groupOf(await tryGroup(testApp, a, [b], { name: '  Block   captains ' }));
    expect(made.room).toMatchObject({
      kind: 'group',
      title: 'Block captains',
      role: 'owner',
      epoch: 1,
      memberCount: 1,
      subject: null,
      audience: 'invited_members',
      send: { can: true },
    });
    expect(made.invitations.map((sent) => sent.invitee?.id)).toEqual([b.id]);
    await seatsMatch(made.room.id, 1);
    // An invited person knows the name and who asks; the room is not there for them.
    const [invitation] = await inbox(b);
    // Only of a private group does it say more.
    expect(invitation).toMatchObject({ roomId: null, people: null, isFull: null });
    expect(invitation).toMatchObject({ groupName: 'Block captains', inviter: { id: a.id } });
    expect(Object.keys(invitation ?? {}).sort()).toEqual(
      [
        ...['createdAt', 'expiresAt', 'groupName', 'id', 'inviter'],
        ...['isFull', 'people', 'roomId'],
      ].sort(),
    );
    const room = await ask(testApp.request.get(`/v1/rooms/${made.room.id}`, { auth: b.auth }));
    expect(errorOf(room)).toEqual([404, 'not_found']);
  });

  it('is made once for one key', async () => {
    const [a, b, c] = people();
    const createKey = newId();
    const made = groupOf(await tryGroup(testApp, a, [b], { createKey }));
    const again = groupOf(await tryGroup(testApp, a, [b], { createKey }), 200);
    expect(again.room.id).toBe(made.room.id);
    expect(again.invitations).toEqual(made.invitations);
    // The same key of somebody else is another group.
    expect(groupOf(await tryGroup(testApp, c, [b], { createKey })).room.id).not.toBe(made.room.id);
    expect(await db().select().from(rooms)).toHaveLength(2);
  });

  it('waits while joining is closed, and so does coming into one', async () => {
    const [a, b, c] = people();
    const createKey = newId();
    const made = groupOf(await tryGroup(testApp, a, [b, c], { createKey }));
    const [first, second] = [await invitationOf(testApp, b), await invitationOf(testApp, c)];
    expect((await accept(testApp, b, first)).status).toBe(200);
    await turn(testApp, 'room_joins_open', false);
    expect(errorOf(await tryGroup(testApp, a, [b]))).toEqual([503, 'room_paused']);
    expect(await db().select().from(rooms)).toHaveLength(1);
    expect(errorOf(await accept(testApp, c, second))).toEqual([503, 'room_paused']);
    await seatsMatch(made.room.id, 2);
    // What was done before is answered as before, and the invitation is still there.
    expect(groupOf(await tryGroup(testApp, a, [b, c], { createKey }), 200).room.id).toBe(
      made.room.id,
    );
    expect((await accept(testApp, b, first)).status).toBe(200);
    expect(await inbox(c)).toHaveLength(1);
    await turn(testApp, 'room_joins_open', true);
    expect((await accept(testApp, c, second)).status).toBe(200);
  });

  it('refuses a bad name and somebody who takes no messages, and makes nothing', async () => {
    const [a, b, c] = people();
    for (const name of ['', '   ', 'x'.repeat(81), 'join example.org now', 'a\u202Eb']) {
      expect(errorOf(await tryGroup(testApp, a, [b], { name }))).toEqual([400, 'invalid_request']);
    }
    await policy(b, 'none');
    expect(errorOf(await tryGroup(testApp, a, [c, b]))).toEqual([422, 'invite_not_allowed']);
    await policy(b, 'everyone');
    await block(testApp, b, a);
    for (const refused of [b, a]) {
      expect(errorOf(await tryGroup(testApp, a, [refused]))).toEqual([422, 'invite_not_allowed']);
    }
    expect(await db().select().from(rooms)).toEqual([]);
    expect(await db().select().from(roomInvitations)).toEqual([]);
  });

  it('is limited for each day, with the invitations and new conversations as one number', async () => {
    const [, b] = people();
    const fresh = await personOf(testApp, { ageMs: 60_000 });
    for (let n = 0; n < GROUPS_PER_DAY.newAccount; n += 1) {
      groupOf(await tryGroup(testApp, fresh, [b]));
    }
    expect(errorOf(await tryGroup(testApp, fresh, [b]))).toEqual([429, 'daily_limit_reached']);

    const other = await personOf(testApp, { ageMs: 60_000 });
    const { room } = groupOf(await tryGroup(testApp, other, people().slice(0, 3)));
    const more = [people()[3], await personOf(testApp), await personOf(testApp)];
    expect(FIRST_CONTACTS_PER_DAY.newAccount).toBe(5);
    const refused = await invite(other, room.id, more);
    expect(errorOf(refused)).toEqual([429, 'daily_limit_reached']);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(80_000);
    sentOf(await invite(other, room.id, more.slice(0, 2)));
    const start = await ask(
      testApp.request.post('/v1/conversations', {
        auth: other.auth,
        body: { userId: more[2]?.id, message: { id: newId(), body: 'Hello' } },
      }),
    );
    expect(start.status).toBe(429);
    expect(await db().select().from(conversations)).toEqual([]);
    pass(testApp, DAY_MS + 1);
    sentOf(await invite(other, room.id, more.slice(2)));
  });
});

describe('the people a day has for somebody who invites', () => {
  const several = async (count: number, to: (person: Person) => Promise<unknown>) => {
    const all: Person[] = [];
    for (let n = 0; n < count; n += 1) {
      const person = await personOf(testApp);
      await to(person);
      all.push(person);
    }
    return all;
  };
  const ways: [string, (inviter: Person, person: Person) => Promise<unknown>][] = [
    [
      'follow them',
      (inviter, { id }) =>
        insertFollow(db(), { followerId: id, targetType: 'user', targetId: inviter.id }),
    ],
    [
      'have an accepted chat with them',
      (inviter, { id }) =>
        insertConversation(db(), {
          ...{ users: [inviter.id, id], status: 'active', requestedBy: id },
        }),
    ],
  ];

  it.each(ways)('are not used up by those who %s', async (_way, know) => {
    const fresh = await personOf(testApp, { ageMs: 60_000 });
    const known = await several(FIRST_CONTACTS_PER_DAY.newAccount + 2, (one) => know(fresh, one));
    const strangers = await several(FIRST_CONTACTS_PER_DAY.newAccount + 1, () => Promise.resolve());
    const { room } = groupOf(await tryGroup(testApp, fresh, known));
    // They count neither in the request that asks them nor in what the day has had before the next one.
    sentOf(await invite(fresh, room.id, strangers.slice(1)));
    expect(errorOf(await invite(fresh, room.id, strangers.slice(0, 1)))).toEqual([
      429,
      'daily_limit_reached',
    ]);
    const late = await several(1, (one) => know(fresh, one));
    sentOf(await invite(fresh, room.id, late));
  });

  it('are used up by those the inviter follows, and by a request nobody accepted', async () => {
    const fresh = await personOf(testApp, { ageMs: 60_000 });
    const strangers = await several(FIRST_CONTACTS_PER_DAY.newAccount + 1, async ({ id }) => {
      await insertFollow(db(), { followerId: fresh.id, targetType: 'user', targetId: id });
      await insertConversation(db(), {
        ...{ users: [fresh.id, id], status: 'request', requestedBy: id },
      });
    });
    expect(errorOf(await tryGroup(testApp, fresh, strangers))).toEqual([
      429,
      'daily_limit_reached',
    ]);
    groupOf(await tryGroup(testApp, fresh, strangers.slice(1)));
  });
});

describe('invitations', () => {
  it('lets a person in from now on, and nobody sees what was said before', async () => {
    const [a, b] = people();
    const { room } = groupOf(await tryGroup(testApp, a, [b]));
    await say(testApp, a, room.id, 'Before');
    const id = await invitationOf(testApp, b);
    const joined = await accept(testApp, b, id);
    expect(joined.status).toBe(200);
    expect((await accept(testApp, b, id)).json).toEqual(joined.json);
    const after = await say(testApp, a, room.id, 'After');
    const seen = await pageOf(testApp, b, room.id);
    expect(seen.messages.map((message) => message.id)).toEqual([after.id]);
    expect(seen.hasBefore).toBe(false);
    expect(await inbox(b)).toEqual([]);
    expect(await listed(a, room.id)).toEqual([]);
    await seatsMatch(room.id, 2);

    // Out and in again: a new membership, and nothing of the time between.
    await leave(b, room.id);
    await say(testApp, a, room.id, 'Meanwhile');
    sentOf(await invite(a, room.id, [b]));
    await accept(testApp, b, await invitationOf(testApp, b));
    expect((await pageOf(testApp, b, room.id)).messages).toEqual([]);
    const [row] = await db().select().from(roomMembers).where(eq(roomMembers.userId, b.id));
    expect(row).toMatchObject({ epoch: 2, role: 'member', status: 'active' });
  });

  it('is one while it is open, and its decline is not told', async () => {
    const [a, b] = people();
    const { room, invitations } = groupOf(await tryGroup(testApp, a, [b]));
    expect(sentOf(await invite(a, room.id, [b]))).toEqual(invitations);
    const id = await invitationOf(testApp, b);
    expect((await decline(b, id)).status).toBe(204);
    expect((await decline(b, id)).status).toBe(204);
    expect(await inbox(b)).toEqual([]);
    // As before for those who run the group: also when they ask again.
    expect(await listed(a, room.id)).toEqual(invitations);
    expect(sentOf(await invite(a, room.id, [b]))).toEqual(invitations);
    expect(await db().select().from(roomInvitations)).toHaveLength(1);
    expect(errorOf(await accept(testApp, b, id))).toEqual([409, 'invitation_closed']);
  });

  it('after a decline does not reach the person for a month, and looks the same', async () => {
    const [a, b, c] = people();
    const { room, invitations } = groupOf(await tryGroup(testApp, a, [b]));
    await decline(b, await invitationOf(testApp, b));
    pass(testApp, 15 * DAY_MS);
    expect(sentOf(await invite(a, room.id, [b]))).toEqual(invitations);
    expect(await inbox(b)).toEqual([]);
    // Somebody else's group does.
    groupOf(await tryGroup(testApp, c, [b]));
    expect(await inbox(b)).toHaveLength(1);
    pass(testApp, 16 * DAY_MS);
    sentOf(await invite(a, room.id, [b]));
    expect((await inbox(b)).map((invitation) => invitation.inviter.id)).toContain(a.id);
  });

  it('of one who was declined twice reaches the person with no group for a month', async () => {
    const [a, b] = people();
    for (let n = 0; n < 2; n += 1) {
      groupOf(await tryGroup(testApp, a, [b]));
      await decline(b, await invitationOf(testApp, b));
      pass(testApp, 1);
    }
    const [third] = groupOf(await tryGroup(testApp, a, [b])).invitations;
    expect(third?.invitee?.id).toBe(b.id);
    expect(await inbox(b)).toEqual([]);
    // One that never reached them is unknown to them.
    expect(errorOf(await accept(testApp, b, third?.id ?? ''))).toEqual([404, 'not_found']);
    expect(errorOf(await decline(b, third?.id ?? ''))).toEqual([404, 'not_found']);
  });

  it('with a bad word in the name reaches only who takes messages from the person', async () => {
    const [a, b, c] = people();
    await followPerson(testApp, b, a);
    const made = groupOf(await tryGroup(testApp, a, [b, c], { name: `The ${FIXTURE_SLUR} group` }));
    expect(made.invitations).toHaveLength(2);
    expect(await inbox(b)).toHaveLength(1);
    expect(await inbox(c)).toEqual([]);
  });

  it('ends without a word when one blocks the other', async () => {
    const [a, b] = people();
    const { room, invitations } = groupOf(await tryGroup(testApp, a, [b]));
    const id = await invitationOf(testApp, b);
    await block(testApp, b, a);
    expect(await inbox(b)).toEqual([]);
    expect(errorOf(await accept(testApp, b, id))).toEqual([409, 'invitation_closed']);
    expect((await listed(a, room.id)).map((sent) => sent.id)).toEqual(
      invitations.map((sent) => sent.id),
    );
  });

  it('lets nobody in who is blocked at that moment, also while it still waits', async () => {
    const [a, b, c] = people();
    groupOf(await tryGroup(testApp, a, [b, c]));
    const ids = [await invitationOf(testApp, b), await invitationOf(testApp, c)];
    // The blocks alone, as they are found when they come between the two looks.
    await insertBlock(db(), { blockerId: a.id, blockedId: b.id });
    await insertBlock(db(), { blockerId: c.id, blockedId: a.id });
    for (const [index, person] of [b, c].entries()) {
      expect(errorOf(await accept(testApp, person, ids[index] ?? ''))).toEqual([
        409,
        'invitation_closed',
      ]);
    }
    expect((await db().select().from(roomMembers)).map(({ userId }) => userId)).toEqual([a.id]);
  });

  it.each([
    ['was made a member again', (a: Person, id: string, b: Person) => roleTo(a, id, b, 'member')],
    [
      'was taken out',
      async (a: Person, id: string, b: Person) => takeOut(a, id, await refOf(a, id, b)),
    ],
    ['has left', (_: Person, id: string, b: Person) => leave(b, id)],
  ])('ends with the rights of an admin who %s', async (_, lose) => {
    const [a, b, c, d] = people();
    const roomId = await groupWith(testApp, a, [b]);
    expect((await roleTo(a, roomId, b, 'admin')).status).toBeLessThan(300);
    sentOf(await invite(b, roomId, [c, d]));
    const [open, declined] = [await invitationOf(testApp, c), await invitationOf(testApp, d)];
    await decline(d, declined);
    expect((await lose(a, roomId, b)).status).toBeLessThan(300);

    expect(errorOf(await accept(testApp, c, open))).toEqual([409, 'invitation_closed']);
    expect(await inbox(c)).toEqual([]);
    // Both are gone from the list, so it does not tell who had declined.
    expect(await listed(a, roomId)).toEqual([]);
    await seatsMatch(roomId, (await members(a, roomId)).length);
    // Whoever runs the group now may ask again.
    sentOf(await invite(a, roomId, [c]));
    expect((await accept(testApp, c, await invitationOf(testApp, c))).status).toBe(200);
  });

  it('of an earlier admin lets nobody in, also when it was left open', async () => {
    const [a, b, c] = people();
    const roomId = await groupWith(testApp, a, [b]);
    await roleTo(a, roomId, b, 'admin');
    sentOf(await invite(b, roomId, [c]));
    const id = await invitationOf(testApp, c);
    await db().update(roomMembers).set({ role: 'member' }).where(eq(roomMembers.userId, b.id));
    expect(errorOf(await accept(testApp, c, id))).toEqual([409, 'invitation_closed']);
    await seatsMatch(roomId, 2);
  });

  it('can be taken back by who runs the group, and by nobody else', async () => {
    const [a, b, c] = people();
    const { room } = groupOf(await tryGroup(testApp, a, [b]));
    const id = await invitationOf(testApp, b);
    const back = async (by: Person) =>
      ask(testApp.request.delete(`/v1/invitations/${id}`, { auth: by.auth }));
    expect(errorOf(await back(c))).toEqual([404, 'not_found']);
    expect(errorOf(await back(b))).toEqual([404, 'not_found']);
    expect((await back(a)).status).toBe(204);
    expect(await listed(a, room.id)).toEqual([]);
    expect(await inbox(b)).toEqual([]);
    expect(errorOf(await accept(testApp, b, id))).toEqual([409, 'invitation_closed']);
  });

  it('runs out after its time', async () => {
    const [a, b] = people();
    const { room } = groupOf(await tryGroup(testApp, a, [b]));
    const id = await invitationOf(testApp, b);
    pass(testApp, 31 * DAY_MS);
    expect(await inbox(b)).toEqual([]);
    expect(await listed(a, room.id)).toEqual([]);
    expect(errorOf(await accept(testApp, b, id))).toEqual([409, 'invitation_closed']);
    sentOf(await invite(a, room.id, [b]));
    expect(await inbox(b)).toHaveLength(1);
  });

  it('counts together with the members, and a declined one until it runs out', async () => {
    const [a, b, c, d] = people();
    const { room } = groupOf(await tryGroup(testApp, a, [b, c]));
    await db().update(roomSeats).set({ memberLimit: 3 });
    const full = [409, 'group_full'];
    expect(errorOf(await invite(a, room.id, [d]))).toEqual(full);
    // Asked once more they take no other place.
    sentOf(await invite(a, room.id, [b, c]));
    // Neither a yes nor a no changes it: the free places tell nobody who declined.
    expect((await accept(testApp, b, await invitationOf(testApp, b))).status).toBe(200);
    expect(errorOf(await invite(a, room.id, [d]))).toEqual(full);
    expect((await decline(c, await invitationOf(testApp, c))).status).toBe(204);
    expect(errorOf(await invite(a, room.id, [d]))).toEqual(full);
    const [open] = await listed(a, room.id);
    const path = `/v1/invitations/${open?.id ?? ''}`;
    expect((await ask(testApp.request.delete(path, { auth: a.auth }))).status).toBe(204);
    sentOf(await invite(a, room.id, [d]));
    expect((await accept(testApp, d, await invitationOf(testApp, d))).status).toBe(200);
    await seatsMatch(room.id, 3);
  });

  it('gives the last place to one of two who invite at once', async () => {
    const [a, b, c, d] = people();
    const roomId = await groupWith(testApp, a, [b]);
    await roleTo(a, roomId, b, 'admin');
    await db().update(roomSeats).set({ memberLimit: 3 });
    const answers = await Promise.all([invite(a, roomId, [c]), invite(b, roomId, [d])]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await listed(a, roomId)).toHaveLength(1);
  });

  it('for the last place lets one of two in', async () => {
    const [a, b, c] = people();
    const { room } = groupOf(await tryGroup(testApp, a, [b, c]));
    await db().update(roomSeats).set({ memberLimit: 2 });
    const ids = [await invitationOf(testApp, b), await invitationOf(testApp, c)];
    const answers = await Promise.all([
      accept(testApp, b, ids[0] ?? ''),
      accept(testApp, c, ids[1] ?? ''),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    const refused = answers.find((answer) => answer.status === 409);
    expect(refused === undefined ? null : errorOf(refused)).toEqual([409, 'group_full']);
    await seatsMatch(room.id, 2);
  });
});

/** Fills a group: so many more members, and as many invitations that are open. */
async function fillGroup(roomId: string, by: Person, count: number): Promise<void> {
  const some = async () => {
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) {
      ids.push((await insertUser(db())).id);
    }
    return sql`unnest(${sql.param(ids)}::uuid[]) as one (id)`;
  };
  await db().execute(
    sql`insert into room_members (room_id, user_id, entry) select ${roomId}::uuid, id, 'invite' from ${await some()}`,
  );
  await db().execute(
    sql`update room_seats set active_count = active_count + ${count} where room_id = ${roomId}::uuid`,
  );
  // All of one time, as those of one request are.
  await db().execute(
    sql`insert into room_invitations (id, room_id, group_name, inviter_id, invitee_id, status, silent, created_at, expires_at)
        select gen_random_uuid(), ${roomId}::uuid, 'Fixture', ${by.id}::uuid, id, 'pending', false, now(),
               now() + interval '30 days' from ${await some()}`,
  );
}

describe('running a group', () => {
  it('gives its members and its invitations by pages, each once', async () => {
    const [a, b] = people();
    const roomId = await groupWith(testApp, a, [b]);
    await fillGroup(roomId, a, 60);
    const read = async (path: string) => {
      const refs: string[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const query: string = cursor === null ? '' : `?cursor=${cursor}`;
        const { status, json } = await ask(
          testApp.request.get(`/v1/rooms/${roomId}/${path}${query}`, { auth: a.auth }),
        );
        expect(status).toBe(200);
        const page =
          path === 'members'
            ? GroupMembersPageSchema.parse(json)
            : SentInvitationsPageSchema.parse(json);
        const found =
          'members' in page
            ? page.members.map(({ ref }) => ref)
            : page.invitations.map(({ id }) => id);
        sizes.push(found.length);
        refs.push(...found);
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(new Set(refs).size).toBe(refs.length);
      return sizes;
    };
    expect(await read('members')).toEqual([50, 12]);
    expect(await read('invitations')).toEqual([50, 10]);
    for (const path of ['members', 'invitations']) {
      const bad = await ask(
        testApp.request.get(`/v1/rooms/${roomId}/${path}?cursor=e30`, { auth: a.auth }),
      );
      expect(errorOf(bad)).toEqual([400, 'invalid_cursor']);
    }
  });

  it('names nobody hidden in a cursor', async () => {
    const [a, b] = people();
    const roomId = await groupWith(testApp, a, [b]);
    await fillGroup(roomId, a, 60);
    const all = await db().select().from(roomMembers).where(eq(roomMembers.roomId, roomId));
    const answer = await ask(testApp.request.get(`/v1/rooms/${roomId}/members`, { auth: a.auth }));
    const { nextCursor } = GroupMembersPageSchema.parse(answer.json);
    const said = Buffer.from(nextCursor ?? '', 'base64url').toString();
    expect(all.filter(({ ref }) => said.includes(ref))).toHaveLength(1);
    expect(all.filter(({ userId }) => said.includes(userId))).toEqual([]);
  });

  it('shows its members to its members only', async () => {
    const [a, b, c] = people();
    const roomId = await groupWith(testApp, a, [b]);
    const seen = await members(b, roomId);
    expect(seen.map((member) => [member.user?.id, member.role])).toEqual([
      [a.id, 'owner'],
      [b.id, 'member'],
    ]);
    const refused = await ask(testApp.request.get(`/v1/rooms/${roomId}/members`, { auth: c.auth }));
    expect(errorOf(refused)).toEqual([404, 'not_found']);
    // A discussion has no list, for nobody.
    const discussion = await discussionOf(testApp, [a]);
    const none = await ask(
      testApp.request.get(`/v1/rooms/${discussion.roomId}/members`, { auth: a.auth }),
    );
    expect(errorOf(none)).toEqual([404, 'not_found']);
  });

  it('keeps somebody blocked out of a member’s list and count, not out of the owner’s', async () => {
    const [a, b, c] = people();
    const roomId = await groupWith(testApp, a, [b, c]);
    await block(testApp, b, c);
    expect((await members(b, roomId)).map((member) => member.user?.id)).toEqual([a.id, b.id]);
    const view = await ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth: b.auth }));
    expect(view.json).toMatchObject({ room: { memberCount: 2 } });

    await block(testApp, a, c);
    const all = await members(a, roomId);
    expect(all).toHaveLength(3);
    const hidden = all.find((member) => member.user === null);
    expect((await takeOut(a, roomId, hidden?.ref ?? '')).status).toBe(204);
    await seatsMatch(roomId, 2);
  });

  it('is named by who runs it', async () => {
    const [a, b] = people();
    const roomId = await groupWith(testApp, a, [b]);
    const name = async (by: Person, to: string) =>
      ask(testApp.request.patch(`/v1/rooms/${roomId}`, { auth: by.auth, body: { name: to } }));
    expect(errorOf(await name(b, 'Mine now'))).toEqual([404, 'not_found']);
    expect(RoomViewSchema.parse((await name(a, 'New name')).json).title).toBe('New name');
    expect((await roleTo(a, roomId, b, 'admin')).status).toBe(204);
    expect((await name(b, 'Ours')).status).toBe(200);
  });

  it('knows who may take whom out, and a person who is out is out at once', async () => {
    const [a, b, c, d] = people();
    const roomId = await groupWith(testApp, a, [b, c, d]);
    await roleTo(a, roomId, b, 'admin');
    await roleTo(a, roomId, c, 'admin');
    const refs = new Map(
      (await members(a, roomId)).map((member) => [member.user?.id, member.ref] as const),
    );
    const ref = (person: Person): string => refs.get(person.id) ?? '';

    expect(errorOf(await takeOut(d, roomId, ref(b)))).toEqual([404, 'not_found']);
    expect(errorOf(await takeOut(b, roomId, ref(c)))).toEqual([404, 'not_found']);
    expect(errorOf(await takeOut(b, roomId, ref(a)))).toEqual([404, 'not_found']);
    expect(errorOf(await roleTo(b, roomId, d, 'admin'))).toEqual([404, 'not_found']);
    expect((await takeOut(b, roomId, ref(d))).status).toBe(204);
    expect((await takeOut(b, roomId, ref(d))).status).toBe(204);
    await seatsMatch(roomId, 3);
    const out = await ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth: d.auth }));
    expect(errorOf(out)).toEqual([404, 'not_found']);
    // Asked again within the month it does not reach them.
    sentOf(await invite(a, roomId, [d]));
    expect(await inbox(d)).toEqual([]);
    expect((await takeOut(a, roomId, ref(c))).status).toBe(204);
  });

  it('changes hands, and its owner leaves only after that', async () => {
    const [a, b] = people();
    const roomId = await groupWith(testApp, a, [b]);
    expect(errorOf(await leave(a, roomId))).toEqual([409, 'owner_must_transfer']);
    const toRef = await refOf(a, roomId, b);
    const give = async (by: Person) =>
      ask(testApp.request.post(`/v1/rooms/${roomId}/transfer`, { auth: by.auth, body: { toRef } }));
    expect(errorOf(await give(b))).toEqual([404, 'not_found']);
    expect((await give(a)).status).toBe(204);
    expect((await give(a)).status).toBe(204);
    expect((await members(a, roomId)).map((member) => member.role).sort()).toEqual([
      'admin',
      'owner',
    ]);
    expect((await leave(a, roomId)).status).toBe(200);
    // The last one closes it.
    expect((await leave(b, roomId)).status).toBe(200);
    const [room] = await db().select().from(rooms).where(eq(rooms.id, roomId));
    expect(room?.state).toBe('archived');
    await seatsMatch(roomId, 0);
  });

  it('two owners never come of a transfer and a removal at one time', async () => {
    const [a, b] = people();
    const roomId = await groupWith(testApp, a, [b]);
    const ref = await refOf(a, roomId, b);
    await Promise.all([
      ask(
        testApp.request.post(`/v1/rooms/${roomId}/transfer`, {
          auth: a.auth,
          body: { toRef: ref },
        }),
      ),
      takeOut(a, roomId, ref),
    ]);
    const [owners] = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from room_members
          where room_id = ${roomId}::uuid and status = 'active' and role = 'owner'`,
      'objects',
    );
    expect(owners?.n).toBe(1);
  });
});

/** What the notifications were told of one kind, oldest first. */
async function told(event: string): Promise<unknown[]> {
  const jobs = await queuedJobs(db(), 'notify.event');
  return jobs.map((job) => job.data).filter((data) => (data as { event: string }).event === event);
}

describe('writing in a group', () => {
  it('has neither the limits of a new account nor the word lists of a public place', async () => {
    const [a, b] = people();
    const fresh = await personOf(testApp, { ageMs: 60_000 });
    const groupId = await groupWith(testApp, a, [fresh, b]);
    await say(testApp, fresh, groupId, 'See https://example.org/a');
    expect(await say(testApp, b, groupId, `A ${FIXTURE_SLUR} here`)).toMatchObject({
      status: 'sent',
    });
  });

  it('a message goes away by who runs the group too', async () => {
    const [a, b, c] = people();
    const groupId = await groupWith(testApp, a, [b, c]);
    const { id } = await say(testApp, b, groupId, 'In the group');
    const remove = async (by: Person) =>
      ask(testApp.request.delete(`/v1/room-messages/${id}`, { auth: by.auth }));
    expect(errorOf(await remove(c))).toEqual([404, 'not_found']);
    expect((await remove(a)).status).toBe(204);
    const [row] = await db().select().from(roomMessages).where(eq(roomMessages.id, id));
    expect(row?.removedBy).toBe('group_admin');
  });
});

describe('what a group tells the notifications', () => {
  it('an invitation that reaches a person who takes messages from the inviter', async () => {
    const [a, b] = people();
    // By their setting a stranger's invitation waits among the requests, without a word.
    await tryGroup(testApp, a, [b]);
    expect(await db().select().from(roomInvitations)).toHaveLength(1);
    expect(await told('group_invited')).toEqual([]);

    await ask(testApp.request.post(`/v1/users/${a.id}/follow`, { auth: b.auth }));
    await tryGroup(testApp, a, [b]);
    const [loud] = await db()
      .select()
      .from(roomInvitations)
      .where(and(eq(roomInvitations.inviteeId, b.id), eq(roomInvitations.silent, false)));
    expect(await told('group_invited')).toEqual([
      { event: 'group_invited', invitationId: loud?.id },
    ]);
  });

  it('a group with something going on once in ten minutes, a discussion never', async () => {
    const [a, b] = people();
    const groupId = await groupWith(testApp, a, [b]);
    await say(testApp, a, groupId, 'One');
    await say(testApp, b, groupId, 'Two');
    expect(await told('group_active')).toEqual([{ event: 'group_active', roomId: groupId }]);
    const { roomId } = await discussionOf(testApp, [a, b]);
    await say(testApp, a, roomId, 'Three');
    expect(await told('group_active')).toHaveLength(1);
  });
});
