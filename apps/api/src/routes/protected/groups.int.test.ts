import { randomUUID } from 'node:crypto';
import { notifyCounterparts, users } from '@citizenrun/db';
import { captureOsEvents, fakeBytes, fetchPresignedGet, getTestDb } from '@citizenrun/db/testing';
import { noteAccountMoved } from '@citizenrun/messaging/server/protected';
import {
  ChatsPageSchema,
  GroupMembersPageSchema,
  InvitationsPageSchema,
  SentInvitationsPageSchema,
} from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { enqueueOf } from '../../deps.ts';
import { countWindow, userKey } from '../../middleware/rate-limit-store.ts';
import {
  CHANGES_PER_DAY,
  CLAIMED_PEOPLE_PER_DAY,
  GROUP_CLAIMS_PER_DAY,
  MOVES_PER_DAY,
  TEXTS_IN_GROUP_PER_DAY,
  TEXT_KB_IN_GROUP_PER_DAY,
  countInChat,
} from '../../services/protected/limits.ts';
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
  pass,
  trySend,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { refused, waiting } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';

// Private groups over their routes: what the store of the package leaves to the application.

let testApp: TestApp;

const SWITCHES = [
  'protected_chats',
  'protected_groups',
  'room_joins_open',
  'room_sends_open',
] as const;

beforeEach(async () => {
  testApp = await createTestApp();
  for (const key of SWITCHES) await turn(testApp, key, true);
});

type Role = 'owner' | 'admin' | 'member';
type Said = [phone: TestPhone, role: Role, since?: number];

const as = (phone: TestPhone): Person => ({
  id: phone.account,
  handle: phone.handle,
  auth: phone.auth,
});
const phones = async (count: number, change: Parameters<typeof TestPhone.ready>[1] = {}) => {
  const all: TestPhone[] = [];
  for (let n = 0; n < count; n += 1) all.push(await TestPhone.ready(testApp, change));
  return all;
};
const rosterOf = (people: readonly Said[]): string =>
  wire(
    fakeBytes({
      people: people.map(([{ account }, role, since = 1]) => ({ account, role, since })),
    }),
  );
const invitationFor = (by: TestPhone, others: readonly TestPhone[], people: readonly Said[]) => {
  const { invitation } = by.startOf(others);
  return invitation === null ? null : { ...invitation, roster: rosterOf(people) };
};
const membersOf = ([owner, ...others]: readonly TestPhone[]): Said[] => [
  ...(owner === undefined ? [] : [[owner, 'owner'] as Said]),
  ...others.map((one): Said => [one, 'member']),
];

/** The start of a group by `by`, who brings in the others. */
const startOf = (by: TestPhone, others: readonly TestPhone[], people: readonly Said[]) => ({
  period: 1,
  epoch: others.length === 0 ? 0 : 1,
  previousPlace: null as number | null,
  invitation: invitationFor(by, others, people),
  roster: others.length === 0 ? rosterOf(people) : null,
  text: null,
});

const begin = (
  by: TestPhone,
  room: string,
  others: readonly TestPhone[],
  people: readonly Said[] = membersOf([by, ...others]),
  chat: string = randomUUID(),
) =>
  by.post('/protected-chats', {
    ...{ chat, kind: 'group', person: null, room },
    start: startOf(by, others, people),
  });

/** A group of these people, the first of whom owns it, with its chat. */
async function group(people: readonly TestPhone[]) {
  const [owner, ...others] = people;
  if (owner === undefined) throw new Error('A group has an owner.');
  const room = await groupWith(testApp, as(owner), others.map(as));
  const begun = await owner.took<{ chat: string }>(await begin(owner, room, others));
  return { room, chat: begun.chat };
}

const listsOf = async (phone: TestPhone): Promise<number> => (await phone.chats())[0]?.lists ?? 0;

