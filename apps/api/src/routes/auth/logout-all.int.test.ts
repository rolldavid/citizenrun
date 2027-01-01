import { pushTickets, pushTokens, sessions } from '@citizenrun/db';
import {
  captureOsEvents,
  insertPushTicket,
  insertPushToken,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertSession } from '../../testing/factories.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-AUTH-10: TEST-api-AUTH, TEST-sessions and CTL-18 for POST /v1/auth/logout-all.
const PATH = '/v1/auth/logout-all';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// auth.logout: 30 a minute per user.
const PER_USER_MINUTE = 30;
// The test environment's PUBLIC_URL is https, so the cookie carries the host prefix.
const COOKIE_NAME = '__Host-os_session';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function logoutAll(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { body: {}, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = JSON.parse(await response.text());
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function sessionCountOf(userId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, userId));
  return rows.length;
}

async function tokenCountOf(userId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ token: pushTokens.token })
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId));
  return rows.length;
}

async function sessionIdOf(auth: TestAuth): Promise<string> {
  const [row] = await testApp.deps.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  if (row === undefined) {
    throw new Error('The session row is missing.');
  }
  return row.id;
}

async function meStatus(auth: TestAuth): Promise<number> {
  return (await testApp.request.get('/v1/me', { auth })).status;
}

/** Three sessions of one user on ios, android and web, the two phones with a push token each. */
async function threeSessions(overrides: Parameters<typeof insertUser>[1] = {}) {
  const user = await insertUser(testApp.deps.db, overrides);
  const ios = await signIn(testApp.deps.db, user, 'bearer');
  const android: TestAuth = {
    kind: 'bearer',
    token: (await insertSession(testApp.deps.db, { userId: user.id, platform: 'android' })).token,
  };
  const web = await signIn(testApp.deps.db, user, 'cookie');
  const iosToken = await insertPushToken(testApp.deps.db, {
    sessionId: await sessionIdOf(ios),
    platform: 'ios',
  });
  await insertPushToken(testApp.deps.db, {
    sessionId: await sessionIdOf(android),
    platform: 'android',
  });
  return { user, ios, android, web, iosToken };
}

function expectClearedCookie(response: TestResponse): void {
  const cookies = response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) {
    const [pair, ...attributes] = cookie.split(';').map((part) => part.trim());
    expect(pair).toBe(`${COOKIE_NAME}=`);
    expect(attributes).toContain('Max-Age=0');
    expect(attributes).toContain('Path=/');
  }
}

