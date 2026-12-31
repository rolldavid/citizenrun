import {
  emitEvent,
  markMessageBlocked,
  markMessageDelivered,
  notifications,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  FIXTURE_BLURHASH,
  getTestDatabaseUrl,
  idAt,
  insertBlock,
  insertConversation,
  insertMessage,
  insertUser,
  itWithFeedOpen,
  makeNotification,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  MeSchema,
  MessageViewSchema,
  OS_EVENT_TYPES,
  StartConversationResponseSchema,
  UnreadMessageCountsSchema,
  UploadTicketSchema,
  WS_CLOSE,
} from '@citizenrun/shared';
import type { ErrorCode, WsAnyServerFrame } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isCaptureMailer } from '../lib/mailer.ts';
import { confirmAs, signIn } from '../testing/auth.ts';
import { insertSession } from '../testing/factories.ts';
import { createReplicaPair } from '../testing/replicas.ts';
import type { Replica, ReplicaPair } from '../testing/replicas.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';
import { UpgradeRefused, connectWs, listenRaw, sendBarrier } from '../testing/ws.ts';
import type { ConnectOptions, TestWsClient } from '../testing/ws.ts';

// TEST-ws-replicas (03d TEST-realtime-fanout and TEST-api-WS): two app instances on one test
// database, each with its own listener, hub and server. CTL-18 and CTL-19 name their cases here.

const SECOND_MS = 1000;
const HOUR_MS = 3600 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;
const YEAR_MS = 365 * DAY_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SITE_ORIGIN = 'https://app.example.test';
const ADMIN_ORIGIN = 'https://admin.app.example.test';
const FOREIGN_ORIGIN = 'https://evil.example.test';
const WEB = 'web/1.4.0';
const EVENT_KEYS: ReadonlySet<string> = new Set(['u', 't', 'c', 'm', 's']);
// ws.upgrade allows 30 upgrades a minute per user.
const UPGRADES_PER_MINUTE = 30;

type Person = { id: string; auth: TestAuth };
type Discrete = Extract<WsAnyServerFrame, { type: 'message' | 'read' | 'request' }>;

let opened: TestWsClient[] = [];

afterEach(async () => {
  const clients = opened;
  opened = [];
  for (const client of clients) {
    client.close();
  }
  await Promise.all(clients.map((client) => client.closed));
  // Ids and counts only: every frame parsed and carried no key beyond the schema's.
  for (const client of clients) {
    expect(client.violations).toEqual([]);
  }
});

// Every request comes from its own address, so no case nears a per-address limit.
let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost % 250)}`;
  nextHost += 1;
  return ip;
}

function db(pair: ReplicaPair): Db {
  return pair.a.deps.db;
}

async function open(url: string, options: ConnectOptions = {}): Promise<TestWsClient> {
  const client = await connectWs(url, options);
  opened.push(client);
  return client;
}

/** The refusal of an upgrade that must not open. */
async function refusal(url: string, options: ConnectOptions = {}): Promise<UpgradeRefused> {
  try {
    const client = await connectWs(url, options);
    opened.push(client);
  } catch (error) {
    if (error instanceof UpgradeRefused) {
      return error;
    }
    throw error;
  }
  throw new Error('The upgrade was accepted.');
}

function expectRefusal(refused: UpgradeRefused, code: ErrorCode): void {
  expect(refused.status).toBe(ERROR_CODES[code].status);
  expect(ErrorEnvelopeSchema.parse(refused.body).error.code).toBe(code);
}

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} did not happen within ${String(ms)} ms.`));
    }, ms);
  });
  return Promise.race([promise, deadline]).finally(() => {
    clearTimeout(timer);
  });
}

async function expectClose(client: TestWsClient, code: number, ms = 2_000): Promise<void> {
  expect((await within(client.closed, ms, `close ${String(code)}`)).code).toBe(code);
}

async function member(
  pair: ReplicaPair,
  overrides: Parameters<typeof insertUser>[1] = {},
): Promise<Person> {
  const row = await insertUser(db(pair), { onboardingStep: 'done', ...overrides });
  return { id: row.id, auth: await signIn(db(pair), row, 'bearer') };
}

/** A further bearer session of `person`, as another device. */
async function device(pair: ReplicaPair, person: Person): Promise<TestAuth> {
  return signIn(db(pair), { id: person.id }, 'bearer');
}

function discrete(frames: readonly WsAnyServerFrame[]): WsAnyServerFrame[] {
  return frames.filter(
    (frame) => frame.type === 'message' || frame.type === 'read' || frame.type === 'request',
  );
}

function same(expected: Discrete): (frame: WsAnyServerFrame) => boolean {
  return (frame) => JSON.stringify(frame) === JSON.stringify(expected);
}

async function unreadCountOf(replica: Replica, auth: TestAuth) {
  const response = await replica.request.get('/v1/messages/unread-count', { auth });
  expect(response.status).toBe(200);
  return UnreadMessageCountsSchema.parse(await response.json());
}

async function unreadNotificationsOf(replica: Replica, auth: TestAuth): Promise<number> {
  const response = await replica.request.get('/v1/me', { auth });
  expect(response.status).toBe(200);
  return MeSchema.parse(await response.json()).unreadNotifications;
}

async function ok(response: TestResponse): Promise<void> {
  if (response.status >= 300) {
    throw new Error(`Expected success, got ${String(response.status)}: ${await response.text()}`);
  }
}

async function sendText(
  replica: Replica,
  auth: TestAuth,
  conversationId: string,
  body = 'Fixture live text',
): Promise<string> {
  const response = await replica.request.post(`/v1/conversations/${conversationId}/messages`, {
    auth,
    body: { id: idAt(replica.deps.clock.now()), body },
  });
  expect(response.status).toBe(201);
  return MessageViewSchema.parse(await response.json()).id;
}

async function photoUpload(replica: Replica, auth: TestAuth): Promise<string> {
  const jpeg = await sharp({
    create: { width: 8, height: 10, channels: 3, background: { r: 90, g: 120, b: 150 } },
  })
    .jpeg()
    .toBuffer();
  const bytes = new Uint8Array(jpeg);
  const response = await replica.request.post('/v1/uploads', {
    auth,
    body: { kind: 'photo', purpose: 'message', contentType: 'image/jpeg', size: bytes.length },
  });
  expect(response.status).toBe(201);
  const ticket = UploadTicketSchema.parse(await response.json());
  const posted = await uploadWithPolicy(ticket, bytes, 'image/jpeg');
  expect(posted.status).toBeLessThan(300);
  return ticket.key;
}

