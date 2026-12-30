import { pushTokens, sessions } from '@citizenrun/db';
import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertSession } from '../../testing/factories.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-ME-15: TEST-api-ME and CTL-18 for POST /v1/me/push-tokens.
const PATH = '/v1/me/push-tokens';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// me.pushToken: 30 an hour per user.
const PUSH_TOKEN_PER_HOUR = 30;
const ZONE = 'America/Chicago';

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;
let tokenCount = 0;

beforeEach(async () => {
  testApp = await createTestApp();
  // A few seconds into an hour, so no case crosses the hour window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + 5 * SECOND_MS));
});

/** A fixture Expo token, unique in the run. */
function expoToken(): string {
  tokenCount += 1;
  return `ExponentPushToken[fixture-${String(tokenCount)}-${String(Date.now())}]`;
}

function register(body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { body, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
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

async function tokenRow(token: string) {
  const [row] = await testApp.deps.db.select().from(pushTokens).where(eq(pushTokens.token, token));
  return row ?? null;
}

async function tokenCountOf(userId: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ token: pushTokens.token })
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId));
  return rows.length;
}

async function phoneUser(overrides: Parameters<typeof insertUser>[1] = {}) {
  const user = await insertUser(testApp.deps.db, overrides);
  const auth = await signIn(testApp.deps.db, user, 'bearer');
  return { user, auth };
}

