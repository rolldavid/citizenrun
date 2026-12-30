import { offices, posts, users } from '@citizenrun/db';
import {
  insertDistrict,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertUser,
  makeOffice,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ExploreItemPageSchema,
  OfficeListPageSchema,
  SearchResultSchema,
  VISITOR_LIST_MAX,
  VISITOR_PAGE_MAX,
} from '@citizenrun/shared';
import type { OfficeListPage } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { signIn } from '../testing/auth.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// What a visitor with no account reads of Explore (D-1088): public items alone, no account in a
// search, no answer kept by a cache, and no more than a bounded list at a bounded pace.

const NOW = new Date('2027-03-05T12:00:01.000Z');
const DAY_MS = 86_400_000;
// The account-age rule reads the database's own clock.
const AUTHOR_SINCE = new Date('2026-01-01T00:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
});

// Each request from its own address unless a case names one, so no case nears a limit.
let nextHost = 0;
function get(
  path: string,
  query: Record<string, string> = {},
  options: { auth?: TestAuth; ip?: string } = {},
): Promise<TestResponse> {
  nextHost += 1;
  return testApp.request.get(path, {
    auth: options.auth ?? null,
    query,
    ip:
      options.ip ?? `198.51.${String(100 + Math.floor(nextHost / 250))}.${String(nextHost % 250)}`,
  });
}

async function listPage(query: Record<string, string>, auth?: TestAuth): Promise<OfficeListPage> {
  const response = await get('/v1/offices', query, auth === undefined ? {} : { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return OfficeListPageSchema.parse(JSON.parse(text));
}

async function session(): Promise<TestAuth> {
  return signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'bearer', {
    expiresAt: new Date(NOW.getTime() + 30 * DAY_MS),
  });
}

describe('what a visitor reads', () => {
  it('only live posts of active authors are in the grid', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    const tagged = async (
      post: Parameters<typeof insertPost>[1] = {},
      author: Parameters<typeof insertUser>[1] = {},
    ): Promise<string> => {
      const user = await insertUser(db, {
        createdAt: AUTHOR_SINCE,
        ...author,
      });
      const row = await insertPost(db, {
        authorId: user.id,
        createdAt: new Date(NOW.getTime() - DAY_MS),
        ...post,
      });
      await insertPostTag(db, { postId: row.id, targetType: 'office', targetId: office.id });
      return row.id;
    };
    const live = await tagged();
    const hidden = [
      await tagged({ status: 'held' }),
      await tagged({ status: 'processing' }),
      await tagged({ status: 'failed' }),
      await tagged({}, { status: 'suspended', suspendedAt: NOW, suspendedReason: 'other' }),
    ];
    const response = await get('/v1/explore');
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const page = ExploreItemPageSchema.parse(JSON.parse(text));
    expect(page.items.flatMap((item) => (item.kind === 'post' ? [item.post.id] : []))).toEqual([
      live,
    ]);
    for (const id of hidden) {
      expect(text).not.toContain(id);
    }
    // A post that stops being public is gone from the next answer.
    await db.update(posts).set({ status: 'held' }).where(eq(posts.id, live));
    expect(await (await get('/v1/explore')).text()).not.toContain(live);
  });

  it('a search names no account, whatever its type', async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db, { handle: 'fixture_quill', name: 'Fixture Quill' });
    const person = await insertPerson(db, { name: 'Fixture Quill' });
    const auth = await session();
    const signedIn = await get('/v1/search', { q: 'fixture quill' }, { auth });
    expect(await signedIn.text()).toContain(user.id);
    for (const q of ['fixture quill', '@fixture_quill', 'fixture_quill']) {
      const response = await get('/v1/search', { q });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      const result = SearchResultSchema.parse(JSON.parse(text));
      expect(result.items.some((item) => item.kind === 'user')).toBe(false);
      expect(text).not.toContain(user.id);
    }
    const named = SearchResultSchema.parse(
      await (await get('/v1/search', { q: 'fixture quill' })).json(),
    );
    expect(named.items.map((item) => item.kind === 'person' && item.person.id)).toContain(
      person.id,
    );
    expect((await get('/v1/search', { q: 'fixture', type: 'user' })).status).toBe(401);
    // Nobody's status changes for the search.
    expect(await db.select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
  });

  it('a session that ended or never was is refused once, and its cookie cleared', async () => {
    const zip = { zip: '00034' };
    const reads: [string, (options: TestRequestOptions) => Promise<TestResponse>][] = [
      ['the grid', (o) => testApp.request.get('/v1/explore', o)],
      ['the offices', (o) => testApp.request.get('/v1/offices', o)],
      ['search', (o) => testApp.request.get('/v1/search', { ...o, query: { q: 'clerk' } })],
      ['the landing', (o) => testApp.request.get('/v1/landing', o)],
      ['the grid of a ZIP code', (o) => testApp.request.post('/v1/explore/query', o)],
      ['the offices of a ZIP code', (o) => testApp.request.post('/v1/offices/query', o)],
      ['a ZIP code', (o) => testApp.request.post('/v1/geo/zip', o)],
      [
        'the nearest code',
        (o) => testApp.request.post('/v1/geo/near', { ...o, body: { lat: 30, lng: -40 } }),
      ],
    ];
    for (const [name, read] of reads) {
      const body = name.includes('ZIP') ? { body: zip } : {};
      for (const kind of ['cookie', 'bearer'] as const) {
        for (const token of [randomToken(), 'not a token']) {
          const res = await read({ ...body, auth: { kind, token } });
          expect(res.status, `${name}, ${kind}`).toBe(401);
          expect(await res.json()).toMatchObject({ error: { code: 'unauthenticated' } });
          if (kind === 'cookie') {
            expect(res.headers.get('Set-Cookie'), name).toContain('Max-Age=0');
          }
        }
      }
      // Without the cookie the same person is a visitor.
      expect((await read({ ...body, client: 'web' })).status, name).not.toBe(401);
    }
  });

  it('no answer is kept by a cache', async () => {
    await insertOffice(testApp.deps.db);
    for (const path of ['/v1/offices', '/v1/explore', '/v1/landing', '/v1/search?q=fixture']) {
      const [pathname = '', q] = path.split('?q=');
      const response = await get(pathname, q === undefined ? {} : { q });
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
    }
  });
});