function fixtureMedia(conversationId: string, messageId: string) {
  return {
    thumb_key: `messages/${conversationId}/${messageId}/320.jpg`,
    width: 1080,
    height: 1350,
    blurhash: FIXTURE_BLURHASH,
    original_sha256: 'a'.repeat(64),
    sha256: 'b'.repeat(64),
    dhash: '0',
  };
}

/** The code the replica's capture mailer last sent to `to`. */
function mailedCode(replica: Replica, to: string): string {
  const mailer = replica.deps.mailer;
  if (!isCaptureMailer(mailer)) {
    throw new Error('The replica has no capture mailer.');
  }
  const last = mailer
    .captured()
    .filter((message) => message.to.includes(to))
    .at(-1);
  const code = /\b\d{6}\b/.exec(last?.text ?? '')?.[0];
  if (code === undefined) {
    throw new Error('No code was mailed to the address.');
  }
  return code;
}

/** E-AUTH-01 then E-AUTH-02 through `replica`, optionally carrying a session. */
async function emailSignIn(replica: Replica, email: string, carried?: TestAuth): Promise<void> {
  const started = await replica.request.post('/v1/auth/email/start', {
    ip: freshIp(),
    body: { email },
  });
  expect(started.status).toBe(200);
  const { pendingToken } = await started.json<{ pendingToken: string }>();
  const verified = await replica.request.post('/v1/auth/email/verify', {
    ip: freshIp(),
    body: { pendingToken, code: mailedCode(replica, email) },
    ...(carried === undefined ? {} : { auth: carried }),
  });
  expect(verified.status).toBe(200);
}

/** Users A, B and C with A1 on `a`, B1 on `b`, B2 (B's other device) on `a` and C1 on `a`. */
async function trio(pair: ReplicaPair, aOverrides: Parameters<typeof insertUser>[1] = {}) {
  const A = await member(pair, aOverrides);
  const B = await member(pair);
  const C = await member(pair);
  const bOther = await device(pair, B);
  const A1 = await open(pair.a.url, { auth: A.auth });
  const B1 = await open(pair.b.url, { auth: B.auth });
  const B2 = await open(pair.a.url, { auth: bOther });
  const C1 = await open(pair.a.url, { auth: C.auth });
  return { A, B, C, bOther, A1, B1, B2, C1 };
}

type Trio = Awaited<ReturnType<typeof trio>>;

type SocketExpectation = {
  discrete?: Discrete[];
  unread?: { messages: number; requests: number } | 'counted';
  notification?: number;
};

/**
 * The frames of one event row: each expected discrete frame and count, the counts equal to the
 * endpoints, then a barrier for A, B and C after which no other message, read or request frame has
 * arrived on any socket, and no count event for a user the row does not name.
 */
async function expectRow(
  pair: ReplicaPair,
  world: Trio,
  capture: OsEventCapture,
  rows: { A1?: SocketExpectation; B?: SocketExpectation; named: string[] },
): Promise<void> {
  const sockets: { client: TestWsClient; who: Person; auth: TestAuth; e: SocketExpectation }[] = [
    { client: world.A1, who: world.A, auth: world.A.auth, e: rows.A1 ?? {} },
    { client: world.B1, who: world.B, auth: world.B.auth, e: rows.B ?? {} },
    { client: world.B2, who: world.B, auth: world.bOther, e: rows.B ?? {} },
  ];
  for (const { client, auth, e } of sockets) {
    for (const frame of e.discrete ?? []) {
      await client.next(same(frame));
    }
    if (e.unread !== undefined) {
      const frame = await client.next((f) => f.type === 'unread');
      const counts = await unreadCountOf(pair.a, auth);
      expect(frame).toEqual({ type: 'unread', ...counts });
      if (e.unread !== 'counted') {
        expect(counts).toEqual(e.unread);
      }
    }
    if (e.notification !== undefined) {
      const frame = await client.next((f) => f.type === 'notification');
      expect(frame).toEqual({ type: 'notification', unreadNotifications: e.notification });
      expect(await unreadNotificationsOf(pair.a, auth)).toBe(e.notification);
    }
  }
  const barriers = new Map<string, string>();
  for (const person of [world.A, world.B, world.C]) {
    barriers.set(person.id, await sendBarrier(db(pair), person.id));
  }
  for (const { client, who, e } of [
    ...sockets,
    { client: world.C1, who: world.C, e: {} satisfies SocketExpectation },
  ]) {
    const before = await client.untilBarrier(barriers.get(who.id) ?? '');
    expect(discrete(before)).toEqual(e.discrete ?? []);
  }
  await capture.flush();
  const counted = capture.events.filter(
    (event) => event.t === 'unread' || event.t === 'notification',
  );
  for (const event of counted) {
    expect(rows.named).toContain(event.u);
  }
}

