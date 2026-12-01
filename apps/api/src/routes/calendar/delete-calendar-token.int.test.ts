import { users } from '@citizenrun/db';
import { insertUser, registerScanValue } from '@citizenrun/db/testing';
import { CalendarFeedLinkSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-CAL-05: TEST-api-ME for DELETE /v1/me/calendar-token.
const NOW = new Date('2027-01-10T15:20:30.500Z');
const SECONDS_TO_HOUR_END = 2370;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_CALLS_PER_HOUR = 10;
const PATH = '/v1/me/calendar-token';
const FEED_PREFIX = '/v1/calendar/';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function user(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function disable(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(PATH, options);
}

/** Turns the feed on for `auth` (a bearer session) and returns its token, registered with the scan. */
async function feedToken(auth: TestAuth): Promise<string> {
  const response = await testApp.request.post(PATH, { auth });
  expect(response.status).toBe(201);
  const { url } = CalendarFeedLinkSchema.parse(await response.json());
  const token = url.slice(url.indexOf(FEED_PREFIX) + FEED_PREFIX.length, -'.ics'.length);
  registerScanValue(token);
  return token;
}

async function storedHash(userId: string): Promise<string | null> {
  const [row] = await testApp.deps.db
    .select({ hash: users.calendarTokenHash })
    .from(users)
    .where(eq(users.id, userId));
  return row?.hash ?? null;
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

describe('DELETE /v1/me/calendar-token', () => {
  it('ok', async () => {
    const { userId, auth } = await user();
    await feedToken(auth);
    const response = await disable({ auth });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await storedHash(userId)).toBeNull();
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await disable(), 'unauthenticated');
    const { auth } = await user({}, 'cookie');
    await expectEnvelope(await disable({ auth, origin: null }), 'origin_rejected');
  });

  it('requires a session', async () => {
    await expectEnvelope(await disable(), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const live = await signIn(testApp.deps.db, row, 'bearer');
    await feedToken(live);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(NOW.getTime() - 100 * DAY_MS),
      expiresAt: new Date(NOW.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await disable({ auth: expired }), 'unauthenticated');
    expect(await storedHash(row.id)).not.toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const row = await insertUser(testApp.deps.db);
    const bearer = await signIn(testApp.deps.db, row, 'bearer');
    const cookie = await signIn(testApp.deps.db, row, 'cookie');
    await feedToken(bearer);
    await expectEnvelope(await disable({ auth: cookie, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await disable({ auth: cookie, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await disable({ auth: cookie, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await storedHash(row.id)).not.toBeNull();
    expect((await disable({ auth: cookie })).status).toBe(204);
    expect(await storedHash(row.id)).toBeNull();
    expect((await disable({ auth: bearer, origin: null })).status).toBe(204);
  });

  it('suspended accounts cannot write', async () => {
    const { userId, auth } = await user();
    await feedToken(auth);
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: NOW, suspendedReason: 'other' })
      .where(eq(users.id, userId));
    await expectEnvelope(await disable({ auth }), 'account_suspended');
    expect(await storedHash(userId)).not.toBeNull();
    expect((await testApp.request.get(PATH, { auth })).status).toBe(200);
  });

  it('rate-limited', async () => {
    const { auth } = await user();
    for (let call = 0; call < TOKEN_CALLS_PER_HOUR; call += 1) {
      expect((await disable({ auth })).status).toBe(204);
    }
    const response = await disable({ auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(SECONDS_TO_HOUR_END));
  });

  it('repeat is safe', async () => {
    const { userId, auth } = await user();
    await feedToken(auth);
    expect((await disable({ auth })).status).toBe(204);
    expect((await disable({ auth })).status).toBe(204);
    expect(await storedHash(userId)).toBeNull();
  });

  it('the feed URL answers 404 afterwards', async () => {
    const { auth } = await user();
    const token = await feedToken(auth);
    expect((await testApp.request.get(`${FEED_PREFIX}${token}.ics`)).status).toBe(200);
    expect((await disable({ auth })).status).toBe(204);
    const response = await testApp.request.get(`${FEED_PREFIX}${token}.ics`);
    expect(response.status).toBe(404);
  });
});