describe('POST /v1/auth/logout-all', () => {
  it('ok', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const response = await logoutAll({ auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('ends every session', async () => {
    const { user, ios, android, web, iosToken } = await threeSessions();
    for (const auth of [ios, android, web]) {
      expect(await meStatus(auth)).toBe(200);
    }
    expect(await tokenCountOf(user.id)).toBe(2);
    const ticket = await insertPushTicket(testApp.deps.db, { token: iosToken.token });
    expect((await logoutAll({ auth: android })).status).toBe(204);
    for (const auth of [ios, android]) {
      expect(await meStatus(auth)).toBe(401);
    }
    // The ended cookie no longer resolves: a session-required route answers 401 and clears it.
    expect(await meStatus(web)).toBe(401);
    expect(await sessionCountOf(user.id)).toBe(0);
    expect(await tokenCountOf(user.id)).toBe(0);
    const tickets = await testApp.deps.db
      .select({ id: pushTickets.id })
      .from(pushTickets)
      .where(eq(pushTickets.id, ticket.id));
    expect(tickets).toEqual([]);
  });

  it('the web cookie is cleared', async () => {
    const { user, web } = await threeSessions();
    const response = await logoutAll({ auth: web });
    expect(response.status).toBe(204);
    expectClearedCookie(response);
    expect(await sessionCountOf(user.id)).toBe(0);
  });

  it('requires a session', async () => {
    await expectEnvelope(await logoutAll(), 'unauthenticated');
    await expectEnvelope(await logoutAll({ client: 'web/1.4.0' }), 'unauthenticated');
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, user, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * 24 * 60 * MINUTE_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await logoutAll({ auth: expired }), 'unauthenticated');
  });

  it("another user's sessions are untouched", async () => {
    const mine = await threeSessions();
    const other = await threeSessions();
    expect((await logoutAll({ auth: mine.ios })).status).toBe(204);
    expect(await sessionCountOf(mine.user.id)).toBe(0);
    expect(await sessionCountOf(other.user.id)).toBe(3);
    expect(await tokenCountOf(other.user.id)).toBe(2);
    for (const auth of [other.ios, other.android, other.web]) {
      expect(await meStatus(auth)).toBe(200);
    }
  });

  it('a suspended user can call it', async () => {
    const { user, ios } = await threeSessions({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    expect((await logoutAll({ auth: ios })).status).toBe(204);
    expect(await sessionCountOf(user.id)).toBe(0);
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('checks origin on cookie writes', async () => {
    const { user, web } = await threeSessions();
    await expectEnvelope(await logoutAll({ auth: web, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await logoutAll({ auth: web, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    expect(await sessionCountOf(user.id)).toBe(3);
    expect(await tokenCountOf(user.id)).toBe(2);
  });

  it('rate-limited', async () => {
    const { user, ios, web } = await threeSessions();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:logout_${await sessionIdOf(ios)}:1m`,
      windowStart,
      count: PER_USER_MINUTE,
    });
    const response = await logoutAll({ auth: ios });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await sessionCountOf(user.id)).toBe(3);
    // The share of one session holds up no other.
    expect((await logoutAll({ auth: web })).status).toBe(204);
  });

  it('a new session after it is ended by the next call too', async () => {
    const { user, ios } = await threeSessions();
    expect((await logoutAll({ auth: ios })).status).toBe(204);
    const next = await signIn(testApp.deps.db, user, 'bearer');
    const another = await signIn(testApp.deps.db, user, 'bearer');
    expect((await logoutAll({ auth: next })).status).toBe(204);
    expect(await meStatus(another)).toBe(401);
    expect(await sessionCountOf(user.id)).toBe(0);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await logoutAll(), 'unauthenticated');
    const { web } = await threeSessions();
    await expectEnvelope(await logoutAll({ auth: web, origin: null }), 'origin_rejected');
  });

  it('no session token reaches a log line', async () => {
    const { ios, android, web } = await threeSessions();
    expect((await logoutAll({ auth: web })).status).toBe(204);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      for (const auth of [ios, android, web]) {
        expect(line.raw).not.toContain(auth.token);
      }
    }
  });
});

// E-16 for End all: every socket of the user closes on every replica (TEST-sessions, CTL-18).
describe('POST /v1/auth/logout-all live events', () => {
  let capture: OsEventCapture;

  beforeEach(async () => {
    capture = await captureOsEvents(testApp.deps.db);
  });

  afterEach(async () => {
    await capture.stop();
  });

  async function settle(): Promise<void> {
    await capture.flush();
    capture.clear();
  }

  it('logout-all sends one session_ended without s', async () => {
    const { user, ios } = await threeSessions();
    expect(await sessionCountOf(user.id)).toBe(3);
    await settle();

    expect((await logoutAll({ auth: ios })).status).toBe(204);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended' }]);
    expect(capture.events.every((event) => !('s' in event))).toBe(true);
    expect(await sessionCountOf(user.id)).toBe(0);
  });

  it("another user's sessions send nothing", async () => {
    const { user, ios } = await threeSessions();
    const other = await insertUser(testApp.deps.db);
    await signIn(testApp.deps.db, other, 'bearer');
    await signIn(testApp.deps.db, other, 'cookie');
    await settle();

    expect((await logoutAll({ auth: ios })).status).toBe(204);

    await capture.flush();
    expect(capture.forUser(other.id)).toEqual([]);
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended' }]);
    expect(await sessionCountOf(other.id)).toBe(2);
  });
});
