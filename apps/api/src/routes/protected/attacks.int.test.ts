import { randomUUID } from 'node:crypto';
import {
  captureOsEvents,
  fakeBytes,
  fakeHash,
  getTestDb,
  idAt,
  insertBlock,
  insertConversation,
} from '@citizenrun/db/testing';
import { ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import { ServerRefusal, httpPost } from '@citizenrun/messaging/protected/client';
import { ProtectedClaimedSchema } from '@citizenrun/messaging/schemas/protected';
import { TREE_PIECE_INLINE_BYTES } from '@citizenrun/messaging/server/protected';
import { chatKeyClaims, chatKeyPackages, rateLimits } from '@citizenrun/db';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { countWindow, userKey } from '../../middleware/rate-limit-store.ts';
import {
  CHANGES_PER_DAY,
  CLAIMED_PEOPLE_PER_DAY,
  CLAIMS_PER_DAY,
  EMPTY_CLAIMS_PER_DAY,
  ENTRIES_OF_ACCOUNT_PER_DAY,
  ENTRIES_PER_DAY,
  PERIODS_PER_DAY,
  REJOINS_PER_DAY,
  WRITTEN_KB_PER_DAY,
} from '../../services/protected/limits.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { asking, chatting as chattingOf, openProtected } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some } from '../../testing/protected-phone.ts';
import type { TestResponse } from '../../testing/request.ts';

// What somebody could try against protected chats with an account of their own, over the real routes.

/** So long a process keeps the switches it has read. */
const FLAG_CACHE_MS = 30_000;

let testApp: TestApp;

/** Turns the switches, as somebody who may does it: the processes hear of it a little later. */
const open = openProtected;

beforeEach(async () => {
  await open(true);
  testApp = await createTestApp();
  testApp.deps.clock.leaveOfDay(7 * 60_000); // many of the limits below are of a day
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
  const answersOf = async (one: TestPhone, other: TestPhone, chat: string, withKeys = false) => {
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
      // The chat of the two begins with one, which nobody has taken yet.
      invitation: await one.took(await one.get(`/chat-queues/${chat}/invitation?place=1`)),
      lists: await one.took<{ lists: unknown[] }>(
        await one.post('/chat-identities', { people, handles: false }),
      ),
      // Keys may be asked for three times a day only.
      packages: withKeys
        ? (
            await one.took<{ packages: unknown[] }>(
              await one.post('/chat-packages', { chat, devices }),
            )
          ).packages
        : null,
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

  type Pair = { ada: TestPhone; ben: TestPhone; chat: string };
  /** Ways a value comes in from Ben, each with a path and a body. */
  type Ways = (pair: Pair) => [string, unknown][];
  /**
   * Every value that comes from one person and stands in an answer to another one. `row` puts a wrong one
   * into the tables by hand, and `costs` is what the answers then do without.
   */
  const VALUES: {
    value: string;
    ways: Ways;
    row?: (pair: Pair, wrong: string) => ReturnType<typeof sql>[];
    costs?: 'device' | 'chat';
  }[] = [
    {
      value: 'the id of a device',
      ways: ({ ada, ben, chat }) =>
        NO_IDS.flatMap((device) => {
          const next = { number: 2, previous: hashOfText(ben.firstEntry().entry), device };
          const own = { account: ben.account, device };
          const invitation = ada.startOf([ben]).invitation;
          const devices = [{ ...own, secrets: some() }];
          return [
            [
              '/chat-devices/entries',
              { entry: ben.entry({ ...next, action: 'replace' }), expected: 1, device: null },
            ],
            [
              '/chat-devices/reset',
              { entry: ben.entry({ device, by: device, identity: hashOfText(some()) }) },
            ],
            [`/chat-queues/${chat}/changes`, changeOf(3, { removed: [own] })],
            [
              `/chat-queues/${chat}/changes`,
              changeOf(3, { invitation: { ...invitation, devices } }),
            ],
          ];
        }),
      row: ({ ben, chat }, wrong) => [
        sql`insert into chat_devices (id, account_id, device_class, signature_key)
            values (${wrong}::uuid, ${ben.account}::uuid, 'ios', '\\x00')`,
        sql`insert into chat_cursors (queue_id, device_id, rejoin_package)
            values (${chat}::uuid, ${wrong}::uuid, '\\x00')`,
      ],
      costs: 'device',
    },
    {
      value: 'the id of a chat, a message or a file',
      ways: ({ ada, ben, chat }) =>
        NO_IDS.flatMap((id) => [
          ['/protected-chats', { ...ben.chatWith(ada).chat, chat: id }],
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, message: id }],
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, files: [id] }],
          [`/chat-queues/${chat}/read`, { message: id }],
          [`/chat-queues/${chat}/removals`, { message: id, token: some(32) }],
          ['/chat-devices/pairings', { request: id, offer: some() }],
        ]),
      row: ({ chat }, wrong) => [
        sql`update chat_envelopes set message_id = ${wrong}::uuid
            where queue_id = ${chat}::uuid and kind = 'text'`,
      ],
      costs: 'chat',
    },
    {
      value: 'a number',
      ways: ({ ada, ben, chat }) => {
        const start = { ...ben.startOf([ada]), period: 2, previousPlace: 1, text: null };
        return [0, 2 ** 31 - 1, 2 ** 31, HUGE, HUGE + 1, -1, 1.5].flatMap((n) => [
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, period: n }],
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, epoch: n }],
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, lists: n }],
          [`/chat-queues/${chat}/changes`, changeOf(3, { period: n })],
          [`/chat-queues/${chat}/changes`, changeOf(3, { epoch: n })],
          [`/chat-queues/${chat}/changes`, changeOf(3, { lists: n })],
          [`/chat-queues/${chat}/periods`, { ...start, period: n }],
          [`/chat-queues/${chat}/periods`, { ...start, epoch: n }],
          [`/chat-queues/${chat}/periods`, { ...start, previousPlace: n }],
          ['/chat-queues/fetched', { queues: [{ chat, place: n }] }],
          ['/chat-devices/entries', { entry: ben.entry({ number: n }), expected: n, device: null }],
          [
            '/chat-devices/packages',
            { packages: ben.packages(1).packages.map((one) => ({ ...one, expiresAt: n })) },
          ],
        ]);
      },
    },
    {
      value: 'a length of bytes, and the last number a device can send',
      ways: ({ ben, chat }) => [
        ...['', 'a', '====', 'a'.repeat(50_000)].flatMap((bytes): [string, unknown][] => [
          [`/chat-queues/${chat}/texts`, { ...ben.text().body, envelope: bytes }],
          [`/chat-queues/${chat}/rejoin`, { package: bytes }],
          [`/chat-queues/${chat}/changes`, changeOf(3, { change: bytes })],
        ]),
        [`/chat-queues/${chat}/texts`, { ...ben.text().body, sendNumber: HUGE }],
      ],
    },
  ];

  /** Runs without the rule of the table on the ids of devices, and puts it back as it was. */
  const withoutRule = async (run: () => Promise<void>) => {
    const { db } = testApp.deps;
    await db.execute(
      sql`create table kept_rule as select pg_get_constraintdef(oid) as rule from pg_constraint
          where conname = 'chat_devices_id_check'`,
    );
    await db.execute(sql`alter table chat_devices drop constraint if exists chat_devices_id_check`);
    try {
      await run();
    } finally {
      const wrong = sql`${sql.param(NO_IDS)}::uuid[]`;
      await db.execute(sql`delete from chat_cursors where device_id = any(${wrong})`);
      await db.execute(sql`delete from chat_devices where id = any(${wrong})`);
      await db.execute(
        sql`do $$ declare kept text; begin
              for kept in select rule from kept_rule loop
                execute 'alter table chat_devices add constraint chat_devices_id_check ' || kept;
              end loop;
            end $$`,
      );
      await db.execute(sql`drop table kept_rule`);
    }
  };

  it.each(VALUES)('is held to what an answer can carry: $value', async ({ ways, row, costs }) => {
    // Ben began it, so that Ada has an invitation of his.
    const { ann: ben, ben: ada, chat, text } = await chattingOf(testApp);
    const pair = { ada, ben, chat };
    const signals = await captureOsEvents(testApp.deps.db);
    onTestFinished(() => signals.stop());
    const isWhole = async (after: string, withKeys = false) => {
      const answers = await answersOf(ada, ben, chat, withKeys);
      const mine = answers.chats.queues.find((one) => one.chat === chat);
      expect(mine, after).toMatchObject({ rejoins: [] });
      const his = answers.people.people.find(({ account }) => account === ben.account);
      expect(his, after).toMatchObject({ devices: [ben.device], absent: [] });
      expect(answers.lists.lists, after).toHaveLength(1);
      // Never an error, whatever stands there.
      await ada.took(await ada.get(`/messages/${text.message}/state`));
      await signals.flush();
      expect(signals.invalidPayloads, after).toEqual([]);
      return answers;
    };
    for (const [path, body] of ways(pair)) {
      const { status } = await ben.post(path, body);
      const way = `${path} ${JSON.stringify(body).slice(0, 160)}`;
      expect(status, way).toBeLessThan(500);
      // A row for it is one that no answer can carry: it is refused where it comes in.
      if (row !== undefined) {
        expect(status, way).toBeGreaterThanOrEqual(400);
      }
      // A limit would hide what the value itself does.
      expect(status, way).not.toBe(429);
      await isWhole(way);
      testApp.deps.clock.advance(7_000);
    }
    expect((await isWhole('at the end', true)).packages).toHaveLength(1);
    expect(await alerts()).toEqual([]);
    if (row === undefined) {
      return;
    }
    // Should one get through after all, it costs its own row and somebody is told.
    const [wrong = ''] = NO_IDS;
    await withoutRule(async () => {
      for (const statement of row(pair, wrong)) {
        await testApp.deps.db.execute(statement);
      }
      await isWhole('put in by hand');
      expect(await alerts()).toEqual([{ what: costs, count: 1 }]);
      const lines = testApp.logs.filter(({ parsed }) => parsed['event'] === 'protected.left_out');
      expect(lines.length).toBeGreaterThan(0);
      expect(JSON.stringify(lines)).not.toContain(ben.account);
      expect(JSON.stringify(lines)).not.toContain(wrong);
    });
  });
});