async function change(
  by: TestPhone,
  chat: string,
  epoch: number,
  given: { add?: readonly TestPhone[]; people?: readonly Said[]; isRenewal?: boolean },
) {
  const { add = [], people = [], isRenewal = false } = given;
  const { body } = by.text();
  return by.post(`/chat-queues/${chat}/changes`, {
    ...{ period: 1, epoch, change: some(), removed: [], isRenewal },
    ...{ sendNumber: body.sendNumber, lists: await listsOf(by) },
    invitation: invitationFor(by, add, people),
    roster: add.length > 0 || people.length === 0 ? null : rosterOf(people),
  });
}

const counted = (key: string, units: number) =>
  countWindow(testApp.deps.db, key, '1d', testApp.deps.clock.now(), units);

const devicesOf = (people: readonly TestPhone[]) =>
  people.map(({ account, device }) => ({ account, device }));

describe('the switch of private groups', () => {
  it('begins none while it is off, and their readable messages go on', async () => {
    await turn(testApp, 'protected_groups', false);
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben)]);
    await refused(await begin(ann, room, [ben]), 'protected_paused');
    await refused(await ann.post('/chat-trees', { pieces: [some()] }), 'protected_paused');
    expect((await trySend(testApp, as(ann), room, { body: 'Hello there' })).status).toBe(201);
  });

  it('ends the readable messages of groups, and not those of discussions', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben)]);
    const words = { body: 'Hello there' };
    expect(errorOf(await trySend(testApp, as(ann), room, words))).toEqual([409, 'chat_protected']);
    const { roomId } = await discussionOf(testApp, [as(ben)]);
    expect((await trySend(testApp, as(ben), roomId, words)).status).toBe(201);

    await ann.took(await begin(ann, room, [ben]));
    await turn(testApp, 'protected_groups', false);
    // Its switch has opened it once, and closes nothing.
    expect(errorOf(await trySend(testApp, as(ben), room, words))).toEqual([409, 'chat_protected']);
    expect((await trySend(testApp, as(ben), roomId, words)).status).toBe(201);
  });
});

describe('the lists of a private group', () => {
  const asks = async <T>(phone: TestPhone, path: string): Promise<T> =>
    phone.took<T>(await phone.get(path));
  const sentTo = async (phone: TestPhone) => {
    const page = InvitationsPageSchema.parse(await asks(phone, '/invitations'));
    return page.invitations.map(({ roomId, people, isFull }) => ({ roomId, people, isFull }));
  };
  const askedIn = async (phone: TestPhone, room: string) =>
    SentInvitationsPageSchema.parse(await asks(phone, `/rooms/${room}/invitations`)).invitations;
  const membersIn = async (phone: TestPhone, room: string) =>
    GroupMembersPageSchema.parse(await asks(phone, `/rooms/${room}/members`)).members;

  it('tell whoever is invited which room it is, how many are in it and whether it is full', async () => {
    const [ann, ben, cat, dan] = (await phones(4)) as [TestPhone, TestPhone, TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben), as(cat)]);
    // Somebody the invited person does not see is one of them too: the keys name everybody.
    await block(testApp, as(dan), as(cat));
    const invite = await testApp.request.post(`/v1/rooms/${room}/invitations`, {
      auth: ann.auth,
      body: { inviteeIds: [dan.account] },
    });
    expect(invite.status).toBeLessThan(300);
    expect(await sentTo(dan)).toEqual([{ roomId: room, people: 3, isFull: false }]);
    await testApp.deps.db.execute(
      sql`update room_seats set member_limit = 3 where room_id = ${room}::uuid`,
    );
    expect(await sentTo(dan)).toEqual([{ roomId: room, people: 3, isFull: true }]);
  });

  it('name the account of each person, also of one who is hidden from the reader', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const begun = groupOf(await tryGroup(testApp, as(ann), [as(ben), as(cat)]));
    expect(begun.invitations.map(({ account }) => account).sort()).toEqual(
      [ben.account, cat.account].sort(),
    );
    const room = begun.room.id;
    expect((await accept(testApp, as(ben), await invitationOf(testApp, as(ben)))).status).toBe(200);
    await block(testApp, as(ann), as(ben));
    expect(await membersIn(ann, room)).toMatchObject([
      { account: ann.account, user: { id: ann.account }, role: 'owner' },
      { account: ben.account, user: null, role: 'member' },
    ]);
    expect(await askedIn(ann, room)).toMatchObject([{ account: cat.account }]);
  });

  it('say nothing of it while groups are readable', async () => {
    await turn(testApp, 'protected_groups', false);
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const begun = groupOf(await tryGroup(testApp, as(ann), [as(ben), as(cat)]));
    expect(begun.invitations.map(({ account }) => account)).toEqual([null, null]);
    const room = begun.room.id;
    expect(await sentTo(ben)).toEqual([{ roomId: null, people: null, isFull: null }]);
    expect((await accept(testApp, as(ben), await invitationOf(testApp, as(ben)))).status).toBe(200);
    expect((await membersIn(ann, room)).map(({ account }) => account)).toEqual([null, null]);
    expect((await askedIn(ann, room)).map(({ account }) => account)).toEqual([null]);
  });
});