describe('POST /v1/me/push-tokens', () => {
  it('ok', async () => {
    const { auth } = await phoneUser();
    const response = await register({ token: expoToken(), timezone: ZONE }, { auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('a new token is stored with the session', async () => {
    const { user, auth } = await phoneUser();
    const token = expoToken();
    expect((await register({ token, timezone: ZONE }, { auth })).status).toBe(204);
    const row = await tokenRow(token);
    expect(row).toMatchObject({
      token,
      userId: user.id,
      sessionId: await sessionIdOf(auth),
      platform: 'ios',
      timezone: ZONE,
      lastSeenAt: testApp.deps.clock.now(),
    });
    // The Expo form is accepted too.
    const expo = 'ExpoPushToken[fixture-expo-form]';
    expect((await register({ token: expo, timezone: 'UTC' }, { auth })).status).toBe(204);
    expect((await tokenRow(expo))?.timezone).toBe('UTC');
  });

  it('an android session stores android', async () => {
    const user = await insertUser(testApp.deps.db);
    const { token: bearer } = await insertSession(testApp.deps.db, {
      userId: user.id,
      platform: 'android',
    });
    const token = expoToken();
    const response = await register(
      { token, timezone: ZONE },
      { auth: { kind: 'bearer', token: bearer }, client: 'android/1.4.0' },
    );
    expect(response.status).toBe(204);
    expect(await tokenRow(token)).toMatchObject({ platform: 'android', clientVersion: '1.4.0' });

    // An update of the app registers the same token with its new version.
    const updated = await register(
      { token, timezone: ZONE },
      { auth: { kind: 'bearer', token: bearer }, client: 'android/1.5.0' },
    );
    expect(updated.status).toBe(204);
    expect((await tokenRow(token))?.clientVersion).toBe('1.5.0');
  });

  it('a re-send updates last_seen_at and the zone', async () => {
    const { auth } = await phoneUser();
    const token = expoToken();
    expect((await register({ token, timezone: ZONE }, { auth })).status).toBe(204);
    const first = await tokenRow(token);
    testApp.deps.clock.advance(10 * MINUTE_MS);
    expect((await register({ token, timezone: 'Europe/Berlin' }, { auth })).status).toBe(204);
    const second = await tokenRow(token);
    expect(second?.timezone).toBe('Europe/Berlin');
    expect(second?.lastSeenAt).toEqual(testApp.deps.clock.now());
    expect(second?.createdAt).toEqual(first?.createdAt);
    const [count] = await testApp.deps.db
      .select({ n: sql<number>`count(*)::int` })
      .from(pushTokens)
      .where(eq(pushTokens.token, token));
    expect(count?.n).toBe(1);
  });

  it("the same token from another user's session moves to that session", async () => {
    const first = await phoneUser();
    const second = await phoneUser();
    const token = expoToken();
    expect((await register({ token, timezone: ZONE }, { auth: first.auth })).status).toBe(204);
    expect((await register({ token, timezone: 'Asia/Tokyo' }, { auth: second.auth })).status).toBe(
      204,
    );
    expect(await tokenRow(token)).toMatchObject({
      userId: second.user.id,
      sessionId: await sessionIdOf(second.auth),
      timezone: 'Asia/Tokyo',
    });
    expect(await tokenCountOf(first.user.id)).toBe(0);
  });

  it('ending the session deletes the token', async () => {
    const { user, auth } = await phoneUser();
    const other = await signIn(testApp.deps.db, user, 'bearer');
    const token = expoToken();
    const kept = expoToken();
    expect((await register({ token, timezone: ZONE }, { auth })).status).toBe(204);
    expect((await register({ token: kept, timezone: ZONE }, { auth: other })).status).toBe(204);
    expect((await testApp.request.post('/v1/auth/logout', { auth, body: {} })).status).toBe(204);
    expect(await tokenRow(token)).toBeNull();
    expect(await tokenRow(kept)).not.toBeNull();
  });

  it('a web client answers 422 push_not_supported', async () => {
    const user = await insertUser(testApp.deps.db);
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    const token = expoToken();
    await expectEnvelope(
      await register({ token, timezone: ZONE }, { auth: cookie }),
      'push_not_supported',
    );
    // A phone session whose request names the web client is refused too.
    const bearer = await signIn(testApp.deps.db, user, 'bearer');
    await expectEnvelope(
      await register({ token, timezone: ZONE }, { auth: bearer, client: 'web/1.4.0' }),
      'push_not_supported',
    );
    expect(await tokenRow(token)).toBeNull();
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('a malformed token answers 400', async () => {
    const { user, auth } = await phoneUser();
    for (const token of [
      'not a token',
      'ExponentPushToken[]',
      'ExponentPushToken[abc',
      'ExponentPushToken[a]b]',
      `ExponentPushToken[${'a'.repeat(201)}]`,
      'FcmToken[abc]',
    ]) {
      const envelope = await expectEnvelope(
        await register({ token, timezone: ZONE }, { auth }),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields), token).toEqual(['token']);
    }
    await expectEnvelope(await register({ timezone: ZONE }, { auth }), 'invalid_request');
    await expectEnvelope(await register({ token: expoToken() }, { auth }), 'invalid_request');
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('an unknown zone answers 400 with timezone invalid_format', async () => {
    const { user, auth } = await phoneUser();
    const envelope = await expectEnvelope(
      await register({ token: expoToken(), timezone: 'Mars/Base' }, { auth }),
      'invalid_request',
    );
    expect(envelope.error.fields).toEqual({ timezone: 'invalid_format' });
    const long = await expectEnvelope(
      await register({ token: expoToken(), timezone: 'A'.repeat(65) }, { auth }),
      'invalid_request',
    );
    expect(Object.keys(long.error.fields)).toEqual(['timezone']);
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('a suspended user can register', async () => {
    const { user, auth } = await phoneUser({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const token = expoToken();
    expect((await register({ token, timezone: ZONE }, { auth })).status).toBe(204);
    expect((await tokenRow(token))?.userId).toBe(user.id);
  });

  it('checks origin on cookie writes', async () => {
    const user = await insertUser(testApp.deps.db);
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    // The forgery check answers before the platform check.
    await expectEnvelope(
      await register(
        { token: expoToken(), timezone: ZONE },
        { auth: cookie, origin: 'https://elsewhere.example.test' },
      ),
      'origin_rejected',
    );
    await expectEnvelope(
      await register({ token: expoToken(), timezone: ZONE }, { auth: cookie, origin: null }),
      'origin_rejected',
    );
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('requires a session', async () => {
    await expectEnvelope(await register({ token: expoToken(), timezone: ZONE }), 'unauthenticated');
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, user, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * 24 * HOUR_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(
      await register({ token: expoToken(), timezone: ZONE }, { auth: expired }),
      'unauthenticated',
    );
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('rate-limited', async () => {
    const { user, auth } = await phoneUser();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:push_token:1h`,
      windowStart,
      count: PUSH_TOKEN_PER_HOUR,
    });
    const response = await register({ token: expoToken(), timezone: ZONE }, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + HOUR_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await tokenCountOf(user.id)).toBe(0);
  });

  it('the 31st in an hour is limited', async () => {
    const { auth } = await phoneUser();
    const token = expoToken();
    for (let n = 1; n <= PUSH_TOKEN_PER_HOUR; n += 1) {
      expect((await register({ token, timezone: ZONE }, { auth })).status, String(n)).toBe(204);
    }
    await expectEnvelope(await register({ token, timezone: ZONE }, { auth }), 'rate_limited');
  });

  it('repeat is safe', async () => {
    const { user, auth } = await phoneUser();
    const token = expoToken();
    for (let call = 0; call < 3; call += 1) {
      expect((await register({ token, timezone: ZONE }, { auth })).status).toBe(204);
    }
    expect(await tokenCountOf(user.id)).toBe(1);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await register({ token: expoToken(), timezone: ZONE }), 'unauthenticated');
    const { auth } = await phoneUser();
    await expectEnvelope(
      await register({ token: 'x', timezone: ZONE }, { auth }),
      'invalid_request',
    );
    const user = await insertUser(testApp.deps.db);
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    await expectEnvelope(
      await register({ token: expoToken(), timezone: ZONE }, { auth: cookie }),
      'push_not_supported',
    );
  });

  it('the token and the zone are never logged', async () => {
    const { auth } = await phoneUser();
    const token = `ExponentPushToken[${marker()}]`;
    // A zone no other line holds: the zone is checked only by its absence.
    const zone = 'Pacific/Chatham';
    expect((await register({ token, timezone: zone }, { auth })).status).toBe(204);
    expect((await register({ token, timezone: zone }, { auth })).status).toBe(204);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker());
      expect(line.raw).not.toContain(zone);
    }
    const jobs = await testApp.deps.db.execute<{ data: unknown }>(
      sql`select data from pgboss.job`,
      'objects',
    );
    for (const job of jobs) {
      expect(JSON.stringify(job.data)).not.toContain(token);
    }
  });
});