describe('event rows across replicas', () => {
  let pair: ReplicaPair;
  let capture: OsEventCapture | null = null;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  async function startCapture(): Promise<OsEventCapture> {
    const started = await captureOsEvents(db(pair));
    capture = started;
    return started;
  }

  afterEach(async () => {
    const stopping = capture;
    capture = null;
    await stopping?.stop();
  });

  it('E-01 a sent message in an active conversation', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const capture = await startCapture();
    const m = await sendText(pair.b, w.B.auth, conversation.id);
    const frame: Discrete = { type: 'message', conversationId: conversation.id, messageId: m };
    await expectRow(pair, w, capture, {
      A1: { discrete: [frame], unread: { messages: 1, requests: 0 } },
      B: { discrete: [frame], unread: { messages: 0, requests: 0 } },
      named: [w.A.id, w.B.id],
    });
  });

  it('E-02 a new request', async () => {
    const w = await trio(pair, { dmPolicy: 'everyone' });
    const capture = await startCapture();
    const response = await pair.b.request.post('/v1/conversations', {
      auth: w.B.auth,
      body: { userId: w.A.id, message: { id: idAt(pair.b.deps.clock.now()), body: 'Fixture ask' } },
    });
    expect(response.status).toBe(201);
    const started = StartConversationResponseSchema.parse(await response.json());
    const c = started.conversation.id;
    await expectRow(pair, w, capture, {
      A1: {
        discrete: [{ type: 'request', conversationId: c }],
        unread: { messages: 0, requests: 1 },
      },
      B: {
        discrete: [{ type: 'message', conversationId: c, messageId: started.message.id }],
        unread: 'counted',
      },
      named: [w.A.id, w.B.id],
    });
  });

  it('E-03 a photo while it is processing', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const uploadKey = await photoUpload(pair.b, w.B.auth);
    const capture = await startCapture();
    const response = await pair.b.request.post(`/v1/conversations/${conversation.id}/messages`, {
      auth: w.B.auth,
      body: { id: idAt(pair.b.deps.clock.now()), uploadKey },
    });
    expect(response.status).toBe(201);
    const photo = MessageViewSchema.parse(await response.json());
    expect(photo.status).toBe('processing');
    await expectRow(pair, w, capture, {
      B: {
        discrete: [{ type: 'message', conversationId: conversation.id, messageId: photo.id }],
        unread: 'counted',
      },
      named: [w.B.id],
    });
  });

  it('E-04 a photo delivered by the media job', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const photo = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.B.id,
      photo: true,
      status: 'processing',
    });
    const capture = await startCapture();
    await db(pair).transaction(async (tx) => {
      const { delivered } = await markMessageDelivered(
        tx,
        photo.id,
        fixtureMedia(conversation.id, photo.id),
      );
      expect(delivered).toBe(true);
      await emitEvent(tx, { u: w.B.id, t: 'message', c: conversation.id, m: photo.id });
      await emitEvent(tx, { u: w.A.id, t: 'message', c: conversation.id, m: photo.id });
      await emitEvent(tx, { u: w.A.id, t: 'unread' });
    });
    const frame: Discrete = {
      type: 'message',
      conversationId: conversation.id,
      messageId: photo.id,
    };
    await expectRow(pair, w, capture, {
      A1: { discrete: [frame], unread: { messages: 1, requests: 0 } },
      B: { discrete: [frame] },
      named: [w.A.id],
    });
  });

  it('E-05 a photo blocked by the media job', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const photo = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.B.id,
      photo: true,
      status: 'processing',
    });
    const capture = await startCapture();
    await db(pair).transaction(async (tx) => {
      const { changed } = await markMessageBlocked(tx, photo.id);
      expect(changed).toBe(true);
      await emitEvent(tx, { u: w.B.id, t: 'message', c: conversation.id, m: photo.id });
    });
    await expectRow(pair, w, capture, {
      B: {
        discrete: [{ type: 'message', conversationId: conversation.id, messageId: photo.id }],
      },
      named: [],
    });
  });

  it('E-06 a removed message', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const message = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.B.id,
    });
    const capture = await startCapture();
    await ok(await pair.b.request.delete(`/v1/messages/${message.id}`, { auth: w.B.auth }));
    const frame: Discrete = {
      type: 'message',
      conversationId: conversation.id,
      messageId: message.id,
    };
    await expectRow(pair, w, capture, {
      A1: { discrete: [frame] },
      B: { discrete: [frame] },
      named: [w.A.id, w.B.id],
    });
  });

  it('E-07 a read marker in an active conversation', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const message = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.B.id,
    });
    const capture = await startCapture();
    await ok(
      await pair.a.request.post(`/v1/conversations/${conversation.id}/read`, {
        auth: w.A.auth,
        body: { messageId: message.id },
      }),
    );
    await expectRow(pair, w, capture, {
      A1: { unread: { messages: 0, requests: 0 } },
      B: {
        discrete: [{ type: 'read', conversationId: conversation.id, messageId: message.id }],
      },
      named: [w.A.id],
    });
  });

  it('E-07 no read receipt in a request', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), {
      users: [w.B.id, w.A.id],
      status: 'request',
    });
    const message = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.B.id,
    });
    const capture = await startCapture();
    await ok(
      await pair.a.request.post(`/v1/conversations/${conversation.id}/read`, {
        auth: w.A.auth,
        body: { messageId: message.id },
      }),
    );
    await expectRow(pair, w, capture, { A1: { unread: 'counted' }, named: [w.A.id] });
  });

  async function requestFromB(w: Trio): Promise<string> {
    const conversation = await insertConversation(db(pair), {
      users: [w.B.id, w.A.id],
      status: 'request',
    });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    return conversation.id;
  }

  it('E-08 an accepted request', async () => {
    const w = await trio(pair);
    const c = await requestFromB(w);
    const capture = await startCapture();
    await ok(await pair.a.request.post(`/v1/conversations/${c}/accept`, { auth: w.A.auth }));
    await expectRow(pair, w, capture, {
      A1: { unread: 'counted' },
      B: { discrete: [{ type: 'request', conversationId: c }] },
      named: [w.A.id],
    });
  });

  it('E-09 a declined request tells the requester nothing', async () => {
    const w = await trio(pair);
    const c = await requestFromB(w);
    const capture = await startCapture();
    await ok(await pair.a.request.post(`/v1/conversations/${c}/decline`, { auth: w.A.auth }));
    // Before the barriers, which are events for B of their own.
    await capture.flush();
    expect(capture.forUser(w.B.id)).toEqual([]);
    await expectRow(pair, w, capture, { A1: { unread: 'counted' }, named: [w.A.id] });
  });

  it('E-10 a cleared conversation', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    const capture = await startCapture();
    await ok(
      await pair.a.request.delete(`/v1/conversations/${conversation.id}`, { auth: w.A.auth }),
    );
    await expectRow(pair, w, capture, { A1: { unread: 'counted' }, named: [w.A.id] });
  });

  it('E-11 a block or unblock tells both users', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    expect(await unreadCountOf(pair.a, w.A.auth)).toEqual({ messages: 1, requests: 0 });
    expect(await unreadCountOf(pair.a, w.B.auth)).toEqual({ messages: 0, requests: 0 });
    const sockets = [
      { client: w.A1, who: w.A, auth: w.A.auth },
      { client: w.B1, who: w.B, auth: w.B.auth },
      { client: w.B2, who: w.B, auth: w.bOther },
    ];
    for (const [step, expected] of [
      ['block', { A: { messages: 0, requests: 0 }, B: { messages: 0, requests: 0 } }],
      ['unblock', { A: { messages: 1, requests: 0 }, B: { messages: 0, requests: 0 } }],
    ] as const) {
      const capture = await startCapture();
      // The block goes through `b`, the unblock through `a`.
      const response =
        step === 'block'
          ? await pair.b.request.post(`/v1/users/${w.A.id}/block`, { auth: w.B.auth })
          : await pair.a.request.delete(`/v1/users/${w.A.id}/block`, { auth: w.B.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ blocked: step === 'block' });
      for (const { client, who, auth } of sockets) {
        const frame = await client.next((f) => f.type === 'unread', 2_000);
        const counts = who.id === w.A.id ? expected.A : expected.B;
        expect(frame).toEqual({ type: 'unread', ...counts });
        expect(await unreadCountOf(pair.a, auth)).toEqual(counts);
      }
      await capture.flush();
      // Exactly one `unread` event for each of the pair, one `rooms_reset` for B, who blocks, and no
      // other event.
      expect(capture.events).toHaveLength(3);
      expect(capture.forUser(w.A.id)).toEqual([{ u: w.A.id, t: 'unread' }]);
      expect(capture.forUser(w.B.id)).toEqual([
        { u: w.B.id, t: 'unread' },
        { u: w.B.id, t: 'rooms_reset' },
      ]);
      // Only once every frame has arrived and every barrier passed does the next step start, so
      // the hub's coalescing window of this step has closed.
      const barriers = new Map<string, string>();
      for (const person of [w.A, w.B, w.C]) {
        barriers.set(person.id, await sendBarrier(db(pair), person.id));
      }
      for (const { client, who } of sockets) {
        const before = await client.untilBarrier(barriers.get(who.id) ?? '');
        expect(discrete(before)).toEqual([]);
        expect(before.filter((frame) => frame.type === 'unread')).toHaveLength(1);
        // These apps have not asked for the notices of rooms.
        expect(before.some((frame) => frame.type === 'rooms_reset')).toBe(false);
      }
      expect(await w.C1.untilBarrier(barriers.get(w.C.id) ?? '')).toEqual([]);
      if (step === 'block') {
        // The unblock's capture is stopped by afterEach.
        await capture.stop();
      }
    }
  });

  it('E-12 an account that starts deleting tells its partners', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    const capture = await startCapture();
    await confirmAs(db(pair), w.B.auth, 'account');
    expect((await pair.b.request.delete('/v1/me', { auth: w.B.auth })).status).toBe(202);
    await expectClose(w.B1, WS_CLOSE.sessionEnded);
    await expectClose(w.B2, WS_CLOSE.sessionEnded);
    const frame = await w.A1.next((f) => f.type === 'unread');
    expect(frame).toEqual({ type: 'unread', ...(await unreadCountOf(pair.a, w.A.auth)) });
    const aBarrier = await sendBarrier(db(pair), w.A.id);
    const cBarrier = await sendBarrier(db(pair), w.C.id);
    expect(discrete(await w.A1.untilBarrier(aBarrier))).toEqual([]);
    expect(discrete(await w.C1.untilBarrier(cBarrier))).toEqual([]);
    await capture.flush();
    for (const event of capture.events.filter((e) => e.t === 'unread' || e.t === 'notification')) {
      expect(event.u).toBe(w.A.id);
    }
  });

  itWithFeedOpen('E-13 notification rows inserted', async () => {
    const w = await trio(pair);
    const capture = await startCapture();
    await db(pair).transaction(async (tx) => {
      await tx
        .insert(notifications)
        .values(makeNotification({ userId: w.A.id, type: 'like', target: null }));
      await emitEvent(tx, { u: w.A.id, t: 'notification' });
    });
    await expectRow(pair, w, capture, { A1: { notification: 1 }, named: [w.A.id] });
  });

  it('E-14 notifications marked read on another device', async () => {
    const w = await trio(pair);
    const second = await device(pair, w.A);
    const A2 = await open(pair.b.url, { auth: second });
    const first = makeNotification({ userId: w.A.id, type: 'like', target: null });
    const newest = makeNotification({ userId: w.A.id, type: 'like', target: null });
    await db(pair).insert(notifications).values([first, newest]);
    const capture = await startCapture();
    await ok(
      await pair.b.request.post('/v1/notifications/read', {
        auth: second,
        body: { upTo: newest.id },
      }),
    );
    expect(await A2.next((f) => f.type === 'notification')).toEqual({
      type: 'notification',
      unreadNotifications: 0,
    });
    await expectRow(pair, w, capture, { A1: { notification: 0 }, named: [w.A.id] });
  });

  it('delivers across replicas', async () => {
    // Every write goes through b; every frame is awaited on A1 on a.
    const w = await trio(pair, { dmPolicy: 'everyone' });
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    const earlier = await insertMessage(db(pair), {
      conversationId: conversation.id,
      senderId: w.A.id,
    });
    await startCapture();
    const m = await sendText(pair.b, w.B.auth, conversation.id);
    await w.A1.next(same({ type: 'message', conversationId: conversation.id, messageId: m }));
    await w.A1.next((f) => f.type === 'unread');

    await ok(
      await pair.b.request.post(`/v1/conversations/${conversation.id}/read`, {
        auth: w.B.auth,
        body: { messageId: earlier.id },
      }),
    );
    await w.A1.next(same({ type: 'read', conversationId: conversation.id, messageId: earlier.id }));

    const D = await member(pair);
    const started = await pair.b.request.post('/v1/conversations', {
      auth: D.auth,
      body: { userId: w.A.id, message: { id: idAt(pair.b.deps.clock.now()), body: 'Fixture ask' } },
    });
    expect(started.status).toBe(201);
    const request = StartConversationResponseSchema.parse(await started.json());
    await w.A1.next(same({ type: 'request', conversationId: request.conversation.id }));

    const second = await device(pair, w.A);
    const newest = makeNotification({ userId: w.A.id, type: 'like', target: null });
    await db(pair).insert(notifications).values(newest);
    await ok(
      await pair.b.request.post('/v1/notifications/read', {
        auth: second,
        body: { upTo: newest.id },
      }),
    );
    await w.A1.next((f) => f.type === 'notification');
  });

  it('blocks apply to events', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    await insertBlock(db(pair), { blockerId: w.A.id, blockedId: w.B.id });
    const capture = await startCapture();
    const response = await pair.b.request.post(`/v1/conversations/${conversation.id}/messages`, {
      auth: w.B.auth,
      body: { id: idAt(pair.b.deps.clock.now()), body: 'Fixture blocked' },
    });
    expect(response.status).toBe(404);
    const barrier = await sendBarrier(db(pair), w.A.id);
    expect(discrete(await w.A1.untilBarrier(barrier))).toEqual([]);
    await capture.flush();
    expect(capture.forUser(w.A.id).filter((event) => event.t !== 'request')).toEqual([]);
  });

  it('sent inside the transaction', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), {
      users: [w.B.id, w.A.id],
      status: 'request',
    });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    const uploadKey = await photoUpload(pair.b, w.B.auth);
    const capture = await startCapture();
    // A rolled-back transaction sends nothing.
    await expect(
      db(pair).transaction(async (tx) => {
        await emitEvent(tx, {
          u: w.A.id,
          t: 'message',
          c: conversation.id,
          m: idAt(pair.a.deps.clock.now()),
        });
        throw new Error('rolled back on purpose');
      }),
    ).rejects.toThrow('rolled back on purpose');
    // A photo into a request is refused, and sends nothing.
    const refused = await pair.b.request.post(`/v1/conversations/${conversation.id}/messages`, {
      auth: w.B.auth,
      body: { id: idAt(pair.b.deps.clock.now()), uploadKey },
    });
    expect(refused.status).toBe(422);
    expect(ErrorEnvelopeSchema.parse(await refused.json()).error.code).toBe('request_text_only');
    await capture.flush();
    expect(capture.events).toEqual([]);
    const barrier = await sendBarrier(db(pair), w.A.id);
    expect(discrete(await w.A1.untilBarrier(barrier))).toEqual([]);
  });

  it('unread events within 250 ms give one frame', async () => {
    const w = await trio(pair);
    const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
    await insertMessage(db(pair), { conversationId: conversation.id, senderId: w.B.id });
    const capture = await startCapture();
    for (let n = 0; n < 2; n += 1) {
      await db(pair).transaction(async (tx) => {
        await emitEvent(tx, { u: w.A.id, t: 'unread' });
      });
    }
    await capture.flush();
    expect(capture.forUser(w.A.id)).toEqual([
      { u: w.A.id, t: 'unread' },
      { u: w.A.id, t: 'unread' },
    ]);
    await w.A1.next((f) => f.type === 'unread');
    const barrier = await sendBarrier(db(pair), w.A.id);
    const before = await w.A1.untilBarrier(barrier);
    const unread = before.filter((frame) => frame.type === 'unread');
    expect(unread).toEqual([{ type: 'unread', ...(await unreadCountOf(pair.a, w.A.auth)) }]);
    expect(unread).toEqual([{ type: 'unread', messages: 1, requests: 0 }]);
  });

  it('ids and counts only', async () => {
    const raw = await listenRaw(getTestDatabaseUrl());
    let stopped = false;
    try {
      const w = await trio(pair);
      await startCapture();
      const text = marker();
      // E-01 with the marker as the body.
      const conversation = await insertConversation(db(pair), { users: [w.A.id, w.B.id] });
      const m = await sendText(pair.b, w.B.auth, conversation.id, `Fixture ${text}`);
      await w.A1.next(same({ type: 'message', conversationId: conversation.id, messageId: m }));
      // E-07.
      await ok(
        await pair.a.request.post(`/v1/conversations/${conversation.id}/read`, {
          auth: w.A.auth,
          body: { messageId: m },
        }),
      );
      await w.B1.next(same({ type: 'read', conversationId: conversation.id, messageId: m }));
      // E-13.
      await db(pair).transaction(async (tx) => {
        await tx
          .insert(notifications)
          .values(makeNotification({ userId: w.A.id, type: 'like', target: null }));
        await emitEvent(tx, { u: w.A.id, t: 'notification' });
      });
      await w.A1.next((f) => f.type === 'notification');
      // Logout-all of a user with no socket.
      const D = await member(pair);
      expect(
        (
          await pair.a.request.post('/v1/auth/logout-all', {
            auth: D.auth,
            body: {},
            ip: freshIp(),
          })
        ).status,
      ).toBe(204);
      const barrier = await sendBarrier(db(pair), w.A.id);
      await w.A1.untilBarrier(barrier);
      // Its query answers after every notification already sent to it.
      stopped = true;
      await raw.stop();

      expect(raw.payloads.some((payload) => payload.includes(barrier))).toBe(true);
      const types: ReadonlySet<string> = new Set(OS_EVENT_TYPES);
      for (const payload of raw.payloads) {
        expect(payload).not.toContain(text);
        const parsed: unknown = JSON.parse(payload);
        if (typeof parsed !== 'object' || parsed === null) {
          throw new Error('An event payload is not a JSON object.');
        }
        for (const [key, value] of Object.entries(parsed)) {
          expect(EVENT_KEYS.has(key), key).toBe(true);
          if (key === 't') {
            expect(types.has(String(value))).toBe(true);
          } else {
            expect(String(value)).toMatch(UUID);
          }
        }
      }
      expect(raw.payloads.some((payload) => payload.includes('"session_ended"'))).toBe(true);
      for (const client of [w.A1, w.B1, w.B2, w.C1]) {
        expect(JSON.stringify(client.frames)).not.toContain(text);
      }
    } finally {
      if (!stopped) {
        await raw.stop();
      }
    }
  });

  it('one listen connection per replica', async () => {
    expect(await pair.listenConnectionCount()).toBe(2);
  });
});

