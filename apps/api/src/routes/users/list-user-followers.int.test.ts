import { follows, users } from '@citizenrun/db';
import {
  insertBlock,
  insertFollow,
  insertPerson,
  insertRateCounter,
  insertUser,
  makeUser,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, UserSummaryPageSchema } from '@citizenrun/shared';
import type { ErrorCode, UserSummaryPage } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-USR-03: TEST-api-USR for GET /v1/users/:handle/followers (CTL-28).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.list: 60 a minute per user.
const LISTS_PER_MINUTE = 60;
const CAP = 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; handle: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return {
    id: row.id,
    handle: row.handle ?? '',
    auth: await signIn(testApp.deps.db, row, 'bearer'),
  };
}

function list(
  handle: string,
  auth: TestAuth | null,
  query: Record<string, string> = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/users/${handle}/followers`, { auth, query });
}

async function pageOf(
  handle: string,
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<UserSummaryPage> {
  const response = await list(handle, auth, query);
  expect(response.status).toBe(200);
  return UserSummaryPageSchema.parse(await response.json());
}

/** Every entry served, following nextCursor; the number of pages read. */
async function readAll(
  handle: string,
  auth: TestAuth,
  limit?: number,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const query: Record<string, string> = limit === undefined ? {} : { limit: String(limit) };
    if (cursor !== null) {
      query['cursor'] = cursor;
    }
    const page = await pageOf(handle, auth, query);
    pages += 1;
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor !== null && pages < 100);
  return { ids, pages };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

/** `count` users following `targetId`, a second apart, the newest first in the returned ids. */
async function followersOf(targetId: string, count: number): Promise<string[]> {
  const { db } = testApp.deps;
  const start = testApp.deps.clock.now().getTime() - 2 * DAY_MS;
  const rows = Array.from({ length: count }, () => makeUser());
  await db.insert(users).values(rows);
  await db.insert(follows).values(
    rows.map((row, index) => ({
      followerId: row.id,
      targetType: 'user',
      targetId,
      createdAt: new Date(start + index * SECOND_MS),
    })),
  );
  return rows.map((row) => row.id).reverse();
}

describe('GET /v1/users/:handle/followers', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const ids = await followersOf(target.id, 2);
    const page = await pageOf(target.handle, viewer.auth);
    expect(page.items.map((item) => item.id)).toEqual(ids);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const target = await member();
    for (const [limit, field] of [
      ['0', 'out_of_range'],
      ['51', 'out_of_range'],
      ['many', 'invalid_type'],
    ] as const) {
      const text = await expectEnvelope(
        await list(target.handle, viewer.auth, { limit }),
        'invalid_request',
      );
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { limit: field } } });
    }
    await expectEnvelope(await list('a%20b', viewer.auth), 'invalid_request');
  });

  it('envelope on every error', async () => {
    const viewer = await member();
    await expectEnvelope(await list(viewer.handle, null), 'unauthenticated');
    await expectEnvelope(await list('a%20b', viewer.auth), 'invalid_request');
    await expectEnvelope(
      await list(viewer.handle, viewer.auth, { cursor: 'bad-cursor' }),
      'invalid_cursor',
    );
    await expectEnvelope(await list('fixture_nobody', viewer.auth), 'not_found');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await list(target.handle, null), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(target.handle, expired), 'unauthenticated');
  });

  it('logged out is 401', async () => {
    const target = await member();
    await followersOf(target.id, 1);
    await expectEnvelope(await list(target.handle, null), 'unauthenticated');
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocker = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    const missing = await expectEnvelope(await list('fixture_nobody', viewer.auth), 'not_found');
    expect(await expectEnvelope(await list(blocker.handle, viewer.auth), 'not_found')).toBe(
      missing,
    );
    await expectEnvelope(await list(viewer.handle, blocker.auth), 'not_found');
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:list:1m`,
      windowStart,
      count: LISTS_PER_MINUTE,
    });
    const response = await list(viewer.handle, viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const viewer = await member();
    const target = await member();
    const ids = await followersOf(target.id, 7);
    const all = await readAll(target.handle, viewer.auth, 3);
    expect(all.pages).toBe(3);
    expect(all.ids).toEqual(ids);
    const first = await pageOf(target.handle, viewer.auth, { limit: '3' });
    const tampered = `${(first.nextCursor ?? '').slice(0, -3)}AAA`;
    await expectEnvelope(
      await list(target.handle, viewer.auth, { cursor: tampered }),
      'invalid_cursor',
    );
  });

  it('no query per item', async () => {
    const viewer = await member();
    const one = await member();
    const many = await member();
    await followersOf(one.id, 1);
    await followersOf(many.id, 20);
    expect((await pageOf(one.handle, viewer.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.handle, viewer.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('the count of a cursor cannot be changed, nor a cursor used on another list', async () => {
    const owner = await member();
    const other = await member();
    const viewer = await member();
    await followersOf(owner.id, 6);
    await followersOf(other.id, 6);
    const first = await pageOf(owner.handle, viewer.auth, { limit: '3' });
    const cursor = first.nextCursor ?? '';
    // It is signed, so what it carries cannot be written again.
    const [body = '', signature = ''] = cursor.split('.');
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { n: number };
    expect(data.n).toBe(3);
    const rewritten = Buffer.from(JSON.stringify({ ...data, n: 0 }), 'utf8').toString('base64url');
    // The unsigned cursor of an earlier version, which an open app may still hold.
    const at = new Date(testApp.deps.clock.now().getTime() - MINUTE_MS);
    const unsigned = Buffer.from(
      JSON.stringify({ at: at.toISOString().replace('Z', '000Z'), id: owner.id, n: 0 }),
      'utf8',
    ).toString('base64url');
    for (const bad of [`${rewritten}.${signature}`, rewritten, unsigned]) {
      await expectEnvelope(
        await list(owner.handle, viewer.auth, { cursor: bad }),
        'invalid_cursor',
      );
    }
    // Nor does it open the list of another user, or this user's other list.
    await expectEnvelope(await list(other.handle, viewer.auth, { cursor }), 'invalid_cursor');
    await expectEnvelope(
      await testApp.request.get(`/v1/users/${owner.handle}/following`, {
        auth: viewer.auth,
        query: { cursor },
      }),
      'invalid_cursor',
    );
    // As it was made, it opens the next page.
    expect((await pageOf(owner.handle, viewer.auth, { cursor })).items).toHaveLength(3);
  });

  it('the longest cursor fits the query', async () => {
    const owner = await member();
    await followersOf(owner.id, 2);
    const { nextCursor } = await pageOf(owner.handle, owner.auth, { limit: '1' });
    // Room for the count of a list of millions; a query takes 512 characters.
    expect((nextCursor ?? '').length).toBeLessThanOrEqual(512 - 10);
  });

  it('the 1,001st entry is never returned to a non-owner', async () => {
    const owner = await member();
    const other = await member();
    const ids = await followersOf(owner.id, CAP + 5);
    const seen = await readAll(owner.handle, other.auth);
    expect(seen.ids).toHaveLength(CAP);
    expect(seen.ids).toEqual(ids.slice(0, CAP));
    expect(seen.pages).toBe(CAP / 50);
    const own = await readAll(owner.handle, owner.auth);
    expect(own.ids).toEqual(ids);
  });

  it('a follower of the user and of the person is listed once', async () => {
    const viewer = await member();
    const owner = await member();
    const person = await insertPerson(testApp.deps.db, { claimedBy: owner.id });
    const both = await member();
    const personOnly = await member();
    const userOnly = await member();
    const { db } = testApp.deps;
    await insertFollow(db, { followerId: both.id, targetType: 'user', targetId: owner.id });
    await insertFollow(db, { followerId: both.id, targetType: 'person', targetId: person.id });
    await insertFollow(db, {
      followerId: personOnly.id,
      targetType: 'person',
      targetId: person.id,
    });
    await insertFollow(db, { followerId: userOnly.id, targetType: 'user', targetId: owner.id });
    const all = await readAll(owner.handle, viewer.auth, 1);
    expect(all.ids.sort()).toEqual([both.id, personOnly.id, userOnly.id].sort());
  });

  it('a follower who blocked the viewer, or whom the viewer blocked, is absent', async () => {
    const viewer = await member();
    const target = await member();
    const blockedByViewer = await member();
    const blockerOfViewer = await member();
    const plain = await member();
    const { db } = testApp.deps;
    for (const follower of [blockedByViewer, blockerOfViewer, plain]) {
      await insertFollow(db, { followerId: follower.id, targetType: 'user', targetId: target.id });
    }
    await insertBlock(db, { blockerId: viewer.id, blockedId: blockedByViewer.id });
    await insertBlock(db, { blockerId: blockerOfViewer.id, blockedId: viewer.id });
    const page = await pageOf(target.handle, viewer.auth, { limit: '2' });
    expect(page.items.map((item) => item.id)).toEqual([plain.id]);
    expect(page.nextCursor).toBeNull();
    // The owner, who blocked no one, sees all three.
    expect((await readAll(target.handle, target.auth)).ids).toHaveLength(3);
  });

  it('a suspended follower is absent', async () => {
    const viewer = await member();
    const target = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const active = await member();
    const { db } = testApp.deps;
    await insertFollow(db, { followerId: suspended.id, targetType: 'user', targetId: target.id });
    await insertFollow(db, { followerId: active.id, targetType: 'user', targetId: target.id });
    expect((await pageOf(target.handle, viewer.auth)).items.map((item) => item.id)).toEqual([
      active.id,
    ]);
  });

  it('equal follow times page without loss', async () => {
    const viewer = await member();
    const target = await member();
    const at = new Date(testApp.deps.clock.now().getTime() - MINUTE_MS + 123);
    const followers = [await member(), await member(), await member()];
    const { db } = testApp.deps;
    // The same instant to the microsecond for all three.
    await db.insert(follows).values(
      followers.map((follower) => ({
        followerId: follower.id,
        targetType: 'user',
        targetId: target.id,
        createdAt: at,
      })),
    );
    const all = await readAll(target.handle, viewer.auth, 1);
    expect(all.ids).toEqual(
      followers
        .map((follower) => follower.id)
        .sort()
        .reverse(),
    );
    expect(all.pages).toBe(3);
  });

  it('a blocked pair is 404', async () => {
    const blocker = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: blocked.id });
    await expectEnvelope(await list(blocked.handle, blocker.auth), 'not_found');
    await expectEnvelope(await list(blocker.handle, blocked.auth), 'not_found');
  });
});
