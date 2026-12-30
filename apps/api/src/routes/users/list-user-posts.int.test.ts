import {
  insertBlock,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertRepost,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, PostViewPageSchema } from '@citizenrun/shared';
import type { ErrorCode, PostViewPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-USR-02: TEST-api-USR for GET /v1/users/:handle/posts.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.publicRead: 300 a minute per user.
const PUBLIC_READS_PER_MINUTE = 300;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

/** Turns sharing on, past the 30 seconds a switch is kept. */
async function openSharing(): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = true where key = 'shares_open'`);
  testApp.deps.clock.advance(31 * SECOND_MS);
}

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
  auth: TestAuth | null = null,
  query: Record<string, string> = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/users/${handle}/posts`, { auth, query });
}

async function pageOf(
  handle: string,
  auth: TestAuth | null = null,
  query: Record<string, string> = {},
): Promise<PostViewPage> {
  const response = await list(handle, auth, query);
  expect(response.status).toBe(200);
  return PostViewPageSchema.parse(await response.json());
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

/** `count` live posts by the author; their ids newest first. */
async function livePosts(authorId: string, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push((await insertPost(testApp.deps.db, { authorId })).id);
  }
  return ids.sort().reverse();
}

/** Every page of the grid, following nextCursor. */
async function allPages(
  handle: string,
  auth: TestAuth | null,
  limit: number,
): Promise<PostViewPage[]> {
  const pages: PostViewPage[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string> = { limit: String(limit) };
    if (cursor !== null) {
      query['cursor'] = cursor;
    }
    const page = await pageOf(handle, auth, query);
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== null && pages.length < 50);
  return pages;
}

