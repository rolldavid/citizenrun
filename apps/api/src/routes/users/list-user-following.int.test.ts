import { follows, users } from '@citizenrun/db';
import {
  insertBlock,
  insertFollow,
  insertOffice,
  insertPerson,
  insertRateCounter,
  insertUser,
  makeUser,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FollowListItemPageSchema,
  UserProfileSchema,
} from '@citizenrun/shared';
import type { ErrorCode, FollowListItem, FollowListItemPage } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-USR-04: TEST-api-USR for GET /v1/users/:handle/following (INV-05, CTL-28).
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
  return testApp.request.get(`/v1/users/${handle}/following`, { auth, query });
}

async function pageOf(
  handle: string,
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<FollowListItemPage> {
  const response = await list(handle, auth, query);
  expect(response.status).toBe(200);
  return FollowListItemPageSchema.parse(await response.json());
}

function idOf(item: FollowListItem): string {
  switch (item.targetType) {
    case 'user':
      return item.user.id;
    case 'person':
      return item.person.id;
    case 'office':
      return item.office.id;
  }
}

/** Every item served, following nextCursor; the number of pages read. */
async function readAll(
  handle: string,
  auth: TestAuth,
  limit?: number,
): Promise<{ items: FollowListItem[]; pages: number }> {
  const items: FollowListItem[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const query: Record<string, string> = limit === undefined ? {} : { limit: String(limit) };
    if (cursor !== null) {
      query['cursor'] = cursor;
    }
    const page = await pageOf(handle, auth, query);
    pages += 1;
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null && pages < 100);
  return { items, pages };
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

/** `count` users followed by `followerId`, a second apart; their ids newest first. */
async function followedUsers(followerId: string, count: number): Promise<string[]> {
  const { db } = testApp.deps;
  const start = testApp.deps.clock.now().getTime() - 2 * DAY_MS;
  const rows = Array.from({ length: count }, () => makeUser());
  await db.insert(users).values(rows);
  await db.insert(follows).values(
    rows.map((row, index) => ({
      followerId,
      targetType: 'user',
      targetId: row.id,
      createdAt: new Date(start + index * SECOND_MS),
    })),
  );
  return rows.map((row) => row.id).reverse();
}

describe('GET /v1/users/:handle/following', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const ids = await followedUsers(target.id, 2);
    const page = await pageOf(target.handle, viewer.auth);
    expect(page.items.map(idOf)).toEqual(ids);
    expect(page.items[0]?.targetType).toBe('user');
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    for (const [limit, field] of [
      ['0', 'out_of_range'],
      ['51', 'out_of_range'],
      ['ten', 'invalid_type'],
    ] as const) {
      const text = await expectEnvelope(
        await list(viewer.handle, viewer.auth, { limit }),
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
    await followedUsers(target.id, 1);
    await expectEnvelope(await list(target.handle, null), 'unauthenticated');
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    const missing = await expectEnvelope(await list('fixture_nobody', viewer.auth), 'not_found');
    expect(await expectEnvelope(await list(blocked.handle, viewer.auth), 'not_found')).toBe(
      missing,
    );
    await expectEnvelope(await list(viewer.handle, blocked.auth), 'not_found');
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
    const owner = await member();
    const { db } = testApp.deps;
    const ids = await followedUsers(owner.id, 5);
    // Two more targets followed at one instant: the type and the id break the tie.
    const at = new Date(testApp.deps.clock.now().getTime() - MINUTE_MS);
    const office = await insertOffice(db);
    const person = await insertPerson(db);
    await insertFollow(db, {
      followerId: owner.id,
      targetType: 'office',
      targetId: office.id,
      createdAt: at,
    });
    await insertFollow(db, {
      followerId: owner.id,
      targetType: 'person',
      targetId: person.id,
      createdAt: at,
    });
    const all = await readAll(owner.handle, owner.auth, 3);
    expect(all.pages).toBe(3);
    expect(all.items.map(idOf)).toEqual([person.id, office.id, ...ids]);
    const first = await pageOf(owner.handle, owner.auth, { limit: '3' });
    const tampered = `${(first.nextCursor ?? '').slice(0, -3)}AAA`;
    await expectEnvelope(
      await list(owner.handle, owner.auth, { cursor: tampered }),
      'invalid_cursor',
    );
  });

  it('no query per item', async () => {
    const viewer = await member();
    const one = await member();
    const many = await member();
    await followedUsers(one.id, 1);
    await followedUsers(many.id, 20);
    expect((await pageOf(one.handle, viewer.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.handle, viewer.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('an office follow is not listed to another user', async () => {
    const owner = await member();
    const other = await member();
    const office = await insertOffice(testApp.deps.db);
    await insertFollow(testApp.deps.db, {
      followerId: owner.id,
      targetType: 'office',
      targetId: office.id,
    });
    const page = await pageOf(owner.handle, other.auth);
    expect(page.items).toEqual([]);
    expect(JSON.stringify(page)).not.toContain(office.id);
  });

  it('the owner sees office follows', async () => {
    const owner = await member();
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    const retired = await insertOffice(db, { retiredAt: new Date('2026-01-01T00:00:00.000Z') });
    await insertFollow(db, { followerId: owner.id, targetType: 'office', targetId: office.id });
    await insertFollow(db, { followerId: owner.id, targetType: 'office', targetId: retired.id });
    const page = await pageOf(owner.handle, owner.auth);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ targetType: 'office', office: { id: office.id } });
  });

  it('an unclaimed person is listed to the owner only and a claimed one to everyone', async () => {
    const owner = await member();
    const other = await member();
    const candidate = await member();
    const { db } = testApp.deps;
    const unclaimed = await insertPerson(db);
    const claimed = await insertPerson(db, { claimedBy: candidate.id });
    await insertFollow(db, { followerId: owner.id, targetType: 'person', targetId: unclaimed.id });
    await insertFollow(db, { followerId: owner.id, targetType: 'person', targetId: claimed.id });
    const mine = await pageOf(owner.handle, owner.auth);
    expect(mine.items.map(idOf).sort()).toEqual([unclaimed.id, claimed.id].sort());
    const theirs = await pageOf(owner.handle, other.auth);
    expect(theirs.items.map(idOf)).toEqual([claimed.id]);
    expect(theirs.items[0]?.targetType).toBe('person');
  });

  it('counts include all follows', async () => {
    const owner = await member();
    const other = await member();
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    await insertFollow(db, { followerId: owner.id, targetType: 'office', targetId: office.id });
    await followedUsers(owner.id, 1);
    expect((await pageOf(owner.handle, other.auth)).items).toHaveLength(1);
    const response = await testApp.request.get(`/v1/users/${owner.handle}`, { auth: other.auth });
    expect(response.status).toBe(200);
    expect(UserProfileSchema.parse(await response.json()).counts.following).toBe(2);
  });

  it('a followed user the viewer blocked is absent', async () => {
    const viewer = await member();
    const owner = await member();
    const blocked = await member();
    const plain = await member();
    const { db } = testApp.deps;
    await insertFollow(db, { followerId: owner.id, targetType: 'user', targetId: blocked.id });
    await insertFollow(db, { followerId: owner.id, targetType: 'user', targetId: plain.id });
    await insertBlock(db, { blockerId: viewer.id, blockedId: blocked.id });
    expect((await pageOf(owner.handle, viewer.auth)).items.map(idOf)).toEqual([plain.id]);
    expect((await pageOf(owner.handle, owner.auth)).items.map(idOf).sort()).toEqual(
      [blocked.id, plain.id].sort(),
    );
  });

  it('the count of a cursor cannot be changed, nor a cursor used on another list', async () => {
    const owner = await member();
    const other = await member();
    const viewer = await member();
    await followedUsers(owner.id, 6);
    await followedUsers(other.id, 6);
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
      JSON.stringify({
        at: at.toISOString().replace('Z', '000Z'),
        type: 'user',
        id: owner.id,
        n: 0,
      }),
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
      await testApp.request.get(`/v1/users/${owner.handle}/followers`, {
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
    await followedUsers(owner.id, 2);
    const { nextCursor } = await pageOf(owner.handle, owner.auth, { limit: '1' });
    // Room for the count of a list of millions; a query takes 512 characters.
    expect((nextCursor ?? '').length).toBeLessThanOrEqual(512 - 10);
  });

  it('the 1,001st entry is never returned to a non-owner', async () => {
    const owner = await member();
    const other = await member();
    const ids = await followedUsers(owner.id, CAP + 5);
    const seen = await readAll(owner.handle, other.auth);
    expect(seen.items.map(idOf)).toEqual(ids.slice(0, CAP));
    expect(seen.pages).toBe(CAP / 50);
    const own = await readAll(owner.handle, owner.auth);
    expect(own.items.map(idOf)).toEqual(ids);
  });

  it('a blocked pair is 404', async () => {
    const blocker = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: blocked.id });
    await expectEnvelope(await list(blocked.handle, blocker.auth), 'not_found');
    await expectEnvelope(await list(blocker.handle, blocked.auth), 'not_found');
  });
});
