import {
  chatAttachments,
  countSlowFile,
  emitRoomChange,
  lockRoom,
  markAttachmentReady,
  markMessageDelivered,
  placeRoomMessage,
  readAttachmentTarget,
  rooms,
  uploads,
  users,
} from '@citizenrun/db';
import type { NewUploadRow } from '@citizenrun/db';
import {
  fetchPresignedGet,
  insertConversation,
  insertPerson,
  insertSuppression,
  insertUpload,
  itWithFeedOpen,
  putTestObject,
} from '@citizenrun/db/testing';
import {
  AttachmentLinksResponseSchema,
  ConversationViewSchema,
  DiscussionDoorSchema,
  FILE_MAX_BYTES,
  RoomMessageViewSchema,
  RoomViewSchema,
  RoomAccessSchema,
  UploadTicketSchema,
  newId,
} from '@citizenrun/shared';
import type { AttachmentLinksBody, RoomMessageView } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import {
  ask,
  block,
  changesOf,
  discussionOf,
  errorOf,
  pageOf,
  pass,
  personOf,
  say,
  trySend,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Person, Words } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

const PDF = 'application/pdf';
const DAY_MS = 24 * 60 * 60_000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

let testApp: TestApp;
let [ann, ben, cam]: Person[] = [];

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  // The store looks at its own clock when it takes a link.
  testApp.deps.clock.set(new Date());
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  await turn(testApp, 'room_files_open', true);
  testApp.deps.clock.set(new Date());
  const ageMs = 60 * DAY_MS;
  ann = await personOf(testApp, { ageMs });
  ben = await personOf(testApp, { ageMs });
  cam = await personOf(testApp, { ageMs });
});

function people(): [Person, Person, Person] {
  if (ann === undefined || ben === undefined || cam === undefined) {
    throw new Error('The people of the test are missing.');
  }
  return [ann, ben, cam];
}

async function upload(from: Person, more: Partial<NewUploadRow> = {}): Promise<string> {
  const row = { purpose: 'chat', kind: 'file', contentType: PDF, declaredBytes: 40, ...more };
  return (await insertUpload(db(), { userId: from.id, ...row })).id;
}

/** What the worker does with an attachment that may be shown. */
async function settle(attachmentId: string, text = 'fixture words'): Promise<void> {
  const target = await readAttachmentTarget(db(), attachmentId);
  if (target?.senderId == null) {
    throw new Error('The attachment is missing.');
  }
  const { keys, message, senderId, kind } = target;
  for (const key of [keys.object, keys.thumb, keys.poster]) {
    if (key !== null) {
      await putTestObject('media', key, Buffer.from(text), 'text/html');
    }
  }
  await db().transaction(async (tx) => {
    if ('roomId' in message) {
      const { roomId, id } = message;
      await lockRoom(tx, roomId);
      const now = testApp.deps.clock.now();
      await placeRoomMessage(tx, { id, roomId, senderId, status: 'sent', now });
      await emitRoomChange(tx, roomId);
    } else {
      await markMessageDelivered(tx, message.id, null);
    }
    await markAttachmentReady(tx, attachmentId, {
      contentType: kind === 'photo' ? 'image/jpeg' : PDF,
      sizeBytes: text.length,
      width: null,
      height: null,
      durationMs: null,
      blurhash: null,
      sha256: 'a'.repeat(64),
      dhash: null,
    });
  });
}

async function sendFile(
  from: Person,
  roomId: string,
  words: Words = {},
): Promise<{ message: RoomMessageView; attachmentId: string }> {
  const uploadId = words.uploadId ?? (await upload(from));
  const answer = await trySend(testApp, from, roomId, {
    fileName: 'Notes.pdf',
    ...words,
    uploadId,
  });
  expect(answer.status).toBe(201);
  const message = RoomMessageViewSchema.parse(answer.json);
  return { message, attachmentId: message.attachment?.id ?? '' };
}

async function shownFile(from: Person, roomId: string, words: Words = {}) {
  const sent = await sendFile(from, roomId, words);
  await settle(sent.attachmentId);
  return sent;
}

type Items = AttachmentLinksBody['items'];

async function linksFor(who: Person, items: Items) {
  const answer = await ask(
    testApp.request.post('/v1/chat-attachments/links', { auth: who.auth, body: { items } }),
  );
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return AttachmentLinksResponseSchema.parse(answer.json).links;
}

const full = (attachmentId: string): Items => [{ attachmentId, variant: 'full' }];

