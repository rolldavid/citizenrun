import {
  insertBlock,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertPost,
  insertPostTag,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { PostRow, UserRow } from '@citizenrun/db';
import { ERROR_CODES, ErrorEnvelopeSchema, PostViewPageSchema } from '@citizenrun/shared';
import type { ErrorCode, PostViewPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-OFF-03: TEST-api-OFF posts for GET /v1/offices/:id/posts (CTL-49). Authors are factory users
// made 30 days before the real time, so establishedAuthor (the database's clock) admits them.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_OFFICE = '00000000-0000-7000-8000-00000000ffff';
// civic_read's logged-out rule: 240 a minute per address, held in memory at half per replica (D-240).
const LOGGED_OUT_PER_REPLICA = 120;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

async function cityOffice() {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', timezone: 'America/Chicago' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district.id });
}

/** A post of `authorId` (a new established author when absent) tagging the office. */
async function taggedPost(
  officeId: string,
  overrides: Parameters<typeof insertPost>[1] = {},
): Promise<PostRow> {
  const { db } = testApp.deps;
  const post = await insertPost(db, overrides);
  await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: officeId });
  return post;
}

function list(officeId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/offices/${officeId}/posts`, options);
}

async function pageOf(officeId: string, options: TestRequestOptions = {}): Promise<PostViewPage> {
  const response = await list(officeId, options);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PostViewPageSchema.parse(JSON.parse(text));
}

async function idsOf(officeId: string, options: TestRequestOptions = {}): Promise<string[]> {
  return (await pageOf(officeId, options)).items.map((item) => item.id);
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

async function signedIn(user?: UserRow): Promise<{ userId: string; auth: TestAuth }> {
  const row = user ?? (await insertUser(testApp.deps.db));
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function sortedDesc(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

describe('GET /v1/offices/:id/posts', () => {
  it('ok', async () => {
    const office = await cityOffice();
    const post = await taggedPost(office.id);
    const { auth } = await signedIn();
    const page = await pageOf(office.id, { auth });
    expect(page.items.map((item) => item.id)).toEqual([post.id]);
    expect(page.items[0]).toMatchObject({
      kind: 'post',
      status: 'live',
      author: { id: post.authorId },
      viewer: { liked: false, reposted: false, isAuthor: false },
    });
    expect(page.items[0]?.tags.map((tag) => tag.id)).toEqual([office.id]);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const office = await cityOffice();
    const badId = await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    expect(JSON.parse(badId)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
    for (const limit of ['0', '51', 'many']) {
      const text = await expectEnvelope(
        await list(office.id, { query: { limit } }),
        'invalid_request',
      );
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { limit: expect.any(String) } } });
    }
    await expectEnvelope(
      await list(office.id, { query: { cursor: 'a'.repeat(1025) } }),
      'invalid_request',
    );
  });

  it('envelope on every error', async () => {
    const office = await cityOffice();
    await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await list(office.id, { query: { cursor: 'x' } }), 'invalid_cursor');
    await expectEnvelope(await list(UNKNOWN_OFFICE), 'not_found');
    await expectEnvelope(await list(office.id, { client: null }), 'client_header_required');
  });

  it('allows logged-out reads', async () => {
    const office = await cityOffice();
    await taggedPost(office.id);
    const response = await list(office.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    const page = PostViewPageSchema.parse(await response.json());
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
    const { auth } = await signedIn();
    expect((await list(office.id, { auth })).headers.get('cache-control')).toBe('no-store');
  });

  it('logged out sees live tagged posts', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const a = await insertUser(db);
    const b = await insertUser(db);
    // A block between two other users does not hide anything from a logged-out reader.
    await insertBlock(db, { blockerId: a.id, blockedId: b.id });
    const fromA = await taggedPost(office.id, { authorId: a.id });
    const fromB = await taggedPost(office.id, { authorId: b.id });
    await taggedPost(office.id, { status: 'held' });
    await taggedPost(office.id, { status: 'removed' });
    expect(await idsOf(office.id)).toEqual(sortedDesc([fromA.id, fromB.id]));
  });

  it('hides what the viewer may not see', async () => {
    const unknown = await expectEnvelope(await list(UNKNOWN_OFFICE), 'not_found');
    const other = await expectEnvelope(
      await list('00000000-0000-7000-8000-00000000fffe'),
      'not_found',
    );
    expect(unknown).toBe(other);
  });

  it('an unknown office is 404', async () => {
    const { auth } = await signedIn();
    await expectEnvelope(await list(UNKNOWN_OFFICE), 'not_found');
    await expectEnvelope(await list(UNKNOWN_OFFICE, { auth }), 'not_found');
  });

  it("a blocked pair sees neither the other's tagged posts", async () => {
    const { db } = testApp.deps;
    for (const direction of ['a blocks b', 'b blocks a'] as const) {
      // Fresh rows each time.
      const office = await cityOffice();
      const a = await insertUser(db);
      const b = await insertUser(db);
      const c = await insertUser(db);
      await insertBlock(
        db,
        direction === 'a blocks b'
          ? { blockerId: a.id, blockedId: b.id }
          : { blockerId: b.id, blockedId: a.id },
      );
      const fromA = await taggedPost(office.id, { authorId: a.id });
      const fromB = await taggedPost(office.id, { authorId: b.id });
      const fromC = await taggedPost(office.id, { authorId: c.id });
      const asA = await signedIn(a);
      const asB = await signedIn(b);
      const asC = await signedIn(c);
      expect(await idsOf(office.id, { auth: asA.auth }), direction).toEqual(
        sortedDesc([fromA.id, fromC.id]),
      );
      expect(await idsOf(office.id, { auth: asB.auth }), direction).toEqual(
        sortedDesc([fromB.id, fromC.id]),
      );
      const all = sortedDesc([fromA.id, fromB.id, fromC.id]);
      expect(await idsOf(office.id, { auth: asC.auth }), direction).toEqual(all);
      expect(await idsOf(office.id), direction).toEqual(all);
    }
  });

  it('held, removed, processing and failed posts, posts by suspended authors and posts by accounts under 7 days old never appear', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const shown = await taggedPost(office.id);
    for (const status of ['held', 'removed', 'processing', 'failed'] as const) {
      await taggedPost(office.id, { status });
    }
    const suspended = await insertUser(db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    await taggedPost(office.id, { authorId: suspended.id });
    // CTL-49: a new account's tagged post is absent, for every reader and for its author.
    const newcomer = await insertUser(db, { newAccount: true });
    const fresh = await taggedPost(office.id, { authorId: newcomer.id });
    const { auth } = await signedIn();
    const asNewcomer = await signedIn(newcomer);
    for (const options of [{}, { auth }, { auth: asNewcomer.auth }]) {
      expect(await idsOf(office.id, options)).toEqual([shown.id]);
    }
    // The row exists and is live: only the account's age keeps it off the office.
    const [row] = await db.execute<{ status: string }>(
      sql`select status from posts where id = ${fresh.id}::uuid`,
      'objects',
    );
    expect(row?.status).toBe('live');
  });

  it('the author of a held post does not see it here', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const author = await insertUser(db);
    await taggedPost(office.id, { authorId: author.id, status: 'held' });
    await taggedPost(office.id, { authorId: author.id, status: 'processing' });
    const live = await taggedPost(office.id, { authorId: author.id });
    const { auth } = await signedIn(author);
    const page = await pageOf(office.id, { auth });
    expect(page.items.map((item) => item.id)).toEqual([live.id]);
    expect(page.items[0]?.viewer.isAuthor).toBe(true);
  });

  it('newest first, paged by post id', async () => {
    const office = await cityOffice();
    const ids: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      ids.push((await taggedPost(office.id)).id);
    }
    // A post tagging another office never appears.
    await taggedPost((await cityOffice()).id);
    const first = await pageOf(office.id, { query: { limit: '20' } });
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).not.toBeNull();
    const second = await pageOf(office.id, {
      query: { limit: '20', cursor: first.nextCursor ?? '' },
    });
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(sortedDesc(ids));
  });

  it('pages with cursors', async () => {
    const office = await cityOffice();
    const ids: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      ids.push((await taggedPost(office.id)).id);
    }
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string> = { limit: '5' };
      if (cursor !== null) {
        query['cursor'] = cursor;
      }
      const page: PostViewPage = await pageOf(office.id, { query });
      sizes.push(page.items.length);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(sizes).toEqual([5, 5, 2]);
    expect(seen).toEqual(sortedDesc(ids));
    const first = await pageOf(office.id, { query: { limit: '1' } });
    const decoded: unknown = JSON.parse(
      Buffer.from(first.nextCursor ?? '', 'base64url').toString('utf8'),
    );
    expect(decoded).toEqual({ id: first.items[0]?.id });
    const tampered = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const value of [{ id: 'x' }, { id: 7 }, {}, [first.items[0]?.id]]) {
      await expectEnvelope(
        await list(office.id, { query: { cursor: tampered(value) } }),
        'invalid_cursor',
      );
    }
  });

  it('no query per item', async () => {
    const { auth } = await signedIn();
    const one = await cityOffice();
    const many = await cityOffice();
    await taggedPost(one.id);
    for (let index = 0; index < 20; index += 1) {
      await taggedPost(many.id);
    }
    // The switches are kept for 30 seconds, so their read is in neither count.
    await pageOf(one.id, { auth });
    expect((await pageOf(one.id, { auth })).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.id, { auth })).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('rate-limited', async () => {
    const office = await cityOffice();
    const ip = '203.0.113.51';
    for (let n = 1; n <= LOGGED_OUT_PER_REPLICA; n += 1) {
      const allowed = await list(office.id, { ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await list(office.id, { ip });
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect((await list(office.id, { ip: '203.0.113.52' })).status).toBe(200);
  });
});
