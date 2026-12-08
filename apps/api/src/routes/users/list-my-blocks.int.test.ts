import { insertBlock, insertFollow, insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { BlockedUserViewPageSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { BlockedUserViewPage, ErrorCode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-USR-09: TEST-api-ME (blocks) for GET /v1/me/blocks (R-047).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.list: 60 a minute per user.
const LISTS_PER_MINUTE = 60;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/me/blocks', { auth, query });
}

async function pageOf(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<BlockedUserViewPage> {
  const response = await list(auth, query);
  expect(response.status).toBe(200);
  return BlockedUserViewPageSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

/** `count` new users the viewer blocks; their ids in list order. */
async function blockMany(viewerId: string, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push((await insertBlock(testApp.deps.db, { blockerId: viewerId })).blockedId);
  }
  return ids.sort();
}

describe('GET /v1/me/blocks', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const at = new Date('2026-11-01T12:00:00.123Z');
    await insertBlock(testApp.deps.db, {
      blockerId: viewer.id,
      blockedId: target.id,
      createdAt: at,
    });
    const page = await pageOf(viewer.auth);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      user: { id: target.id, viewer: { following: false } },
      blockedAt: at.toISOString(),
    });
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    for (const [limit, field] of [
      ['0', 'out_of_range'],
      ['51', 'out_of_range'],
      ['x', 'invalid_type'],
    ] as const) {
      const response = await list(viewer.auth, { limit });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'invalid_request', fields: { limit: field } },
      });
    }
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await list(viewer.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(viewer.auth, { cursor: 'bad-cursor' }), 'invalid_cursor');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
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
    const response = await list(viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const viewer = await member();
    const ids = await blockMany(viewer.id, 7);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: Record<string, string> = { limit: '3' };
      if (cursor !== null) {
        query['cursor'] = cursor;
      }
      const page = await pageOf(viewer.auth, query);
      pages += 1;
      seen.push(...page.items.map((item) => item.user.id));
      cursor = page.nextCursor;
    } while (cursor !== null && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(ids);
    const first = await pageOf(viewer.auth, { limit: '3' });
    await expectEnvelope(
      await list(viewer.auth, { cursor: `${(first.nextCursor ?? '').slice(0, -3)}AAA` }),
      'invalid_cursor',
    );
  });

  it('pages by user id', async () => {
    const viewer = await member();
    const ids = await blockMany(viewer.id, 4);
    const first = await pageOf(viewer.auth, { limit: '2' });
    expect(first.items.map((item) => item.user.id)).toEqual(ids.slice(0, 2));
    const second = await pageOf(viewer.auth, { limit: '2', cursor: first.nextCursor ?? '' });
    expect(second.items.map((item) => item.user.id)).toEqual(ids.slice(2));
    expect(second.nextCursor).toBeNull();
  });

  it('no query per item', async () => {
    const one = await member();
    const many = await member();
    await blockMany(one.id, 1);
    await blockMany(many.id, 20);
    expect((await pageOf(one.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it("lists exactly the viewer's blocks, a suspended user included", async () => {
    const viewer = await member();
    const active = await member();
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const { db } = testApp.deps;
    await insertBlock(db, { blockerId: viewer.id, blockedId: active.id });
    await insertBlock(db, { blockerId: viewer.id, blockedId: suspended.id });
    // A follow written outside the API still shows as not followed.
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: active.id });
    const page = await pageOf(viewer.auth);
    expect(page.items.map((item) => item.user.id)).toEqual([active.id, suspended.id].sort());
    expect(page.items.every((item) => !item.user.viewer.following)).toBe(true);
  });

  it('never lists who blocked the viewer', async () => {
    const viewer = await member();
    const blocker = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    const page = await pageOf(viewer.auth);
    expect(page.items.map((item) => item.user.id)).toEqual([blocked.id]);
    expect(JSON.stringify(page)).not.toContain(blocker.id);
  });

  it("another user's blocks are never returned", async () => {
    const viewer = await member();
    const other = await member();
    const theirs = await blockMany(other.id, 3);
    const page = await pageOf(viewer.auth);
    expect(page.items).toEqual([]);
    for (const id of theirs) {
      expect(JSON.stringify(page)).not.toContain(id);
    }
  });

  it('a deleting user is not listed', async () => {
    const viewer = await member();
    const deleting = await member({ status: 'deleting' });
    const kept = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: deleting.id });
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: kept.id });
    expect((await pageOf(viewer.auth)).items.map((item) => item.user.id)).toEqual([kept.id]);
  });
});