describe('uploading for a chat', () => {
  const ticket = (who: Person, body: object) =>
    ask(testApp.request.post('/v1/uploads', { auth: who.auth, body }));

  it('gives a ticket for a file, up to its size, while files are open', async () => {
    const [a] = people();
    const body = { purpose: 'chat', kind: 'file', contentType: PDF, size: FILE_MAX_BYTES };
    const given = await ticket(a, body);
    expect(given.status).toBe(201);
    expect(UploadTicketSchema.parse(given.json).maxBytes).toBe(FILE_MAX_BYTES);
    expect(errorOf(await ticket(a, { ...body, size: FILE_MAX_BYTES + 1 }))).toEqual([
      422,
      'upload_too_large',
    ]);
    expect(errorOf(await ticket(a, { ...body, purpose: 'post' }))[1]).toBe('invalid_request');
    expect(errorOf(await ticket(a, { ...body, contentType: 'text/html' }))[1]).toBe(
      'invalid_request',
    );
    await turn(testApp, 'room_files_open', false);
    expect(errorOf(await ticket(a, body))).toEqual([403, 'uploads_paused']);
    const video = { purpose: 'chat', kind: 'video', contentType: 'video/mp4', size: 10 };
    expect(errorOf(await ticket(a, video))).toEqual([403, 'uploads_paused']);
    const picture = { purpose: 'chat', kind: 'photo', contentType: 'image/png', size: 10 };
    expect((await ticket(a, picture)).status).toBe(201);
    await turn(testApp, 'room_files_open', true);
    expect((await ticket(a, video)).status).toBe(201);
  });

  itWithFeedOpen('the switch of files is of the chats alone', async () => {
    const [a] = people();
    await turn(testApp, 'room_files_open', false);
    const video = { purpose: 'post', kind: 'video', contentType: 'video/mp4', size: 10 };
    expect((await ticket(a, video)).status).toBe(201);
  });

  it('takes 50 files a day, and 10 from a new account', async () => {
    const [a] = people();
    const fresh = await personOf(testApp, { ageMs: 0 });
    for (const [who, many] of [
      [a, 50],
      [fresh, 10],
    ] as const) {
      for (let n = 0; n < many; n += 1) {
        await upload(who);
      }
      const body = { purpose: 'chat', kind: 'file', contentType: PDF, size: 10 };
      expect(errorOf(await ticket(who, body))).toEqual([429, 'daily_limit_reached']);
    }
  });

  it('takes no more files for the rest of a day in which three took long to look at', async () => {
    const [a, b] = people();
    const body = { purpose: 'chat', kind: 'file', contentType: PDF, size: 10 };
    const midnight = new Date(testApp.deps.clock.now());
    midnight.setUTCHours(24, 0, 0, 0);
    testApp.deps.clock.set(new Date(midnight.getTime() - 60_000));
    for (let n = 0; n < 3; n += 1) {
      expect((await ticket(a, body)).status).toBe(201);
      await countSlowFile(db(), a.id, testApp.deps.clock.now());
    }
    const refused = await testApp.request.post('/v1/uploads', { auth: a.auth, body });
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([429, '60']);
    expect(errorOf(await ticket(a, body))[1]).toBe('daily_limit_reached');
    const picture = { purpose: 'chat', kind: 'photo', contentType: 'image/png', size: 10 };
    expect((await ticket(a, picture)).status).toBe(201);
    expect((await ticket(b, body)).status).toBe(201);
    testApp.deps.clock.set(midnight);
    expect((await ticket(a, body)).status).toBe(201);
  });
});

