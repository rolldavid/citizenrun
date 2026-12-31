import { pushTickets, pushTokens, sessions } from '@citizenrun/db';
import {
  captureOsEvents,
  insertPushTicket,
  insertPushToken,
  insertUser,
  noJobs,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertSession } from '../../testing/factories.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import { createSession, deleteAllSessions, deleteSession, sessionExtension } from './sessions.ts';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2027-03-05T12:00:00.000Z');

function shift(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

async function create(testApp: TestApp, userId: string, platform: 'ios' | 'android' | 'web') {
  return testApp.deps.db.transaction((tx) =>
    createSession(tx, { userId, platform, now: testApp.deps.clock.now(), enqueue: noJobs }),
  );
}

describe('session lifecycle', () => {
  it('create writes the row', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const created = await create(testApp, user.id, 'android');
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.expiresAt).toEqual(shift(now, 90 * DAY_MS));
    expect(created.authenticatedAt).toEqual(now);
    const [row] = await testApp.deps.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, created.sessionId));
    expect(row).toMatchObject({
      userId: user.id,
      tokenHash: sha256Hex(created.token),
      platform: 'android',
      authenticatedAt: now,
      lastSeenAt: now,
      expiresAt: shift(now, 90 * DAY_MS),
      createdAt: now,
    });
  });

  it('delete one', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const created = await create(testApp, user.id, 'ios');
    const deleteOne = () =>
      testApp.deps.db.transaction((tx) =>
        deleteSession(tx, created.sessionId, { enqueue: noJobs }),
      );
    expect(await deleteOne()).toBe(true);
    expect(await deleteOne()).toBe(false);
  });

  it('delete all', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const other = await insertUser(testApp.deps.db);
    await create(testApp, user.id, 'ios');
    await create(testApp, user.id, 'web');
    await create(testApp, user.id, 'android');
    const kept = await create(testApp, other.id, 'ios');
    const deleteAll = () =>
      testApp.deps.db.transaction((tx) => deleteAllSessions(tx, user.id, { enqueue: noJobs }));
    expect(await deleteAll()).toBe(3);
    expect(await deleteAll()).toBe(0);
    const left = await testApp.deps.db.select({ id: sessions.id }).from(sessions);
    expect(left).toEqual([{ id: kept.sessionId }]);
  });

  it('ending every session cascades the push tokens and their tickets', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const phone = await create(testApp, user.id, 'ios');
    const other = await create(testApp, user.id, 'android');
    const token = await insertPushToken(testApp.deps.db, { sessionId: phone.sessionId });
    const otherToken = await insertPushToken(testApp.deps.db, { sessionId: other.sessionId });
    const ticket = await insertPushTicket(testApp.deps.db, { token: token.token });
    // Another user's token and ticket stay.
    const stranger = await insertUser(testApp.deps.db);
    const strangerSession = await create(testApp, stranger.id, 'ios');
    const strangerToken = await insertPushToken(testApp.deps.db, {
      sessionId: strangerSession.sessionId,
    });
    const strangerTicket = await insertPushTicket(testApp.deps.db, { token: strangerToken.token });

    // End all (L-session), the function E-AUTH-10 and the account routes share.
    expect(
      await testApp.deps.db.transaction((tx) =>
        deleteAllSessions(tx, user.id, { enqueue: noJobs }),
      ),
    ).toBe(2);
    const tokens = await testApp.deps.db
      .select({ token: pushTokens.token })
      .from(pushTokens)
      .where(eq(pushTokens.userId, user.id));
    expect(tokens).toEqual([]);
    for (const gone of [token.token, otherToken.token]) {
      expect(
        await testApp.deps.db.select().from(pushTokens).where(eq(pushTokens.token, gone)),
      ).toEqual([]);
    }
    expect(
      await testApp.deps.db.select().from(pushTickets).where(eq(pushTickets.id, ticket.id)),
    ).toEqual([]);
    expect(
      await testApp.deps.db.select().from(pushTickets).where(eq(pushTickets.id, strangerTicket.id)),
    ).toHaveLength(1);
    expect(
      await testApp.deps.db
        .select()
        .from(pushTokens)
        .where(eq(pushTokens.token, strangerToken.token)),
    ).toHaveLength(1);
  });

  it('sessionExtension at 89 days minus a second, at 89 days and near the one-year end', () => {
    const fresh = { sessionCreatedAt: shift(NOW, -DAY_MS), lastSeenAt: NOW, now: NOW };
    expect(sessionExtension({ ...fresh, expiresAt: shift(NOW, 89 * DAY_MS - SECOND_MS) })).toEqual({
      expiresAt: shift(NOW, 90 * DAY_MS),
      lastSeenAt: null,
    });
    expect(sessionExtension({ ...fresh, expiresAt: shift(NOW, 89 * DAY_MS) })).toEqual({
      expiresAt: null,
      lastSeenAt: null,
    });
    // One day before the one-year end: capped at created_at + 365 days.
    const old = { sessionCreatedAt: shift(NOW, -364 * DAY_MS), lastSeenAt: NOW, now: NOW };
    expect(sessionExtension({ ...old, expiresAt: shift(NOW, HOUR_MS) })).toEqual({
      expiresAt: shift(NOW, DAY_MS),
      lastSeenAt: null,
    });
    // Already at the cap: nothing to extend.
    expect(sessionExtension({ ...old, expiresAt: shift(NOW, DAY_MS) })).toEqual({
      expiresAt: null,
      lastSeenAt: null,
    });
  });

  it('lastSeenAt at exactly one hour stays', () => {
    const base = { expiresAt: shift(NOW, 90 * DAY_MS), sessionCreatedAt: NOW, now: NOW };
    expect(sessionExtension({ ...base, lastSeenAt: shift(NOW, -HOUR_MS) }).lastSeenAt).toBeNull();
    expect(sessionExtension({ ...base, lastSeenAt: shift(NOW, -HOUR_MS - 1) }).lastSeenAt).toEqual(
      NOW,
    );
    expect(sessionExtension({ ...base, lastSeenAt: null }).lastSeenAt).toEqual(NOW);
  });
});