describe('how much one person can make another one read', () => {
  const KB = 1024;
  const MB = KB * KB;
  /** The most each answer may have on the wire in which others have a part. Groups are not open yet. */
  const MOST = {
    invitation: 0.9 * MB,
    chats: 2.5 * MB,
    people: 64 * KB,
    waiting: 2.5 * MB,
    lists: 8_000_000,
    keys: 2 * MB,
    state: 200,
    signal: 400,
  };
  const pieceOf = () => some(32 * KB);
  /** What Ada gets, and how many bytes it has. */
  const sizeOf = async (answer: TestResponse) => {
    const text = await answer.text();
    expect(answer.status, text.slice(0, 200)).toBe(200);
    return text.length;
  };

  it('is small for a tree, whatever its pieces are called and whenever they came', async () => {
    const { ann: ben, ben: ada, chat } = await chattingOf(testApp);
    const piece = pieceOf();
    const name = hashOfText(piece);
    const { invitation } = ben.startOf([ada]);
    const next = { ...ben.startOf([ada]), period: 2, previousPlace: 2, text: null };
    const eve = await TestPhone.ready(testApp);
    const asked = eve.chatWith(ada).chat;
    const begin = (tree: string[], pieces: string[]) => ({
      ...asked,
      start: { ...asked.start, invitation: { ...eve.startOf([ada]).invitation, tree, pieces } },
    });
    // Pieces that are there already, so that no request is large.
    const many = Array.from({ length: 17 }, pieceOf);
    for (const some_ of [many.slice(0, 9), many.slice(9)]) {
      const other = eve.chatWith(await TestPhone.ready(testApp)).chat;
      const from = { ...other.start.invitation, tree: some_.map(hashOfText), pieces: some_ };
      await eve.took(
        await eve.post('/protected-chats', {
          ...other,
          start: { ...other.start, invitation: from },
        }),
      );
    }
    const trees: [string[], string[]][] = [
      [Array.from({ length: 1_024 }, () => name), [piece]],
      [[name, name], [piece]],
      [many.map(hashOfText), []],
    ];
    for (const [tree, pieces] of trees) {
      await refused(await eve.post('/protected-chats', begin(tree, pieces)), 'payload_too_large');
      const period = { ...next, invitation: { ...invitation, tree, pieces } };
      await refused(await ben.post(`/chat-queues/${chat}/periods`, period), 'payload_too_large');
    }
    // The largest that is taken is read whole.
    const begun = await eve.took<{ chat: string }>(
      await eve.post('/protected-chats', begin(many.slice(0, 16).map(hashOfText), [])),
    );
    const path = `/chat-queues/${begun.chat}/invitation?place=1`;
    const size = await sizeOf(await ada.get(path));
    expect(size).toBeGreaterThan(0.6 * MB);
    expect(size).toBeLessThan(MOST.invitation);
    // One that stands there from before is as good as gone.
    await getTestDb().execute(
      sql`update chat_invitations set tree = array_fill(tree[1], array[1024])
          where queue_id = ${begun.chat}::uuid`,
    );
    await refused(await ada.get(path), 'not_found');
  });

  it('is held in every other answer too', async () => {
    const { ann: ben, ben: ada, chat, text } = await chattingOf(testApp);
    const { db } = testApp.deps;
    const signals = await captureOsEvents(db);
    onTestFinished(() => signals.stop());
    for (let n = 0; n < 40; n += 1) {
      testApp.deps.clock.advance(2_000);
      const large = { ...ben.text().body, envelope: some(32 * KB) };
      await ben.took(await ben.post(`/chat-queues/${chat}/texts`, large));
    }
    // By hand what would take days: the longest list there is, the largest packages, many who ask.
    const big = (bytes: number) => sql`decode(repeat('00', ${bytes}::int), 'hex')`;
    await db.execute(
      sql`insert into chat_device_lists (account_id, identity, number, entry, hash, created_at)
          select l.account_id, l.identity, n, ${big(16 * KB)}, decode(lpad(to_hex(n), 96, '0'), 'hex'),
                 l.created_at
          from chat_device_lists l cross join generate_series(2, 256) n
          where l.account_id = ${ben.account}::uuid`,
    );
    await db.execute(sql`update chat_key_packages set package = ${big(12 * KB)}`);
    await db.execute(
      sql`update chat_cursors set rejoin_package = ${big(600 * KB)} where device_id = ${ben.device}::uuid`,
    );
    const others = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const { conversationId, ...one } = await ada.took<{ chat: string; conversationId: string }>(
          await ada.post('/protected-chats', ada.chatWith(await TestPhone.ready(testApp)).chat),
        );
        await db.execute(
          sql`update conversations set status = 'active' where id = ${conversationId}::uuid`,
        );
        return one.chat;
      }),
    );
    await db.execute(
      sql`update chat_cursors k set rejoin_package = ${big(600 * KB)}
          from chat_devices d where d.id = k.device_id and d.account_id <> ${ada.account}::uuid
            and k.queue_id = any(${sql.param(others)}::uuid[])`,
    );
    const queues = [{ chat, after: 0 }];
    const people = [{ account: ben.account, known: 0, identity: null }];
    const devices = [{ account: ben.account, device: ben.device }];
    const sizes = {
      chats: await sizeOf(await ada.get('/chat-queues')),
      people: await sizeOf(await ada.get(`/chat-queues/${chat}/people`)),
      waiting: await sizeOf(await ada.post('/chat-queues/envelopes', { queues })),
      lists: await sizeOf(await ada.post('/chat-identities', { people, handles: false })),
      keys: await sizeOf(await ada.post('/chat-packages', { chat, devices })),
      state: await sizeOf(await ada.get(`/messages/${text.message}/state`)),
    };
    for (const [answer, size] of Object.entries(sizes)) {
      expect(size, answer).toBeLessThanOrEqual(MOST[answer as keyof typeof sizes]);
    }
    expect(sizes.waiting).toBeGreaterThan(MB);
    expect(sizes.lists).toBeGreaterThan(4 * MB);
    expect(sizes.chats).toBeGreaterThan(MB);
    await signals.flush();
    expect(signals.payloads.length).toBeGreaterThanOrEqual(40);
    for (const payload of signals.payloads) {
      expect(payload.length).toBeLessThan(MOST.signal);
    }
  });
});