describe('ending sessions', () => {
  let pair: ReplicaPair;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  it('deleting a session closes its socket on another replica within a second', async () => {
    const A = await member(pair);
    const s2 = await device(pair, A);
    const onA = await open(pair.a.url, { auth: A.auth });
    const onB = await open(pair.b.url, { auth: A.auth });
    const other = await open(pair.a.url, { auth: s2 });
    const logout = await pair.b.request.post('/v1/auth/logout', {
      auth: A.auth,
      body: {},
      ip: freshIp(),
    });
    expect(logout.status).toBe(204);
    await expectClose(onA, WS_CLOSE.sessionEnded, 1_000);
    await expectClose(onB, WS_CLOSE.sessionEnded, 1_000);
    const barrier = await sendBarrier(db(pair), A.id);
    await other.untilBarrier(barrier);
  });

  it('logout-all closes every socket of the user on both replicas', async () => {
    const A = await member(pair);
    const C = await member(pair);
    const sessions = [A.auth, await device(pair, A), await device(pair, A)];
    const sockets: TestWsClient[] = [];
    for (const auth of sessions) {
      sockets.push(await open(pair.a.url, { auth }));
      sockets.push(await open(pair.b.url, { auth }));
    }
    const C1 = await open(pair.a.url, { auth: C.auth });
    const all = await pair.a.request.post('/v1/auth/logout-all', {
      auth: A.auth,
      body: {},
      ip: freshIp(),
    });
    expect(all.status).toBe(204);
    for (const socket of sockets) {
      await expectClose(socket, WS_CLOSE.sessionEnded);
    }
    await C1.untilBarrier(await sendBarrier(db(pair), C.id));
  });

  it("a replaced session's socket closes", async () => {
    const X = await member(pair);
    await insertUser(db(pair), { email: 'replace.target@example.test' });
    const s2 = await device(pair, X);
    const kept = await open(pair.a.url, { auth: X.auth });
    const replaced = await open(pair.a.url, { auth: s2 });
    await emailSignIn(pair.b, 'replace.target@example.test', s2);
    await expectClose(replaced, WS_CLOSE.sessionEnded);
    await kept.untilBarrier(await sendBarrier(db(pair), X.id));
  });

  it('the session evicted by a 21st sign-in loses its socket', async () => {
    const user = await insertUser(db(pair), { email: 'evicted.socket@example.test' });
    const now = pair.b.deps.clock.now();
    const tokens: string[] = [];
    for (let hours = 1; hours <= 20; hours += 1) {
      const { token } = await insertSession(db(pair), {
        userId: user.id,
        lastSeenAt: new Date(now.getTime() - hours * HOUR_MS),
      });
      tokens.push(token);
    }
    const oldest = tokens.at(-1) ?? '';
    const evicted = await open(pair.a.url, { auth: { kind: 'bearer', token: oldest } });
    const others = [
      await open(pair.a.url, { auth: { kind: 'bearer', token: tokens[0] ?? '' } }),
      await open(pair.b.url, { auth: { kind: 'bearer', token: tokens[1] ?? '' } }),
    ];
    await emailSignIn(pair.b, 'evicted.socket@example.test');
    await expectClose(evicted, WS_CLOSE.sessionEnded);
    const barrier = await sendBarrier(db(pair), user.id);
    for (const other of others) {
      await other.untilBarrier(barrier);
    }
  });

  it("a deleted session's socket closes at the next check", async () => {
    const A = await member(pair);
    const { row, token } = await insertSession(db(pair), { userId: A.id });
    const socket = await open(pair.a.url, { auth: { kind: 'bearer', token } });
    const kept = await open(pair.a.url, { auth: A.auth });
    // A plain delete sends no event: only the re-check finds it.
    await db(pair).execute(sql`delete from sessions where id = ${row.id}`);
    await pair.a.hub.runSessionRecheck();
    await expectClose(socket, WS_CLOSE.sessionEnded);
    await kept.untilBarrier(await sendBarrier(db(pair), A.id));
  });

  it('an expired session is closed by the re-check', async () => {
    const A = await member(pair);
    const { row, token } = await insertSession(db(pair), { userId: A.id });
    const socket = await open(pair.a.url, { auth: { kind: 'bearer', token } });
    // The data moves, not the clock.
    await db(pair).execute(
      sql`update sessions set expires_at = now() - interval '1 second' where id = ${row.id}`,
    );
    await pair.a.hub.runSessionRecheck();
    await expectClose(socket, WS_CLOSE.sessionEnded);
  });

  it('session end closes sockets', async () => {
    const A = await member(pair);
    const onA = await open(pair.a.url, { auth: A.auth });
    const onB = await open(pair.b.url, { auth: A.auth });
    const logout = await pair.b.request.post('/v1/auth/logout', {
      auth: A.auth,
      body: {},
      ip: freshIp(),
    });
    expect(logout.status).toBe(204);
    await expectClose(onA, WS_CLOSE.sessionEnded);
    await expectClose(onB, WS_CLOSE.sessionEnded);

    const B = await member(pair);
    const sockets: TestWsClient[] = [];
    for (let n = 0; n < 6; n += 1) {
      sockets.push(await open(pair.a.url, { auth: B.auth }));
    }
    const [oldest, ...rest] = sockets;
    if (oldest === undefined) {
      throw new Error('no socket was opened');
    }
    await expectClose(oldest, WS_CLOSE.replaced);
    const barrier = await sendBarrier(db(pair), B.id);
    for (const socket of rest) {
      await socket.untilBarrier(barrier);
    }
  });
});

