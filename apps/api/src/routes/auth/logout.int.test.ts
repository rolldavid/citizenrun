import { pushTokens, sessions } from '@citizenrun/db';
import {
  captureOsEvents,
  insertPushToken,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, LogoutResultSchema, newId } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-AUTH-09: TEST-api-AUTH, TEST-sessions `logout` and CTL-18's logout row.
const PATH = '/v1/auth/logout';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// auth.logout allows 30 a minute per session and 60 a minute per address.
const PER_SESSION_MINUTE = 30;
const PER_ADDRESS_MINUTE = 60;
// The test environment's PUBLIC_URL is https, so the cookie carries the host prefix.
const COOKIE_NAME = '__Host-os_session';

// Every request comes from its own address unless a case names one.
let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // A fixed instant a few seconds into a minute, so no case crosses a minute window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function logout(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { ip: freshIp(), body: {}, ...options });
}

function clientErrorBody(): Record<string, unknown> {
  return {
    name: 'TypeError',
    code: 'render.failed',
    route: null,
    component: null,
    appVersion: '1.4.0',
    platform: 'ios',
    frames: [{ file: 'src/app/index.tsx', line: 1, column: 1 }],
    requestId: newId(),
  };
}

/** Asserts the exact envelope of `code` with an `X-Request-Id`. */
async function expectEnvelope(response: TestResponse | Response, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = JSON.parse(await response.text());
  expect(body).toEqual({
    error: { code, message: ERROR_CODES[code].message, fields: expect.any(Object) },
  });
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
}

async function sessionRow(auth: TestAuth) {
  const [row] = await testApp.deps.db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  return row ?? null;
}

async function sessionIdOf(auth: TestAuth): Promise<string> {
  const row = await sessionRow(auth);
  if (row === null) {
    throw new Error('The session row is missing.');
  }
  return row.id;
}

async function tokenExists(token: string): Promise<boolean> {
  const rows = await testApp.deps.db
    .select({ token: pushTokens.token })
    .from(pushTokens)
    .where(eq(pushTokens.token, token));
  return rows.length > 0;
}

async function sessionCount(): Promise<number> {
  return (await testApp.deps.db.select({ id: sessions.id }).from(sessions)).length;
}

/** Whether a bearer token still authenticates: a session-required route answers 204, else 401. */
async function bearerStatus(auth: TestAuth): Promise<number> {
  const response = await testApp.request.post('/v1/client-errors', {
    auth,
    ip: freshIp(),
    body: clientErrorBody(),
  });
  return response.status;
}

