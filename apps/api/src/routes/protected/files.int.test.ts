import { randomBytes, randomUUID } from 'node:crypto';
import {
  fetchPresignedGet,
  getTestDb,
  insertBlock,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import { SEALED_FILE_MAX_BYTES } from '@citizenrun/shared';
import type { ProtectedFileLinks, ProtectedFileTicket } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  chatting,
  closeEverySwitch,
  openProtected,
  refused,
  two,
} from '../../testing/protected-chats.ts';
import { TestPhone } from '../../testing/protected-phone.ts';

// Encrypted files of protected chats: from the device to the store of objects, and to the other one.

const TYPE = 'application/octet-stream';
let testApp: TestApp;

const turn = (key: string, enabled: boolean) =>
  getTestDb().execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
/** How much of today an account has used, by number and in kilobytes. */
const countedOf = async (phone: TestPhone): Promise<[number, number]> => {
  const rows = await getTestDb().execute<{ key: string; count: number }>(
    sql`select key, count from rate_limits where key like ${`u:${phone.account}:sealed_%`}`,
    'objects',
  );
  const of = (what: string) => rows.find(({ key }) => key.includes(what))?.count ?? 0;
  return [of('sealed_files'), of('sealed_kb')];
};
const rowsOf = async (): Promise<number> => {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from chat_sealed_files`,
    'objects',
  );
  return row?.n ?? 0;
};

beforeEach(async () => {
  await openProtected(true);
  await turn('protected_files', true);
  testApp = await createTestApp();
});

type Row = {
  state: string;
  account_id: string | null;
  queue_id: string | null;
  object_key: string;
};
const rowOf = async (file: string): Promise<Row | undefined> => {
  const [row] = await getTestDb().execute<Row>(
    sql`select state, account_id, queue_id, object_key from chat_sealed_files
        where id = ${file}::uuid`,
    'objects',
  );
  return row;
};
const ask = (phone: TestPhone, chat: string | null, sealedBytes: number) =>
  phone.post('/chat-files', { chat, sealedBytes });
const send = (ticket: ProtectedFileTicket, bytes: Uint8Array) =>
  uploadWithPolicy(ticket.upload as Parameters<typeof uploadWithPolicy>[0], bytes, TYPE);
/** A file that has arrived. */
async function uploaded(phone: TestPhone, chat: string | null, bytes: Uint8Array): Promise<string> {
  const ticket = await phone.took<ProtectedFileTicket>(await ask(phone, chat, bytes.length));
  expect((await send(ticket, bytes)).status).toBeLessThan(300);
  return ticket.file;
}
const textWith = (phone: TestPhone, files: string[]) => ({ ...phone.text().body, files });
const linksOf = async (phone: TestPhone, files: string[]) =>
  (await phone.took<ProtectedFileLinks>(await phone.post('/chat-files/links', { files }))).links;

describe('a file of a protected chat', () => {
  it('goes to the other one as it was sent, and nobody is noted as its author', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const bytes = randomBytes(3_000);
    const file = await uploaded(ann, chat, bytes);
    expect(await rowOf(file)).toMatchObject({ state: 'uploading', account_id: ann.account });
    // Nobody gets it before a text names it, not even the other one.
    expect(await linksOf(ben, [file])).toEqual([]);
    const path = `/chat-queues/${chat}/texts`;
    const body = textWith(ann, [file]);
    const place = await ann.took(await ann.post(path, body));
    expect(await rowOf(file)).toMatchObject({ state: 'used', account_id: null, queue_id: chat });
    expect(await ann.took(await ann.post(path, body))).toEqual(place);
    for (const phone of [ann, ben]) {
      const [link] = await linksOf(phone, [file, randomUUID()]);
      expect(link?.file).toBe(file);
      expect(link?.url).not.toContain(file);
      const answer = await fetchPresignedGet(link?.url ?? '');
      expect(answer.headers.get('content-type')).toBe(TYPE);
      expect(answer.headers.get('content-disposition')).toBe('attachment');
      expect(Buffer.from(answer.body)).toEqual(bytes);
    }
    const asked = testApp.logs.filter(({ parsed }) => parsed['route'] === '/v1/chat-files');
    expect(asked).not.toHaveLength(0);
    // The time of the row would lead from such a line to the chat.
    expect(JSON.stringify(asked)).not.toContain(ann.account);
    const log = JSON.stringify(testApp.logs.map(({ parsed }) => parsed));
    expect(log).not.toContain(file);
    expect(log).not.toContain((await rowOf(file))?.object_key);
  });

  it('has the size that was said, to the byte, and no other', async () => {
    const { ann, chat } = await chatting(testApp);
    const ticket = await ann.took<ProtectedFileTicket>(await ask(ann, chat, 100));
    for (const size of [99, 101]) {
      expect((await send(ticket, randomBytes(size))).status).toBe(400);
    }
    const path = `/chat-queues/${chat}/texts`;
    await refused(await ann.post(path, textWith(ann, [ticket.file])), 'upload_invalid');
    for (const size of [0, 15, SEALED_FILE_MAX_BYTES + 1]) {
      await refused(await ask(ann, chat, size), 'invalid_request');
    }
    expect((await ask(ann, chat, SEALED_FILE_MAX_BYTES)).status).toBe(200);
  });

  it('is of who uploaded it until it is sent, and goes once', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const file = await uploaded(ann, null, randomBytes(20));
    const path = `/chat-queues/${chat}/texts`;
    await refused(await ben.post(path, textWith(ben, [file])), 'upload_invalid');
    await ann.took(await ann.post(path, textWith(ann, [file])));
    await refused(await ann.post(path, textWith(ann, [file])), 'upload_invalid');
    // Of the chat of others nothing can be named.
    const eve = await TestPhone.ready(testApp);
    await refused(await ask(eve, chat, 20), 'not_found');
    expect(await linksOf(eve, [file])).toEqual([]);
    const { chat: other } = eve.chatWith(ann);
    const mine = await uploaded(ann, chat, randomBytes(20));
    await refused(
      await eve.post('/protected-chats', {
        ...other,
        start: { ...other.start, text: textWith(eve, [mine]) },
      }),
      'upload_invalid',
    );
  });

  it('is counted before anything is held, and stays counted when it is refused', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const eve = await TestPhone.ready(testApp);
    const before = await rowsOf();
    await refused(await ask(eve, chat, 20_480), 'not_found');
    expect(await countedOf(eve)).toEqual([1, 20]);
    await insertBlock(getTestDb(), { blockerId: ben.account, blockedId: ann.account });
    await refused(await ask(ann, chat, 20_480), 'not_found');
    expect(await countedOf(ann)).toEqual([1, 20]);
    expect(await rowsOf()).toBe(before);
    // A session without a device uses up nothing of what the devices of its account may do.
    const bare = await eve.another();
    await refused(await ask(bare, null, 20_480), 'device_not_active');
    expect(await countedOf(eve)).toEqual([1, 20]);
  });

  it('is one more of the day when a text names it before it has arrived', async () => {
    const { ann, chat } = await chatting(testApp);
    const { file } = await ann.took<ProtectedFileTicket>(await ask(ann, chat, 1_024));
    const path = `/chat-queues/${chat}/texts`;
    await refused(await ann.post(path, textWith(ann, [file])), 'upload_invalid');
    expect(await countedOf(ann)).toEqual([2, 1]);
    await getTestDb().execute(
      sql`update rate_limits set count = 500 where key = ${`u:${ann.account}:sealed_files:1d`}`,
    );
    await refused(await ann.post(path, textWith(ann, [file])), 'daily_limit_reached');
  });

  it('can be told by nothing but its size: no name and no kind is taken', async () => {
    const { ann, chat } = await chatting(testApp);
    for (const said of [{ name: 'a' }, { kind: 'photo' }, { type: 'image/jpeg' }, { width: 1 }]) {
      const body = { chat, sealedBytes: 20, ...said };
      await refused(await ann.post('/chat-files', body), 'invalid_request');
    }
    const ticket = await ann.took<ProtectedFileTicket>(await ask(ann, chat, 20));
    const form = ticket.upload as Parameters<typeof uploadWithPolicy>[0];
    expect((await uploadWithPolicy(form, randomBytes(20), 'image/jpeg')).status).toBe(403);
  });

  it('is in no request, whoever has declined it or not', async () => {
    const { ann, ben } = await two(testApp);
    const start = ann.chatWith(ben).chat;
    const begun = await uploaded(ann, null, randomBytes(20));
    const withFile = {
      ...start,
      start: { ...start.start, text: { ...start.start.text, files: [begun] } },
    };
    await refused(await ann.post('/protected-chats', withFile), 'request_text_only');
    const { chat, conversationId } = await ann.took<{ chat: string; conversationId: string }>(
      await ann.post('/protected-chats', start),
    );
    const next = async () => ann.post(`/chat-queues/${chat}/texts`, textWith(ann, [begun]));
    const before = await rowsOf();
    for (const isDeclined of [false, true]) {
      if (isDeclined) {
        await ben.took(await ben.post(`/conversations/${conversationId}/decline`));
      }
      await refused(await next(), 'request_text_only');
      // No place is held for one that could not be sent.
      await refused(await ask(ann, chat, 20), 'request_text_only');
    }
    expect(await rowsOf()).toBe(before);
    // It was not used up by the tries.
    expect(await rowOf(begun)).toMatchObject({ state: 'ready', account_id: ann.account });
  });

  it('is out of reach once it was taken back, and for both once one blocks the other', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const [first, second] = [
      await uploaded(ann, chat, randomBytes(20)),
      await uploaded(ann, chat, randomBytes(20)),
    ];
    const { token, body } = ann.text();
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, { ...body, files: [first] }));
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, textWith(ann, [second])));
    expect(await linksOf(ben, [first, second])).toHaveLength(2);
    await ann.took(
      await ann.post(`/chat-queues/${chat}/removals`, { message: body.message, token }),
    );
    expect((await linksOf(ben, [first, second])).map(({ file }) => file)).toEqual([second]);
    await insertBlock(getTestDb(), { blockerId: ben.account, blockedId: ann.account });
    expect([await linksOf(ann, [second]), await linksOf(ben, [second])]).toEqual([[], []]);
  });

  it('is for a device, and no switch stops it from the first file on', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const bare = await ann.another();
    await refused(await ask(bare, chat, 20), 'device_not_active');
    await refused(
      await bare.post('/chat-files/links', { files: [randomUUID()] }),
      'device_not_active',
    );
    // Before the first one its own switch is asked, and that of uploads is not.
    await turn('protected_files', false);
    await refused(await ask(ann, chat, 20), 'uploads_paused');
    await turn('protected_files', true);
    await turn('uploads_open', false);
    testApp.deps.clock.advance(60_000);
    const path = `/chat-queues/${chat}/texts`;
    const body = textWith(ann, [await uploaded(ann, chat, randomBytes(20))]);
    const place = await ann.took(await ann.post(path, body));

    await closeEverySwitch();
    testApp.deps.clock.advance(60_000);
    expect(await ann.took(await ann.post(path, body))).toEqual(place);
    expect(await linksOf(ben, body.files)).toHaveLength(1);
    const next = await uploaded(ben, chat, randomBytes(20));
    await ben.took(await ben.post(path, textWith(ben, [next])));
    expect(await linksOf(ann, [next])).toHaveLength(1);
    const { flags } = await ann.took<{ flags: Record<string, unknown> }>(await ann.get('/me'));
    expect(flags['protectedFiles']).toEqual({ enabled: true, message: null });
  });

  it('counts for its account, by number and by bytes, and a new account has less', async () => {
    const { ann, chat } = await chatting(testApp);
    const size = 200 * 1024 * 1024;
    const fresh = await TestPhone.ready(testApp, { createdAt: testApp.deps.clock.now() });
    expect((await ask(fresh, null, size)).status).toBe(200);
    const over = await ask(fresh, null, size);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    await refused(over, 'daily_limit_reached');
    // What is too much for today takes nothing of the bytes that are left, but it was one more try.
    expect(await countedOf(fresh)).toEqual([2, size / 1024]);
    expect((await ask(fresh, null, size / 2)).status).toBe(200);
    for (let time = 0; time < 5; time += 1) {
      expect((await ask(ann, chat, size)).status).toBe(200);
    }
    await refused(await ask(ann, chat, size), 'daily_limit_reached');
    const many = await TestPhone.ready(testApp);
    await getTestDb().execute(
      sql`insert into rate_limits (key, window_start, count)
          select replace(key, ${ann.account}, ${many.account}), window_start, 499
          from rate_limits where key = ${`u:${ann.account}:sealed_files:1d`}`,
    );
    expect((await ask(many, null, 20)).status).toBe(200);
    await refused(await ask(many, null, 20), 'daily_limit_reached');
  });
});