describe('how much a visitor reads', () => {
  async function manyOffices(count: number): Promise<void> {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const first = await insertOffice(db, { districtId: district.id });
    await db.insert(offices).values(
      Array.from({ length: count - 1 }, () =>
        makeOffice({
          jurisdictionId: first.jurisdictionId,
          districtId: district.id,
          state: first.state,
          officeTypeId: first.officeTypeId,
        }),
      ),
    );
  }

  it('a page is short and the list ends at the most rows a visitor reads', async () => {
    await manyOffices(VISITOR_LIST_MAX + 40);
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: OfficeListPage = await listPage({
        scope: 'nation',
        limit: '50',
        ...(cursor === null ? {} : { cursor }),
      });
      expect(page.items.length).toBeLessThanOrEqual(VISITOR_PAGE_MAX);
      page.items.forEach((item) => seen.add(item.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(seen.size).toBe(VISITOR_LIST_MAX);
    expect(pages).toBe(VISITOR_LIST_MAX / VISITOR_PAGE_MAX);
    // A signed-in person's page and depth are as they were.
    const auth = await session();
    const page = await listPage({ scope: 'nation', limit: '50' }, auth);
    expect(page.items).toHaveLength(50);
    expect(page.nextCursor).not.toBeNull();
  });

  it('a cursor is only the one this list signed', async () => {
    await manyOffices(60);
    const visitor = (await listPage({ scope: 'nation', limit: '5' })).nextCursor ?? '';
    const auth = await session();
    const own = (await listPage({ scope: 'nation', limit: '5' }, auth)).nextCursor ?? '';
    const [body = '', mac = ''] = visitor.split('.');
    const payload: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const reset = Buffer.from(
      JSON.stringify({ ...(payload as Record<string, unknown>), n: 0 }), // the token's own object
      'utf8',
    ).toString('base64url');
    const refused: [string, string][] = [
      ['/v1/offices', own],
      ['/v1/offices', `${reset}.${mac}`],
      ['/v1/offices', `${visitor}x`],
      ['/v1/explore', visitor],
    ];
    for (const [path, cursor] of refused) {
      const response = await get(path, { scope: 'nation', cursor });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid_cursor' } });
    }
    testApp.deps.clock.set(new Date(NOW.getTime() + DAY_MS));
    expect((await get('/v1/offices', { scope: 'nation', cursor: visitor })).status).toBe(400);
  });

  it('one address is limited by the minute, another is not', async () => {
    const rule = RATE_LIMIT_POLICIES.search.find((row) => row.action === 'search' && 'when' in row);
    const perReplica = Math.floor((rule?.limit ?? 0) / 2);
    expect(perReplica).toBeGreaterThan(0);
    for (let n = 0; n < perReplica; n += 1) {
      expect((await get('/v1/search', { q: '???' }, { ip: '203.0.113.9' })).status).toBe(200);
    }
    const refused = await get('/v1/search', { q: '???' }, { ip: '203.0.113.9' });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('59');
    expect((await get('/v1/search', { q: '???' }, { ip: '203.0.113.10' })).status).toBe(200);
    // A signed-in person behind the same address keeps their own budget.
    const auth = await session();
    expect((await get('/v1/search', { q: '???' }, { auth, ip: '203.0.113.9' })).status).toBe(200);
  });
});