describe('the upgrade', () => {
  let pair: ReplicaPair;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  async function cookieMember(): Promise<Person> {
    const row = await insertUser(db(pair), { onboardingStep: 'done' });
    return { id: row.id, auth: await signIn(db(pair), row, 'cookie') };
  }

  function wsOpenLinesFor(userId: string) {
    return captureLogs().lines.filter(
      (line) => line.parsed['event'] === 'ws.open' && line.parsed['userId'] === userId,
    );
  }

  it('authenticates before upgrading', async () => {
    const web = await cookieMember();
    expectRefusal(
      await refusal(pair.a.url, { auth: web.auth, origin: FOREIGN_ORIGIN }),
      'origin_rejected',
    );
    const phone = await member(pair);
    await open(pair.a.url, { auth: phone.auth });
    expectRefusal(
      await refusal(pair.a.url, { query: { token: phone.auth.token } }),
      'unauthenticated',
    );
  });

  it('clients send only pings', async () => {
    const A = await member(pair);
    const hello = await open(pair.a.url, { auth: A.auth });
    hello.send(JSON.stringify({ type: 'hello' }));
    await expectClose(hello, WS_CLOSE.badFrame);
    const flood = await open(pair.a.url, { auth: A.auth });
    for (let n = 1; n <= 21; n += 1) {
      flood.send(JSON.stringify({ type: 'ping', id: n }));
    }
    await expectClose(flood, WS_CLOSE.tooManyFrames);
    const big = await open(pair.a.url, { auth: A.auth });
    big.send('x'.repeat(600));
    await expectClose(big, WS_CLOSE.messageTooBig);
  });

  it("a cookie upgrade with the site's Origin and a web client opens", async () => {
    const web = await cookieMember();
    const socket = await open(pair.a.url, {
      auth: web.auth,
      origin: SITE_ORIGIN,
      client: WEB,
      clientIn: 'query',
    });
    await socket.untilBarrier(await sendBarrier(db(pair), web.id));
  });

  it('a cookie upgrade from the admin host is refused', async () => {
    const web = await cookieMember();
    expectRefusal(
      await refusal(pair.a.url, { auth: web.auth, origin: ADMIN_ORIGIN, client: WEB }),
      'origin_rejected',
    );
    expect(wsOpenLinesFor(web.id)).toEqual([]);
  });

  it('a cookie upgrade with a foreign Origin is refused', async () => {
    const web = await cookieMember();
    for (const options of [
      { origin: FOREIGN_ORIGIN },
      { origin: null },
      { origin: SITE_ORIGIN, client: 'ios/1.4.0' },
    ] satisfies ConnectOptions[]) {
      const refused = await refusal(pair.a.url, { auth: web.auth, ...options });
      expect(refused).toBeInstanceOf(UpgradeRefused);
      expectRefusal(refused, 'origin_rejected');
    }
    expect(wsOpenLinesFor(web.id)).toEqual([]);
  });

  it('a phone upgrade with a bearer header opens whatever the Origin', async () => {
    const phone = await member(pair);
    const socket = await open(pair.a.url, { auth: phone.auth, origin: FOREIGN_ORIGIN });
    await socket.untilBarrier(await sendBarrier(db(pair), phone.id));
  });

  it('an invalid bearer is refused even with a valid cookie', async () => {
    const web = await cookieMember();
    for (const authorization of ['Bearer abc', `Bearer ${'A'.repeat(43)}`]) {
      expectRefusal(
        await refusal(pair.a.url, { auth: web.auth, headers: { Authorization: authorization } }),
        'unauthenticated',
      );
    }
  });

  it('no credentials are refused', async () => {
    expectRefusal(await refusal(pair.a.url), 'unauthenticated');
  });

  it('a token in the query string is refused', async () => {
    const phone = await member(pair);
    expectRefusal(
      await refusal(pair.a.url, { query: { token: phone.auth.token }, client: 'ios/1.4.0' }),
      'unauthenticated',
    );
  });

  it('a deleting account is refused and a suspended one is accepted', async () => {
    const leaving = await member(pair);
    await db(pair)
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: pair.a.deps.clock.now() })
      .where(eq(users.id, leaving.id));
    expectRefusal(await refusal(pair.a.url, { auth: leaving.auth }), 'unauthenticated');
    const suspended = await member(pair, {
      status: 'suspended',
      suspendedAt: pair.a.deps.clock.now(),
      suspendedReason: 'other',
    });
    await open(pair.a.url, { auth: suspended.auth });
  });

  it('a session over one year old is refused', async () => {
    const user = await insertUser(db(pair));
    const now = pair.a.deps.clock.now();
    const { token } = await insertSession(db(pair), {
      userId: user.id,
      createdAt: new Date(now.getTime() - YEAR_MS - DAY_MS),
      authenticatedAt: new Date(now.getTime() - YEAR_MS - DAY_MS),
      expiresAt: new Date(now.getTime() + DAY_MS),
    });
    expectRefusal(
      await refusal(pair.a.url, { auth: { kind: 'bearer', token } }),
      'unauthenticated',
    );
  });

  it('an old build gets 426', async () => {
    const phone = await member(pair);
    expectRefusal(
      await refusal(pair.a.url, { auth: phone.auth, client: 'ios/0.9.0' }),
      'upgrade_required',
    );
  });

  it('the client value', async () => {
    const phone = await member(pair);
    expectRefusal(
      await refusal(pair.a.url, { auth: phone.auth, client: null }),
      'client_header_required',
    );
    expectRefusal(
      await refusal(pair.a.url, { auth: phone.auth, client: 'ios/1.2' }),
      'client_header_required',
    );
    await open(pair.a.url, { auth: phone.auth, client: 'ios/1.2.1000', clientIn: 'query' });
  });

  it('a plain GET is refused', async () => {
    const phone = await member(pair);
    // In process: no Upgrade header reaches the route.
    const response = await pair.a.request.get('/v1/ws', { auth: phone.auth });
    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toMatch(UUID);
    expect(ErrorEnvelopeSchema.parse(await response.json()).error.code).toBe('invalid_request');
  });

  it('31 upgrades in a minute are refused', async () => {
    const phone = await member(pair);
    for (let n = 0; n < UPGRADES_PER_MINUTE; n += 1) {
      const socket = await connectWs(pair.a.url, { auth: phone.auth });
      socket.close();
      await socket.closed;
    }
    const refused = await refusal(pair.a.url, { auth: phone.auth });
    expectRefusal(refused, 'rate_limited');
    expect(Number(refused.retryAfter)).toBeGreaterThanOrEqual(1);
  });

  it('refusals carry the envelope and no security headers', async () => {
    const refused = await refusal(pair.a.url);
    expect(refused.status).toBe(401);
    expect(refused.body).toEqual({
      error: {
        code: 'unauthenticated',
        message: ERROR_CODES.unauthenticated.message,
        fields: {},
      },
    });
    expect(refused.requestId).toMatch(UUID);
    expect(refused.headers['server-timing']).toMatch(/^app;dur=\d+$/);
    expect(refused.headers['strict-transport-security']).toBeUndefined();
    expect(refused.headers['content-security-policy']).toBeUndefined();
    const line = captureLogs().lines.find(
      (entry) =>
        entry.parsed['event'] === 'request.done' && entry.parsed['requestId'] === refused.requestId,
    );
    expect(line?.parsed).toMatchObject({
      method: 'GET',
      route: '/v1/ws',
      status: 401,
      errorCode: 'unauthenticated',
      client: 'ios/1.4.0',
    });
  });

  it('the sixth socket closes the oldest', async () => {
    const A = await member(pair);
    const onA: TestWsClient[] = [];
    for (let n = 0; n < 6; n += 1) {
      onA.push(await open(pair.a.url, { auth: A.auth }));
    }
    const onB: TestWsClient[] = [];
    for (let n = 0; n < 5; n += 1) {
      onB.push(await open(pair.b.url, { auth: A.auth }));
    }
    const [oldest, ...rest] = onA;
    if (oldest === undefined) {
      throw new Error('no socket was opened');
    }
    await expectClose(oldest, WS_CLOSE.replaced);
    // The cap is per replica: the five on b and the five left on a all stay open.
    const barrier = await sendBarrier(db(pair), A.id);
    for (const socket of [...rest, ...onB]) {
      await socket.untilBarrier(barrier);
    }
  });

  it('the server answers a ping with a pong', async () => {
    const A = await member(pair);
    const socket = await open(pair.a.url, { auth: A.auth });
    socket.send(JSON.stringify({ type: 'ping', id: 41 }));
    expect(await socket.next((f) => f.type === 'pong')).toEqual({ type: 'pong', id: 41 });
  });

  it('a client frame other than a ping closes the socket', async () => {
    const A = await member(pair);
    const socket = await open(pair.a.url, { auth: A.auth });
    socket.send(JSON.stringify({ type: 'hello' }));
    await expectClose(socket, WS_CLOSE.badFrame);
  });

  it('an oversized frame closes with 1009', async () => {
    const A = await member(pair);
    const socket = await open(pair.a.url, { auth: A.auth });
    socket.send('x'.repeat(600));
    await expectClose(socket, WS_CLOSE.messageTooBig);
  });

  it('a flood closes with 4429', async () => {
    const A = await member(pair);
    const socket = await open(pair.a.url, { auth: A.auth });
    for (let n = 1; n <= 21; n += 1) {
      socket.send(JSON.stringify({ type: 'ping', id: n }));
    }
    await expectClose(socket, WS_CLOSE.tooManyFrames);
    expect(socket.frames.filter((frame) => frame.type === 'pong')).toHaveLength(20);
  });

  it('the upgrade logs nothing secret', async () => {
    const phone = await member(pair);
    const web = await cookieMember();
    const secret = marker();
    const bearer = await open(pair.a.url, { auth: phone.auth, query: { x: secret } });
    const cookie = await open(pair.a.url, { auth: web.auth });
    await bearer.untilBarrier(await sendBarrier(db(pair), phone.id));
    await cookie.untilBarrier(await sendBarrier(db(pair), web.id));
    const lines = captureLogs().lines;
    for (const user of [phone, web]) {
      expect(
        lines.some(
          (line) =>
            line.parsed['event'] === 'request.done' &&
            line.parsed['route'] === '/v1/ws' &&
            line.parsed['status'] === 101 &&
            line.parsed['userId'] === user.id,
        ),
      ).toBe(true);
      expect(wsOpenLinesFor(user.id)).toHaveLength(1);
    }
    for (const line of lines) {
      expect(line.raw).not.toContain(phone.auth.token);
      expect(line.raw).not.toContain(web.auth.token);
      expect(line.raw).not.toContain('x=');
      expect(line.raw).not.toContain(secret);
    }
  });
});