describe('the chat of a private group', () => {
  it('is begun by its owner, and everybody who said yes writes and reads', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben), as(cat)]);
    const everybody = membersOf([ann, ben, cat]);
    await refused(await begin(ben, room, [ann, cat], everybody), 'members_changed');
    const eve = await TestPhone.ready(testApp);
    await refused(await begin(eve, room, [ann, ben, cat], everybody), 'not_found');

    const { chat } = await ann.took<{ chat: string }>(await begin(ann, room, [ben, cat]));
    // It is no request: they said yes in the room.
    const said = { chat, kind: 'group', roomId: room, isRequest: false, person: null };
    expect(await ben.chats()).toMatchObject([{ ...said, invitedAt: 1 }]);
    const { body } = ben.text();
    const path = `/chat-queues/${chat}/texts`;
    await ben.took(await ben.post(path, { ...body, lists: await listsOf(ben) }));
    const [waits] = (await waiting(cat, chat, 1)) ?? [];
    expect(waits?.bytes).toBe(body.envelope);
  });

  it('moves up in the lists with each text, and not for what came before somebody was in it', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    const at = async (phone: TestPhone): Promise<string | undefined> => {
      const page = ChatsPageSchema.parse(await phone.took(await phone.get('/chats')));
      return page.threads.find(({ id }) => id === room)?.activityAt;
    };
    pass(testApp, 60_000);
    const written = testApp.deps.clock.now().getTime();
    const { body } = ann.text();
    const text = { ...body, lists: await listsOf(ann) };
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, text));
    for (const phone of [ann, ben]) {
      expect(Date.parse((await at(phone)) ?? '')).toBe(written);
    }
    pass(testApp, 60_000);
    // The same one sent again moves nothing.
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, text));
    expect(Date.parse((await at(ben)) ?? '')).toBe(written);
    const invite = await ask(
      testApp.request.post(`/v1/rooms/${room}/invitations`, {
        auth: ann.auth,
        body: { inviteeIds: [cat.account] },
      }),
    );
    expect(invite.status).toBeLessThan(300);
    pass(testApp, 60_000);
    await accept(testApp, as(cat), await invitationOf(testApp, as(cat)));
    expect(Date.parse((await at(cat)) ?? '')).toBeGreaterThan(written);
  });

  it('takes nothing from somebody who was only invited, or said no, and gives them nothing', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    expect((await tryGroup(testApp, as(ann), [as(ben), as(cat)])).status).toBe(201);
    const [row] = await getTestDb().execute<{ id: string }>(
      sql`select room_id as id from room_members where user_id = ${ann.account}::uuid`,
      'objects',
    );
    const room = row?.id ?? '';
    const invited = await invitationOf(testApp, as(cat));
    await accept(testApp, as(ben), await invitationOf(testApp, as(ben)));
    const { chat } = await ann.took<{ chat: string }>(await begin(ann, room, [ben]));

    const nothing = async () => {
      expect(await cat.chats()).toEqual([]);
      expect(await waiting(cat, chat, 0)).toBeNull();
      await refused(await cat.get(`/chat-queues/${chat}/people`), 'not_found');
      const wanted = { chat, devices: devicesOf([cat]) };
      await refused(await ann.post('/chat-packages', wanted), 'not_found');
      const with3: Said[] = [...membersOf([ann, ben]), [cat, 'member', 2]];
      await refused(await change(ann, chat, 1, { add: [cat], people: with3 }), 'members_changed');
    };
    await nothing();
    const no = await ask(
      testApp.request.post(`/v1/invitations/${invited}/decline`, { auth: cat.auth }),
    );
    expect(no.status).toBeLessThan(300);
    await nothing();
  });
});

