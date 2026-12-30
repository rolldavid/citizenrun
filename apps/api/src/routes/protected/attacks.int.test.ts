import { randomUUID } from 'node:crypto';
import { getTestDb, idAt, insertConversation } from '@citizenrun/db/testing';
import { ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { rateLimits } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { countWindow, userKey } from '../../middleware/rate-limit-store.ts';
import {
  CHANGES_PER_DAY,
  CLAIMED_PEOPLE_PER_DAY,
  CLAIMS_PER_DAY,
  ENTRIES_PER_DAY,
  PERIODS_PER_DAY,
  WRITTEN_KB_PER_DAY,
} from '../../services/protected/limits.ts';
import { fakePackage } from '../../testing/fakes/signature-checks.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { asking, chatting as chattingOf } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';
import type { TestResponse } from '../../testing/request.ts';

// What somebody could try against protected chats with an account of their own, over the real routes.

/** So long a process keeps the switches it has read. */
const FLAG_CACHE_MS = 30_000;

let testApp: TestApp;

/** Turns the switch, as somebody who may does it: the processes hear of it a little later. */
const open = (enabled: boolean) =>
  getTestDb().execute(sql`update app_flags set enabled = ${enabled} where key = 'protected_chats'`);

beforeEach(async () => {
  await open(true);
  testApp = await createTestApp();
});

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error?: { code: string } }>();
  expect(body.error?.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

/** A change of the keys that moves nobody. */
const changeOf = (sendNumber: number, fields: Record<string, unknown> = {}) => ({
  period: 1,
  epoch: 1,
  change: some(),
  invitation: null,
  removed: [],
  sendNumber,
  lists: 1,
  isRenewal: true,
  ...fields,
});

/** Two in a chat that both have said yes to. */
async function chatting() {
  const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
  const { chat, conversationId } = await ada.took<{ chat: string; conversationId: string }>(
    await ada.post('/protected-chats', ada.chatWith(ben).chat),
  );
  await ben.took(await ben.post(`/conversations/${conversationId}/accept`));
  return { ada, ben, chat, conversationId };
}

/** What the alerts say that an answer left something out. */
const alerts = async () =>
  (await queuedJobs(testApp.deps.db, 'ops.alert'))
    .map(({ data }) => data as { kind: string; values: unknown })
    .filter(({ kind }) => kind === 'protected_answer_left_out')
    .map(({ values }) => values);

describe('a number that is made up', () => {
  /** The number that broke the list of somebody else once it went up by one. */
  const HUGE = Number.MAX_SAFE_INTEGER;
  const listOf = async (one: TestPhone) =>
    one.took<{ queues: { chat: string }[] }>(await one.get('/chat-queues'));

  it('begins no chat and no period, and nobody else is hurt by the try', async () => {
    const [ada, eve] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    for (const epoch of [HUGE, 2 ** 31 - 1, 2, 0]) {
      const { chat } = eve.chatWith(ada);
      const text = { ...chat.start.text, epoch };
      const answer = await eve.post('/protected-chats', {
        ...chat,
        start: { ...chat.start, epoch, text },
      });
      expect([400, 409], String(epoch)).toContain(answer.status);
    }
    expect((await listOf(ada)).queues).toHaveLength(1);

    const { ada: ann, ben, chat } = await chatting();
    const start = { ...ben.startOf([ann]), period: 2, previousPlace: 2, text: null };
    await refused(
      await ben.post(`/chat-queues/${chat}/periods`, { ...start, epoch: 2 ** 31 - 1 }),
      'epoch_over',
    );
    const change = {
      period: 1,
      epoch: HUGE,
      change: some(),
      invitation: null,
      removed: [],
      sendNumber: 9,
      lists: 1,
      isRenewal: true,
    };
    const changed = await ben.post(`/chat-queues/${chat}/changes`, change);
    expect([400, 409]).toContain(changed.status);
    expect((await listOf(ann)).queues).toHaveLength(2);
  });

  it('is not stored, whoever writes the row', async () => {
    const { chat } = await chatting();
    const { db } = testApp.deps;
    const wrongs = [
      sql`update chat_queues set epoch = 2147483648 where id = ${chat}::uuid`,
      sql`update chat_envelopes set epoch = 2147483648 where queue_id = ${chat}::uuid`,
      sql`update chat_envelopes set period = 0 where queue_id = ${chat}::uuid`,
    ];
    for (const wrong of wrongs) {
      await expect(db.execute(wrong)).rejects.toThrow();
    }
  });

  it('takes one chat out of the list and no other, if there is one after all', async () => {
    const { ada, chat, conversationId } = await chatting();
    const { db } = testApp.deps;
    // An id that is none by the rules of the API; the database takes it.
    const wrong = '00000000-0000-0000-0000-00000000dead';
    const cid = await TestPhone.signedIn(testApp);
    const other = await insertConversation(db, { users: [ada.account, cid.account] });
    await db.execute(
      sql`insert into chat_queues (id, kind, conversation_id) values (${wrong}, 'dm', ${other.id}::uuid)`,
    );
    const chats = (await listOf(ada)).queues.map((one) => one.chat);
    expect(chats).toContain(chat);
    expect(chats).not.toContain(wrong);
    expect(conversationId).not.toBe(other.id);
    const lines = testApp.logs.filter(({ parsed }) => parsed['event'] === 'protected.left_out');
    expect(lines).toMatchObject([{ parsed: { level: 'error', what: 'chat', chat: wrong } }]);
    expect(JSON.stringify(lines)).not.toContain(ada.account);
    expect(await alerts()).toEqual([{ what: 'chat', count: 1 }]);
  });
});

describe('what one person signs or seals and another one is shown', () => {
  /** Sixteen bytes each, as a list can name them, that no answer can carry as an id. */
  const NO_IDS = [
    'deadbeef-dead-beef-dead-beefdeadbeef',
    '00000000-0000-0000-0000-0000000000ee',
    'ffffffff-ffff-ffff-ffff-fffffffffffe',
    '018f4e6a-7b1c-9c3d-8a4b-0123456789ab',
    '018f4e6a-7b1c-7c3d-ca4b-0123456789ab',
  ];
  const HUGE = Number.MAX_SAFE_INTEGER;

  /** Every answer in which something of the other one stands. */
  const answersOf = async (one: TestPhone, other: TestPhone, chat: string) => {
    const people = [{ account: other.account, known: 0, identity: null }];
    const devices = [{ account: other.account, device: other.device }];
    const queues = [{ chat, after: 0 }];
    return {
      chats: await one.took<{ queues: { chat: string; rejoins: unknown[] }[] }>(
        await one.get('/chat-queues'),
      ),
      people: await one.took<{
        people: { account: string; devices: string[]; absent: string[] }[];
      }>(await one.get(`/chat-queues/${chat}/people`)),
      waiting: await one.took(await one.post('/chat-queues/envelopes', { queues })),
      lists: await one.took<{ lists: unknown[] }>(
        await one.post('/chat-identities', { people, handles: false }),
      ),
      packages: await one.took<{ packages: unknown[] }>(
        await one.post('/chat-packages', { chat, devices }),
      ),
    };
  };

  it('names no device by an id that no answer can carry, on any way onto a list', async () => {
    for (const device of NO_IDS) {
      const eve = await TestPhone.signedIn(testApp);
      const first = { ...eve.firstEntry(), entry: eve.entry({ device, by: device }) };
      await refused(await eve.post('/chat-devices/entries', first), 'signature_invalid');

      const { ann: ada, ben } = await chattingOf(testApp);
      const begun = { entry: ben.entry({ device, by: device }) };
      await refused(await ben.post('/chat-devices/reset', begun), 'signature_invalid');
      const { path, answer } = await asking(ben);
      const next = { number: 2, previous: hashOfText(ben.firstEntry().entry) };
      const request = path.slice(path.lastIndexOf('/') + 1);
      const let_in = { ...answer, entry: ben.entry({ ...next, action: 'add', device, request }) };
      await refused(await ben.post(path, let_in), 'signature_invalid');
      const swap = { entry: ben.entry({ ...next, action: 'replace', device }), expected: 1 };
      await refused(
        await ben.post('/chat-devices/entries', { ...swap, device: null }),
        'signature_invalid',
      );
      const [row] = await testApp.deps.db.execute<{ n: number }>(
        sql`select count(*)::int as n from chat_devices where id = ${device}::uuid`,
        'objects',
      );
      expect(row?.n).toBe(0);
      const stored = testApp.deps.db.execute(
        sql`insert into chat_devices (id, account_id, device_class, signature_key)
            values (${device}::uuid, ${ada.account}::uuid, 'ios', '\\x00')`,
      );
      await expect(stored, device).rejects.toThrow();
    }
  });

  it('holds every value to what an answer can carry, at its edges', async () => {
    const { ann: ada, ben, chat } = await chattingOf(testApp);
    const at = `/chat-queues/${chat}`;
    const text = () => ben.text().body;
    const numbers = [0, 2 ** 31 - 1, 2 ** 31, HUGE, HUGE + 1, -1, 1.5];
    const own = { account: ben.account, device: ben.device };
    const start = { ...ben.startOf([ada]), period: 2, previousPlace: 1, text: null };
    const tries: [string, unknown][] = [
      ...NO_IDS.flatMap((id): [string, unknown][] => [
        ['/protected-chats', { ...ben.chatWith(ada).chat, chat: id }],
        [`${at}/texts`, { ...text(), message: id }],
        [`${at}/texts`, { ...text(), files: [id] }],
        [`${at}/read`, { message: id }],
        [`${at}/removals`, { message: id, token: some(32) }],
        [`${at}/changes`, changeOf(3, { removed: [{ ...own, device: id }] })],
        ['/chat-devices/pairings', { request: id, offer: some() }],
      ]),
      ...numbers.flatMap((n): [string, unknown][] => [
        [`${at}/texts`, { ...text(), period: n }],
        [`${at}/texts`, { ...text(), epoch: n }],
        [`${at}/texts`, { ...text(), lists: n }],
        [`${at}/changes`, changeOf(3, { period: n })],
        [`${at}/changes`, changeOf(3, { epoch: n })],
        [`${at}/changes`, changeOf(3, { lists: n })],
        [`${at}/periods`, { ...start, period: n }],
        [`${at}/periods`, { ...start, epoch: n }],
        [`${at}/periods`, { ...start, previousPlace: n }],
        ['/chat-queues/fetched', { queues: [{ chat, place: n }] }],
        ['/chat-devices/entries', { entry: ben.entry({ number: n }), expected: n, device: null }],
        [
          '/chat-devices/packages',
          {
            packages: ben.packages(1).packages.map((one) => ({ ...one, expiresAt: n })),
          },
        ],
      ]),
      ...['', 'a', '====', 'a'.repeat(50_000)].flatMap((bytes): [string, unknown][] => [
        [`${at}/texts`, { ...text(), envelope: bytes }],
        [`${at}/rejoin`, { package: bytes }],
        [`${at}/changes`, changeOf(3, { change: bytes })],
      ]),
      [`${at}/texts`, { ...text(), sendNumber: HUGE }],
    ];
    for (const [path, body] of tries) {
      const { status } = await ben.post(path, body);
      expect(status, `${path} ${JSON.stringify(body).slice(0, 160)}`).toBeLessThan(500);
      // A limit would hide what the value itself does.
      expect(status, path).not.toBe(429);
      testApp.deps.clock.advance(7_000);
    }
    const answers = await answersOf(ada, ben, chat);
    expect(answers.chats.queues.map((one) => one.chat)).toContain(chat);
    expect(answers.people.people).toHaveLength(2);
    expect(answers.lists.lists).toHaveLength(1);
    expect(await alerts()).toEqual([]);
  });

  it('costs its own row alone, should one get through after all, and says so', async () => {
    const { ann: ada, ben, chat } = await chattingOf(testApp);
    const { db } = testApp.deps;
    const [device = ''] = NO_IDS;
    // The rule of the table is taken away for this test, and put back as it was.
    await db.execute(
      sql`create table kept_rule as select pg_get_constraintdef(oid) as rule from pg_constraint
          where conname = 'chat_devices_id_check'`,
    );
    await db.execute(sql`alter table chat_devices drop constraint if exists chat_devices_id_check`);
    try {
      await db.execute(
        sql`insert into chat_devices (id, account_id, device_class, signature_key)
            values (${device}::uuid, ${ben.account}::uuid, 'ios', '\\x00')`,
      );
      await db.execute(
        sql`insert into chat_cursors (queue_id, device_id, rejoin_package)
            values (${chat}::uuid, ${device}::uuid, '\\x00')`,
      );
      const answers = await answersOf(ada, ben, chat);
      expect(answers.chats.queues.find((one) => one.chat === chat)?.rejoins).toEqual([]);
      const his = answers.people.people.find(({ account }) => account === ben.account);
      expect(his).toMatchObject({ devices: [ben.device], absent: [] });
      expect(await alerts()).toEqual([{ what: 'device', count: 1 }]);
      const lines = testApp.logs.filter(({ parsed }) => parsed['event'] === 'protected.left_out');
      expect(lines.length).toBeGreaterThan(0);
      expect(JSON.stringify(lines)).not.toContain(ben.account);
      expect(JSON.stringify(lines)).not.toContain(device);
    } finally {
      await db.execute(sql`delete from chat_cursors where device_id = ${device}::uuid`);
      await db.execute(sql`delete from chat_devices where id = ${device}::uuid`);
      await db.execute(
        sql`do $$ declare kept text; begin
              for kept in select rule from kept_rule loop
                execute 'alter table chat_devices add constraint chat_devices_id_check ' || kept;
              end loop;
            end $$`,
      );
      await db.execute(sql`drop table kept_rule`);
    }
  });
});

describe('bytes that nobody can read', () => {
  const stored = async (table: 'chat_envelopes' | 'chat_tree_pieces') => {
    const [row] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)}`,
      'objects',
    );
    return row?.n ?? 0;
  };
  /** As if so much had been counted today already. */
  const counted = (key: string, units: number) => {
    const { db, clock } = testApp.deps;
    return countWindow(db, key, '1d', clock.now(), units);
  };

  it('are not kept for a piece that no tree names', async () => {
    const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const before = await stored('chat_tree_pieces');
    const { chat } = ada.chatWith(ben);
    const more = Array.from({ length: 20 }, () => some(20_000));
    chat.start.invitation?.pieces.push(...more);
    await ada.took(await ada.post('/protected-chats', chat));
    expect(await stored('chat_tree_pieces')).toBe(before + 2);
  });

  it('are refused when one piece or the whole is larger than any real one', async () => {
    const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const { chat } = ada.chatWith(ben);
    const large = some(33 * 1024);
    chat.start.invitation?.pieces.push(large);
    chat.start.invitation?.tree.push(hashOfText(large));
    await refused(await ada.post('/protected-chats', chat), 'payload_too_large');
    const other = ada.chatWith(ben).chat;
    other.start.invitation?.pieces.push(...Array.from({ length: 30 }, () => some(24_000)));
    await refused(await ada.post('/protected-chats', other), 'payload_too_large');
  });

  it('come with ten new periods of a chat in a day, and with no more', async () => {
    const { ada, ben, chat } = await chatting();
    let place = 2;
    const begin = (period: number) =>
      ben.post(`/chat-queues/${chat}/periods`, {
        ...ben.startOf([ada]),
        period,
        previousPlace: place,
        text: null,
      });
    for (let period = 2; period < 2 + PERIODS_PER_DAY; period += 1) {
      await ben.took(await begin(period));
      place += 1;
    }
    const answer = await begin(2 + PERIODS_PER_DAY);
    expect(answer.headers.get('retry-after')).not.toBeNull();
    await refused(answer, 'later');
    // What was refused has left nothing.
    expect(await ada.chats()).toMatchObject([{ period: 1 + PERIODS_PER_DAY, head: place }]);
  });

  it('come with so many changes of a chat in a day, whatever each one does', async () => {
    const { ada, ben, chat } = await chatting();
    await counted(`chat:${chat}:change:1d`, CHANGES_PER_DAY - 1);
    const rejoin = async (epoch: number, sendNumber: number) => {
      const again = { package: wire(fakePackage(ben.device, randomUUID())) };
      await ben.took(await ben.post(`/chat-queues/${chat}/rejoin`, again));
      const { invitation } = ada.startOf([ben]);
      const removed = [{ account: ben.account, device: ben.device }];
      const body = changeOf(sendNumber, { epoch, invitation, removed, isRenewal: false });
      return ada.post(`/chat-queues/${chat}/changes`, body);
    };
    // One device out and in again: the kind that was never counted.
    await ada.took(await rejoin(1, 8));
    await refused(await rejoin(2, 9), 'later');
  });

  it('end for one account when it has written all it may in a day', async () => {
    const { ada, ben, chat } = await chatting();
    const key = userKey(ada.account, 'protected_kb', '1d');
    const used = () => counted(key, 0);
    const before = await used();
    const large = { ...ada.text().body, envelope: some(9_000) };
    await ada.took(await ada.post(`/chat-queues/${chat}/texts`, large));
    expect((await used()) - before).toBe(12);

    await counted(key, WRITTEN_KB_PER_DAY);
    const kept = await stored('chat_envelopes');
    const answer = await ada.post(`/chat-queues/${chat}/texts`, ada.text().body);
    expect(answer.headers.get('retry-after')).not.toBeNull();
    await refused(answer, 'daily_limit_reached');
    await refused(
      await ada.post(`/chat-queues/${chat}/changes`, changeOf(20)),
      'daily_limit_reached',
    );
    await refused(await ada.post('/chat-devices/packages', ada.packages(1)), 'daily_limit_reached');
    expect(await stored('chat_envelopes')).toBe(kept);
    // It is the account that stops, not the chat.
    await ben.took(await ben.post(`/chat-queues/${chat}/texts`, ben.text().body));
  });

  it('are counted by a number beside the chat and by one beside the account, never both', async () => {
    const { ada, ben, chat } = await chatting();
    await ada.took(await ada.post(`/chat-queues/${chat}/changes`, changeOf(8)));
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    const about = rows.map(({ key }) => key).filter((key) => key.includes(chat));
    expect(about).toEqual([`chat:${chat}:change:1d`]);
    expect(about.join()).not.toContain(ada.account);
    expect(about.join()).not.toContain(ben.account);
  });
});

describe('the devices of others', () => {
  const ask = (one: TestPhone, people: readonly TestPhone[]) =>
    one.post('/chat-identities', {
      people: people.map(({ account }) => ({ account, known: 0, identity: null })),
      handles: false,
    });
  const listsOf = async (one: TestPhone, people: readonly TestPhone[]) =>
    (await one.took<{ lists: { account: string }[] }>(await ask(one, people))).lists;
  /** A list of the largest entries there can be, as somebody makes it who wants to stall the server. */
  const lengthen = ({ account }: TestPhone) =>
    testApp.deps.db.execute(
      sql`insert into chat_device_lists (account_id, identity, number, hash, entry)
          select account_id, identity, n, decode(md5(n::text), 'hex'),
                 decode(repeat('ab', 16000), 'hex')
          from chat_identities, generate_series(2, 256) n where account_id = ${account}::uuid`,
    );

  it('come once for each person, and not in an answer without an end', async () => {
    const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const eve = await TestPhone.ready(testApp);
    expect(
      await listsOf(
        eve,
        Array.from({ length: 100 }, () => ada),
      ),
    ).toHaveLength(1);
    await lengthen(ada);
    expect(await listsOf(eve, [ada, ada])).toHaveLength(1);
    expect(await listsOf(eve, [ada, ben])).toHaveLength(2);
    await lengthen(ben);
    await refused(await ask(eve, [ada, ben]), 'payload_too_large');
    // What is known already is not sent, so it does not count.
    const known = await eve.took<{ lists: { identity: string }[] }>(await ask(eve, [ada]));
    const people = [
      { account: ada.account, known: 256, identity: known.lists[0]?.identity },
      { account: ben.account, known: 0, identity: null },
    ];
    await eve.took(await eve.post('/chat-identities', { people, handles: false }));
  });

  it('are shown to who may write to them, and to nobody else', async () => {
    const [ada, eve] = [
      await TestPhone.ready(testApp, { dmPolicy: 'none' }),
      await TestPhone.ready(testApp),
    ];
    const devices = [{ account: ada.account, device: ada.device }];
    expect(await listsOf(eve, [ada, eve])).toMatchObject([{ account: eve.account }]);
    await refused(await eve.post('/chat-packages', { chat: null, devices }), 'not_found');
    // Somebody they talk to already goes on.
    await insertConversation(testApp.deps.db, { users: [ada.account, eve.account] });
    expect(await listsOf(eve, [ada])).toHaveLength(1);
    await eve.took(await eve.post('/chat-packages', { chat: null, devices }));
  });

  it('lose no more than three keys a day to one person', async () => {
    const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const eve = await TestPhone.ready(testApp);
    const devices = [{ account: ada.account, device: ada.device }];
    const take = (one: TestPhone) => one.post('/chat-packages', { chat: null, devices });
    expect(CLAIMS_PER_DAY).toBe(3);
    for (let n = 0; n < CLAIMS_PER_DAY; n += 1) {
      await eve.took(await take(eve));
    }
    const answer = await take(eve);
    expect(answer.headers.get('retry-after')).not.toBeNull();
    await refused(answer, 'later');
    await ben.took(await take(ben));
    // The counter names neither of the two.
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    const keys = rows.map(({ key }) => key).filter((key) => key.startsWith('pc:'));
    expect(keys).toHaveLength(2);
    for (const { account } of [ada, ben, eve]) {
      expect(keys.join()).not.toContain(account);
    }
  });

  it('lose keys to somebody who asks for those of fifty others a day, and to no longer list', async () => {
    const { ann: eve, ben } = await chattingOf(testApp);
    const { db, clock } = testApp.deps;
    const [ada, cid] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const take = (from: TestPhone) =>
      eve.post('/chat-packages', {
        chat: null,
        devices: [{ account: from.account, device: from.device }],
      });
    expect(CLAIMED_PEOPLE_PER_DAY).toBe(50);
    const key = userKey(eve.account, 'claimed_people', '1d');
    await countWindow(db, key, '1d', clock.now(), CLAIMED_PEOPLE_PER_DAY - 1);
    // Somebody they are in an accepted chat with is none of the fifty.
    await eve.took(await take(ben));
    await eve.took(await take(ada));
    await refused(await take(cid), 'daily_limit_reached');
    // Who was counted today is not counted again, and who they talk to is still open to them.
    await eve.took(await take(ada));
    await eve.took(await take(ben));
    clock.advance(24 * 60 * 60 * 1000);
    await eve.took(await take(cid));
  });

  /** Makes the entry after the first one of somebody's list, which was signed just now. */
  const nextOn = (one: TestPhone) => {
    const previous = hashOfText(one.firstEntry().entry);
    return (fields: Parameters<TestPhone['entry']>[0]) => ({
      entry: one.entry({ number: 2, previous, ...fields }),
      expected: 1,
      device: null,
    });
  };

  it('are changed twenty times a day by each device that signs, whatever comes of it', async () => {
    const eve = await TestPhone.ready(testApp);
    const next = nextOn(eve);
    expect(ENTRIES_PER_DAY).toBe(20);
    // The first entry was one. These are signed rightly, but let a device in without its asking.
    for (let n = 1; n < ENTRIES_PER_DAY; n += 1) {
      testApp.deps.clock.advance(10_000);
      const other = next({ action: 'add', device: randomUUID() });
      await refused(await eve.post('/chat-devices/entries', other), 'signature_invalid');
    }
    testApp.deps.clock.advance(60_000);
    const swap = next({ action: 'replace', device: randomUUID() });
    await refused(await eve.post('/chat-devices/entries', swap), 'daily_limit_reached');
    // Taking one off has a number of its own.
    const off = next({ action: 'remove', device: randomUUID() });
    await eve.took(await eve.post('/chat-devices/entries', off));
  });

  it('stay in the hands of the owner while somebody else has a session of the account', async () => {
    const ada = await TestPhone.ready(testApp);
    const next = nextOn(ada);
    const thief = await ada.another();
    for (let minute = 0; minute < 3; minute += 1) {
      for (let n = 0; n < 6; n += 1) {
        await thief.post('/chat-devices/entries', { entry: some(), expected: 1, device: null });
        await thief.post('/chat-devices/reset', { entry: some() });
      }
      testApp.deps.clock.advance(60_000);
    }
    for (let n = 0; n < 12; n += 1) {
      await thief.post('/chat-devices/entries', { entry: some(), expected: 1, device: null });
    }
    const off = next({ action: 'remove', device: randomUUID() });
    await ada.took(await ada.post('/chat-devices/entries', off));
    const phone = await ada.another();
    const anew = phone.entry({ identity: hashOfText(some()) });
    await phone.took(await phone.post('/chat-devices/reset', { entry: anew }));
  });
});

describe('the log of the server', () => {
  it('does not say who wrote into a chat, nor what would lead there', async () => {
    const { ada, ben, chat } = await chatting();
    const { token, body } = ada.text();
    await ada.took(await ada.post(`/chat-queues/${chat}/texts`, body));
    await ada.took(await ada.post(`/chat-queues/${chat}/changes`, changeOf(9)));
    await ada.took(
      await ada.post(`/chat-queues/${chat}/removals`, { message: body.message, token }),
    );
    const start = { ...ada.startOf([ben]), period: 2, previousPlace: 4, text: null };
    await ada.took(await ada.post(`/chat-queues/${chat}/periods`, start));
    await ada.took(await ada.get('/chat-queues'));
    const done = testApp.logs
      .map(({ parsed }) => parsed)
      .filter(({ event, method }) => event === 'request.done' && method !== undefined);
    const writes = ['texts', 'changes', 'removals', 'periods'].map((what) =>
      done.filter(({ route }) => route === `/v1/chat-queues/:id/${what}`),
    );
    writes.push(
      done.filter(
        ({ route, method }) => `${String(method)} ${String(route)}` === 'POST /v1/protected-chats',
      ),
    );
    for (const lines of writes) {
      expect(lines).not.toHaveLength(0);
      for (const line of lines) {
        expect(line).not.toHaveProperty('userId');
        expect(line).not.toHaveProperty('addrHash');
        expect(line).not.toHaveProperty('client');
        expect(JSON.stringify(line)).not.toContain(ada.account);
      }
    }
    // Whoever only reads is named as on every other route.
    const reads = done.filter(({ route }) => route === '/v1/chat-queues');
    expect(reads.at(-1)).toMatchObject({ userId: ada.account });
  });
});

describe('readable messages', () => {
  const readable = () => ({ id: idAt(testApp.deps.clock.now()), body: 'Hello there' });
  const stored = () =>
    testApp.deps.db.execute<{ id: string }>(sql`select id from messages`, 'objects');

  it('are not taken again when the switch goes off, by nobody', async () => {
    const { ada, ben, conversationId } = await chatting();
    // Two others, who have no protected chat, and a readable conversation from before.
    const [cid, dee] = [await TestPhone.signedIn(testApp), await TestPhone.signedIn(testApp)];
    const { id: old } = await insertConversation(testApp.deps.db, {
      users: [cid.account, dee.account],
    });
    await open(false);
    testApp.deps.clock.advance(FLAG_CACHE_MS);
    const answers = [
      await ada.post(`/conversations/${conversationId}/messages`, readable()),
      await ada.post('/conversations', { userId: ben.account, message: readable() }),
      await cid.post(`/conversations/${old}/messages`, readable()),
      await dee.post('/conversations', { userId: ada.account, message: readable() }),
    ];
    for (const answer of answers) {
      await refused(answer, 'protected_paused');
    }
    expect(await stored()).toEqual([]);
    // What is there can still be looked at.
    expect((await cid.get(`/conversations/${old}`)).status).toBe(200);
  });

  it('are not taken by a process that has not heard of the switch yet', async () => {
    await open(false);
    const [cid, dee] = [await TestPhone.signedIn(testApp), await TestPhone.signedIn(testApp)];
    const { id: old } = await insertConversation(testApp.deps.db, {
      users: [cid.account, dee.account],
    });
    // It reads the switch, and keeps for a while what it has read.
    await refused(await cid.get('/chat-queues'), 'protected_paused');
    await open(true);
    await refused(await cid.post(`/conversations/${old}/messages`, readable()), 'chat_protected');
    expect(await stored()).toEqual([]);
  });
});