describe('a file in a room', () => {
  it('waits, seen by its author alone, until it has been looked at', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const uploadId = await upload(a);
    const words = { uploadId, fileName: 'C:\\Users\\a\\Fixture budget.pdf', sendKey: newId() };
    const { message, attachmentId } = await sendFile(a, roomId, words);
    expect(message).toMatchObject({
      status: 'processing',
      position: null,
      body: null,
      attachment: { kind: 'file', state: 'processing', name: 'Fixture budget.pdf', sizeBytes: 40 },
    });
    expect((await pageOf(testApp, a, roomId)).pending).toMatchObject([{ id: message.id }]);
    const others = await pageOf(testApp, b, roomId);
    expect([others.messages, others.pending]).toEqual([[], []]);
    expect(await linksFor(b, full(attachmentId))).toEqual([]);

    // The job knows ids alone.
    const jobs = await queuedJobs(db(), 'media.process.file');
    expect(jobs.map((job) => job.data)).toEqual([{ target: 'chat', attachmentId, heldBy: null }]);

    // A repeated send is the same message, and with another file it is refused.
    const again = await trySend(testApp, a, roomId, words);
    expect([again.status, RoomMessageViewSchema.parse(again.json).id]).toEqual([200, message.id]);
    const other = { ...words, uploadId: await upload(a) };
    expect(errorOf(await trySend(testApp, a, roomId, other))[1]).toBe('id_conflict');

    await settle(attachmentId);
    const [shown] = (await pageOf(testApp, b, roomId)).messages;
    expect(shown).toMatchObject({
      id: message.id,
      position: 1,
      status: 'sent',
      attachment: { state: 'ready', name: 'Fixture budget.pdf' },
    });
    const log = testApp.logs.map((line) => line.raw).join('\n');
    for (const word of ['Fixture budget', 'chats/', 'X-Amz-Signature']) {
      expect(log).not.toContain(word);
    }
  });

  it('is named by the type that was checked, on one line and without a trick', async () => {
    const [a] = people();
    const { roomId } = await discussionOf(testApp, [a]);
    for (const [raw, name] of [
      ['report\u202Efdp.exe', 'reportfdp.exe.pdf'],
      ['../../etc/passwd', 'passwd.pdf'],
      ['a\u200Bb\r\nc.PDF', 'ab c.pdf'],
      [`${'x'.repeat(300)}.pdf`, `${'x'.repeat(116)}.pdf`],
    ] as const) {
      const { message } = await sendFile(a, roomId, { fileName: raw });
      expect(message.attachment?.name).toBe(name);
    }
  });

  it('is held when its name is on the word list, in a discussion', async () => {
    const [a] = people();
    const { roomId } = await discussionOf(testApp, [a]);
    await sendFile(a, roomId, { fileName: `My ${FIXTURE_SLUR}.pdf` });
    await sendFile(a, roomId, { body: `A ${FIXTURE_SLUR}` });
    await sendFile(a, roomId, { body: 'Fine words' });
    const jobs = await queuedJobs(db(), 'media.process.file');
    expect(jobs.map((job) => (job.data as { heldBy: string | null }).heldBy)).toEqual([
      'slurs',
      'slurs',
      null,
    ]);
  });

  it('takes only an unused upload of the sender that was made for a chat', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const used = await upload(a);
    await sendFile(a, roomId, { uploadId: used });
    const now = testApp.deps.clock.now();
    for (const uploadId of [
      used,
      newId(),
      await upload(b),
      await upload(a, { purpose: 'message', kind: 'photo', contentType: 'image/png' }),
      await upload(a, { purpose: 'post', kind: 'photo', contentType: 'image/png' }),
      await upload(a, { objectDeletedAt: now }),
      await upload(a, { discardedAt: now }),
    ]) {
      expect(errorOf(await trySend(testApp, a, roomId, { uploadId }))).toEqual([
        422,
        'upload_invalid',
      ]);
    }
    expect(await db().select().from(chatAttachments)).toHaveLength(1);
    const office = { type: 'office', id: newId() } as const;
    const both = { uploadId: await upload(a), shared: office };
    expect(errorOf(await trySend(testApp, a, roomId, both))[1]).toBe('invalid_request');
  });

  it('comes from no new account in a discussion, and and neither a file nor a video from anybody while the switch is closed', async () => {
    const [a] = people();
    const fresh = await personOf(testApp, { ageMs: 0 });
    const { roomId } = await discussionOf(testApp, [a, fresh]);
    const early = { uploadId: await upload(fresh) };
    expect(errorOf(await trySend(testApp, fresh, roomId, early))[1]).toBe('account_too_new');
    const room = async () => {
      const answer = await ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth: a.auth }));
      const access = RoomAccessSchema.parse(answer.json);
      return RoomViewSchema.parse(access.access === 'member' ? access.room : null);
    };
    expect((await room()).send).toMatchObject({ attachments: ['photo', 'video', 'file'] });
    const [file, video, picture] = [
      await upload(a),
      await upload(a, { kind: 'video', contentType: 'video/mp4' }),
      await upload(a, { kind: 'photo', contentType: 'image/png' }),
    ];
    await turn(testApp, 'room_files_open', false);
    expect((await room()).send).toMatchObject({ attachments: ['photo'] });
    for (const uploadId of [file, video]) {
      expect(errorOf(await trySend(testApp, a, roomId, { uploadId }))).toEqual([
        422,
        'attachment_not_allowed',
      ]);
      // What was refused is not used up.
      const [row] = await db().select().from(uploads).where(eq(uploads.id, uploadId));
      expect(row?.consumedAt).toBeNull();
    }
    expect((await trySend(testApp, a, roomId, { uploadId: picture })).status).toBe(201);
  });
});