describe('who is in a group, and as what', () => {
  /** What the servers hear of encrypted chats while `run` does one thing. */
  async function heardWhile(run: () => Promise<unknown>) {
    const capture = await captureOsEvents(testApp.deps.db);
    try {
      await run();
      await capture.flush();
      return capture.events.filter(({ t }) => t === 'chat_queue');
    } finally {
      await capture.stop();
    }
  }
  const frameOf = async (phone: TestPhone, chat: string) => {
    const [row] = await getTestDb().execute<{ head: string }>(
      sql`select head_place as head from chat_queues where id = ${chat}::uuid`,
      'objects',
    );
    expect((await phone.chats()).map((one) => one.chat)).toContain(chat);
    // The same words as for a text: no name, no number of the room and not what happened.
    return [{ u: null, t: 'chat_queue', q: chat, h: Number(row?.head) }];
  };
  const memberOf = async (by: TestPhone, room: string, who: TestPhone) => {
    const page = GroupMembersPageSchema.parse(
      await by.took(await by.get(`/rooms/${room}/members`)),
    );
    const member = page.members.find(({ account }) => account === who.account);
    if (member === undefined) throw new Error('Nobody of that name is in the group.');
    return member.ref;
  };
  const done = (response: { status: number }) => {
    expect(response.status).toBeLessThan(300);
  };

  it('is told when somebody says yes', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    const path = `/v1/rooms/${room}/invitations`;
    const asking = await heardWhile(async () => {
      const body = { inviteeIds: [cat.account] };
      done(await testApp.request.post(path, { auth: ann.auth, body }));
    });
    expect(asking).toEqual([]);
    const invitation = await invitationOf(testApp, as(cat));
    const heard = await heardWhile(() => accept(testApp, as(cat), invitation));
    expect(heard).toEqual(await frameOf(ann, chat));
  });

  it('is told when somebody leaves', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    const seen = await ben.took<{ room: { epoch: number } }>(await ben.get(`/rooms/${room}`));
    const heard = await heardWhile(async () => {
      done(await ben.post(`/rooms/${room}/leave`, { epoch: seen.room.epoch }));
    });
    expect(heard).toEqual(await frameOf(ann, chat));
  });

  it('is told when somebody is taken out', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    const member = await memberOf(ann, room, ben);
    const heard = await heardWhile(async () => {
      done(await testApp.request.delete(`/v1/rooms/${room}/members/${member}`, { auth: ann.auth }));
    });
    expect(heard).toEqual(await frameOf(ann, chat));
  });

  it('is told when somebody has another role, and not when it is the one they have', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    const member = await memberOf(ann, room, ben);
    const gives = () =>
      heardWhile(async () => {
        const body = { role: 'admin' };
        done(
          await testApp.request.put(`/v1/rooms/${room}/members/${member}/role`, {
            auth: ann.auth,
            body,
          }),
        );
      });
    expect(await gives()).toEqual(await frameOf(ann, chat));
    expect(await gives()).toEqual([]);
  });

  /** As an administrator does it, and a ban that came late. */
  const sets = (who: TestPhone, status: 'active' | 'suspended') => {
    const suspendedAt = status === 'active' ? null : testApp.deps.clock.now();
    const suspendedReason = status === 'active' ? null : 'other';
    return testApp.deps.db.transaction(async (tx) => {
      const change = { status, suspendedAt, suspendedReason } as const;
      await tx.update(users).set(change).where(eq(users.id, who.account));
      await notifyCounterparts(tx, who.account, enqueueOf(testApp.deps));
    });
  };

  it('is told when somebody is suspended, in each of their groups and in no other', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const [first, second] = [await group([ann, ben]), await group([cat, ben])];
    await group([ann, cat]);
    const heard = await heardWhile(() => sets(ben, 'suspended'));
    const told = [...(await frameOf(ann, first.chat)), ...(await frameOf(cat, second.chat))];
    expect(heard).toHaveLength(2);
    expect(heard).toEqual(expect.arrayContaining(told));
  });

  it('is told when a suspension ends, and not by somebody who has left', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const { room, chat } = await group([ann, ben]);
    await sets(ben, 'suspended');
    expect(await heardWhile(() => sets(ben, 'active'))).toEqual(await frameOf(ann, chat));
    const member = await memberOf(ann, room, ben);
    done(await testApp.request.delete(`/v1/rooms/${room}/members/${member}`, { auth: ann.auth }));
    expect(await heardWhile(() => sets(ben, 'suspended'))).toEqual([]);
  });

  it('is told of nothing where the group has no chat yet', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const heard = await heardWhile(() => groupWith(testApp, as(ann), [as(ben)]));
    expect(heard).toEqual([]);
  });
});

