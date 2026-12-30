import { randomUUID } from 'node:crypto';
import { conversations, moderationFlags, reports } from '@citizenrun/db';
import {
  captureOsEvents,
  getTestDb,
  idAt,
  insertConversation,
  insertBlock,
  insertFollow,
  insertMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { databaseProblems } from '@citizenrun/messaging/server/store';
import { PROTECTED_STORE_TABLES } from '@citizenrun/messaging/server/protected';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProtectedQueue } from '../../services/protected/wire.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { fakeProof } from '../../testing/fakes/signature-checks.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';
import type { TestResponse } from '../../testing/request.ts';

// Protected chats over their routes: two people, their devices and what waits for them.

let testApp: TestApp;
let capture: OsEventCapture;

const open = (enabled: boolean) =>
  getTestDb().execute(sql`update app_flags set enabled = ${enabled} where key = 'protected_chats'`);

beforeEach(async () => {
  await open(true);
  testApp = await createTestApp();
  capture = await captureOsEvents(testApp.deps.db);
});
afterEach(() => capture.stop());

async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error?: { code: string } }>();
  expect(body.error?.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

/** Two people who follow each other in nothing; `policy`: from whom the second takes messages. */
async function two(policy: 'everyone' | 'following' = 'everyone') {
  const ann = await TestPhone.ready(testApp);
  const ben = await TestPhone.ready(testApp, { dmPolicy: policy });
  return { ann, ben };
}

/** The two in a chat with one text, which the second has entered. */
async function chatting() {
  const { ann, ben } = await two();
  const { chat: body, text, token } = ann.chatWith(ben);
  const chat = await ann.took<{ chat: string; conversationId: string }>(
    await ann.post('/protected-chats', body),
  );
  // Nobody follows anybody here, so it may begin as a request.
  await ben.took(await ben.post(`/conversations/${chat.conversationId}/accept`));
  return { ann, ben, chat: chat.chat, conversationId: chat.conversationId, text, token };
}

/** Another phone of a person that asks to be let in, and what the first one says to it. */
async function asking(ann: TestPhone) {
  const tablet = await ann.another();
  const [request, offer] = [randomUUID(), some()];
  await tablet.took(await tablet.post('/chat-devices/pairings', { request, offer }));
  const path = `/chat-devices/pairings/${request}`;
  const { queues } = await ann.took<{ queues: ProtectedQueue[] }>(await ann.get('/chat-queues'));
  const [own] = queues;
  const answer = {
    entry: ann.entry({
      number: 2,
      previous: hashOfText(ann.firstEntry().entry),
      action: 'add',
      device: tablet.device,
      request,
    }),
    expected: 1,
    answer: some(),
    ownChange: {
      period: 1,
      epoch: 0,
      change: some(),
      removed: [],
      invitation: ann.startOf([tablet]).invitation,
      isRenewal: false,
      sendNumber: 1,
      // The number of before: the entry above moves it.
      lists: own?.lists ?? 0,
    },
  };
  return { tablet, path, offer, own, answer };
}

type Envelopes = {
  queues: { chat: string; head: number; envelopes: { place: number; bytes: string | null }[] }[];
};
const waiting = async (phone: TestPhone, chat: string, after: number) => {
  const body = { queues: [{ chat, after }] };
  const { queues } = await phone.took<Envelopes>(await phone.post('/chat-queues/envelopes', body));
  return queues[0]?.envelopes ?? null;
};

describe('the tables of protected chats', () => {
  it('are what the package needs', async () => {
    expect(await databaseProblems(testApp.deps.db, PROTECTED_STORE_TABLES)).toEqual([]);
  });
});

describe('the switch', () => {
  it('closes every route while it is off, and readable messages go on', async () => {
    await open(false);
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

  it('says for itself whether readable messages are over', async () => {
    const only = async (phone: TestPhone) => {
      const me = await phone.took<{ flags: { protectedOnly: unknown } }>(await phone.get('/me'));
      return me.flags.protectedOnly;
    };
    await open(false);
    const cid = await TestPhone.signedIn(testApp);
    expect(await only(cid)).toEqual({ enabled: false, message: null });
    await open(true);
    expect(await only(cid)).toEqual({ enabled: true, message: null });
    testApp = await createTestApp();
    await chatting();
    await open(false);
    expect(await only(await TestPhone.signedIn(testApp))).toEqual({ enabled: true, message: null });
  });

  it('is held by the database too, whoever writes the message', async () => {
    const { ann, conversationId } = await chatting();
    const { db } = testApp.deps;
    await expect(
      insertMessage(db, { conversationId, senderId: ann.account, body: 'Hello there' }),
    ).rejects.toMatchObject({ cause: { constraint: 'messages_not_protected' } });
  });
});

describe('devices', () => {
  it('begin with a list of one, and nobody has any before', async () => {
    const ann = await TestPhone.signedIn(testApp);
    await refused(await ann.get('/chat-devices'), 'not_found');
    await refused(await ann.get('/chat-queues'), 'device_not_active');
    const first = ann.firstEntry();
    expect(await ann.took(await ann.post('/chat-devices/entries', first))).toEqual({ number: 1 });
    expect(await ann.took(await ann.post('/chat-devices/packages', ann.packages(2)))).toEqual({
      left: 2,
    });
    expect(await ann.took(await ann.get('/chat-devices'))).toMatchObject({
      account: ann.account,
      entries: [first.entry],
      packagesLeft: 2,
      devices: [{ device: ann.device, deviceClass: 'ios', isThis: true }],
    });
  });

  it('refuse an entry that does not follow, or is not theirs', async () => {
    const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.signedIn(testApp)];
    await refused(
      await ann.post('/chat-devices/entries', { ...ann.firstEntry(), expected: 0 }),
      'list_changed',
    );
    await refused(
      await ben.post('/chat-devices/entries', {
        ...ben.firstEntry(),
        entry: ann.firstEntry().entry,
      }),
      'signature_invalid',
    );
  });

  it('come onto the list by a code, together with their place in the own chat', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, offer, own, answer } = await asking(ann);
    expect(await ann.took(await ann.get(path))).toMatchObject({ offer, answer: null, place: null });
    const late = { ...answer, ownChange: { ...answer.ownChange, lists: 0 } };
    await refused(await ann.post(path, late), 'list_changed');
    expect(await ann.took(await ann.post(path, answer))).toEqual({ place: 2 });
    const found = await tablet.took<{ entries: string[] }>(await tablet.get(path));
    expect(found).toMatchObject({ answer: answer.answer, place: 2 });
    expect(found.entries).toHaveLength(2);
    const { devices } = await tablet.took<{ devices: { device: string; isThis: boolean }[] }>(
      await tablet.get('/chat-devices'),
    );
    expect(devices.find(({ isThis }) => isThis)?.device).toBe(tablet.device);
    expect(devices).toHaveLength(2);
    expect(await tablet.took(await tablet.get('/chat-queues'))).toMatchObject({
      queues: [{ chat: own?.chat, kind: 'own', epoch: 1, invitedAt: 2 }],
    });
    await refused(await ann.post(path, answer), 'not_found');
  });

  it('are signed out when they are taken off the list, and learn it', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    await tablet.took(await tablet.get('/chat-devices'));
    const removed = ann.entry({
      number: 3,
      previous: hashOfText(answer.entry),
      action: 'remove',
      device: tablet.device,
    });
    const body = { entry: removed, expected: 2, device: null };
    await ann.took(await ann.post('/chat-devices/entries', body));
    await refused(await tablet.get('/chat-devices'), 'session_closed');
    await ann.took(await ann.get('/chat-devices'));
  });

  it('are tied to a new session by a signature, once for each value', async () => {
    const ann = await TestPhone.ready(testApp);
    const auth = await signIn(testApp.deps.db, { id: ann.account }, 'bearer');
    const post = (path: string, body?: unknown) =>
      testApp.request.post(`/v1${path}`, { auth, body });
    await refused(await post('/chat-devices/packages', ann.packages(1)), 'device_not_active');
    const given = await ann.took<{ value: string; session: string }>(
      await post('/chat-devices/proofs'),
    );
    const { value, session } = given;
    const answer = (signature: Buffer) =>
      post('/chat-devices/proofs/answer', {
        device: ann.device,
        value,
        signature: wire(signature),
      });
    // One of another device uses the value up.
    await refused(await answer(fakeProof(randomUUID(), session, value)), 'proof_invalid');
    await refused(await answer(fakeProof(ann.device, session, value)), 'proof_invalid');
    const next = await ann.took<typeof given>(await post('/chat-devices/proofs'));
    const done = await post('/chat-devices/proofs/answer', {
      device: ann.device,
      value: next.value,
      signature: wire(fakeProof(ann.device, next.session, next.value)),
    });
    expect(done.status).toBe(204);
    expect((await post('/chat-devices/packages', ann.packages(1))).status).toBe(200);
  });

  it('are shown to who may see the person, and to nobody who is blocked', async () => {
    const { ann, ben } = await two();
    const ask = (phone: TestPhone, account: string) =>
      phone.post('/chat-identities', {
        people: [{ account, known: 0, identity: null }],
        handles: false,
      });
    expect(await ann.took(await ask(ann, ben.account))).toMatchObject({
      lists: [{ account: ben.account }],
    });
    await insertBlock(testApp.deps.db, { blockerId: ben.account, blockedId: ann.account });
    expect(await ann.took(await ask(ann, ben.account))).toEqual({ lists: [] });
    const devices = [{ account: ben.account, device: ben.device }];
    await refused(await ann.post('/chat-packages', { chat: null, devices }), 'not_found');
  });
});