// E-15 for the sign-in half of L-session: the eviction of the 21st session and Replace, through
// E-AUTH-01 and E-AUTH-02 (TEST-sessions).
describe('session_ended from a sign-in', () => {
  const START = '/v1/auth/email/start';
  const VERIFY = '/v1/auth/email/verify';

  let testApp: TestApp;
  let capture: OsEventCapture;
  let nextHost = 1;

  function freshIp(): string {
    const ip = `198.51.100.${String(nextHost)}`;
    nextHost += 1;
    return ip;
  }

  beforeEach(async () => {
    testApp = await createTestApp();
    // Noon UTC of the test's day, so no case crosses an hour or a day window.
    const now = testApp.deps.clock.now();
    testApp.deps.clock.set(new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS + 12 * HOUR_MS));
    capture = await captureOsEvents(testApp.deps.db);
  });

  afterEach(async () => {
    await capture.stop();
  });

  /** E-AUTH-01 for `email`, then E-AUTH-02 with the mailed code (or a wrong one). */
  async function emailSignIn(
    email: string,
    options: { auth?: TestAuth; intent?: 'reauth'; wrongCode?: boolean } = {},
  ): Promise<TestResponse> {
    const started = await testApp.request.post(START, { ip: freshIp(), body: { email } });
    expect(started.status).toBe(200);
    const { pendingToken } = await started.json<{ pendingToken: string }>();
    const mailed = testApp.fakes.mailer.codeFor(email);
    if (mailed === null) {
      throw new Error('No code was sent to the address.');
    }
    const code = options.wrongCode === true ? (mailed === '000000' ? '000001' : '000000') : mailed;
    return testApp.request.post(VERIFY, {
      ip: freshIp(),
      body: {
        pendingToken,
        code,
        ...(options.intent === undefined ? {} : { intent: options.intent }),
      },
      ...(options.auth === undefined ? {} : { auth: options.auth }),
    });
  }

  async function sessionIdsOf(userId: string): Promise<string[]> {
    const rows = await testApp.deps.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, userId));
    return rows.map((row) => row.id);
  }

  /** Drops what the fixtures sent, so a case sees only its action's events. */
  async function settle(): Promise<void> {
    await capture.flush();
    capture.clear();
  }

  it('evicting the 21st session sends session_ended with its id', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'evict@example.test' });
    const now = testApp.deps.clock.now();
    const held: string[] = [];
    for (let hours = 1; hours <= 20; hours += 1) {
      const { row } = await insertSession(testApp.deps.db, {
        userId: user.id,
        lastSeenAt: shift(now, -hours * HOUR_MS),
      });
      held.push(row.id);
    }
    const oldest = held.at(-1);
    await settle();

    const response = await emailSignIn('evict@example.test');

    expect(response.status).toBe(200);
    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended', s: oldest }]);
    const left = await sessionIdsOf(user.id);
    expect(left).toHaveLength(20);
    expect(left).not.toContain(oldest);
  });

  it("replacing a session sends session_ended for the replaced session's owner", async () => {
    const x = await insertUser(testApp.deps.db, { email: 'switch-from@example.test' });
    const y = await insertUser(testApp.deps.db, { email: 'switch-to@example.test' });
    const { row: sx, token } = await insertSession(testApp.deps.db, { userId: x.id });
    await settle();

    const response = await emailSignIn('switch-to@example.test', {
      auth: { kind: 'bearer', token },
    });

    expect(response.status).toBe(200);
    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: x.id, t: 'session_ended', s: sx.id }]);
    expect(capture.forUser(y.id)).toEqual([]);
    expect(await sessionIdsOf(x.id)).toEqual([]);
    expect(await sessionIdsOf(y.id)).toHaveLength(1);
  });

  it('re-authenticating replaces the session and sends session_ended for it', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'again@example.test' });
    const earlier = shift(testApp.deps.clock.now(), -2 * HOUR_MS);
    const { row: old, token } = await insertSession(testApp.deps.db, {
      userId: user.id,
      authenticatedAt: earlier,
    });
    await settle();

    const response = await emailSignIn('again@example.test', {
      auth: { kind: 'bearer', token },
      intent: 'reauth',
    });

    expect(response.status).toBe(200);
    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended', s: old.id }]);
    const left = await sessionIdsOf(user.id);
    expect(left).toHaveLength(1);
    expect(left).not.toContain(old.id);
  });

  it('a sign-in that fails sends nothing', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'wrong-code@example.test' });
    const { row: carried, token } = await insertSession(testApp.deps.db, { userId: user.id });
    await settle();

    const response = await emailSignIn('wrong-code@example.test', {
      auth: { kind: 'bearer', token },
      wrongCode: true,
    });

    expect(response.status).toBe(422);
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect(await sessionIdsOf(user.id)).toEqual([carried.id]);
  });
});