describe('the keys for a group', () => {
  it('are there for its owner before it has a chat, for whoever said yes and nobody else', async () => {
    const [ann, ben, cat] = (await phones(3, { dmPolicy: 'following' })) as [
      ...[TestPhone, TestPhone, TestPhone],
    ];
    const { db } = testApp.deps;
    for (const by of [ben, cat]) {
      await db.execute(
        sql`insert into follows (follower_id, target_type, target_id)
            values (${by.account}::uuid, 'user', ${ann.account}::uuid)`,
      );
    }
    const room = await groupWith(testApp, as(ann), [as(ben)]);
    await db.execute(sql`delete from follows`);
    const of = (one: TestPhone) => ({ chat: null, devices: devicesOf([one]) });
    await ann.took(await ann.post('/chat-packages', of(ben)));
    await refused(await ann.post('/chat-packages', of(cat)), 'not_found');
    // Only the owner begins one, so nobody else needs them.
    await refused(await ben.post('/chat-packages', of(ann)), 'not_found');
    await ann.took(await begin(ann, room, [ben]));
    await refused(await ann.post('/chat-packages', of(ben)), 'not_found');
  });

  it('count to no fifty strangers a day, and have a number of their own for each person', async () => {
    const [ann, ben, cat, eve] = (await phones(4)) as [
      ...[TestPhone, TestPhone, TestPhone, TestPhone],
    ];
    const { chat } = await group([ann, ben, cat]);
    await counted(userKey(ann.account, 'claimed_people', '1d'), CLAIMED_PEOPLE_PER_DAY);
    const wanted = { chat, devices: devicesOf([ben, cat]) };
    for (let n = 0; n < GROUP_CLAIMS_PER_DAY; n += 1) {
      await ann.took(await ann.post('/chat-packages', wanted));
    }
    await refused(await ann.post('/chat-packages', wanted), 'later');
    const strange = { chat: null, devices: devicesOf([eve]) };
    await refused(await ann.post('/chat-packages', strange), 'daily_limit_reached');
  });
});