describe('a request that nobody has answered', () => {
  /** Somebody new who asks Ada, with what came of it. */
  const asks = async (ada: TestPhone, days = 100) => {
    const createdAt = new Date(testApp.deps.clock.now().getTime() - days * 86_400_000);
    const eve = await TestPhone.ready(testApp, { createdAt });
    await ada.took(await ada.post('/chat-devices/packages', ada.packages(1)));
    const begun = await eve.took<{ chat: string; conversationId: string }>(
      await eve.post('/protected-chats', eve.chatWith(ada).chat),
    );
    return { eve, ...begun };
  };

  it('stirs a person with its three texts alone, however often it asks to come in', async () => {
    const ada = await TestPhone.ready(testApp);
    const signals = await captureOsEvents(testApp.deps.db);
    onTestFinished(() => signals.stop());
    const { eve, chat, conversationId } = await asks(ada);
    const heard = async () => {
      await signals.flush();
      return signals.forUser(ada.account).filter((event) => 'q' in event && event.q === chat)
        .length;
    };
    expect(await heard()).toBe(1);
    const again = () => ({ package: eve.onePackage() });
    const path = `/chat-queues/${chat}`;
    for (let n = 0; n < 10; n += 1) {
      await refused(await eve.post(`${path}/rejoin`, again()), 'awaiting_reply');
    }
    await eve.took(await eve.post(`${path}/changes`, changeOf(2)));
    expect(await heard()).toBe(1);
    for (let n = 3; n < 5; n += 1) {
      await eve.took(
        await eve.post(`${path}/texts`, { ...eve.text(undefined, 2).body, sendNumber: n }),
      );
    }
    expect(await heard()).toBe(3);
    await ada.took(await ada.post(`/conversations/${conversationId}/accept`));
    const accepted = await heard();
    for (let n = 0; n < 10; n += 1) {
      await eve.took(await eve.post(`${path}/rejoin`, again()));
    }
    expect(await heard()).toBe(accepted + 1);
  });

  it('is one of twenty that a person finds, and who asks is not told which', async () => {
    const ada = await TestPhone.ready(testApp);
    const all: Awaited<ReturnType<typeof asks>>[] = [];
    for (let n = 0; n < 21; n += 1) {
      all.push(await asks(ada, 400 - n));
    }
    type Page = { queues: { chat: string; isRequest: boolean }[]; moreRequests?: boolean };
    const page = async (one: TestPhone) => one.took<Page>(await one.get('/chat-queues'));
    const named = async () => {
      const { queues, moreRequests } = await page(ada);
      const chats = queues.filter(({ isRequest }) => isRequest).map(({ chat }) => chat);
      return { chats: chats.sort(), moreRequests };
    };
    const chatsOf = (some_: typeof all) => some_.map(({ chat }) => chat).sort();
    expect(await named()).toEqual({ chats: chatsOf(all.slice(0, 20)), moreRequests: true });
    const [first, last] = [all[0], all[20]];
    if (first === undefined || last === undefined) {
      throw new Error('There are 21.');
    }
    const shown = async (one: typeof first) => {
      const answer = await page(one.eve);
      return { ...answer, queues: answer.queues.map(({ isRequest }) => isRequest) };
    };
    expect(await shown(last)).toEqual(await shown(first));
    await ada.took(await ada.post(`/conversations/${first.conversationId}/decline`));
    expect(await named()).toEqual({ chats: chatsOf(all.slice(1)), moreRequests: false });
  });

  it('is read from a number of its own, and never from that of the chats', async () => {
    const { ann: ben, ben: ada, chat } = await chattingOf(testApp);
    const { chat: waits } = await asks(ada);
    const reads = [
      () => ada.get(`/chat-queues/${waits}/people`),
      () => ada.get(`/chat-queues/${waits}/invitation?place=1`),
      () => ada.post('/chat-queues/envelopes', { queues: [{ chat: waits, after: 0 }] }),
    ];
    const statuses: number[] = [];
    for (let n = 0; n < 100; n += 1) {
      for (const read of reads) {
        statuses.push((await read()).status);
      }
    }
    expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
    expect(statuses.slice(60).every((status) => status === 429)).toBe(true);
    // Nothing of that was taken from what the chats have.
    const both = [waits, chat].map((one) => ({ chat: one, after: 0 }));
    for (let n = 0; n < 60; n += 1) {
      await ada.took(await ada.get('/chat-queues'));
      await ada.took(await ada.get(`/chat-queues/${chat}/people`));
      await ada.took(await ada.post('/chat-queues/envelopes', { queues: both }));
      await ada.took(await ada.get('/chat-devices'));
    }
    await refused(await ada.get('/chat-queues'), 'rate_limited');
    await ben.took(await ben.get('/chat-queues'));
  });

  it('takes no read from the chats, whatever a stranger makes of it', async () => {
    const { ann: ben, ben: ada, chat } = await chattingOf(testApp);
    const { db, clock } = testApp.deps;
    // Both numbers as they stand, by what they are for, over the session that reads.
    const counted = async () => {
      const rows = await db.select().from(rateLimits);
      const of = (action: string) =>
        rows
          .filter(({ key }) => key.startsWith(`u:${ada.account}:${action}_`))
          .reduce((sum, { count }) => sum + count, 0);
      return { chats: of('pcr'), requests: of('pcq') };
    };
    /** What the app does when it hears of these: one read together, and two for each alone. */
    const reads = async (chats: string[]) => {
      const before = await counted();
      await ada.post('/chat-queues/envelopes', {
        queues: chats.map((one) => ({ chat: one, after: 0 })),
      });
      for (const one of chats) {
        await ada.get(`/chat-queues/${one}/people`);
        await ada.get(`/chat-queues/${one}/invitation?place=1`);
      }
      const after = await counted();
      clock.advance(60_000);
      return {
        chats: after.chats - before.chats,
        requests: after.requests - before.requests,
      };
    };
    const ofRequests = (many: number) => ({ chats: 0, requests: 1 + 2 * many });

    // Many at once.
    const many = [await asks(ada), await asks(ada), await asks(ada)];
    const [first, second, third] = many;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('There are three.');
    }
    expect(await reads(many.map((one) => one.chat))).toEqual(ofRequests(3));
    // A second start and more texts into the one that is there.
    await first.eve.post('/protected-chats', first.eve.chatWith(ada).chat);
    await first.eve.post(`/chat-queues/${first.chat}/texts`, first.eve.text().body);
    await first.eve.post(`/chat-queues/${first.chat}/changes`, changeOf(2));
    await first.eve.post(`/chat-queues/${first.chat}/cleared`, { place: 1 });
    expect(await reads([first.chat])).toEqual(ofRequests(1));
    // Who asked blocks, and somebody else closes their account.
    await insertBlock(db, { blockerId: first.eve.account, blockedId: ada.account });
    expect(await reads([first.chat])).toEqual(ofRequests(1));
    await getTestDb().execute(
      sql`update users set status = 'deleting' where id = ${second.eve.account}::uuid`,
    );
    expect(await reads([second.chat])).toEqual(ofRequests(1));
    // Declined, and asked again.
    await ada.took(await ada.post(`/conversations/${third.conversationId}/decline`));
    await third.eve.post(`/chat-queues/${third.chat}/texts`, third.eve.text().body);
    expect(await reads([third.chat])).toEqual(ofRequests(1));
    // Ended while the app still knows it, alone and with others that wait.
    await getTestDb().execute(
      sql`delete from conversations where id = ${third.conversationId}::uuid`,
    );
    expect(await reads([third.chat])).toEqual(ofRequests(1));
    expect(await reads([third.chat, second.chat])).toEqual(ofRequests(2));

    await getTestDb().execute(
      sql`update users set status = 'active' where id = ${second.eve.account}::uuid`,
    );
    // Only the person's own yes makes a chat of it, and then its reads are those of a chat.
    await ada.took(await ada.post(`/conversations/${second.conversationId}/accept`));
    expect(await reads([second.chat])).toEqual({ chats: 3, requests: 0 });
    // Beside a chat that is read anyway a request costs nothing more.
    await ben.took(await ben.post(`/chat-queues/${chat}/texts`, ben.text().body));
    const before = await counted();
    const both = [chat, first.chat].map((one) => ({ chat: one, after: 0 }));
    await ada.post('/chat-queues/envelopes', { queues: both });
    expect((await counted()).chats - before.chats).toBe(1);
  });
});