describe('the links of attachments', () => {
  it('open the store for a short time, and always as a file to save', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const { message, attachmentId } = await shownFile(a, roomId, {
      fileName: 'Stra\u00dfe "1"; \u{1F5F3}.pdf',
    });
    const before = testApp.deps.clock.now().getTime();
    const [link] = await linksFor(b, full(attachmentId));
    expect(link?.variant).toBe('full');
    expect(new Date(link?.expiresAt ?? 0).getTime() - before).toBe(60_000);
    const url = new URL(link?.url ?? '');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');

    const opened = await fetchPresignedGet(url.href);
    expect([opened.status, Buffer.from(opened.body).toString()]).toEqual([200, 'fixture words']);
    // The object says text/html; the link says what the browser is told.
    expect(opened.headers.get('content-type')).toBe('application/octet-stream');
    expect(opened.headers.get('cache-control')).toBe('private, no-store');
    expect(opened.headers.get('content-disposition')).toBe(
      `attachment; filename="Stra_e _1_; _.pdf"; filename*=UTF-8''Stra%C3%9Fe%20_1_%3B%20%F0%9F%97%B3.pdf`,
    );

    // Each header belongs to the signature.
    for (const name of [
      'response-content-type',
      'response-content-disposition',
      'response-cache-control',
    ]) {
      const changed = new URL(url);
      changed.searchParams.set(name, 'text/html');
      const without = new URL(url);
      without.searchParams.delete(name);
      for (const other of [changed, without]) {
        expect((await fetchPresignedGet(other.href)).status, name).toBe(403);
      }
    }
    // One made a little over a minute ago has run out.
    pass(testApp, -61_000);
    const [late] = await linksFor(b, full(attachmentId));
    expect((await fetchPresignedGet(late?.url ?? '')).status).toBe(403);
    // Another host than the app's, and a key that says nothing but itself.
    expect(url.host).not.toBe(new URL(testApp.deps.env.PUBLIC_URL).host);
    const target = await readAttachmentTarget(db(), attachmentId);
    const named = `${url.pathname}${target?.keys.object ?? ''}`.match(UUID) ?? [];
    expect(named).toHaveLength(2);
    const known = [a.id, b.id, roomId, message.id, attachmentId, target?.upload?.id];
    expect(named.some((id) => known.includes(id))).toBe(false);
    expect(named.every((id) => id[14] === '4')).toBe(true);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toContain('X-Amz');
  });

  it('give a photo our own copies of it, each for five minutes', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const uploadId = await upload(a, { kind: 'photo', contentType: 'image/png' });
    const { attachmentId, message } = await shownFile(a, roomId, { uploadId });
    expect(message.attachment?.name).toBeNull();
    const links = await linksFor(b, [
      { attachmentId, variant: 'full' },
      { attachmentId, variant: 'thumb' },
      { attachmentId, variant: 'poster' },
    ]);
    // A photo has no poster.
    expect(links.map((link) => link.variant)).toEqual(['full', 'thumb']);
    for (const { url } of links) {
      expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('300');
      const opened = await fetchPresignedGet(url);
      expect(opened.headers.get('content-type')).toBe('image/jpeg');
      expect(url).not.toContain('incoming');
      expect(url).not.toContain(uploadId);
    }
  });

  it('are given to nobody who may not read the message, at the time they ask', async () => {
    const [a, b, c] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const { message, attachmentId } = await shownFile(a, roomId);
    const items = full(attachmentId);
    expect(await linksFor(b, items)).toHaveLength(1);
    expect(await linksFor(c, items)).toEqual([]);
    expect(await linksFor(b, full(newId()))).toEqual([]);
    const signedOut = await ask(
      testApp.request.post('/v1/chat-attachments/links', { body: { items } }),
    );
    expect(signedOut.status).toBe(401);

    // Blocked, in either direction.
    await block(testApp, a, b);
    expect(await linksFor(b, items)).toEqual([]);
    await ask(testApp.request.delete(`/v1/users/${b.id}/block`, { auth: a.auth }));
    expect(await linksFor(b, items)).toHaveLength(1);

    // The author's account is stopped, or the room is hidden.
    const status = (value: 'suspended' | 'active') =>
      db()
        .update(users)
        .set({ status: value, suspendedAt: value === 'active' ? null : new Date() })
        .where(eq(users.id, a.id));
    await status('suspended');
    expect(await linksFor(b, items)).toEqual([]);
    await status('active');
    const state = (value: 'hidden' | 'open') =>
      db().update(rooms).set({ state: value }).where(eq(rooms.id, roomId));
    await state('hidden');
    expect(await linksFor(b, items)).toEqual([]);
    await state('open');

    // Whoever leaves gets no new one, and a removed message has none for anybody.
    const { auth } = b;
    await ask(testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth, body: { epoch: 1 } }));
    expect(await linksFor(b, items)).toEqual([]);
    expect(await linksFor(a, items)).toHaveLength(1);
    await ask(testApp.request.delete(`/v1/room-messages/${message.id}`, { auth: a.auth }));
    expect(await linksFor(a, items)).toEqual([]);
  });

  it('are given for a person’s discussion until the person is taken down', async () => {
    const [a, b] = people();
    const person = await insertPerson(db());
    let roomId = '';
    for (const { auth } of [a, b]) {
      const joined = await ask(
        testApp.request.post(`/v1/discussions/person/${person.id}/join`, { auth }),
      );
      roomId = DiscussionDoorSchema.parse(joined.json).roomId ?? '';
    }
    const items = full((await shownFile(a, roomId)).attachmentId);
    expect(await linksFor(b, items)).toHaveLength(1);
    await insertSuppression(db(), { targetKey: person.sourceKey });
    expect(await linksFor(b, items)).toEqual([]);
    expect(await linksFor(a, items)).toEqual([]);
  });

  it('are asked for by at most 20 at once', async () => {
    const [a] = people();
    const items = Array.from({ length: 21 }, () => ({ attachmentId: newId(), variant: 'full' }));
    const body = { items };
    const answer = await ask(testApp.request.post('/v1/chat-attachments/links', { ...a, body }));
    expect(errorOf(answer)).toEqual([400, 'invalid_request']);
  });
});