describe('the changes of a day', () => {
  it('stop nobody who brings people in, and stop whoever only makes work', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const { chat } = await group([ann, ben, cat]);
    const { db, keyRing, clock } = testApp.deps;
    const count = async (what: 'change' | 'move', times: number) =>
      db.transaction(async (tx) => {
        for (let n = 0; n < times; n += 1) {
          await countInChat(tx, keyRing, { chat, userId: ann.account, what }, clock.now());
        }
      });
    await count('change', CHANGES_PER_DAY);
    const people = membersOf([ann, ben, cat]);
    // A new period that has nobody but Ann inside, and everybody is to come back.
    const alone = { ...startOf(ann, [ben], people), period: 2, previousPlace: 1 };
    await ann.took(await ann.post(`/chat-queues/${chat}/periods`, alone));
    const bring = async (one: TestPhone, epoch: number) => {
      const { body } = ann.text();
      return ann.post(`/chat-queues/${chat}/changes`, {
        ...{ period: 2, epoch, change: some(), removed: [], isRenewal: false, roster: null },
        ...{ sendNumber: body.sendNumber, lists: await listsOf(ann) },
        invitation: invitationFor(ann, [one], people),
      });
    };
    await ann.took(await bring(cat, 1));
    // Once more the same devices: that moves nobody.
    await refused(await bring(cat, 2), 'later');
    await count('move', MOVES_PER_DAY - 1);
    const away = { ...startOf(ann, [ben], people), period: 3, previousPlace: 3 };
    await ann.took(await ann.post(`/chat-queues/${chat}/periods`, away));
    const { body } = ann.text();
    const last = {
      ...{ period: 3, epoch: 1, change: some(), removed: [], isRenewal: false, roster: null },
      ...{ sendNumber: body.sendNumber, lists: await listsOf(ann) },
      invitation: invitationFor(ann, [cat], people),
    };
    await refused(await ann.post(`/chat-queues/${chat}/changes`, last), 'later');
  }, 60_000);
});

describe('a tree of many', () => {
  const large = some(200 * 1024);

  it('goes ahead in pieces, which whoever joins fetches by a link', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben)]);
    const small = some(1_000);
    await ann.took(await ann.post('/chat-trees', { pieces: [large, small] }));
    // Sent twice it is kept once.
    await ann.took(await ann.post('/chat-trees', { pieces: [large] }));
    const chat = randomUUID();
    const start = startOf(ann, [ben], membersOf([ann, ben]));
    const invitation = { ...start.invitation, pieces: [], tree: [large, small].map(hashOfText) };
    const body = { chat, kind: 'group', person: null, room, start: { ...start, invitation } };
    await ann.took(await ann.post('/protected-chats', body));

    const given = await ben.took<{ tree: { bytes: string | null; url: string | null }[] }>(
      await ben.get(`/chat-queues/${chat}/invitation`, { query: { place: '1' } }),
    );
    const [first, second] = given.tree;
    expect([first?.bytes, second]).toEqual([null, { ...second, bytes: small, url: null }]);
    const fetched = await fetchPresignedGet(first?.url ?? '');
    expect(fetched.status).toBe(200);
    expect(wire(Buffer.from(fetched.body))).toBe(large);
    expect(first?.url).not.toContain(chat);
    const rows = await getTestDb().execute<{ key: string }>(
      sql`select object_key as key from chat_tree_pieces where object_key is not null`,
      'objects',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toMatch(/^trees\/[0-9a-f-]{36}$/);
  });

  it('comes with a start of many times what two people need, and only while groups are open', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const room = await groupWith(testApp, as(ann), [as(ben)]);
    const pieces = Array.from({ length: 5 }, () => some(200 * 1024));
    const start = startOf(ann, [ben], membersOf([ann, ben]));
    const invitation = { ...start.invitation, pieces, tree: pieces.map(hashOfText) };
    const body = {
      ...{ chat: randomUUID(), kind: 'group', person: null, room },
      start: { ...start, invitation },
    };
    // Nobody signed in: refused before a byte of it is looked at.
    const nobody = await testApp.request.post('/v1/protected-chats', { body });
    expect(nobody.status).toBe(401);
    await turn(testApp, 'protected_groups', false);
    await refused(await ann.post('/protected-chats', body), 'payload_too_large');
    await turn(testApp, 'protected_groups', true);
    await ann.took(await ann.post('/protected-chats', body));
  });
});