describe('the listener drops', () => {
  let pair: ReplicaPair;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  it('resync after the listener drops', async () => {
    const A = await member(pair);
    const B = await member(pair);
    const conversation = await insertConversation(db(pair), { users: [A.id, B.id] });
    const A1 = await open(pair.a.url, { auth: A.auth });
    const B1 = await open(pair.b.url, { auth: B.auth });
    const up = pair.a.listenerUp();
    await pair.killListener('a');
    expect(await within(up, 5_000, 'the listener reconnect')).toBe(true);
    await A1.next((f) => f.type === 'resync', 5_000);
    const barrier = await sendBarrier(db(pair), B.id);
    expect((await B1.untilBarrier(barrier)).filter((f) => f.type === 'resync')).toEqual([]);
    const m = await sendText(pair.b, B.auth, conversation.id);
    await A1.next(same({ type: 'message', conversationId: conversation.id, messageId: m }));
  });
});

describe('shutdown', () => {
  let pair: ReplicaPair;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  it('keeps sockets alive and closes them on shutdown', async () => {
    const A = await member(pair);
    const B = await member(pair);
    const A1 = await open(pair.a.url, { auth: A.auth });
    const B1 = await open(pair.b.url, { auth: B.auth });
    await pair.a.stopRealtime();
    await expectClose(A1, WS_CLOSE.goingAway);
    expectRefusal(await refusal(pair.a.url, { auth: A.auth }), 'unavailable');
    await B1.untilBarrier(await sendBarrier(db(pair), B.id));
  });
});

describe('a deaf listener', () => {
  let pair: ReplicaPair;

  beforeAll(async () => {
    pair = await createReplicaPair();
  });

  afterAll(async () => {
    await pair.close();
  });

  it(
    'a listener down past 10 seconds closes sockets with 1013 and refuses upgrades',
    { timeout: 60_000 },
    async () => {
      const A = await member(pair);
      const B = await member(pair);
      const D = await member(pair);
      const conversation = await insertConversation(db(pair), { users: [B.id, D.id] });
      const A1 = await open(pair.a.url, { auth: A.auth });
      const B1 = await open(pair.b.url, { auth: B.auth });
      await pair.holdListenerDown('a');
      await expectClose(A1, WS_CLOSE.tryAgainLater, 15_000);
      expectRefusal(await refusal(pair.a.url, { auth: A.auth }), 'unavailable');
      const m = await sendText(pair.b, B.auth, conversation.id);
      await B1.next(same({ type: 'message', conversationId: conversation.id, messageId: m }));
      const up = pair.a.listenerUp();
      pair.releaseListener('a');
      expect(await within(up, 40_000, 'the listener reconnect')).toBe(true);
      await open(pair.a.url, { auth: A.auth });
    },
  );
});