describe('an answer to a message with an attachment', () => {
  it('says its kind, and nothing once the original is gone or not for the reader', async () => {
    const [a, b, c] = people();
    const { roomId } = await discussionOf(testApp, [a, b, c]);
    const { message } = await shownFile(a, roomId);
    const answer = await say(testApp, b, roomId, { body: 'Thanks', replyToId: message.id });
    expect(answer.replyTo).toMatchObject({ text: null, attachment: 'file' });
    expect(JSON.stringify(answer.replyTo)).not.toContain('Notes');
    const seenBy = async (who: Person) =>
      (await pageOf(testApp, who, roomId)).messages.find(({ id }) => id === answer.id)?.replyTo;
    expect(await seenBy(c)).toMatchObject({ attachment: 'file' });

    await block(testApp, a, c);
    expect(await seenBy(c)).toMatchObject({ author: null, text: null, attachment: null });
    expect(await seenBy(b)).toMatchObject({ attachment: 'file' });
    await ask(testApp.request.delete(`/v1/room-messages/${message.id}`, { auth: a.auth }));
    expect(await seenBy(b)).toMatchObject({ text: null, attachment: null });
  });

  it('stands beside the text in the list of chats', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    await shownFile(a, roomId);
    const list = await ask(testApp.request.get('/v1/chats', { auth: b.auth }));
    expect(list.json).toMatchObject({
      threads: [{ id: roomId, unread: true, preview: { attachment: 'file', text: null } }],
    });
    expect(JSON.stringify(list.json)).not.toContain('Notes');
  });

  it('tells its author of a refused one among the changes, and nobody else', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const { message, attachmentId } = await sendFile(a, roomId);
    const { blockRoomMessage, markAttachmentBlocked } = await import('@citizenrun/db');
    await db().transaction(async (tx) => {
      await lockRoom(tx, roomId);
      await blockRoomMessage(tx, { id: message.id, roomId, now: testApp.deps.clock.now() });
      await markAttachmentBlocked(tx, attachmentId);
    });
    expect((await changesOf(testApp, a, roomId, 0)).changed).toMatchObject([
      { id: message.id, status: 'blocked', attachment: { state: 'blocked' } },
    ]);
    const others = await changesOf(testApp, b, roomId, 0);
    expect(others.changed).toEqual([]);
    expect(JSON.stringify(others)).not.toContain(message.id);
  });
});

