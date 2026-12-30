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
  PERIODS_PER_DAY,
  WRITTEN_KB_PER_DAY,
} from '../../services/protected/limits.ts';
import { fakePackage } from '../../testing/fakes/signature-checks.ts';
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

/** Two in a chat that both have said yes to. */
async function chatting() {
  const [ada, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
  const { chat, conversationId } = await ada.took<{ chat: string; conversationId: string }>(
    await ada.post('/protected-chats', ada.chatWith(ben).chat),
  );
  await ben.took(await ben.post(`/conversations/${conversationId}/accept`));
  return { ada, ben, chat, conversationId };
}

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
    const lines = testApp.logs.filter(
      ({ parsed }) => parsed['event'] === 'protected.chat_left_out',
    );
    expect(lines).toMatchObject([{ parsed: { level: 'error', chat: wrong } }]);
    expect(JSON.stringify(lines)).not.toContain(ada.account);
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
  const change = (sendNumber: number, fields: Record<string, unknown> = {}) => ({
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
      const body = change(sendNumber, { epoch, invitation, removed, isRenewal: false });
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
      await ada.post(`/chat-queues/${chat}/changes`, change(20)),
      'daily_limit_reached',
    );
    await refused(await ada.post('/chat-devices/packages', ada.packages(1)), 'daily_limit_reached');
    expect(await stored('chat_envelopes')).toBe(kept);
    // It is the account that stops, not the chat.
    await ben.took(await ben.post(`/chat-queues/${chat}/texts`, ben.text().body));
  });

  it('are counted by a number beside the chat and by one beside the account, never both', async () => {
    const { ada, ben, chat } = await chatting();
    await ada.took(await ada.post(`/chat-queues/${chat}/changes`, change(8)));
    const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
    const about = rows.map(({ key }) => key).filter((key) => key.includes(chat));
    expect(about).toEqual([`chat:${chat}:change:1d`]);
    expect(about.join()).not.toContain(ada.account);
    expect(about.join()).not.toContain(ben.account);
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
