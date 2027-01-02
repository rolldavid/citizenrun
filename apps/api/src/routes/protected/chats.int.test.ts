import { randomUUID } from 'node:crypto';
import { conversations } from '@citizenrun/db';
import {
  captureOsEvents,
  getTestDb,
  idAt,
  insertConversation,
  insertBlock,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  asking,
  chatting,
  closeEverySwitch,
  openProtected,
  refused,
  two,
  waiting,
} from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some } from '../../testing/protected-phone.ts';

// Protected chats over their routes: two people, and what waits for them.

const handleOf = async (account: string): Promise<string> => {
  const [row] = await getTestDb().execute<{ handle: string }>(
    sql`select handle from users where id = ${account}::uuid`,
    'objects',
  );
  return row?.handle ?? '';
};

const turnLinking = (enabled: boolean) =>
  getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'protected_linking'`,
  );

let testApp: TestApp;
let capture: OsEventCapture;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
  capture = await captureOsEvents(testApp.deps.db);
});
afterEach(() => capture.stop());

describe('the switch', () => {
  it('closes every route while it is off, and readable messages go on', async () => {
    await openProtected(false);
    const [ann, ben] = [await TestPhone.signedIn(testApp), await TestPhone.signedIn(testApp)];
    await refused(await ann.get('/chat-devices'), 'protected_paused');
    await refused(await ann.post('/chat-devices/entries', ann.firstEntry()), 'protected_paused');
    await refused(await ann.get('/chat-queues'), 'protected_paused');
    const message = { id: idAt(testApp.deps.clock.now()), body: 'Hello there' };
    const started = await ann.post('/conversations', { userId: ben.account, message });
    expect(started.status).toBe(201);
  });

  it('lets no readable message through while it is on, by either way', async () => {
    const [ann, ben] = [await TestPhone.signedIn(testApp), await TestPhone.signedIn(testApp)];
    const message = { id: idAt(testApp.deps.clock.now()), body: 'Hello there' };
    await refused(
      await ann.post('/conversations', { userId: ben.account, message }),
      'chat_protected',
    );
    const { id } = await insertConversation(testApp.deps.db, { users: [ann.account, ben.account] });
    await refused(await ann.post(`/conversations/${id}/messages`, message), 'chat_protected');
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
  });

  it('opens it alone: no other switch is asked before the first chat either', async () => {
    await closeEverySwitch();
    const cat = await TestPhone.signedIn(testApp);
    await refused(await cat.post('/chat-devices/entries', cat.firstEntry()), 'protected_paused');
    await refused(await cat.get('/chat-queues'), 'protected_paused');
    await openProtected(true);
    await chatting(testApp);
  });

  it('closes nothing from the first chat on, and neither does any other', async () => {
    const { ann, ben, chat, conversationId } = await chatting(testApp);
    const cat = await TestPhone.ready(testApp);
    await closeEverySwitch();
    // The switches are read anew after this time.
    testApp.deps.clock.advance(60_000);

    // Both send, and both read what came.
    for (const [from, to] of [
      [ann, ben],
      [ben, ann],
    ] as const) {
      const { place } = await from.took<{ place: number }>(
        await from.post(`/chat-queues/${chat}/texts`, from.text().body),
      );
      expect(await waiting(to, chat, place - 1)).toMatchObject([
        { place, bytes: expect.any(String) },
      ]);
    }
    // Somebody who never had one begins one, and it is accepted.
    const begun = await cat.took<{ chat: string; conversationId: string }>(
      await cat.post('/protected-chats', cat.chatWith(ben).chat),
    );
    await ben.took(await ben.post(`/conversations/${begun.conversationId}/accept`));
    await ben.took(await ben.post(`/chat-queues/${begun.chat}/texts`, ben.text().body));
    // Another device of somebody is let in, for which its own switch is asked, and goes out of the list again.
    await turnLinking(true);
    const dan = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(dan);
    await dan.took(await dan.post(path, answer));
    const removed = dan.entry({
      number: 3,
      previous: hashOfText(answer.entry),
      action: 'remove',
      device: tablet.device,
    });
    const body = { entry: removed, expected: 2, device: null };
    await dan.took(await dan.post('/chat-devices/entries', body));
    await refused(await tablet.get('/chat-devices'), 'session_closed');

    const { flags } = await ben.took<{ flags: Record<string, unknown> }>(await ben.get('/me'));
    const open = { enabled: true, message: null };
    expect(flags).toMatchObject({ protectedChats: open, protectedOnly: open, dmsOpen: open });
    expect(flags).toMatchObject({
      protectedFiles: { enabled: false },
      uploadsOpen: { enabled: false },
    });
    // The way to write to somebody stays on their profile, and the landing tells of it.
    const handle = await handleOf(ben.account);
    const profile = await cat.took<{ canMessage: boolean }>(await cat.get(`/users/${handle}`));
    expect(profile.canMessage).toBe(true);
    const landing = await testApp.request.get('/v1/landing');
    expect((await landing.json<{ open: { dms: boolean } }>()).open.dms).toBe(true);
    // Readable messages stay over.
    const message = { id: idAt(testApp.deps.clock.now()), body: 'Hello there' };
    await refused(
      await cat.post(`/conversations/${conversationId}/messages`, message),
      'chat_protected',
    );
  });

  it('says for itself whether readable messages are over', async () => {
    const only = async (phone: TestPhone) => {
      const me = await phone.took<{ flags: { protectedOnly: unknown } }>(await phone.get('/me'));
      return me.flags.protectedOnly;
    };
    await openProtected(false);
    const cid = await TestPhone.signedIn(testApp);
    expect(await only(cid)).toEqual({ enabled: false, message: null });
    await openProtected(true);
    expect(await only(cid)).toEqual({ enabled: true, message: null });
    testApp = await createTestApp();
    await chatting(testApp);
    await openProtected(false);
    expect(await only(await TestPhone.signedIn(testApp))).toEqual({ enabled: true, message: null });
  });

  it('is held by the database too, whoever writes the message', async () => {
    const { ann, conversationId } = await chatting(testApp);
    const { db } = testApp.deps;
    await expect(
      insertMessage(db, { conversationId, senderId: ann.account, body: 'Hello there' }),
    ).rejects.toMatchObject({ cause: { constraint: 'messages_not_protected' } });
  });
});

describe('a chat of two people', () => {
  it('goes from the first text to the answer, and the server knows no text and no sender', async () => {
    const { ann, ben } = await two(testApp);
    const devices = [{ account: ben.account, device: ben.device }];
    const claimed = await ann.took<{ packages: unknown[] }>(
      await ann.post('/chat-packages', { chat: null, devices }),
    );
    expect(claimed.packages).toHaveLength(1);

    const { chat: body, text } = ann.chatWith(ben);
    const begun = await ann.took<{ chat: string; conversationId: string; head: number }>(
      await ann.post('/protected-chats', body),
    );
    expect(begun).toMatchObject({ chat: body.chat, kind: 'dm', head: 2, isRequest: false });
    // Sent again, because the answer was lost.
    expect(await ann.took(await ann.post('/protected-chats', body))).toMatchObject({ head: 2 });

    const [asked] = await ben.chats();
    expect(asked).toMatchObject({ chat: body.chat, invitedAt: 1, isRequest: true });
    const invitation = await ben.took<{ secrets: string; tree: unknown[] }>(
      await ben.get(`/chat-queues/${body.chat}/invitation`, { query: { place: '1' } }),
    );
    expect(invitation.secrets).toBe(body.start.invitation?.devices[0]?.secrets);
    expect(invitation.tree).toHaveLength(2);
    const taken = `/chat-queues/${body.chat}/invitation/taken`;
    expect((await ben.post(taken, { place: 1 })).status).toBe(204);
    expect(await waiting(ben, body.chat, 1)).toMatchObject([
      { place: 2, message: text.message, bytes: text.envelope },
    ]);

    // Before the answer the second cannot write; after it the text goes through.
    const path = `/chat-queues/${body.chat}/texts`;
    await refused(await ben.post(path, ben.text().body), 'request_not_accepted');
    const accept = await ben.post(`/conversations/${begun.conversationId}/accept`);
    expect(accept.status).toBe(200);
    const answer = ben.text().body;
    const stored = await ben.took<{ place: number }>(await ben.post(path, answer));
    expect(stored.place).toBe(3);
    expect(await waiting(ann, body.chat, 2)).toMatchObject([{ place: 3, bytes: answer.envelope }]);

    const rows = await getTestDb().execute(
      sql`select e::text as row from chat_envelopes e where queue_id = ${body.chat}::uuid`,
      'objects',
    );
    const kept = JSON.stringify(rows);
    for (const id of [ann.account, ben.account, ann.device, ben.device]) {
      expect(kept).not.toContain(id);
    }
  });

  it('tells open apps the place alone, and wakes a person without naming the chat', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    await capture.flush();
    capture.clear();
    const before = (await queuedJobs(testApp.deps.db, 'notify.push')).length;
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, ann.text().body));
    await capture.flush();
    expect(capture.events).toEqual([
      { u: [ann.account, ben.account].sort(), t: 'chat_queue', q: chat, h: 3, o: ann.account },
    ]);
    const jobs = (await queuedJobs(testApp.deps.db, 'notify.push')).slice(before);
    expect(jobs.map(({ data }) => data)).toEqual([
      { kind: 'waiting', userId: ben.account, sessionIds: null },
    ]);
    // No notice says that somebody accepted, or who began.
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
  });

  it('wakes nobody for a quiet text, which open apps hear of as of any other', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    await capture.flush();
    capture.clear();
    const before = (await queuedJobs(testApp.deps.db, 'notify.push')).length;
    const quiet = { ...ann.text().body, isQuiet: true };
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, quiet));
    await capture.flush();
    expect(capture.events).toEqual([
      { u: [ann.account, ben.account].sort(), t: 'chat_queue', q: chat, h: 3, o: ann.account },
    ]);
    expect((await queuedJobs(testApp.deps.db, 'notify.push')).slice(before)).toEqual([]);
  });

  it('writes nothing of a text, a chat beside a person, or a signature into the logs', async () => {
    const { ann, chat, text } = await chatting(testApp);
    const sent = ann.text().body;
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, sent));
    const logs = testApp.logs.map(({ raw }) => raw).join('\n');
    for (const secret of [text.envelope, sent.envelope, chat, sent.message, ann.device]) {
      expect(logs).not.toContain(secret);
    }
  });

  it('refuses what is out of date with the code that says what to do', async () => {
    const { ann, chat } = await chatting(testApp);
    const path = `/chat-queues/${chat}/texts`;
    const { body } = ann.text();
    await refused(await ann.post(path, { ...body, epoch: 7 }), 'epoch_over');
    await refused(await ann.post(path, { ...body, period: 2 }), 'period_over');
    await refused(await ann.post(path, { ...body, lists: 99 }), 'list_changed');
    await ann.took(await ann.post(path, body));
    // The same again is the same text, and another with an old number is none.
    expect(await ann.took(await ann.post(path, body))).toMatchObject({ place: 3 });
    const second = { ...ann.text().body, sendNumber: 1 };
    await refused(await ann.post(path, second), 'state_old');
    const long = { ...ann.text().body, envelope: some(33 * 1024) };
    await refused(await ann.post(path, long), 'invalid_request');
  });

  it('answers with the chat that is there when both begin one', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    const again = await ben.took<{ chat: string }>(
      await ben.post('/protected-chats', ben.chatWith(ann).chat),
    );
    expect(again.chat).toBe(chat);
  });

  it('takes a text back for who has not fetched it, with the token of its device alone', async () => {
    const { ann, ben, chat, text, token } = await chatting(testApp);
    const path = `/chat-queues/${chat}/removals`;
    expect(hashOfText(token)).toBe(text.removeHash);
    const wrong = { message: text.message, token: some(32) };
    expect((await ben.post(path, wrong)).status).toBe(204);
    expect((await waiting(ben, chat, 1))?.[0]?.bytes).toBe(text.envelope);
    expect((await ann.post(path, { message: text.message, token })).status).toBe(204);
    expect((await waiting(ben, chat, 1))?.[0]?.bytes).toBeNull();
  });

  it('shows who is in it, whether a text is stored, and notes what was fetched', async () => {
    const { ann, ben, chat, text } = await chatting(testApp);
    const people = await ann.took<{ lists: number }>(await ann.get(`/chat-queues/${chat}/people`));
    expect(people).toMatchObject({
      people: [ann, ben]
        .map(({ account, device }) => ({ account, role: 'member', devices: [device] }))
        .sort((one, other) => (one.account < other.account ? -1 : 1)),
    });
    const known = { query: { known: String(people.lists) } };
    expect(await ann.took(await ann.get(`/chat-queues/${chat}/people`, known))).toBeNull();
    const state = `/messages/${text.message}/state`;
    expect(await ben.took(await ben.get(state))).toEqual({ stored: true, place: 2 });
    const other = await TestPhone.ready(testApp);
    expect(await other.took(await other.get(state))).toEqual({ stored: false, place: null });
    expect((await ben.post('/chat-queues/fetched', { queues: [{ chat, place: 2 }] })).status).toBe(
      204,
    );
    expect(await ben.chats()).toMatchObject([{ chat, fetched: 2 }]);
  });

  it('says to both how far somebody has read, and to nobody who is blocked', async () => {
    const { ann, ben, chat, text } = await chatting(testApp);
    const [path, body] = [`/chat-queues/${chat}/read`, { message: text.message }];
    await capture.flush();
    capture.clear();
    for (let time = 1; time <= 2; time += 1) {
      expect((await ben.post(path, body)).status).toBe(204);
    }
    await capture.flush();
    const read = { t: 'chat_read', q: chat, m: text.message };
    expect(capture.events).toEqual([
      { ...read, u: ben.account, o: true },
      { ...read, u: ann.account, o: false },
    ]);
    expect(await ben.chats()).toMatchObject([
      { person: ann.account, read: text.message, otherRead: null },
    ]);
    expect(await ann.chats()).toMatchObject([
      { person: ben.account, read: null, otherRead: text.message },
    ]);
    await refused(await ben.post(path, { message: randomUUID() }), 'id_out_of_window');
    await insertBlock(getTestDb(), { blockerId: ben.account, blockedId: ann.account });
    expect([await ann.chats(), await ben.chats()]).toEqual([[], []]);
    await refused(await ben.post(path, body), 'not_found');
  });

  it('is deleted for one person, and comes back with the next text', async () => {
    const { ann, ben, chat, text } = await chatting(testApp);
    await capture.flush();
    capture.clear();
    expect((await ben.post(`/chat-queues/${chat}/cleared`, { place: 2 })).status).toBe(204);
    await capture.flush();
    expect(capture.events).toEqual([
      { u: ben.account, t: 'unread' },
      { u: ben.account, t: 'chat_cleared', q: chat, h: 2 },
    ]);
    expect(await ben.chats()).toMatchObject([{ cleared: 2, isCleared: true }]);
    expect((await waiting(ben, chat, 1))?.[0]?.bytes).toBeNull();
    expect(await ann.chats()).toMatchObject([{ cleared: 0, isCleared: false }]);
    expect((await waiting(ann, chat, 1))?.[0]?.bytes).toBe(text.envelope);
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, ann.text().body));
    expect(await ben.chats()).toMatchObject([{ cleared: 2, isCleared: false }]);
  });

  it('says to an own device that it is not in the chat, and to others that there is none', async () => {
    const { ann, chat } = await chatting(testApp);
    const { tablet, path, answer } = await asking(ann);
    const ask = async (phone: TestPhone, id: string) => {
      const { packages } = phone.packages(1);
      return phone.post(`/chat-queues/${id}/rejoin`, { package: packages[0]?.package });
    };
    const text = tablet.text().body;
    await refused(await tablet.post(`/chat-queues/${chat}/texts`, text), 'device_not_active');
    await refused(await ask(tablet, chat), 'device_not_active');
    await ann.took(await ann.post(path, answer));
    await refused(await tablet.post(`/chat-queues/${chat}/texts`, text), 'device_not_in_chat');
    await refused(await ask(tablet, chat), 'device_not_in_chat');
    expect((await ask(ann, chat)).status).toBe(204);
    const over = { package: ann.packages(0, -1).packages[0]?.package };
    await refused(await ann.post(`/chat-queues/${chat}/rejoin`, over), 'clock_wrong');
    const cat = await TestPhone.ready(testApp);
    for (const [phone, id] of [
      [cat, chat],
      [tablet, randomUUID()],
    ] as const) {
      await refused(await ask(phone, id), 'not_found');
    }
  });

  it('is nothing to anybody else', async () => {
    const { ann, chat } = await chatting(testApp);
    const cat = await TestPhone.ready(testApp);
    await refused(await cat.get(`/chat-queues/${chat}/people`), 'not_found');
    await refused(await cat.post(`/chat-queues/${chat}/texts`, cat.text().body), 'not_found');
    await refused(
      await cat.get(`/chat-queues/${chat}/invitation`, { query: { place: '1' } }),
      'not_found',
    );
    await refused(await cat.post(`/chat-queues/${chat}/cleared`, { place: 1 }), 'not_found');
    expect(await waiting(cat, chat, 0)).toBeNull();
    const devices = [{ account: ann.account, device: ann.device }];
    await refused(await cat.post('/chat-packages', { chat, devices }), 'not_found');
    for (const id of ['x', randomUUID()]) {
      await refused(await cat.get(`/chat-queues/${id}/people`), 'not_found');
    }
  });

  it('follows the rules of who may write to whom', async () => {
    const { ann, ben } = await two(testApp, 'following');
    await refused(
      await ann.post('/protected-chats', ann.chatWith(ben).chat),
      'messages_not_allowed',
    );
    await refused(
      await ann.post('/protected-chats', ann.chatWith(ann).chat),
      'cannot_message_self',
    );
    const gone = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    const { chat } = ann.chatWith(ben);
    await refused(await ann.post('/protected-chats', { ...chat, person: gone.id }), 'not_found');
    expect(await getTestDb().$count(conversations, eq(conversations.userA, gone.id))).toBe(0);
    const group = { ...chat, kind: 'group', person: null, room: randomUUID() };
    await refused(await ann.post('/protected-chats', group), 'protected_paused');
  });
});

describe('the lists of a protected chat', () => {
  type List = { items: { id: string; lastMessage: unknown }[] };
  type Chats = { threads: { id: string; preview: unknown; activityAt: string }[] };

  /** Where somebody finds the conversation, and whether anything of a message stands beside it. */
  async function found(phone: TestPhone, conversationId: string) {
    const box = async (name: 'inbox' | 'requests') => {
      const list = await phone.took<List>(
        await phone.get('/conversations', { query: { box: name } }),
      );
      return list.items.filter(({ id }) => id === conversationId);
    };
    const [inbox, requests] = [await box('inbox'), await box('requests')];
    const { threads } = await phone.took<Chats>(await phone.get('/chats'));
    const listed = threads.filter(({ id }) => id === conversationId);
    for (const { lastMessage } of [...inbox, ...requests]) {
      expect(lastMessage).toBeNull();
    }
    for (const { preview } of listed) {
      expect(preview).toBeNull();
    }
    return { inbox: inbox.length, requests: requests.length, chats: listed.length };
  }
  const NOWHERE = { inbox: 0, requests: 0, chats: 0 };
  const REQUESTED = { inbox: 0, requests: 1, chats: 0 };
  const LISTED = { inbox: 1, requests: 0, chats: 1 };

  /** A chat that begins as a request, with its first text. */
  async function asked() {
    const { ann, ben } = await two(testApp);
    const begun = await ann.took<{ chat: string; conversationId: string }>(
      await ann.post('/protected-chats', ann.chatWith(ben).chat),
    );
    return { ann, ben, ...begun };
  }
  const send = async (phone: TestPhone, chat: string) => {
    testApp.deps.clock.advance(1000);
    await phone.took(await phone.post(`/chat-queues/${chat}/texts`, phone.text().body));
  };
  const clear = async (phone: TestPhone, chat: string, place: number) => {
    expect((await phone.post(`/chat-queues/${chat}/cleared`, { place })).status).toBe(204);
  };

  it('show it as a request, then to both, and hold nothing but its time', async () => {
    const { ann, ben, chat, conversationId } = await asked();
    expect(await found(ann, conversationId)).toEqual(LISTED);
    expect(await found(ben, conversationId)).toEqual(REQUESTED);
    await ben.took(await ben.post(`/conversations/${conversationId}/accept`));
    expect(await found(ben, conversationId)).toEqual(LISTED);
    await send(ann, chat);
    const [row] = await getTestDb()
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    expect(row).toMatchObject({
      lastMessageAt: testApp.deps.clock.now(),
      lastMessageId: null,
      lastSenderId: null,
      lastPreview: null,
    });
  });

  it('leave it out for who deleted it, until the next text', async () => {
    const { ann, ben, chat, conversationId } = await chatting(testApp);
    await clear(ben, chat, 2);
    expect(await found(ben, conversationId)).toEqual(NOWHERE);
    expect(await found(ann, conversationId)).toEqual(LISTED);
    await send(ann, chat);
    expect(await found(ben, conversationId)).toEqual(LISTED);
  });

  it('keep it when a text came after what was deleted', async () => {
    const { ann, ben, chat, conversationId } = await chatting(testApp);
    await send(ann, chat);
    await clear(ben, chat, 2);
    expect(await found(ben, conversationId)).toEqual(LISTED);
    await clear(ben, chat, 3);
    expect(await found(ben, conversationId)).toEqual(NOWHERE);
  });

  it('move for a new period with a text, and not for one without or for a text sent again', async () => {
    const { ann, ben, chat, conversationId } = await chatting(testApp);
    const time = async () => {
      const [row] = await getTestDb()
        .select({ at: conversations.lastMessageAt })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      return row?.at ?? null;
    };
    const { body } = ann.text();
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, body));
    const before = await time();
    testApp.deps.clock.advance(1000);
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, body));
    const start = { ...ann.startOf([ben]), period: 2, previousPlace: 3 };
    const path = `/chat-queues/${chat}/periods`;
    await ann.took(await ann.post(path, { ...start, text: null }));
    expect(await time()).toEqual(before);
    const again = { ...ann.startOf([ben]), period: 3, previousPlace: 4 };
    const text = { ...ann.text().body, period: 3 };
    await ann.took(await ann.post(path, { ...again, text }));
    expect(await time()).toEqual(testApp.deps.clock.now());
  });

  it('never bring back the words of an old readable message', async () => {
    const { ann, ben } = await two(testApp);
    const db = getTestDb();
    const old = await insertConversation(db, {
      users: [ann.account, ben.account],
      requestedBy: ann.account,
      status: 'active',
    });
    const at = new Date(testApp.deps.clock.now().getTime() - 3_600_000);
    await insertMessage(db, {
      conversationId: old.id,
      senderId: ann.account,
      body: 'Old words',
      createdAt: at,
    });
    const before = await ben.took<Chats>(await ben.get('/chats'));
    expect(before.threads).toMatchObject([{ id: old.id, preview: { text: 'Old words' } }]);
    const { chat, conversationId } = await ann.took<{ chat: string; conversationId: string }>(
      await ann.post('/protected-chats', ann.chatWith(ben).chat),
    );
    expect(conversationId).toBe(old.id);
    for (const phone of [ann, ben]) {
      expect(await found(phone, old.id)).toEqual(LISTED);
      expect(JSON.stringify(await phone.took(await phone.get('/chats')))).not.toContain('Old');
      const one = await phone.took(await phone.get(`/conversations/${old.id}`));
      expect(one).toMatchObject({ lastMessage: null });
    }
    await clear(ben, chat, 2);
    expect(await found(ben, old.id)).toEqual(NOWHERE);
    await send(ann, chat);
    expect(await found(ben, old.id)).toEqual(LISTED);
  });

  it.each(['the one who wrote', 'the one who was asked'])(
    'hide it everywhere after a block by %s',
    async (who) => {
      for (const { ann, ben, conversationId } of [await asked(), await chatting(testApp)]) {
        const [blocker, blocked] = who === 'the one who wrote' ? [ann, ben] : [ben, ann];
        await insertBlock(getTestDb(), {
          blockerId: blocker.account,
          blockedId: blocked.account,
        });
        for (const phone of [ann, ben]) {
          expect(await found(phone, conversationId)).toEqual(NOWHERE);
        }
      }
    },
  );
});

describe('the mark of what waits', () => {
  const waits = async (phone: TestPhone) =>
    (await phone.took<{ waiting: boolean }>(await phone.get('/chats/unread'))).waiting;
  const send = async (phone: TestPhone, chat: string) => {
    await phone.took(await phone.post(`/chat-queues/${chat}/texts`, phone.text().body));
  };
  const fetched = async (phone: TestPhone, chat: string, place: number) => {
    const queues = [{ chat, place }];
    expect((await phone.post('/chat-queues/fetched', { queues })).status).toBe(204);
  };

  it('is lit for a device until that device has fetched the text', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    expect(await waits(ben)).toBe(true);
    await fetched(ben, chat, 2);
    expect(await waits(ben)).toBe(false);
    // What moved the keys alone is no text.
    const path = `/chat-queues/${chat}/periods`;
    const start = { ...ann.startOf([ben]), period: 2, previousPlace: 2, text: null };
    await ann.took(await ann.post(path, start));
    expect(await waits(ben)).toBe(false);
    // Another session of the same person has no device, so nothing waits for it.
    expect(await waits(await ben.another())).toBe(false);
  });

  it('is lit by the first text of somebody unknown, for the one who was asked alone', async () => {
    const { ann: cat, ben: dan } = await two(testApp);
    const { chat } = cat.chatWith(dan);
    await cat.took(await cat.post('/protected-chats', chat));
    expect(await waits(dan)).toBe(true);
    expect(await waits(cat)).toBe(false);
    await insertBlock(getTestDb(), { blockerId: dan.account, blockedId: cat.account });
    expect(await waits(dan)).toBe(false);
  });

  it('is not lit by a muted chat, a deleted one or one of the blocked, and the switch puts it out no more', async () => {
    const { ann, ben, chat, conversationId } = await chatting(testApp);
    const mute = async (muted: boolean) => {
      const path = `/v1/conversations/${conversationId}`;
      await ben.took(await testApp.request.patch(path, { auth: ben.auth, body: { muted } }));
    };
    await mute(true);
    expect(await waits(ben)).toBe(false);
    await mute(false);
    expect(await waits(ben)).toBe(true);
    const turn = async (on: boolean) => {
      await openProtected(on);
      // The switches are read anew after this time.
      testApp.deps.clock.advance(60_000);
    };
    await turn(false);
    expect(await waits(ben)).toBe(true);
    expect((await ben.post(`/chat-queues/${chat}/cleared`, { place: 2 })).status).toBe(204);
    expect(await waits(ben)).toBe(false);
    await send(ann, chat);
    expect(await waits(ben)).toBe(true);
    await insertBlock(getTestDb(), { blockerId: ben.account, blockedId: ann.account });
    expect(await waits(ben)).toBe(false);
  });
});