describe('GET /v1/users/:handle/posts', () => {
  it('ok', async () => {
    const author = await member();
    const ids = await livePosts(author.id, 2);
    const page = await pageOf(author.handle, author.auth);
    expect(page.items.map((item) => item.id)).toEqual(ids);
    expect(page.items[0]).toMatchObject({
      kind: 'post',
      status: 'live',
      author: { id: author.id },
      viewer: { isAuthor: true, liked: false, reposted: false },
    });
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const author = await member();
    for (const [limit, field] of [
      ['0', 'out_of_range'],
      ['51', 'out_of_range'],
      ['2.5', 'invalid_type'],
    ] as const) {
      const text = await expectEnvelope(
        await list(author.handle, null, { limit }),
        'invalid_request',
      );
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { limit: field } } });
    }
    await expectEnvelope(await list('a%20b'), 'invalid_request');
  });

  it('envelope on every error', async () => {
    const author = await member();
    await expectEnvelope(await list('a%20b'), 'invalid_request');
    await expectEnvelope(
      await list(author.handle, null, { cursor: 'not-a-cursor' }),
      'invalid_cursor',
    );
    await expectEnvelope(await list('fixture_nobody'), 'not_found');
  });

  it('allows logged-out reads', async () => {
    const author = await member();
    await livePosts(author.id, 1);
    const page = await pageOf(author.handle);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
    expect(page.items[0]?.author.viewer).toEqual({ following: false });
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocked.id, blockedId: viewer.id });
    const missing = await expectEnvelope(await list('fixture_nobody', viewer.auth), 'not_found');
    expect(await expectEnvelope(await list(blocked.handle, viewer.auth), 'not_found')).toBe(
      missing,
    );
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const author = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:pub_read:1m`,
      windowStart,
      count: PUBLIC_READS_PER_MINUTE,
    });
    const response = await list(author.handle, viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const author = await member();
    const ids = await livePosts(author.id, 7);
    const pages = await allPages(author.handle, null, 3);
    expect(pages.map((page) => page.items.length)).toEqual([3, 3, 1]);
    expect(pages.flatMap((page) => page.items.map((item) => item.id))).toEqual(ids);
    expect(pages.at(-1)?.nextCursor).toBeNull();
    const first = pages[0]?.nextCursor ?? '';
    await expectEnvelope(
      await list(author.handle, null, { cursor: `${first.slice(0, -2)}!!` }),
      'invalid_cursor',
    );
  });

  it('no query per item', async () => {
    const viewer = await member();
    const one = await member();
    const many = await member();
    await livePosts(one.id, 1);
    await livePosts(many.id, 20);
    // The switches are kept for 30 seconds, so their read is in neither count.
    await pageOf(one.handle, viewer.auth);
    expect((await pageOf(one.handle, viewer.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.handle, viewer.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('logged out sees only live posts', async () => {
    const author = await member();
    const { db } = testApp.deps;
    const live = await insertPost(db, { authorId: author.id });
    for (const status of ['processing', 'held', 'failed', 'removed'] as const) {
      await insertPost(db, { authorId: author.id, status });
    }
    const page = await pageOf(author.handle);
    expect(page.items.map((item) => item.id)).toEqual([live.id]);
  });

  it('the author sees processing, held and failed posts and others do not', async () => {
    const author = await member();
    const other = await member();
    const { db } = testApp.deps;
    const live = await insertPost(db, { authorId: author.id });
    const own = [live.id];
    for (const status of ['processing', 'held', 'failed'] as const) {
      own.push((await insertPost(db, { authorId: author.id, status })).id);
    }
    const mine = await pageOf(author.handle, author.auth);
    expect(mine.items.map((item) => item.id).sort()).toEqual(own.sort());
    expect(new Set(mine.items.map((item) => item.status))).toEqual(
      new Set(['live', 'processing', 'held', 'failed']),
    );
    const theirs = await pageOf(author.handle, other.auth);
    expect(theirs.items.map((item) => item.id)).toEqual([live.id]);
  });

  it('a removed post is absent for everyone', async () => {
    const author = await member();
    const other = await member();
    await insertPost(testApp.deps.db, { authorId: author.id, status: 'removed' });
    for (const auth of [null, other.auth, author.auth]) {
      expect((await pageOf(author.handle, auth)).items).toEqual([]);
    }
  });

  it('lists the posts alone while sharing is closed', async () => {
    const author = await member();
    const { db } = testApp.deps;
    const own = await insertPost(db, { authorId: author.id });
    const person = await insertPerson(db);
    const office = await insertOffice(db);
    await insertPost(db, { authorId: author.id, sharedOfficeId: office.id });
    await insertPost(db, {
      authorId: author.id,
      kind: 'share',
      shareType: 'person',
      shareKey: person.id,
      sharePersonId: person.id,
      shareDigest: 'a'.repeat(64),
    });
    for (const auth of [null, author.auth]) {
      expect((await pageOf(author.handle, auth)).items.map((item) => item.id)).toEqual([own.id]);
    }
    const profile = await testApp.request.get(`/v1/users/${author.handle}`);
    expect(await profile.json()).toMatchObject({ counts: { posts: 1 } });
    await openSharing();
    expect((await pageOf(author.handle)).items).toHaveLength(3);
    const open = await testApp.request.get(`/v1/users/${author.handle}`);
    expect(await open.json()).toMatchObject({ counts: { posts: 3 } });
  });

  it('reposts are absent and a shared office is there', async () => {
    await openSharing();
    const author = await member();
    const { db } = testApp.deps;
    const own = await insertPost(db, { authorId: author.id });
    const original = await insertPost(db);
    await insertRepost(db, { authorId: author.id, original });
    const office = await insertOffice(db);
    const share = await insertPost(db, { authorId: author.id, sharedOfficeId: office.id });
    for (const auth of [null, author.auth]) {
      const page = await pageOf(author.handle, auth);
      expect(page.items.map((item) => item.id)).toEqual([share.id, own.id]);
      expect(page.items[0]).toMatchObject({
        kind: 'office_share',
        shared: { type: 'office', key: office.id, state: 'ok' },
      });
    }
  });

  it('24 then 6 over 30 posts', async () => {
    const author = await member();
    const ids = await livePosts(author.id, 30);
    const first = await pageOf(author.handle);
    expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, 24));
    expect(first.nextCursor).not.toBeNull();
    const second = await pageOf(author.handle, null, { cursor: first.nextCursor ?? '' });
    expect(second.items.map((item) => item.id)).toEqual(ids.slice(24));
    expect(second.nextCursor).toBeNull();
  });

  it('a bad cursor is 400 invalid_cursor', async () => {
    const author = await member();
    const wrongShape = Buffer.from(JSON.stringify({ id: 'nope' }), 'utf8').toString('base64url');
    await expectEnvelope(await list(author.handle, null, { cursor: wrongShape }), 'invalid_cursor');
    await expectEnvelope(await list(author.handle, null, { cursor: '%%%' }), 'invalid_cursor');
  });

  it('a blocked pair is 404', async () => {
    const blocker = await member();
    const blocked = await member();
    await livePosts(blocker.id, 1);
    await livePosts(blocked.id, 1);
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: blocked.id });
    await expectEnvelope(await list(blocked.handle, blocker.auth), 'not_found');
    await expectEnvelope(await list(blocker.handle, blocked.auth), 'not_found');
    expect((await pageOf(blocked.handle)).items).toHaveLength(1);
  });
});
