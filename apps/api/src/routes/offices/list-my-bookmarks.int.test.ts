import {
  insertBookmark,
  insertDeclaration,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { bookmarks } from '@citizenrun/db';
import { ERROR_CODES, ErrorEnvelopeSchema, OfficeSummaryPageSchema } from '@citizenrun/shared';
import type { ErrorCode, OfficeSummaryPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-OFF-11: TEST-api-ME for GET /v1/me/bookmarks Every civic row is a factory row.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// civic_read: 600 a minute per signed-in user.
const CIVIC_PER_MINUTE = 600;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

async function place() {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', timezone: 'America/Chicago' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

async function signedIn(): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

/** Bookmarks `count` new offices for the user, each a second after the one before; returns the office ids, oldest first. */
async function bookmarkOffices(userId: string, count: number): Promise<string[]> {
  const { db } = testApp.deps;
  const where = await place();
  const base = testApp.deps.clock.now().getTime() - 3_600 * SECOND_MS;
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const office = await insertOffice(db, where);
    await insertBookmark(db, {
      userId,
      officeId: office.id,
      createdAt: new Date(base + index * SECOND_MS),
    });
    ids.push(office.id);
  }
  return ids;
}

function list(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/me/bookmarks', options);
}

async function pageOf(options: TestRequestOptions): Promise<OfficeSummaryPage> {
  const response = await list(options);
  expect(response.status).toBe(200);
  return OfficeSummaryPageSchema.parse(await response.json());
}

async function allPages(
  auth: TestAuth,
  limit: number,
): Promise<{ ids: string[]; sizes: number[] }> {
  const ids: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string> = { limit: String(limit) };
    if (cursor !== null) {
      query['cursor'] = cursor;
    }
    const page: OfficeSummaryPage = await pageOf({ auth, query });
    sizes.push(page.items.length);
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { ids, sizes };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

describe('GET /v1/me/bookmarks', () => {
  it('ok', async () => {
    const { userId, auth } = await signedIn();
    const [officeId] = await bookmarkOffices(userId, 1);
    const response = await list({ auth });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = OfficeSummaryPageSchema.parse(await response.json());
    expect(page).toMatchObject({ items: [{ id: officeId }], nextCursor: null });
  });

  it('rejects invalid input', async () => {
    const { auth } = await signedIn();
    for (const limit of ['0', '51', 'many']) {
      const text = await expectEnvelope(await list({ auth, query: { limit } }), 'invalid_request');
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { limit: expect.any(String) } } });
    }
    const long = await expectEnvelope(
      await list({ auth, query: { cursor: 'a'.repeat(513) } }),
      'invalid_request',
    );
    expect(JSON.parse(long)).toMatchObject({ error: { fields: { cursor: expect.any(String) } } });
  });

  it('envelope on every error', async () => {
    const { auth } = await signedIn();
    await expectEnvelope(await list({ auth, query: { limit: '0' } }), 'invalid_request');
    await expectEnvelope(await list({ auth, query: { cursor: 'x' } }), 'invalid_cursor');
    await expectEnvelope(await list(), 'unauthenticated');
    await expectEnvelope(await list({ auth, client: null }), 'client_header_required');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(), 'unauthenticated');
    await expectEnvelope(
      await list({ auth: { kind: 'bearer', token: 'A'.repeat(43) } }),
      'unauthenticated',
    );
    const user = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, user, 'bearer', {
      expiresAt: new Date(testApp.deps.clock.now().getTime() - SECOND_MS),
    });
    await expectEnvelope(await list({ auth: expired }), 'unauthenticated');
  });

  it('pages with cursors', async () => {
    const { userId, auth } = await signedIn();
    const ids = await bookmarkOffices(userId, 25);
    // Two bookmarks share one created_at to the microsecond, below the millisecond a Date holds.
    const tie = '2026-01-01T12:00:00.123456Z';
    const tied = ids.slice(0, 2);
    await testApp.deps.db.execute(
      sql`update ${bookmarks} set created_at = ${tie}::timestamptz
          where user_id = ${userId}::uuid and office_id = any(${sql.param(tied)}::uuid[])`,
    );
    // A third differs from them by one microsecond only.
    const third = ids[2] ?? '';
    await testApp.deps.db.execute(
      sql`update ${bookmarks} set created_at = '2026-01-01T12:00:00.123457Z'::timestamptz
          where user_id = ${userId}::uuid and office_id = ${third}::uuid`,
    );
    const newestFirst = ids.slice(3).reverse();
    const expected = [...newestFirst, third, ...[...tied].sort()];
    const { ids: seen, sizes } = await allPages(auth, 10);
    expect(sizes).toEqual([10, 10, 5]);
    expect(seen).toEqual(expected);
    // Paged at one item, the microsecond tie still gives each office once.
    expect((await allPages(auth, 1)).ids).toEqual(expected);
    const first = await pageOf({ auth, query: { limit: '1' } });
    const decoded: unknown = JSON.parse(
      Buffer.from(first.nextCursor ?? '', 'base64url').toString('utf8'),
    );
    const tampered = Buffer.from(JSON.stringify({ ...(decoded as object), i: 'x' })).toString(
      'base64url',
    );
    await expectEnvelope(await list({ auth, query: { cursor: tampered } }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const one = await signedIn();
    const many = await signedIn();
    await bookmarkOffices(one.userId, 1);
    await bookmarkOffices(many.userId, 20);
    expect((await pageOf({ auth: one.auth })).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf({ auth: many.auth })).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('rate-limited', async () => {
    const { userId, auth } = await signedIn();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:civic:1m`,
      windowStart,
      count: CIVIC_PER_MINUTE,
    });
    const response = await list({ auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it("only the viewer's bookmarks", async () => {
    const mine = await signedIn();
    const theirs = await signedIn();
    const myIds = await bookmarkOffices(mine.userId, 2);
    const theirIds = await bookmarkOffices(theirs.userId, 3);
    // The other user also saved one of mine; it is listed once, for me, as mine.
    const shared = myIds[0] ?? '';
    await insertBookmark(testApp.deps.db, { userId: theirs.userId, officeId: shared });
    const page = await pageOf({ auth: mine.auth });
    expect(page.items.map((item) => item.id)).toEqual([...myIds].reverse());
    for (const id of theirIds) {
      expect(page.items.map((item) => item.id)).not.toContain(id);
    }
  });

  it('retired offices stay with retiredAt', async () => {
    const { userId, auth } = await signedIn();
    const office = await insertOffice(testApp.deps.db, {
      ...(await place()),
      retiredAt: testApp.deps.clock.now(),
    });
    await insertBookmark(testApp.deps.db, { userId, officeId: office.id });
    const page = await pageOf({ auth });
    expect(page.items.map((item) => item.id)).toEqual([office.id]);
    expect(page.items[0]?.retiredAt).not.toBeNull();
  });

  it('placeholders are included', async () => {
    const { userId, auth } = await signedIn();
    const office = await insertOffice(testApp.deps.db, { ...(await place()), placeholder: true });
    await insertBookmark(testApp.deps.db, { userId, officeId: office.id });
    const page = await pageOf({ auth });
    expect(page.items.map((item) => item.id)).toEqual([office.id]);
    expect(page.items[0]?.placeholder).toBe(true);
  });

  it('viewer flags', async () => {
    const { userId, auth } = await signedIn();
    const [running, idle] = await bookmarkOffices(userId, 2);
    const declaration = await insertDeclaration(testApp.deps.db, {
      userId,
      officeId: running ?? '',
    });
    const page = await pageOf({ auth });
    for (const item of page.items) {
      expect(item.viewer.bookmarked).toBe(true);
    }
    const byId = new Map(page.items.map((item) => [item.id, item]));
    expect(byId.get(running ?? '')?.viewer).toMatchObject({
      running: true,
      declarationId: declaration.id,
    });
    expect(byId.get(idle ?? '')?.viewer).toMatchObject({ running: false, declarationId: null });
  });

  it('an empty list', async () => {
    const { auth } = await signedIn();
    expect(await pageOf({ auth })).toEqual({ items: [], nextCursor: null });
  });
});