describe('a chat of two people', () => {
  it('goes from the first text to the answer, and the server knows no text and no sender', async () => {
    const { ann, ben } = await two();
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
    const { ann, ben, chat } = await chatting();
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

  it('writes nothing of a text, a chat beside a person, or a signature into the logs', async () => {
    const { ann, chat, text } = await chatting();
    const sent = ann.text().body;
    await ann.took(await ann.post(`/chat-queues/${chat}/texts`, sent));
    const logs = testApp.logs.map(({ raw }) => raw).join('\n');
    for (const secret of [text.envelope, sent.envelope, chat, sent.message, ann.device]) {
      expect(logs).not.toContain(secret);
    }
  });

  it('refuses what is out of date with the code that says what to do', async () => {
    const { ann, chat } = await chatting();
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
    const { ann, ben, chat } = await chatting();
    const again = await ben.took<{ chat: string }>(
      await ben.post('/protected-chats', ben.chatWith(ann).chat),
    );
    expect(again.chat).toBe(chat);
  });

  it('takes a text back for who has not fetched it, with the token of its device alone', async () => {
    const { ann, ben, chat, text, token } = await chatting();
    const path = `/chat-queues/${chat}/removals`;
    expect(hashOfText(token)).toBe(text.removeHash);
    const wrong = { message: text.message, token: some(32) };
    expect((await ben.post(path, wrong)).status).toBe(204);
    expect((await waiting(ben, chat, 1))?.[0]?.bytes).toBe(text.envelope);
    expect((await ann.post(path, { message: text.message, token })).status).toBe(204);
    expect((await waiting(ben, chat, 1))?.[0]?.bytes).toBeNull();
  });

  it('shows who is in it, whether a text is stored, and notes what was fetched', async () => {
    const { ann, ben, chat, text } = await chatting();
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
    const { ann, ben, chat, text } = await chatting();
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
    expect(await ann.chats()).toMatchObject([{ otherRead: null }]);
    await refused(await ben.post(path, body), 'not_found');
  });

  it('is deleted for one person, and comes back with the next text', async () => {
    const { ann, ben, chat, text } = await chatting();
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
    const { ann, chat } = await chatting();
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
    const cat = await TestPhone.ready(testApp);
    for (const [phone, id] of [
      [cat, chat],
      [tablet, randomUUID()],
    ] as const) {
      await refused(await ask(phone, id), 'not_found');
    }
  });

  it('is nothing to anybody else', async () => {
    const { ann, chat } = await chatting();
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
    const { ann, ben } = await two('following');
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
    const { ann, ben } = await two();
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
    const { ann, ben, chat, conversationId } = await chatting();
    await clear(ben, chat, 2);
    expect(await found(ben, conversationId)).toEqual(NOWHERE);
    expect(await found(ann, conversationId)).toEqual(LISTED);
    await send(ann, chat);
    expect(await found(ben, conversationId)).toEqual(LISTED);
  });

  it('keep it when a text came after what was deleted', async () => {
    const { ann, ben, chat, conversationId } = await chatting();
    await send(ann, chat);
    await clear(ben, chat, 2);
    expect(await found(ben, conversationId)).toEqual(LISTED);
    await clear(ben, chat, 3);
    expect(await found(ben, conversationId)).toEqual(NOWHERE);
  });

  it('move for a new period with a text, and not for one without or for a text sent again', async () => {
    const { ann, ben, chat, conversationId } = await chatting();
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
    const { ann, ben } = await two();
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
      for (const { ann, ben, conversationId } of [await asked(), await chatting()]) {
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
    const { ann, ben, chat } = await chatting();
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

  it('is not lit by a request, a muted chat, a deleted one, one of the blocked, or while closed', async () => {
    const { ann: cat, ben: dan } = await two();
    await cat.took(await cat.post('/protected-chats', cat.chatWith(dan).chat));
    expect(await waits(dan)).toBe(false);
    const { ann, ben, chat, conversationId } = await chatting();
    const mute = async (muted: boolean) => {
      const path = `/v1/conversations/${conversationId}`;
      await ben.took(await testApp.request.patch(path, { auth: ben.auth, body: { muted } }));
    };
    await mute(true);
    expect(await waits(ben)).toBe(false);
    await mute(false);
    expect(await waits(ben)).toBe(true);
    const turn = async (on: boolean) => {
      await open(on);
      // The switches are read anew after this time.
      testApp.deps.clock.advance(60_000);
    };
    await turn(false);
    expect(await waits(ben)).toBe(false);
    await turn(true);
    expect((await ben.post(`/chat-queues/${chat}/cleared`, { place: 2 })).status).toBe(204);
    expect(await waits(ben)).toBe(false);
    await send(ann, chat);
    expect(await waits(ben)).toBe(true);
    await insertBlock(getTestDb(), { blockerId: ben.account, blockedId: ann.account });
    expect(await waits(ben)).toBe(false);
  });
});

describe('a report', () => {
  const report = (from: TestPhone, person: string) =>
    from.post('/protected-reports', { id: randomUUID(), person });

  it('says which account it is about, once, and nothing of the chat', async () => {
    const { ann, ben, chat } = await chatting();
    for (let time = 0; time < 2; time += 1) {
      expect(await ben.took(await report(ben, ann.account))).toEqual({ received: true });
    }
    const stored = await getTestDb().select().from(reports);
    expect(stored).toMatchObject([
      {
        reporterId: ben.account,
        targetType: 'user',
        targetId: ann.account,
        reason: 'other',
        note: null,
        context: null,
        reporterAddrHash: null,
        status: 'open',
      },
    ]);
    expect(JSON.stringify(stored)).not.toContain(chat);
    for (const more of [{ chat }, { note: 'words' }]) {
      const body = { id: randomUUID(), person: ann.account, ...more };
      await refused(await ben.post('/protected-reports', body), 'invalid_request');
    }
  });

  it('is taken after a block too, and only about somebody one has a chat with', async () => {
    const { ann, ben } = await chatting();
    await insertBlock(testApp.deps.db, { blockerId: ben.account, blockedId: ann.account });
    expect((await report(ben, ann.account)).status).toBe(200);
    const cat = await TestPhone.ready(testApp);
    await refused(await report(cat, ann.account), 'not_found');
    await refused(await report(ann, ann.account), 'cannot_report_self');
    expect(await getTestDb().$count(reports)).toBe(1);
  });
});

describe('after three people turned somebody away', () => {
  const HOUR_MS = 3_600_000;
  const report = (from: TestPhone, person: string) =>
    from.post('/protected-reports', { id: randomUUID(), person });
  const writeTo = (from: TestPhone, to: TestPhone) =>
    from.post('/protected-chats', from.chatWith(to).chat);
  const block = (from: TestPhone, who: TestPhone) =>
    insertBlock(testApp.deps.db, {
      blockerId: from.account,
      blockedId: who.account,
      createdAt: testApp.deps.clock.now(),
    });
  /** Writes to somebody new, who declines. */
  const declined = async (from: TestPhone) => {
    const other = await TestPhone.ready(testApp);
    const begun = await from.took<{ conversationId: string }>(await writeTo(from, other));
    await other.took(await other.post(`/conversations/${begun.conversationId}/decline`));
    return other;
  };

  it('counts whom that person wrote to first within a day, and each of them once', async () => {
    const { clock } = testApp.deps;
    const ann = await TestPhone.ready(testApp);
    // Written to more than a day before.
    const late = await TestPhone.ready(testApp);
    await ann.took(await writeTo(ann, late));
    clock.advance(25 * HOUR_MS);
    await block(late, ann);
    // One who does all three.
    const ben = await declined(ann);
    await ben.took(await report(ben, ann.account));
    clock.advance(1_000);
    await block(ben, ann);
    await declined(ann);
    // Strangers, and somebody who wrote first themselves.
    for (let stranger = 0; stranger < 3; stranger += 1) {
      await block(await TestPhone.signedIn(testApp), ann);
    }
    const first = await TestPhone.ready(testApp);
    await first.took(await writeTo(first, ann));
    await first.took(await report(first, ann.account));
    await block(first, ann);
    expect((await writeTo(ann, await TestPhone.ready(testApp))).status).toBe(200);
  });

  it('stops new requests alone, for a day from the third, and says no more than any limit', async () => {
    const { clock, db } = testApp.deps;
    const { ann, chat } = await chatting();
    const asking = await TestPhone.ready(testApp);
    const asked = await asking.took<{ chat: string; conversationId: string }>(
      await writeTo(asking, ann),
    );
    const turned = [await declined(ann)];
    clock.advance(HOUR_MS);
    turned.push(await declined(ann));
    clock.advance(HOUR_MS);
    const third = await TestPhone.ready(testApp);
    await ann.took(await writeTo(ann, third));
    await third.took(await report(third, ann.account));
    turned.push(third);

    const other = await TestPhone.ready(testApp);
    const refusal = await writeTo(ann, other);
    // No time from which the hour of a refusal could be told.
    expect(refusal.headers.get('retry-after')).toBe('86400');
    const said = await refusal.text();
    expect(said).not.toMatch(/declin|block|report/i);
    for (const { account } of turned) {
      expect(said).not.toContain(account);
    }
    await refused(await writeTo(ann, other), 'daily_limit_reached');

    // Open chats, answers and somebody who follows this person go on.
    expect((await ann.post(`/chat-queues/${chat}/texts`, ann.text().body)).status).toBe(200);
    await ann.took(await ann.post(`/conversations/${asked.conversationId}/accept`));
    expect((await ann.post(`/chat-queues/${asked.chat}/texts`, ann.text().body)).status).toBe(200);
    const follower = await TestPhone.ready(testApp);
    await insertFollow(db, {
      followerId: follower.account,
      targetType: 'user',
      targetId: ann.account,
    });
    expect((await writeTo(ann, follower)).status).toBe(200);

    // Nothing but the report that somebody made reaches those who review.
    expect(await db.$count(reports)).toBe(1);
    expect(await db.$count(moderationFlags)).toBe(0);

    // The first two are more than a day ago by then; the day of the third counts.
    clock.advance(24 * HOUR_MS - 1_000);
    await refused(await writeTo(ann, other), 'daily_limit_reached');
    clock.advance(1_000);
    expect((await writeTo(ann, other)).status).toBe(200);
  });
});
