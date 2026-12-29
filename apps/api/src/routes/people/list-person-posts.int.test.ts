import type { PostRow, UserRow } from '@citizenrun/db';
import {
  insertBlock,
  insertPerson,
  insertPost,
  insertPostTag,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, PostViewPageSchema } from '@citizenrun/shared';
import type { ErrorCode, PostViewPage } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-PPL-02: GET /v1/people/:id/posts, the posts that tag a person. Authors are factory users made
// 30 days before the real time, so establishedAuthor (the database's clock) admits them.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_PERSON = '00000000-0000-7000-8000-00000000ffff';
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

/** A post (by a new established author unless given) tagging the person. */
async function taggedPost(
  personId: string,
  overrides: Parameters<typeof insertPost>[1] = {},
): Promise<PostRow> {
  const { db } = testApp.deps;
  const post = await insertPost(db, overrides);
  await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: personId });
  return post;
}

function list(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/posts`, options);
}

async function pageOf(personId: string, options: TestRequestOptions = {}): Promise<PostViewPage> {
  const response = await list(personId, options);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PostViewPageSchema.parse(JSON.parse(text));
}

async function idsOf(personId: string, options: TestRequestOptions = {}): Promise<string[]> {
  return (await pageOf(personId, options)).items.map((item) => item.id);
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

describe('GET /v1/people/:id/posts', () => {
  it('ok', async () => {
    const person = await insertPerson(testApp.deps.db);
    const post = await taggedPost(person.id);
    const { auth } = await signedIn();
    const page = await pageOf(person.id, { auth });
    expect(page.items.map((item) => item.id)).toEqual([post.id]);
    expect(page.items[0]?.tags.map((tag) => tag.id)).toEqual([person.id]);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const person = await insertPerson(testApp.deps.db);
    // The path takes an id; a slug is not one.
    const text = await expectEnvelope(await list(person.slug), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
    for (const query of [{ limit: '0' }, { limit: '51' }, { kind: 'liked' }, { cursor: '' }]) {
      await expectEnvelope(await list(person.id, { query }), 'invalid_request');
    }
    await expectEnvelope(await list(person.id, { query: { cursor: 'x' } }), 'invalid_cursor');
  });

  it('envelope on every error', async () => {
    const person = await insertPerson(testApp.deps.db);
    await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await list(person.id, { query: { cursor: 'x' } }), 'invalid_cursor');
    await expectEnvelope(await list(UNKNOWN_PERSON), 'not_found');
    await expectEnvelope(await list(person.id, { client: null }), 'client_header_required');
  });

  it('logged out 200', async () => {
    const person = await insertPerson(testApp.deps.db);
    const post = await taggedPost(person.id);
    const response = await list(person.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    const page = PostViewPageSchema.parse(await response.json());
    expect(page.items.map((item) => item.id)).toEqual([post.id]);
    expect(page.items[0]?.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
  });

  it("a blocked pair sees nothing of each other's posts here", async () => {
    const { db } = testApp.deps;
    for (const direction of ['a blocks b', 'b blocks a'] as const) {
      const person = await insertPerson(db);
      const a = await insertUser(db);
      const b = await insertUser(db);
      const c = await insertUser(db);
      await insertBlock(
        db,
        direction === 'a blocks b'
          ? { blockerId: a.id, blockedId: b.id }
          : { blockerId: b.id, blockedId: a.id },
      );
      const fromA = await taggedPost(person.id, { authorId: a.id });
      const fromB = await taggedPost(person.id, { authorId: b.id });
      const fromC = await taggedPost(person.id, { authorId: c.id });
      const all = sortedDesc([fromA.id, fromB.id, fromC.id]);
      for (const kind of ['all', 'tagged']) {
        const query = { kind };
        expect(await idsOf(person.id, { auth: (await signedIn(a)).auth, query })).toEqual(
          sortedDesc([fromA.id, fromC.id]),
        );
        expect(await idsOf(person.id, { auth: (await signedIn(b)).auth, query })).toEqual(
          sortedDesc([fromB.id, fromC.id]),
        );
        expect(await idsOf(person.id, { auth: (await signedIn(c)).auth, query })).toEqual(all);
        expect(await idsOf(person.id, { query })).toEqual(all);
      }
    }
  });

  it('a post from an account under 7 days old tagging the person is absent', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const shown = await taggedPost(person.id);
    const newcomer = await insertUser(db, { newAccount: true });
    await taggedPost(person.id, { authorId: newcomer.id });
    await taggedPost(person.id, { status: 'held' });
    const asNewcomer = await signedIn(newcomer);
    expect(await idsOf(person.id)).toEqual([shown.id]);
    expect(await idsOf(person.id, { auth: asNewcomer.auth })).toEqual([shown.id]);
  });

  it('for an unclaimed person own is empty and all equals tagged', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push((await taggedPost(person.id)).id);
    }
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      expect(await pageOf(person.id, { ...options, query: { kind: 'own' } })).toEqual({
        items: [],
        nextCursor: null,
      });
      const all = await idsOf(person.id, { ...options, query: { kind: 'all' } });
      expect(all).toEqual(sortedDesc(ids));
      expect(await idsOf(person.id, options)).toEqual(all);
      expect(await idsOf(person.id, { ...options, query: { kind: 'tagged' } })).toEqual(all);
    }
    // `own` still resolves the person first.
    await expectEnvelope(await list(UNKNOWN_PERSON, { query: { kind: 'own' } }), 'not_found');
  });

  it("a merged person's id lists the survivor's tagged posts", async () => {
    const { db } = testApp.deps;
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    const post = await taggedPost(survivor.id);
    expect(await idsOf(merged.id)).toEqual([post.id]);
    expect(await idsOf(survivor.id)).toEqual([post.id]);
  });

  it('an unknown person is 404', async () => {
    const { db } = testApp.deps;
    const { auth } = await signedIn();
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    await taggedPost(rosterOnly.id);
    for (const id of [UNKNOWN_PERSON, rosterOnly.id]) {
      await expectEnvelope(await list(id), 'not_found');
      await expectEnvelope(await list(id, { auth }), 'not_found');
    }
  });

  it('hides what the viewer may not see', async () => {
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const unknown = await expectEnvelope(await list(UNKNOWN_PERSON), 'not_found');
    const hidden = await expectEnvelope(await list(rosterOnly.id), 'not_found');
    expect(unknown).toBe(hidden);
  });

  it('pages with cursors', async () => {
    const person = await insertPerson(testApp.deps.db);
    const ids: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      ids.push((await taggedPost(person.id)).id);
    }
    const first = await pageOf(person.id, { query: { limit: '20' } });
    expect(first.items).toHaveLength(20);
    const second = await pageOf(person.id, {
      query: { limit: '20', cursor: first.nextCursor ?? '' },
    });
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(sortedDesc(ids));
    const tampered = Buffer.from(JSON.stringify({ id: 'x' })).toString('base64url');
    await expectEnvelope(await list(person.id, { query: { cursor: tampered } }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const { db } = testApp.deps;
    const { auth } = await signedIn();
    const one = await insertPerson(db);
    const many = await insertPerson(db);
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
    const person = await insertPerson(testApp.deps.db);
    const ip = '203.0.113.61';
    for (let n = 1; n <= LOGGED_OUT_PER_REPLICA; n += 1) {
      const allowed = await list(person.id, { ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await list(person.id, { ip });
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await list(person.id, { ip: '203.0.113.62' })).status).toBe(200);
  });
});

describe("GET /v1/people/:id/posts, a claimed person's own posts", () => {
  /** A person claimed by a new user (an established account unless told otherwise). */
  async function claimedPerson(ownerOverrides: Parameters<typeof insertUser>[1] = {}) {
    const { db } = testApp.deps;
    const owner = await insertUser(db, ownerOverrides);
    const person = await insertPerson(db, { claimedBy: owner.id });
    return { owner, person };
  }

  it("own lists the claimed owner's posts newest first", async () => {
    const { db } = testApp.deps;
    const { owner, person } = await claimedPerson();
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push((await insertPost(db, { authorId: owner.id })).id);
    }
    // Someone else's post and the owner's held post are not listed.
    await insertPost(db);
    await insertPost(db, { authorId: owner.id, status: 'held' });
    const tagged = await taggedPost(person.id);
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      expect(await idsOf(person.id, { ...options, query: { kind: 'own' } })).toEqual(
        sortedDesc(ids),
      );
      expect(await idsOf(person.id, { ...options, query: { kind: 'tagged' } })).toEqual([
        tagged.id,
      ]);
      expect(await idsOf(person.id, { ...options, query: { kind: 'all' } })).toEqual(
        sortedDesc([...ids, tagged.id]),
      );
    }
  });

  it('own is empty for an unclaimed person', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    await taggedPost(person.id);
    expect(await pageOf(person.id, { query: { kind: 'own' } })).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('all has no duplicate when the owner tags their own profile', async () => {
    const { db } = testApp.deps;
    const { owner, person } = await claimedPerson();
    const selfTagged = await taggedPost(person.id, { authorId: owner.id });
    const plain = await insertPost(db, { authorId: owner.id });
    const other = await taggedPost(person.id);
    const all = await idsOf(person.id, { query: { kind: 'all' } });
    expect(all).toEqual(sortedDesc([selfTagged.id, plain.id, other.id]));
    expect(new Set(all).size).toBe(all.length);
  });

  it("a blocked pair sees none of the owner's posts", async () => {
    const { db } = testApp.deps;
    const { owner, person } = await claimedPerson();
    const own = await insertPost(db, { authorId: owner.id });
    const blocked = await insertUser(db);
    const blocker = await insertUser(db);
    await insertBlock(db, { blockerId: owner.id, blockedId: blocked.id });
    await insertBlock(db, { blockerId: blocker.id, blockedId: owner.id });
    for (const viewer of [blocked, blocker]) {
      const { auth } = await signedIn(viewer);
      for (const kind of ['own', 'all']) {
        expect(await idsOf(person.id, { auth, query: { kind } })).toEqual([]);
      }
    }
    expect(await idsOf(person.id, { query: { kind: 'own' } })).toEqual([own.id]);
    // A suspended owner's posts are hidden from everyone.
    const { owner: suspended, person: held } = await claimedPerson({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await insertPost(db, { authorId: suspended.id });
    expect(await idsOf(held.id, { query: { kind: 'own' } })).toEqual([]);
  });

  it('an own post by an owner under 7 days old is listed', async () => {
    const { db } = testApp.deps;
    const { owner, person } = await claimedPerson({ newAccount: true });
    const own = await insertPost(db, { authorId: owner.id });
    // The same post tagging the person is not in the tagged list (establishedAuthor).
    await insertPostTag(db, { postId: own.id, targetType: 'person', targetId: person.id });
    expect(await idsOf(person.id, { query: { kind: 'own' } })).toEqual([own.id]);
    expect(await idsOf(person.id, { query: { kind: 'tagged' } })).toEqual([]);
    expect(await idsOf(person.id, { query: { kind: 'all' } })).toEqual([own.id]);
  });

  it('pages with cursors', async () => {
    const { db } = testApp.deps;
    const { owner, person } = await claimedPerson();
    const ids: string[] = [];
    for (let index = 0; index < 30; index += 1) {
      // Every third post tags the person too; the rest are own posts or tagged by others.
      if (index % 3 === 0) {
        ids.push((await taggedPost(person.id, { authorId: owner.id })).id);
      } else if (index % 3 === 1) {
        ids.push((await insertPost(db, { authorId: owner.id })).id);
      } else {
        ids.push((await taggedPost(person.id)).id);
      }
    }
    for (const [kind, expected] of [
      ['all', sortedDesc(ids)],
      ['own', sortedDesc(ids.filter((_, index) => index % 3 !== 2))],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: Record<string, string> = { kind, limit: '12' };
        if (cursor !== null) {
          query['cursor'] = cursor;
        }
        const page = await pageOf(person.id, { query });
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null && pages < 10);
      expect(seen, kind).toEqual(expected);
    }
    const tampered = Buffer.from(JSON.stringify({ id: 'x' })).toString('base64url');
    await expectEnvelope(
      await list(person.id, { query: { kind: 'own', cursor: tampered } }),
      'invalid_cursor',
    );
  });
});