/** The Set-Cookie headers of a response that name the session cookie. */
function sessionCookies(response: TestResponse): string[] {
  return response.headers.getSetCookie().filter((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
}

function expectClearedCookie(response: TestResponse): void {
  const cookies = sessionCookies(response);
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) {
    const [pair, ...attributes] = cookie.split(';').map((part) => part.trim());
    expect(pair).toBe(`${COOKIE_NAME}=`);
    expect(attributes).toContain('Max-Age=0');
    expect(attributes).toContain('Path=/');
    expect(attributes).toContain('HttpOnly');
    expect(attributes).toContain('Secure');
    expect(cookie).not.toMatch(/domain/i);
  }
}

describe('POST /v1/auth/logout', () => {
  it('ok', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const response = await logout({ auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('a phone session ends', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    expect(await bearerStatus(auth)).toBe(204);
    expect(await sessionRow(auth)).not.toBeNull();
    const response = await logout({ auth });
    expect(response.status).toBe(204);
    expect(await sessionRow(auth)).toBeNull();
    expect(await bearerStatus(auth)).toBe(401);
  });

  it('logout ends this session only', async () => {
    const user = await insertUser(testApp.deps.db);
    const ending = await signIn(testApp.deps.db, user, 'bearer');
    const staying = await signIn(testApp.deps.db, user, 'bearer');
    const other = await signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'bearer');
    expect((await logout({ auth: ending })).status).toBe(204);
    expect(await sessionRow(ending)).toBeNull();
    expect(await sessionRow(staying)).not.toBeNull();
    expect(await bearerStatus(staying)).toBe(204);
    expect(await bearerStatus(other)).toBe(204);
  });

  it('a web logout clears the cookie', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    expect(await sessionRow(auth)).not.toBeNull();
    const response = await logout({ auth });
    expect(response.status).toBe(204);
    expectClearedCookie(response);
    expect(await sessionRow(auth)).toBeNull();
  });

  it('a second logout answers 204', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    expect((await logout({ auth })).status).toBe(204);
    const again = await logout({ auth });
    expect(again.status).toBe(204);
    expectClearedCookie(again);
    expect(await sessionCount()).toBe(0);
  });

  it('a logout with no session answers 204', async () => {
    const user = await insertUser(testApp.deps.db);
    await signIn(testApp.deps.db, user, 'bearer');
    const phone = await logout();
    expect(phone.status).toBe(204);
    expect(phone.headers.get('set-cookie')).toBeNull();
    const web = await logout({ client: 'web/1.4.0' });
    expect(web.status).toBe(204);
    expectClearedCookie(web);
    // No one else's session is touched.
    expect(await sessionCount()).toBe(1);
  });

  it('an invalid bearer answers 401', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    expect((await logout({ auth })).status).toBe(204);
    // The ended token, then a token that never existed.
    await expectEnvelope(await logout({ auth }), 'unauthenticated');
    await expectEnvelope(
      await logout({ auth: { kind: 'bearer', token: 'A'.repeat(43) } }),
      'unauthenticated',
    );
  });

  it('a cookie logout without Origin answers 403', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    await expectEnvelope(await logout({ auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await logout({ auth, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    expect(await sessionRow(auth)).not.toBeNull();
  });

  it('a suspended user can log out', async () => {
    const user = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const response = await logout({ auth });
    expect(response.status).toBe(204);
    expect(await sessionRow(auth)).toBeNull();
  });

  it('logout is limited', async () => {
    // The rule of a session: 30 a minute, and what one has used up holds up no other of the account.
    const user = await insertUser(testApp.deps.db);
    const [spent, other] = [
      await signIn(testApp.deps.db, user, 'bearer'),
      await signIn(testApp.deps.db, user, 'bearer'),
    ];
    const start = Math.floor(testApp.deps.clock.now().getTime() / MINUTE_MS) * MINUTE_MS;
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:logout_${await sessionIdOf(spent)}:1m`,
      windowStart: new Date(start),
      count: PER_SESSION_MINUTE,
    });
    await expectEnvelope(await logout({ auth: spent }), 'rate_limited');
    expect(await sessionRow(spent)).not.toBeNull();
    expect((await logout({ auth: other })).status).toBe(204);

    // The address rule: 60 logged-out logouts a minute from one address.
    const ip = '203.0.113.60';
    for (let n = 1; n <= PER_ADDRESS_MINUTE; n += 1) {
      expect((await logout({ ip })).status, `logged-out logout ${String(n)}`).toBe(204);
    }
    const limited = await logout({ ip });
    await expectEnvelope(limited, 'rate_limited');
    const now = testApp.deps.clock.now().getTime();
    const toMinuteEnd = Math.ceil((Math.ceil(now / MINUTE_MS) * MINUTE_MS - now) / SECOND_MS);
    expect(limited.headers.get('retry-after')).toBe(String(toMinuteEnd));
    expect((await logout({ ip: '203.0.113.61' })).status).toBe(204);
  });

  it('an unknown key is stripped', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const response = await logout({ auth, body: { deviceName: 'x' } });
    expect(response.status).toBe(204);
    expect(await sessionRow(auth)).toBeNull();
    expect(await sessionCount()).toBe(0);
  });

  it('rejects invalid input', async () => {
    const response = await testApp.app.request(
      new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
          'x-real-ip': freshIp(),
        },
        body: '{"unterminated',
      },
    );
    await expectEnvelope(response, 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(
      await logout({ auth: { kind: 'bearer', token: 'not a token' } }),
      'unauthenticated',
    );
    await expectEnvelope(await logout({ client: 'web/1.4.0', origin: null }), 'origin_rejected');
  });

  it('the session token reaches no log line', async () => {
    const user = await insertUser(testApp.deps.db);
    const bearer = await signIn(testApp.deps.db, user, 'bearer');
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    expect((await logout({ auth: bearer })).status).toBe(204);
    expect((await logout({ auth: cookie })).status).toBe(204);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(bearer.token);
      expect(line.raw).not.toContain(cookie.token);
    }
  });
  it("the device token and the session's tokens are gone, another session's token stays", async () => {
    const user = await insertUser(testApp.deps.db);
    const ending = await signIn(testApp.deps.db, user, 'bearer');
    const staying = await signIn(testApp.deps.db, user, 'bearer');
    const device = await insertPushToken(testApp.deps.db, {
      sessionId: await sessionIdOf(ending),
    });
    const sameSession = await insertPushToken(testApp.deps.db, {
      sessionId: await sessionIdOf(ending),
    });
    // The device's token sits on the other session (an earlier sign-in on this phone).
    const moved = await insertPushToken(testApp.deps.db, {
      sessionId: await sessionIdOf(staying),
    });
    const kept = await insertPushToken(testApp.deps.db, {
      sessionId: await sessionIdOf(staying),
    });
    expect((await logout({ auth: ending, body: { pushToken: moved.token } })).status).toBe(204);
    expect(await tokenExists(device.token)).toBe(false);
    expect(await tokenExists(sameSession.token)).toBe(false);
    expect(await tokenExists(moved.token)).toBe(false);
    expect(await tokenExists(kept.token)).toBe(true);
    expect(await sessionRow(staying)).not.toBeNull();
  });

  it('a push token of another user is not deleted', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const other = await insertUser(testApp.deps.db);
    const otherAuth = await signIn(testApp.deps.db, other, 'bearer');
    const theirs = await insertPushToken(testApp.deps.db, {
      sessionId: await sessionIdOf(otherAuth),
    });
    expect((await logout({ auth, body: { pushToken: theirs.token } })).status).toBe(204);
    expect(await sessionRow(auth)).toBeNull();
    expect(await tokenExists(theirs.token)).toBe(true);
  });

  it('a logout with a push token and no session answers 204 and deletes nothing', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const token = await insertPushToken(testApp.deps.db, { sessionId: await sessionIdOf(auth) });
    const phone = await logout({ body: { pushToken: token.token } });
    expect(phone.status).toBe(204);
    const web = await logout({ client: 'web/1.4.0', body: { pushToken: token.token } });
    expect(web.status).toBe(204);
    expect(await tokenExists(token.token)).toBe(true);
    expect(await sessionRow(auth)).not.toBeNull();
  });

  it('a push token over 256 characters answers 400', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    await expectEnvelope(
      await logout({ auth, body: { pushToken: 'a'.repeat(257) } }),
      'invalid_request',
    );
    expect(await sessionRow(auth)).not.toBeNull();
  });

  it('the push token is never logged', async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const pushToken = `ExponentPushToken[${marker()}]`;
    await insertPushToken(testApp.deps.db, {
      token: pushToken,
      sessionId: await sessionIdOf(auth),
    });
    expect((await logout({ auth, body: { pushToken } })).status).toBe(204);
    expect(await tokenExists(pushToken)).toBe(false);
    expect((await logout({ body: { pushToken } })).status).toBe(204);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker());
    }
  });
});

describe('POST /v1/auth/logout for the session of one sign-in', () => {
  async function signedInAt(auth: TestAuth): Promise<string> {
    const row = await sessionRow(auth);
    if (row === null) throw new Error('The session row is missing.');
    return row.authenticatedAt.toISOString();
  }

  /** Two sessions of one browser, one after the other, each signed in at its own moment. */
  async function twoSignIns(isSamePerson: boolean): Promise<{ old: string; now: TestAuth }> {
    const first = await insertUser(testApp.deps.db);
    const old = await signedInAt(await signIn(testApp.deps.db, first, 'cookie'));
    const second = isSamePerson ? first : await insertUser(testApp.deps.db);
    const now = await signIn(testApp.deps.db, second, 'cookie');
    await testApp.deps.db
      .update(sessions)
      .set({ authenticatedAt: new Date(Date.parse(old) + MINUTE_MS) })
      .where(eq(sessions.id, await sessionIdOf(now)));
    return { old, now };
  }

  it('ends the session it names and clears the cookie', async () => {
    const auth = await signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'cookie');
    const response = await logout({ auth, body: { signedInAt: await signedInAt(auth) } });
    expect(response.status).toBe(204);
    expectClearedCookie(response);
    expect(await sessionRow(auth)).toBeNull();
  });

  it.each([
    ['another person', false, undefined],
    ['another person, tried again', false, true],
    ['the same person', true, undefined],
    ['the same person, tried again', true, true],
    // The answer says that nothing ended and whose session is here: a plain 204 read as "it is over".
  ])('leaves the later session of %s alone and says so', async (_name, isSamePerson, again) => {
    const { old, now } = await twoSignIns(isSamePerson);
    const body = { signedInAt: old, ...(again === undefined ? {} : { again }) };
    const response = await logout({ auth: now, body });
    expect(response.status).toBe(200);
    const row = await sessionRow(now);
    expect(LogoutResultSchema.strict().parse(await response.json())).toEqual({
      ended: false,
      personId: row?.userId,
      signedInAt: row?.authenticatedAt.toISOString(),
    });
    expect(sessionCookies(response)).toEqual([]);
  });

  it('a later try takes no push token away: the same person may be signed in again with it', async () => {
    const user = await insertUser(testApp.deps.db);
    const old = await signIn(testApp.deps.db, user, 'bearer');
    const now = await signIn(testApp.deps.db, user, 'bearer');
    const device = await insertPushToken(testApp.deps.db, { sessionId: await sessionIdOf(now) });
    const body = { pushToken: device.token, again: true };
    expect((await logout({ auth: old, body })).status).toBe(204);
    expect(await sessionRow(old)).toBeNull();
    expect(await tokenExists(device.token)).toBe(true);
  });

  it('a later try ends its session and sets no cookie, because a new one may be there by then', async () => {
    const auth = await signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'cookie');
    const body = { signedInAt: await signedInAt(auth), again: true };
    const ended = await logout({ auth, body });
    expect(ended.status).toBe(204);
    expect(ended.headers.getSetCookie()).toEqual([]);
    expect(await sessionRow(auth)).toBeNull();
    // Its cookie is dead now, and the answer says nothing about that either.
    const repeated = await logout({ auth, body });
    expect(repeated.status).toBe(204);
    expect(repeated.headers.getSetCookie()).toEqual([]);
  });

  it('a phone ends the session of the token it sends, later sign-ins aside', async () => {
    const user = await insertUser(testApp.deps.db);
    const old = await signIn(testApp.deps.db, user, 'bearer');
    const now = await signIn(testApp.deps.db, user, 'bearer');
    expect((await logout({ auth: old, body: { again: true } })).status).toBe(204);
    expect(await sessionRow(old)).toBeNull();
    expect(await sessionRow(now)).not.toBeNull();
  });

  it('a moment that is none answers 400', async () => {
    const auth = await signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'cookie');
    await expectEnvelope(
      await logout({ auth, body: { signedInAt: 'yesterday' } }),
      'invalid_request',
    );
    expect(await sessionRow(auth)).not.toBeNull();
  });
});

// E-15 for End one: the session's sockets close on every replica (TEST-sessions).
describe('POST /v1/auth/logout live events', () => {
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

  it("logout sends session_ended with the session's id", async () => {
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const sessionId = await sessionIdOf(auth);
    await settle();

    expect((await logout({ auth })).status).toBe(204);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended', s: sessionId }]);
  });

  it('logout without a session sends nothing', async () => {
    await settle();

    expect((await logout()).status).toBe(204);

    await capture.flush();
    expect(capture.events).toEqual([]);
  });

  it('another session of the same user gets no event', async () => {
    const user = await insertUser(testApp.deps.db);
    const phone = await signIn(testApp.deps.db, user, 'bearer');
    const web = await signIn(testApp.deps.db, user, 'cookie');
    const phoneId = await sessionIdOf(phone);
    const webId = await sessionIdOf(web);
    await settle();

    expect((await logout({ auth: phone })).status).toBe(204);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: user.id, t: 'session_ended', s: phoneId }]);
    expect(await sessionIdOf(web)).toBe(webId);
  });
});
