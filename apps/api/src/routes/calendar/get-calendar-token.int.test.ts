import { insertUser, registerScanValue } from '@citizenrun/db/testing';
import {
  CalendarFeedLinkSchema,
  CalendarTokenStatusSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-CAL-03: TEST-api-ME for GET /v1/me/calendar-token.
const NOW = new Date('2027-01-10T15:20:30.500Z');
const SECONDS_TO_HOUR_END = 2370;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_CALLS_PER_HOUR = 10;
const PATH = '/v1/me/calendar-token';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function user(): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function status(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(PATH, options);
}

async function enabled(auth: TestAuth): Promise<boolean> {
  const response = await status({ auth });
  expect(response.status).toBe(200);
  return CalendarTokenStatusSchema.parse(await response.json()).enabled;
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

describe('GET /v1/me/calendar-token', () => {
  it('ok', async () => {
    const { auth } = await user();
    const response = await status({ auth });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ enabled: false });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await status(), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await status({ auth, client: null }), 'client_header_required');
  });

  it('requires a session', async () => {
    await expectEnvelope(await status(), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(NOW.getTime() - 100 * DAY_MS),
      expiresAt: new Date(NOW.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await status({ auth: expired }), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const { auth } = await user();
    for (let call = 0; call < TOKEN_CALLS_PER_HOUR; call += 1) {
      expect((await status({ auth })).status).toBe(200);
    }
    const response = await status({ auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(SECONDS_TO_HOUR_END));
  });

  it('enabled before and after', async () => {
    const { auth } = await user();
    expect(await enabled(auth)).toBe(false);
    const created = await testApp.request.post(PATH, { auth });
    expect(created.status).toBe(201);
    const { url } = CalendarFeedLinkSchema.parse(await created.json());
    registerScanValue(url.slice(url.lastIndexOf('/') + 1, -'.ics'.length));
    expect(await enabled(auth)).toBe(true);
    expect((await testApp.request.delete(PATH, { auth })).status).toBe(204);
    expect(await enabled(auth)).toBe(false);
  });
});