describe('a session of the account that has no device', () => {
  it('uses up none of the reads of the devices', async () => {
    const ada = await TestPhone.ready(testApp);
    const thief = await ada.another();
    for (let n = 0; n < 240; n += 1) {
      await thief.get('/chat-devices');
    }
    await refused(await thief.get('/chat-devices'), 'rate_limited');
    await ada.took(await ada.get('/chat-devices'));
    await ada.took(await ada.get('/chat-queues'));
  });

  it('uses up none of the bytes of the day', async () => {
    const { ada, chat } = await chatting();
    const thief = await ada.another();
    const { db, clock } = testApp.deps;
    const used = () =>
      countWindow(db, userKey(ada.account, 'protected_kb', '1d'), '1d', clock.now(), 0);
    const before = await used();
    const large = some(300_000);
    const { start } = ada.chatWith(await TestPhone.ready(testApp)).chat;
    const sent: [string, unknown][] = [
      [`/chat-queues/${randomUUID()}/changes`, changeOf(3, { change: large })],
      [`/chat-queues/${chat}/periods`, { ...start, period: 2, previousPlace: 1, text: null }],
      [`/chat-queues/${chat}/texts`, ada.text().body],
      [`/chat-queues/${chat}/rejoin`, { package: some(9_000) }],
      ['/protected-chats', { ...ada.chatWith(await TestPhone.ready(testApp)).chat }],
      ['/chat-devices/packages', thief.packages(3)],
    ];
    for (const [path, body] of sent) {
      await refused(await thief.post(path, body), 'device_not_active');
    }
    expect(await used()).toBe(before);
    // What it may send, a request to be let in, counts for itself.
    let answer = await thief.post('/chat-devices/pairings', {});
    for (let n = 0; n < 100 && answer.status !== 429; n += 1) {
      clock.advance(3_000);
      const offer = some(16_000);
      answer = await thief.post('/chat-devices/pairings', { request: randomUUID(), offer });
    }
    await refused(answer, 'daily_limit_reached');
    expect(await used()).toBe(before);
    await asking(ada);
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
  const inChatKey = (one: TestPhone, chat: string, what: 'change' | 'period' | 'rejoin') => {
    const of = { kind: 'pair', from: one.account, to: chat } as const;
    return `cm:${keyedHash(testApp.deps.keyRing, of)}:${what}:1d`;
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
    const large = some(TREE_PIECE_INLINE_BYTES + 1);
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

  it('come with so many changes of one person in a chat in a day, whatever each one does', async () => {
    const { ada, ben, chat } = await chatting();
    await counted(inChatKey(ada, chat, 'change'), CHANGES_PER_DAY - 1);
    const rejoin = async (epoch: number, sendNumber: number) => {
      const again = { package: ben.onePackage() };
      await ben.took(await ben.post(`/chat-queues/${chat}/rejoin`, again));
      const { invitation } = ada.startOf([ben]);
      const removed = [{ account: ben.account, device: ben.device }];
      const body = changeOf(sendNumber, { epoch, invitation, removed, isRenewal: false });
      return ada.post(`/chat-queues/${chat}/changes`, body);
    };
    // One device out and in again: the kind that was never counted.
    await ada.took(await rejoin(1, 8));
    await refused(await rejoin(2, 9), 'later');
    // The other one has a number of their own.
    await ben.took(await ben.post(`/chat-queues/${chat}/changes`, changeOf(9, { epoch: 2 })));
  });

  it('come with so many requests of one person to be taken in again, and repeating one is free', async () => {
    const { ben, chat } = await chatting();
    await counted(inChatKey(ben, chat, 'rejoin'), REJOINS_PER_DAY - 1);
    const ask = () => ben.post(`/chat-queues/${chat}/rejoin`, { package: ben.onePackage() });
    await ben.took(await ask());
    await ben.took(await ask());
    // Taken in, and lost once more.
    await testApp.deps.db.execute(sql`update chat_cursors set rejoin_package = null`);
    await refused(await ask(), 'later');
  });

  it('never keep somebody from the change that has to come before they can write', async () => {
    const { ada, ben, chat } = await chatting();
    await counted(inChatKey(ada, chat, 'change'), CHANGES_PER_DAY);
    await counted(inChatKey(ben, chat, 'change'), CHANGES_PER_DAY);
    const path = `/chat-queues/${chat}/changes`;
    await refused(await ada.post(path, changeOf(8)), 'later');
    // Ben starts over on another phone, so the old one has to leave the group.
    const phone = await ben.another();
    const entry = phone.entry({ identity: hashOfText(some()) });
    await phone.took(await phone.post('/chat-devices/reset', { entry }));
    const [queue] = await ada.chats();
    const lists = queue?.lists ?? 0;
    const text = () => ({ ...ada.text(undefined, 2).body, sendNumber: 20, lists });
    await refused(
      await ada.post(`/chat-queues/${chat}/texts`, { ...text(), epoch: 1 }),
      'members_changed',
    );
    const removed = [{ account: ben.account, device: ben.device }];
    const due = changeOf(9, { removed, lists, isRenewal: false });
    await ada.took(await ada.post(path, due));
    await ada.took(await ada.post(`/chat-queues/${chat}/texts`, text()));
    await refused(await ada.post(path, changeOf(21, { epoch: 2, lists })), 'later');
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

  it('are counted by numbers that name the account or nobody, and never a chat', async () => {
    const { ada, ben, chat } = await chatting();
    await ada.took(await ada.post(`/chat-queues/${chat}/changes`, changeOf(8)));
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    const keys = rows.map(({ key }) => key);
    expect(keys.join()).not.toContain(chat);
    const about = keys.filter((key) => key.startsWith('cm:'));
    expect(about).toEqual([inChatKey(ada, chat, 'change')]);
    expect(about.join()).not.toContain(ada.account);
    expect(about.join()).not.toContain(ben.account);
  });

  it('are counted when they are refused too, and are not written before the chat is known', async () => {
    const eve = await TestPhone.ready(testApp);
    const { db } = testApp.deps;
    const sizeOf = async () => {
      const [row] = await db.execute<{ bytes: string }>(
        sql`select pg_total_relation_size('chat_tree_pieces')::text as bytes`,
        'objects',
      );
      return Number(row?.bytes);
    };
    const key = userKey(eve.account, 'protected_kb', '1d');
    const [size, used] = [await sizeOf(), await counted(key, 0)];
    const pieces = Array.from({ length: 14 }, () => some(32_000));
    const tree = pieces.map((piece) => hashOfText(piece));
    const start = eve.startOf([await TestPhone.ready(testApp)]);
    const invitation = { ...start.invitation, pieces, tree };
    const chat = randomUUID();
    const change = changeOf(3, { invitation });
    await refused(await eve.post(`/chat-queues/${chat}/changes`, change), 'not_found');
    const period = { ...start, invitation, period: 2, previousPlace: 1, text: null };
    await refused(await eve.post(`/chat-queues/${chat}/periods`, period), 'not_found');
    const begun = { chat, kind: 'dm', person: randomUUID(), room: null };
    await refused(
      await eve.post('/protected-chats', { ...begun, start: { ...start, invitation, text: null } }),
      'not_found',
    );
    expect(await sizeOf()).toBe(size);
    expect((await counted(key, 0)) - used).toBeGreaterThan(3 * 580);
  });

  it('are counted without holding anybody up while a write goes on', async () => {
    const { ada, chat } = await chatting();
    const { db } = testApp.deps;
    const key = userKey(ada.account, 'protected_kb', '1d');
    const before = await counted(key, 0);
    let sending: Promise<TestResponse> | null = null;
    await getTestDb().transaction(async (tx) => {
      // Somebody else holds the chat, so the write waits.
      await tx.execute(sql`select 1 from chat_queues where id = ${chat}::uuid for update`);
      sending = ada.post(`/chat-queues/${chat}/texts`, ada.text().body);
      await expect
        .poll(async () => {
          const [row] = await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from pg_locks where not granted
                and pg_backend_pid() = any(pg_blocking_pids(pid))`,
            'objects',
          );
          return row?.n ?? 0;
        })
        .toBeGreaterThan(0);
      expect(await counted(key, 0)).toBeGreaterThan(before);
      await db.execute(sql`select 1 from rate_limits where key = ${key} for update nowait`);
    });
    await ada.took(await (sending as unknown as Promise<TestResponse>));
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

  it('lose no second key to a request that is sent again because its answer was lost', async () => {
    testApp.deps.clock.leaveOfDay(20 * 60_000); // an answer is kept for a quarter of an hour, and its count for the day
    const [ada, ben, eve] = [
      await TestPhone.ready(testApp),
      await TestPhone.ready(testApp),
      await TestPhone.ready(testApp),
    ];
    const { db, clock } = testApp.deps;
    const refOf = ({ account, device }: TestPhone) => ({ account, device });
    const [adas, bens] = [refOf(ada), refOf(ben)];
    const body = { chat: null, devices: [adas, bens], request: randomUUID() };
    type Given = { packages: unknown[] };
    const take = (by: TestPhone, change: object = {}) =>
      by.post('/chat-packages', { ...body, ...change });
    const keysOf = async (one: TestPhone): Promise<number> =>
      db.$count(chatKeyPackages, eq(chatKeyPackages.deviceId, one.device));
    const before = await keysOf(ada);

    // Two at once, and more after them: one answer, one key of each, one of the three of the day.
    const [one, two] = await Promise.all([take(eve), take(eve)]);
    const first = await eve.took<Given>(one);
    expect(first.packages).toHaveLength(2);
    expect(await eve.took(two)).toEqual(first);
    clock.advance(15 * 60_000 - 1);
    for (let n = 0; n < CLAIMS_PER_DAY + 1; n += 1) {
      expect(await eve.took(await take(eve, { devices: [bens, adas] }))).toEqual(first);
    }
    expect(await keysOf(ada)).toBe(before - 1);

    // What is kept names nobody and cannot be read without the id.
    const [row, ...more] = await db.select().from(chatKeyClaims);
    expect(more).toEqual([]);
    const plain = `${row?.mark ?? ''} ${Buffer.from(row?.answer ?? []).toString('latin1')}`;
    for (const { account, device } of [ada, ben, eve]) {
      expect(plain).not.toContain(account);
      expect(plain).not.toContain(device);
    }
    expect(plain).not.toContain(body.request);

    // The id is of no use to anybody else, nor to the same one for something else.
    const theirs = await ben.took<Given>(await take(ben));
    const other = await eve.took<Given>(await take(eve, { devices: [adas] }));
    for (const taken of [...theirs.packages, ...other.packages]) {
      expect(first.packages).not.toContainEqual(taken);
    }

    // Keys of the own devices are not counted, so an answer with nothing else is not kept.
    const own = await eve.took<Given>(await take(eve, { devices: [refOf(eve)] }));
    expect(own.packages).toHaveLength(1);
    expect(await db.$count(chatKeyClaims)).toBe(3);

    // After its time it is a new one, which counts: the third for Ada.
    clock.advance(1);
    const third = await eve.took<Given>(await take(eve));
    expect(third).not.toEqual(first);
    await refused(await take(eve, { request: randomUUID() }), 'later');
    // A request that was refused leaves nothing, and the one before it is still answered.
    expect(await db.$count(chatKeyClaims)).toBe(3);
    expect(await eve.took(await take(eve))).toEqual(third);
    // Whether somebody may ask is looked at each time.
    await insertBlock(db, { blockerId: ada.account, blockedId: eve.account });
    await refused(await take(eve), 'not_found');
  });

  it('may be asked for again while there are none, and that takes none of the three', async () => {
    const { db } = testApp.deps;
    const [ada, eve] = [await TestPhone.signedIn(testApp), await TestPhone.ready(testApp)];
    // On its list, and its keys come a moment later.
    await ada.took(await ada.post('/chat-devices/entries', ada.firstEntry()));
    const body = { chat: null, devices: [{ account: ada.account, device: ada.device }] };
    const request = randomUUID();
    const take = (more: object = {}) => eve.post('/chat-packages', { ...body, ...more });
    const none = { packages: [] };
    for (let n = 0; n < CLAIMS_PER_DAY + 1; n += 1) {
      expect(await eve.took(await take())).toEqual(none);
    }
    // The same request looks anew each time, also two of it at once.
    for (const answer of await Promise.all([take({ request }), take({ request })])) {
      expect(await eve.took(answer)).toEqual(none);
    }
    expect(await db.$count(chatKeyClaims)).toBe(0);

    await ada.took(await ada.post('/chat-devices/packages', ada.packages(5)));
    const first = await eve.took<{ packages: unknown[] }>(await take({ request }));
    expect(first.packages).toHaveLength(1);
    expect(await eve.took(await take({ request }))).toEqual(first);
    for (let n = 1; n < CLAIMS_PER_DAY; n += 1) {
      expect(await eve.took(await take())).not.toEqual(none);
    }
    await refused(await take(), 'later');
  });

  it('cannot be asked for without end while there are none, and cost no keys that come', async () => {
    const [ada, eve] = [await TestPhone.signedIn(testApp), await TestPhone.ready(testApp)];
    await ada.took(await ada.post('/chat-devices/entries', ada.firstEntry()));
    const devices = [{ account: ada.account, device: ada.device }];
    const take = () => eve.post('/chat-packages', { chat: null, devices });
    expect(EMPTY_CLAIMS_PER_DAY).toBe(30);
    for (let n = 0; n < EMPTY_CLAIMS_PER_DAY; n += 1) {
      expect(await eve.took(await take())).toEqual({ packages: [] });
      // The limit by the minute is another one.
      testApp.deps.clock.advance(10_000);
    }
    const answer = await take();
    expect(answer.headers.get('retry-after')).not.toBeNull();
    await refused(answer, 'later');
    await ada.took(await ada.post('/chat-devices/packages', ada.packages(5)));
    const taken = await eve.took<{ packages: unknown[] }>(await take());
    expect(taken.packages).toHaveLength(1);
  });

  it('are given to a client from before, which sends no id with its request', async () => {
    const [ada, eve] = [await TestPhone.signedIn(testApp), await TestPhone.ready(testApp)];
    await ada.took(await ada.post('/chat-devices/entries', ada.firstEntry()));
    const sent: unknown[] = [];
    const never = () => Promise.reject(new Error('Not asked for here.'));
    const post = httpPost(
      {
        request: async ({ path, body }) => {
          // The client of now names each request: one from before did not.
          const { request, ...asBefore } = body as { request: string };
          expect(request).toMatch(/^[0-9a-f-]{36}$/u);
          sent.push(asBefore);
          const answer = await eve.post(path, asBefore);
          if (answer.status !== 200) {
            const { error } = await answer.json<{ error: { code: string } }>();
            const after = Number(answer.headers.get('retry-after'));
            throw new ServerRefusal(answer.status, error.code, after);
          }
          return answer.json();
        },
        download: never,
        accept: never,
        block: never,
        now: () => Math.floor(testApp.deps.clock.now().getTime() / 1_000),
        later: () => () => undefined,
      },
      () => eve,
    );
    const devices = [{ account: ada.account, device: ada.device }];
    // It asks three times a day at most, and looks again when there was nothing.
    expect(await post.packages(null, devices, randomUUID())).toEqual([]);
    expect(await post.packages(null, devices, randomUUID())).toEqual([]);
    await ada.took(await ada.post('/chat-devices/packages', ada.packages(5)));
    for (let n = 0; n < CLAIMS_PER_DAY; n += 1) {
      expect(await post.packages(null, devices, randomUUID())).toMatchObject(devices);
    }
    // Another device of the same person hears the same word as ever, and how long it lasts.
    const refusal = await post
      .packages(null, devices, randomUUID())
      .catch((error: unknown) => error);
    expect(refusal).toMatchObject({ code: 'later' });
    expect((refusal as { afterSeconds: number }).afterSeconds).toBeGreaterThan(0);
    expect(new Set(sent.map((body) => JSON.stringify(body)))).toEqual(
      new Set([JSON.stringify({ chat: null, devices })]),
    );
  });

  it('say no more by an empty answer than by a full one, and nothing to who is blocked', async () => {
    const { db, clock } = testApp.deps;
    const [ada, ben, eve] = [
      await TestPhone.signedIn(testApp),
      await TestPhone.ready(testApp),
      await TestPhone.ready(testApp),
    ];
    await ada.took(await ada.post('/chat-devices/entries', ada.firstEntry()));
    const ask = async (account: string, device: string) =>
      eve.post('/chat-packages', { chat: null, devices: [{ account, device }] });
    const none = { packages: [] };
    // A device without keys is like one that is on no list, or on that of somebody else.
    for (const [account, device] of [
      [ada.account, ada.device],
      [ada.account, randomUUID()],
      [ada.account, ben.device],
    ] as const) {
      expect(await eve.took(await ask(account, device))).toEqual(none);
    }
    // Whom somebody asks for counts among the fifty of the day with an empty answer too, and once.
    const people = userKey(eve.account, 'claimed_people', '1d');
    expect(await countWindow(db, people, '1d', clock.now(), 0)).toBe(1);
    await ada.took(await ada.post('/chat-devices/packages', ada.packages(5)));
    expect(await eve.took(await ask(ada.account, ada.device))).not.toEqual(none);
    expect(await countWindow(db, people, '1d', clock.now(), 0)).toBe(1);

    // Blocked: with keys, without, and for somebody who is not there it is one answer.
    await insertBlock(db, { blockerId: ada.account, blockedId: eve.account });
    await insertBlock(db, { blockerId: ben.account, blockedId: eve.account });
    await db.delete(chatKeyPackages).where(eq(chatKeyPackages.deviceId, ada.device));
    const said = new Set<string>();
    for (const [account, device] of [
      [ada.account, ada.device],
      [ben.account, ben.device],
      [randomUUID(), randomUUID()],
    ] as const) {
      const answer = await ask(account, device);
      expect(answer.status).toBe(404);
      const { error } = await answer.json<{ error: { code: string; message: string } }>();
      said.add(`${error.code} ${error.message}`);
    }
    expect(said.size).toBe(1);
  });

  it('are left out where no answer can carry them, once the write is over', async () => {
    const [ada, eve] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const { db, logger } = testApp.deps;
    const { element } = ProtectedClaimedSchema.shape.packages;
    const unsayable = element.safeParse(null);
    const check = vi.spyOn(element, 'safeParse').mockReturnValue(unsayable);
    // The schema is that of every test here.
    onTestFinished(() => {
      check.mockRestore();
    });
    // An alert goes over a connection of its own, and no write may wait for one.
    let open = 0;
    const openAtAlert: number[] = [];
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementation(async (...given) => {
      open += 1;
      try {
        return await transaction(...given);
      } finally {
        open -= 1;
      }
    });
    vi.spyOn(logger, 'error').mockImplementation(() => {
      openAtAlert.push(open);
    });
    const devices = [{ account: ada.account, device: ada.device }];
    const body = { chat: null, devices, request: randomUUID() };
    for (let n = 0; n < 2; n += 1) {
      expect(await eve.took(await eve.post('/chat-packages', body))).toEqual({ packages: [] });
    }
    expect(openAtAlert).toEqual([0, 0]);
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

  it('have a recovery key or not, and only their owner is told', async () => {
    const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const own = async () => ada.took<{ hasRecoveryKey?: boolean }>(await ada.get('/chat-devices'));
    expect(await own()).toMatchObject({ hasRecoveryKey: false });
    // No route takes such an entry before recovery is open.
    await testApp.deps.db.execute(
      sql`update chat_identities set has_recovery_key = true
          where account_id = ${ada.account}::uuid`,
    );
    expect(await own()).toMatchObject({ hasRecoveryKey: true });
    const people = [{ account: ada.account, known: 0, identity: null }];
    const { lists } = await ben.took<{ lists: object[] }>(
      await ben.post('/chat-identities', { people, handles: false }),
    );
    expect(lists).toHaveLength(1);
    expect(JSON.stringify(lists)).not.toContain('hasRecoveryKey');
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

  it('are changed forty times a day for an account, though each change names another device', async () => {
    const eve = await TestPhone.ready(testApp);
    let [by, previous] = [eve.device, hashOfText(eve.firstEntry().entry)];
    let answer: TestResponse | null = null;
    // The first entry was one.
    for (let number = 2; number <= ENTRIES_OF_ACCOUNT_PER_DAY + 1; number += 1) {
      testApp.deps.clock.advance(7_000);
      const device = randomUUID();
      const entry = eve.entry({ number, previous, action: 'replace', by, device });
      answer = await eve.post('/chat-devices/entries', {
        entry,
        expected: number - 1,
        device: null,
      });
      if (number <= ENTRIES_OF_ACCOUNT_PER_DAY) {
        await eve.took(answer);
        [by, previous] = [device, hashOfText(entry)];
      }
    }
    expect(ENTRIES_OF_ACCOUNT_PER_DAY).toBe(40);
    await refused(answer as TestResponse, 'daily_limit_reached');
    // Starting over stays open.
    testApp.deps.clock.advance(60_000);
    const phone = await eve.another();
    const anew = phone.entry({ identity: hashOfText(some()) });
    await phone.took(await phone.post('/chat-devices/reset', { entry: anew }));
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

describe('somebody who was turned away', () => {
  it('and is blocked sees no device, takes no keys, stirs nothing and finds no chat', async () => {
    const { ada, ben, chat } = await chatting();
    const devices = [{ account: ben.account, device: ben.device }];
    const people = [{ account: ben.account, known: 0, identity: null }];
    const tries = async () => {
      const again = { package: ada.onePackage() };
      const lists = await ada.took<{ lists: unknown[] }>(
        await ada.post('/chat-identities', { people, handles: false }),
      );
      return {
        lists: lists.lists.length,
        chats: (await ada.chats()).length,
        keys: (await ada.post('/chat-packages', { chat, devices })).status,
        people: (await ada.get(`/chat-queues/${chat}/people`)).status,
        rejoin: (await ada.post(`/chat-queues/${chat}/rejoin`, again)).status,
      };
    };
    const open = { lists: 1, chats: 1, keys: 200, people: 200, rejoin: 204 };
    expect(await tries()).toEqual(open);
    const { db } = testApp.deps;
    await insertBlock(db, { blockerId: ben.account, blockedId: ada.account });
    expect(await tries()).toEqual({ lists: 0, chats: 0, keys: 404, people: 404, rejoin: 404 });
    await db.execute(sql`delete from blocks where blocker_id = ${ben.account}::uuid`);
    expect(await tries()).toEqual(open);
  });

  it('by a decline finds everything as with one who has not answered', async () => {
    const eve = await TestPhone.ready(testApp);
    const asked = async () => {
      const other = await TestPhone.ready(testApp);
      const { chat, conversationId, status } = await eve.took<Record<string, string>>(
        await eve.post('/protected-chats', eve.chatWith(other).chat),
      );
      return { other, chat: chat ?? '', conversationId: conversationId ?? '', status };
    };
    const tries = async ({ other, chat }: Awaited<ReturnType<typeof asked>>) => {
      const first = eve.text();
      const answers = [
        await eve.post(`/chat-queues/${chat}/texts`, first.body),
        await eve.post(`/chat-queues/${chat}/texts`, eve.text().body),
        await eve.post(`/chat-queues/${chat}/texts`, eve.text().body),
        await eve.post(`/chat-queues/${chat}/changes`, changeOf(90)),
        await eve.post('/protected-chats', eve.chatWith(other).chat),
      ];
      const codes = await Promise.all(
        answers.map(async (answer) => {
          const body = await answer.json<{ error?: { code: string } }>();
          return `${String(answer.status)} ${body.error?.code ?? ''}`;
        }),
      );
      const state = await eve.took<{ stored: boolean }>(
        await eve.get(`/messages/${first.body.message}/state`),
      );
      const [shown] = (await eve.chats()).filter((one) => one.chat === chat);
      const same = { ...shown, chat: '', conversationId: '', person: '' };
      return { codes, stored: state.stored, same };
    };
    const [waits, declined] = [await asked(), await asked()];
    const { other, conversationId } = declined;
    await other.took(await other.post(`/conversations/${conversationId}/decline`));
    const answer = await tries(waits);
    expect(await tries(declined)).toEqual(answer);
    expect(answer.codes).toContain('422 awaiting_reply');
  });
});

describe('a lost device', () => {
  it('leaves its chats whatever the switch of messages says, which stops no text either', async () => {
    const { ada, chat } = await chatting();
    await getTestDb().execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
    try {
      await ada.took(await ada.post(`/chat-queues/${chat}/texts`, ada.text().body));
      await ada.took(await ada.post(`/chat-queues/${chat}/changes`, changeOf(9)));
    } finally {
      await getTestDb().execute(sql`update app_flags set enabled = true where key = 'dms_open'`);
    }
  });

  it('is told apart from an entry of a device whose clock runs ahead, on each way onto a list', async () => {
    const ada = await TestPhone.signedIn(testApp);
    const now = Math.floor(testApp.deps.clock.now().getTime() / 1000);
    const ahead = { time: now + 2 * 86_400 };
    const first = { ...ada.firstEntry(), entry: ada.entry(ahead) };
    await refused(await ada.post('/chat-devices/entries', first), 'list_ahead');
    await ada.took(await ada.post('/chat-devices/entries', ada.firstEntry()));

    const { path, answer } = await asking(ada);
    const next = { number: 2, previous: hashOfText(ada.firstEntry().entry) };
    const request = path.slice(path.lastIndexOf('/') + 1);
    const device = randomUUID();
    const added = ada.entry({ ...next, ...ahead, action: 'add', device, request });
    await refused(await ada.post(path, { ...answer, entry: added }), 'list_ahead');

    const phone = await ada.another();
    const anew = { identity: hashOfText(some()), ...ahead };
    await refused(
      await phone.post('/chat-devices/reset', { entry: phone.entry(anew) }),
      'list_ahead',
    );
  });

  it('is told apart from a list that has all its entries', async () => {
    const ada = await TestPhone.ready(testApp);
    const hash = fakeHash('entry 256');
    const [row] = await testApp.deps.db.execute<{ identity: string }>(
      sql`select encode(identity, 'hex') as identity from chat_identities
          where account_id = ${ada.account}::uuid`,
      'objects',
    );
    const entry = { number: 256, identity: row?.identity };
    const state = fakeBytes({ devices: [{ device: ada.device }], last: { entry, hash } });
    await testApp.deps.db.execute(
      sql`update chat_identities
          set list_number = 256, list_hash = decode(${hash}, 'hex'),
              list_state = decode(${state.toString('hex')}, 'hex')
          where account_id = ${ada.account}::uuid`,
    );
    const next = ada.entry({ number: 257, previous: hash, action: 'remove' });
    const body = { entry: next, expected: 256, device: null };
    await refused(await ada.post('/chat-devices/entries', body), 'list_full');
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
      await refused(answer, 'chat_protected');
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
