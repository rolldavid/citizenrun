import { rateLimits, users } from '@citizenrun/db';
import {
  insertDeclaration,
  insertOffice,
  insertUser,
  registerScanValue,
} from '@citizenrun/db/testing';
import {
  DeclarationDetailSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { count, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { buildOpenApiDocument } from '../openapi.ts';
import { calendarTokenHash } from '../services/calendar/calendar-token.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';

// TEST-rate-limits for the Run area (CTL-41, D-472, D-481): the policy rows, the Run taps and
// public declarations counted from `declarations`, and the calendar feed counted in memory.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// Run taps a day for an account under 7 days old, and open public declarations at once.
const NEW_ACCOUNT_RUN_TAPS = 5;
const PUBLIC_AT_ONCE = 3;
// Open declarations at once, private and public alike.
const OPEN_AT_ONCE = 3;
// D-481 and D-240: the feed's per-address and per-token limits, each halved per replica.
const FEED_PER_ADDRESS = 60;
const FEED_PER_TOKEN = 30;
const FEED_ADDRESS = '203.0.113.61';
// The shortest prefix of a token hash that a key would have to hold to name the token.
const HASH_PREFIX_LENGTH = 8;

// The route table of the Run, forms, calendar and office routes: method, path and x-route.
const RUN_ROUTES: Readonly<Record<string, readonly [string, string, Record<string, unknown>]>> = {
  runForOffice: ['post', '/v1/offices/{id}/run', { auth: 'onboarded', rateLimit: 'run_write' }],
  listMyDeclarations: ['get', '/v1/me/declarations', { auth: 'user', rateLimit: 'run_read' }],
  getDeclaration: ['get', '/v1/declarations/{id}', { auth: 'user', rateLimit: 'run_read' }],
  updateDeclaration: [
    'patch',
    '/v1/declarations/{id}',
    { auth: 'onboarded', rateLimit: 'run_write' },
  ],
  withdrawDeclaration: [
    'delete',
    '/v1/declarations/{id}',
    { auth: 'user', rateLimit: 'run_write' },
  ],
  listDeclarationForms: [
    'get',
    '/v1/declarations/{id}/forms',
    { auth: 'user', rateLimit: 'run_read' },
  ],
  listOfficeDeclarations: [
    'get',
    '/v1/offices/{id}/declarations',
    { auth: 'optional', rateLimit: 'civic_read', public: true },
  ],
  listMyBookmarks: ['get', '/v1/me/bookmarks', { auth: 'user', rateLimit: 'civic_read' }],
  getDeclarationCalendar: [
    'get',
    '/v1/declarations/{id}/calendar.ics',
    { auth: 'user', rateLimit: 'run_read', clientHeader: 'exempt' },
  ],
  getCalendarFeed: [
    'get',
    '/v1/calendar/{file}',
    { auth: 'none', rateLimit: 'calendar_feed', public: true, clientHeader: 'exempt' },
  ],
  getCalendarToken: ['get', '/v1/me/calendar-token', { auth: 'user', rateLimit: 'calendar_token' }],
  createCalendarToken: [
    'post',
    '/v1/me/calendar-token',
    { auth: 'onboarded', rateLimit: 'calendar_token' },
  ],
  deleteCalendarToken: [
    'delete',
    '/v1/me/calendar-token',
    { auth: 'user', rateLimit: 'calendar_token' },
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Each operation of the document by id, as `[method, path, x-route]`. */
function documentRoutes(): Map<string, readonly [string, string, unknown]> {
  const found = new Map<string, readonly [string, string, unknown]>();
  const paths = buildOpenApiDocument()['paths'];
  for (const [path, item] of Object.entries(isRecord(paths) ? paths : {})) {
    for (const [method, operation] of Object.entries(isRecord(item) ? item : {})) {
      if (isRecord(operation) && typeof operation['operationId'] === 'string') {
        found.set(operation['operationId'], [method, path, operation['x-route']]);
      }
    }
  }
  return found;
}

async function userAged(testApp: TestApp, ageMs: number): Promise<TestAuth> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, { createdAt });
  return signIn(testApp.deps.db, row, 'bearer');
}

function run(testApp: TestApp, auth: TestAuth, officeId: string): Promise<TestResponse> {
  return testApp.request.post(`/v1/offices/${officeId}/run`, { auth });
}

/** Runs for a new office; returns the declaration id. */
async function runNew(testApp: TestApp, auth: TestAuth): Promise<string> {
  const office = await insertOffice(testApp.deps.db);
  const response = await run(testApp, auth, office.id);
  expect(response.status).toBe(201);
  return DeclarationDetailSchema.parse(await response.json()).declaration.id;
}

async function drop(testApp: TestApp, auth: TestAuth, declarationId: string): Promise<void> {
  const response = await testApp.request.delete(`/v1/declarations/${declarationId}`, { auth });
  expect(response.status).toBe(204);
}

function makePublic(testApp: TestApp, auth: TestAuth, declarationId: string) {
  return testApp.request.patch(`/v1/declarations/${declarationId}`, {
    auth,
    body: { isPublic: true },
  });
}

async function expectCode(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(ErrorEnvelopeSchema.parse(await response.json()).error.code).toBe(code);
}

async function rateLimitRows(testApp: TestApp): Promise<number> {
  const [row] = await testApp.deps.db.select({ n: count() }).from(rateLimits);
  return row?.n ?? 0;
}

async function rateLimitKeys(testApp: TestApp): Promise<string[]> {
  const rows = await testApp.deps.db.select({ key: rateLimits.key }).from(rateLimits);
  return rows.map((row) => row.key);
}

function feedPath(token: string): string {
  return `/v1/calendar/${token}.ics`;
}

describe('the Run limits', () => {
  it("the run policies are the registry's", () => {
    expect(RATE_LIMIT_POLICIES.run_write).toEqual([
      { subject: 'user', action: 'run', limit: 30, window: '1m', store: 'db' },
    ]);
    expect(RATE_LIMIT_POLICIES.run_read).toEqual([
      { subject: 'user', action: 'runread', limit: 300, window: '1m', store: 'db' },
    ]);
    expect(RATE_LIMIT_POLICIES.calendar_feed).toEqual([
      { subject: 'ip', action: 'calfeed', limit: 120, window: '1h', store: 'memory' },
      { subject: 'network', action: 'calfeed', limit: 12_000, window: '1h', store: 'memory' },
    ]);
    expect(RATE_LIMIT_POLICIES.calendar_token).toEqual([
      { subject: 'user', action: 'caltok', limit: 10, window: '1h', store: 'db' },
    ]);
    const routes = documentRoutes();
    const declared = Object.fromEntries(
      Object.keys(RUN_ROUTES).map((operationId) => [operationId, routes.get(operationId)]),
    );
    expect(declared).toEqual(RUN_ROUTES);
  });

  it('Run taps count the real rows', async () => {
    const testApp = await createTestApp();
    // An account 6 days 23 hours old gets the new-account limit.
    const young = await userAged(testApp, 7 * DAY_MS - HOUR_MS);
    for (let tap = 1; tap <= NEW_ACCOUNT_RUN_TAPS; tap += 1) {
      // Dropped at once, so the open runs never reach their own limit; a tap counts all the same.
      await drop(testApp, young, await runNew(testApp, young));
    }
    const office = await insertOffice(testApp.deps.db);
    await expectCode(await run(testApp, young, office.id), 'daily_limit_reached');

    // An account exactly 7 days old does not (new-account limits use account age).
    const week = await userAged(testApp, 7 * DAY_MS);
    for (let tap = 1; tap <= NEW_ACCOUNT_RUN_TAPS + 1; tap += 1) {
      await drop(testApp, week, await runNew(testApp, week));
    }
  });

  it('three open at once, and a dropped one makes room', async () => {
    const testApp = await createTestApp();
    const auth = await userAged(testApp, 30 * DAY_MS);
    const ids: string[] = [];
    for (let index = 0; index < OPEN_AT_ONCE; index += 1) {
      ids.push(await runNew(testApp, auth));
    }
    const office = await insertOffice(testApp.deps.db);
    await expectCode(await run(testApp, auth, office.id), 'run_limit_reached');
    await drop(testApp, auth, ids[0] ?? newId());
    expect((await run(testApp, auth, office.id)).status).toBe(201);
  });

  it('three public at once', async () => {
    const testApp = await createTestApp();
    // Four open runs, as an account may hold from before the limit of three.
    const user = await insertUser(testApp.deps.db, {
      createdAt: new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS),
    });
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const ids: string[] = [];
    for (let index = 0; index <= PUBLIC_AT_ONCE; index += 1) {
      ids.push((await insertDeclaration(testApp.deps.db, { userId: user.id })).id);
    }
    for (const id of ids.slice(0, PUBLIC_AT_ONCE)) {
      expect((await makePublic(testApp, auth, id)).status).toBe(200);
    }
    const fourth = ids[PUBLIC_AT_ONCE] ?? newId();
    await expectCode(await makePublic(testApp, auth, fourth), 'public_limit');

    const withdrawn = await testApp.request.delete(`/v1/declarations/${ids[0] ?? newId()}`, {
      auth,
    });
    expect(withdrawn.status).toBe(204);
    expect((await makePublic(testApp, auth, fourth)).status).toBe(200);
  });

  it('the calendar feed is limited in memory', async () => {
    // Per address: unknown tokens from one address.
    const byAddress = await createTestApp();
    const rowsBefore = await rateLimitRows(byAddress);
    const statuses: number[] = [];
    for (let call = 0; call <= FEED_PER_ADDRESS; call += 1) {
      const token = randomToken();
      registerScanValue(token);
      const response = await byAddress.request.get(feedPath(token), { ip: FEED_ADDRESS });
      statuses.push(response.status);
    }
    expect(statuses.filter((status) => status === 404)).toHaveLength(FEED_PER_ADDRESS);
    expect(statuses.at(-1)).toBe(ERROR_CODES.rate_limited.status);
    expect(await rateLimitRows(byAddress)).toBe(rowsBefore);

    // Per token, on a second app with a store of its own: one known token.
    const byToken = await createTestApp();
    const owner = await insertUser(byToken.deps.db);
    const token = randomToken();
    registerScanValue(token);
    const hash = calendarTokenHash(token);
    await byToken.deps.db
      .update(users)
      .set({ calendarTokenHash: hash })
      .where(eq(users.id, owner.id));
    const before = await rateLimitRows(byToken);
    const answered: number[] = [];
    for (let call = 0; call <= FEED_PER_TOKEN; call += 1) {
      answered.push((await byToken.request.get(feedPath(token))).status);
    }
    expect(answered.filter((status) => status === 200)).toHaveLength(FEED_PER_TOKEN);
    expect(answered.at(-1)).toBe(ERROR_CODES.rate_limited.status);
    expect(await rateLimitRows(byToken)).toBe(before);
    for (const key of await rateLimitKeys(byToken)) {
      expect(key.includes('cal')).toBe(false);
      expect(key.includes(hash.slice(0, HASH_PREFIX_LENGTH))).toBe(false);
    }
  });
});