describe('a report of a private group', () => {
  it('names the group and nothing else, once for each person who was in it or invited', async () => {
    const [ann, ben, cat, eve] = (await phones(4)) as [
      ...[TestPhone, TestPhone, TestPhone, TestPhone],
    ];
    const { room } = await group([ann, ben]);
    const { roomId } = await discussionOf(testApp, [as(ben)]);
    await ask(
      testApp.request.post(`/v1/rooms/${room}/invitations`, {
        auth: ann.auth,
        body: { inviteeIds: [cat.account] },
      }),
    );
    const report = (by: TestPhone, id = room) => by.post('/protected-reports/groups', { room: id });
    for (const by of [ben, ben, cat]) {
      expect(await by.took(await report(by))).toEqual({ received: true });
    }
    await refused(await report(eve), 'not_found');
    // A discussion is reported from its own page.
    await refused(await report(ben, roomId), 'not_found');
    const rows = await getTestDb().execute(
      sql`select target_type, target_id, reason, note from reports order by created_at`,
      'objects',
    );
    const row = { target_type: 'room', target_id: room, reason: 'other', note: null };
    expect(rows).toEqual([row, row]);
  });
});

describe('the texts of one person in a group', () => {
  it('have a number a day there, which takes nothing from their other chats', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const first = await group([ann, ben]);
    const second = await group([ann, ben]);
    const { db, keyRing, clock } = testApp.deps;
    const say = async (one: TestPhone, chat: string) => {
      const lists = (await one.chats()).find((each) => each.chat === chat)?.lists ?? 0;
      return one.post(`/chat-queues/${chat}/texts`, { ...one.text().body, lists });
    };
    expect(TEXTS_IN_GROUP_PER_DAY).toBe(2_000);
    const of = { chat: first.chat, userId: ann.account, what: 'text' } as const;
    await db.transaction((tx) => countInChat(tx, keyRing, of, clock.now(), 1_999));
    await ann.took(await say(ann, first.chat));
    const answer = await say(ann, first.chat);
    await refused(answer, 'later');
    await ben.took(await say(ben, first.chat));
    await ann.took(await say(ann, second.chat));
    pass(testApp, 24 * 60 * 60_000);
    await ann.took(await say(ann, first.chat));
  }, 60_000);

  it('have a number of bytes a day there', async () => {
    const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
    const { chat } = await group([ann, ben]);
    const { db, keyRing, clock } = testApp.deps;
    expect(TEXT_KB_IN_GROUP_PER_DAY).toBe(200 * 1024);
    const of = { chat, userId: ann.account, what: 'text_kb' } as const;
    await db.transaction((tx) => countInChat(tx, keyRing, of, clock.now(), 200 * 1024 - 1));
    const say = async (bytes: number) =>
      ann.post(`/chat-queues/${chat}/texts`, {
        ...ann.text().body,
        envelope: some(bytes),
        lists: await listsOf(ann),
      });
    await refused(await say(1_025), 'later');
    await ann.took(await say(1_024));
  });
});

describe('a new period that a text came before', () => {
  it('is refused, and the next one of the same device goes through, for the others wait', async () => {
    const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
    const { chat } = await group([ann, ben, cat]);
    const people = membersOf([ann, ben, cat]);
    const say = async (one: TestPhone, change = {}) =>
      one.post(`/chat-queues/${chat}/texts`, {
        ...one.text().body,
        ...{ lists: await listsOf(one), ...change },
      });
    const beginAfter = async (previousPlace: number) => {
      const start = { ...startOf(ann, [ben, cat], people), period: 2, previousPlace };
      return ann.post(`/chat-queues/${chat}/periods`, start);
    };
    await ben.took(await say(ben));
    await refused(await beginAfter(1), 'epoch_over');
    const wait = await say(ben);
    expect(wait.headers.get('retry-after')).toBe('120');
    await refused(wait, 'later');
    await ann.took(await beginAfter(2));
    await ben.took(await say(ben, { period: 2, sendNumber: 1 }));
  });
});

