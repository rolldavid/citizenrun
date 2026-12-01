import { users } from '@citizenrun/db';
import { insertUser, registerScanValue, scanForLeaks } from '@citizenrun/db/testing';
import { CalendarFeedLinkSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { CalendarFeedLink, ErrorCode } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-CAL-04: TEST-api-ME for POST /v1/me/calendar-token.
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

function create(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, options);
}

/** The link of a 201, its token registered with the privacy scan. */
async function linkOf(response: TestResponse): Promise<CalendarFeedLink & { token: string }> {
  expect(response.status).toBe(201);
  const link = CalendarFeedLinkSchema.parse(await response.json());
  const token = link.url.slice(link.url.indexOf(FEED_PREFIX) + FEED_PREFIX.length, -'.ics'.length);
  registerScanValue(token);
  return { ...link, token };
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

describe('POST /v1/me/calendar-token', () => {
  it('ok', async () => {
    const { userId, auth } = await user();
    const link = await linkOf(await create({ auth }));
    const publicUrl = testApp.deps.env.PUBLIC_URL;
    expect(link.url).toBe(`${publicUrl}${FEED_PREFIX}${link.token}.ics`);
    expect(link.webcalUrl).toBe(
      `webcal${publicUrl.slice(publicUrl.indexOf('://'))}${FEED_PREFIX}${link.token}.ics`,
    );
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await storedHash(userId)).not.toBeNull();
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await create(), 'unauthenticated');
    const { auth } = await user({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await create({ auth }), 'onboarding_incomplete');
  });

  it('requires a session', async () => {
    await expectEnvelope(await create(), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(NOW.getTime() - 100 * DAY_MS),
      expiresAt: new Date(NOW.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await create({ auth: expired }), 'unauthenticated');
    expect(await storedHash(row.id)).toBeNull();
  });

  it('needs finished onboarding', async () => {
    const { userId, auth } = await user({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await create({ auth }), 'onboarding_incomplete');
    expect(await storedHash(userId)).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { userId, auth } = await user({}, 'cookie');
    await expectEnvelope(await create({ auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await create({ auth, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await create({ auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await storedHash(userId)).toBeNull();
    await linkOf(await create({ auth }));
    const bearer = await user();
    await linkOf(await create({ auth: bearer.auth, origin: null }));
  });

  it('suspended accounts cannot write', async () => {
    const { userId, auth } = await user({
      status: 'suspended',
      suspendedAt: NOW,
      suspendedReason: 'other',
    });
    await expectEnvelope(await create({ auth }), 'account_suspended');
    expect(await storedHash(userId)).toBeNull();
    expect((await testApp.request.get(PATH, { auth })).status).toBe(200);
  });

  it('rate-limited', async () => {
    const { auth } = await user();
    for (let call = 0; call < TOKEN_CALLS_PER_HOUR; call += 1) {
      await linkOf(await create({ auth }));
    }
    const response = await create({ auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(SECONDS_TO_HOUR_END));
  });

  it("the URL's token hashes to the stored value", async () => {
    const { userId, auth } = await user();
    const link = await linkOf(await create({ auth }));
    expect(await storedHash(userId)).toBe(sha256Hex(link.token));
    const [row] = await testApp.deps.db.select().from(users).where(eq(users.id, userId));
    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain(link.token);
  });

  it('calling twice invalidates the first URL', async () => {
    const { userId, auth } = await user();
    const first = await linkOf(await create({ auth }));
    const second = await linkOf(await create({ auth }));
    expect(second.token).not.toBe(first.token);
    expect(await storedHash(userId)).toBe(sha256Hex(second.token));
    expect((await testApp.request.get(`${FEED_PREFIX}${first.token}.ics`)).status).toBe(404);
    expect((await testApp.request.get(`${FEED_PREFIX}${second.token}.ics`)).status).toBe(200);
  });

  it('the response is the only place the token appears', async () => {
    const { auth } = await user();
    const link = await linkOf(await create({ auth }));
    expect((await testApp.request.get(`${FEED_PREFIX}${link.token}.ics`)).status).toBe(200);
    await scanForLeaks(testApp.deps.db);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(link.token);
    }
  });
});