describe('a file between two people', () => {
  async function conversationOf(a: Person, b: Person): Promise<string> {
    return (await insertConversation(db(), { users: [a.id, b.id], status: 'active' })).id;
  }
  const send = (from: Person, id: string, body: object) =>
    ask(
      testApp.request.post(`/v1/conversations/${id}/messages`, {
        auth: from.auth,
        body: { id: newId(), ...body },
      }),
    );
  const read = (who: Person, id: string, client = 'ios/1.4.0') =>
    ask(testApp.request.get(`/v1/conversations/${id}/messages`, { auth: who.auth, client }));

  it('is shown to both once it has been looked at, with a link for each', async () => {
    const [a, b, c] = people();
    const id = await conversationOf(a, b);
    const attachmentUploadId = await upload(a);
    const sent = await send(a, id, { attachmentUploadId, fileName: 'x/Notes.PDF' });
    expect(sent.status).toBe(201);
    expect(sent.json).toMatchObject({
      status: 'processing',
      photo: null,
      attachment: { kind: 'file', state: 'processing', name: 'Notes.pdf' },
    });
    expect(await queuedJobs(db(), 'notify.push')).toEqual([]);
    expect(JSON.stringify((await read(b, id)).json)).not.toContain('Notes');
    const { attachment } = sent.json as { attachment: { id: string } };
    await settle(attachment.id);
    expect((await read(b, id)).json).toMatchObject({
      items: [{ attachment: { state: 'ready', name: 'Notes.pdf' } }],
    });
    const items = full(attachment.id);
    expect(await linksFor(a, items)).toHaveLength(1);
    const [link] = await linksFor(b, items);
    const opened = await fetchPresignedGet(link?.url ?? '');
    expect(opened.headers.get('content-disposition')).toContain('filename="Notes.pdf"');
    expect(await linksFor(c, items)).toEqual([]);
    const list = await ask(testApp.request.get(`/v1/conversations/${id}`, { auth: b.auth }));
    const view = ConversationViewSchema.parse(list.json);
    expect(view.lastMessage).toMatchObject({ kind: 'text', attachment: 'file' });
    await block(testApp, a, b);
    expect(await linksFor(b, items)).toEqual([]);
  });

  it('has no link for who has cleared the chat since, and one for the other', async () => {
    const [a, b] = people();
    const id = await conversationOf(a, b);
    const ofUpload = async (): Promise<string> => {
      const sent = await send(a, id, { attachmentUploadId: await upload(a) });
      const { attachment } = sent.json as { attachment: { id: string } };
      await settle(attachment.id);
      return attachment.id;
    };
    const before = await ofUpload();
    await db().execute(
      sql`update conversation_members
          set cleared_at = (select max(created_at) from messages where conversation_id = ${id}::uuid)
          where conversation_id = ${id}::uuid and user_id = ${b.id}::uuid`,
    );
    const after = await ofUpload();
    expect(await linksFor(b, full(before))).toEqual([]);
    expect(await linksFor(b, full(after))).toHaveLength(1);
    expect(await linksFor(a, full(before))).toHaveLength(1);
  });

  it('reads as one sentence in a build from before Chats, and not over words of its own', async () => {
    const [a, b] = people();
    const id = await conversationOf(a, b);
    for (const body of [undefined, 'My own words']) {
      const sent = await send(a, id, { attachmentUploadId: await upload(a), body });
      await settle((sent.json as { attachment: { id: string } }).attachment.id);
    }
    const bodies = async (client: string) => {
      const { items } = (await read(b, id, client)).json as { items: { body: string | null }[] };
      return items.map((item) => item.body).sort();
    };
    expect(await bodies('ios/1.0.0')).toEqual([
      'My own words',
      'Sent a video or a file. Update the app to open it.',
    ]);
    expect(await bodies('ios/1.1.0')).toEqual(['My own words', null]);
  });

  it('takes no photo there, no second thing, and nothing in a request', async () => {
    const [a, b, c] = people();
    const id = await conversationOf(a, b);
    const photo = await upload(a, { kind: 'photo', contentType: 'image/png' });
    expect(errorOf(await send(a, id, { attachmentUploadId: photo }))).toEqual([
      422,
      'attachment_not_allowed',
    ]);
    const both = { attachmentUploadId: await upload(a), uploadKey: 'incoming/x' };
    expect(errorOf(await send(a, id, both))[1]).toBe('invalid_request');
    const asked = await insertConversation(db(), {
      users: [a.id, c.id],
      status: 'request',
      requestedBy: a.id,
    });
    const answer = await send(a, asked.id, { attachmentUploadId: await upload(a) });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await db().select().from(chatAttachments)).toEqual([]);
  });
});