it('a group that the platform has hidden gives no file and no people', async () => {
  const [ann, ben] = (await phones(2)) as [TestPhone, TestPhone];
  const { room, chat } = await group([ann, ben]);
  const file = randomUUID();
  await getTestDb().execute(
    sql`insert into chat_sealed_files (id, queue_id, message_id, object_key, sealed_bytes, state)
        values (${file}::uuid, ${chat}::uuid, ${randomUUID()}::uuid, ${`protected/${file}`}, 20, 'used')`,
  );
  const links = async () => {
    const answer = await ben.post('/chat-files/links', { files: [file] });
    return (await ben.took<{ links: unknown[] }>(answer)).links.length;
  };
  expect(await links()).toBe(1);
  await getTestDb().execute(sql`update rooms set state = 'hidden' where id = ${room}::uuid`);
  expect(await links()).toBe(0);
  expect(await ben.chats()).toEqual([]);
  expect(await waiting(ben, chat, 0)).toBeNull();
  await refused(await ben.get(`/chat-queues/${chat}/people`), 'not_found');
  const again = { package: some() };
  await refused(await ben.post(`/chat-queues/${chat}/rejoin`, again), 'not_found');
});

it('the people of a group: on demand only those who moved, and a member hears of no suspension', async () => {
  const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
  const { chat } = await group([ann, ben, cat]);
  type People = {
    lists: number;
    people: { account: string; isSuspended?: boolean }[];
    gone?: string[];
    count?: number;
  };
  const ask = async (one: TestPhone, query: string) =>
    one.took<People | null>(await one.get(`/chat-queues/${chat}/people${query}`));
  const known = (await ask(ben, ''))?.lists ?? 0;
  const db = getTestDb();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update users set status = 'suspended', suspended_at = now(), suspended_reason = 'other'
          where id = ${cat.account}::uuid`,
    );
    await noteAccountMoved(tx, cat.account);
  });
  const part = `?known=${String(known)}&only=moved`;
  const ofBen = await ask(ben, part);
  expect(ofBen).toMatchObject({ gone: [], count: 3 });
  const named = ofBen?.people.find(({ account }) => account === cat.account);
  expect(named).toBeDefined();
  expect(named).not.toHaveProperty('isSuspended');
  const ofAnn = await ask(ann, part);
  expect(ofAnn?.people.find(({ account }) => account === cat.account)).toMatchObject({
    isSuspended: true,
  });
  expect(await ask(ben, `?known=${String(known)}`)).not.toHaveProperty('gone');
});

it('no switch of the rooms reaches a private group', async () => {
  const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
  const rooms = ['dms_open', 'room_sends_open', 'room_joins_open', 'room_files_open'] as const;
  for (const key of rooms) {
    await turn(testApp, key, false);
  }
  // Made, entered and begun while all of them are off.
  const { chat, room } = await group([ann, ben]);
  const { body } = ann.text();
  const text = { ...body, lists: await listsOf(ann) };
  await ann.took(await ann.post(`/chat-queues/${chat}/texts`, text));
  await ann.took(await change(ann, chat, 1, { isRenewal: true }));
  expect(await ann.took(await ann.get(`/rooms/${room}`))).toMatchObject({
    room: { send: { can: true } },
  });
  expect(room).not.toBe(await groupWith(testApp, as(cat), [as(ben)]));
});

it('private groups stay open from the first one on, whatever their switch says', async () => {
  const [ann, ben, cat] = (await phones(3)) as [TestPhone, TestPhone, TestPhone];
  const { chat } = await group([ann, ben]);
  for (const key of SWITCHES) if (key !== 'protected_chats') await turn(testApp, key, false);
  const { body } = ann.text();
  const text = { ...body, lists: await listsOf(ann) };
  await ann.took(await ann.post(`/chat-queues/${chat}/texts`, text));
  await group([cat, ben]);
});
