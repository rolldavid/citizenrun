import { follows, offices, postTags, posts as postsTable, users } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertConversation,
  insertFollow,
  insertMessage,
  insertPost,
  insertPostTag,
  insertRepost,
  insertSuggestion,
  insertUpload,
  insertUser,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  FEED_CONSTANTS,
  FeedPageSchema,
  OfficeDetailSchema,
  SUGGESTIONS_ITEM_KEY,
  parseFeedCursor,
} from '@citizenrun/shared';
import type { FeedPage } from '@citizenrun/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { blockBetween, buildBlockWorld, unblockBetween } from '../../testing/block-world.ts';
import type { BlockWorld, WorldUser } from '../../testing/block-world.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// TEST-social-block-pairs (TEST-block-visibility): for a blocked pair, in both
// directions, neither signed-in side sees the other in any list or read (rule 1); a third user, and
// a logged-out reader of a public read, see both (rule 2); after the unblock both see each other
// again (rule 3). Every case builds its own world (D-236).

const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const MISSING_HANDLE = 'test_bw_nobody';
const DIRECTIONS = ['A blocks B', 'B blocks A'] as const;
type Direction = (typeof DIRECTIONS)[number];
type Side = 'a' | 'b';

let testApp: TestApp;

beforeAll(async () => {
  // GET /v1/feed may write feed_features, which has no default partition; the template's are from
  // the day it was built.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
});

type Blocked = { w: BlockWorld; blocker: WorldUser; blocked: WorldUser };

/** A fresh world with the block of `direction` made through the API. */
async function blockedWorld(direction: Direction): Promise<Blocked> {
  const w = await buildBlockWorld(testApp, testApp.deps.db, { now: testApp.deps.clock.now() });
  const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
  await blockBetween(testApp, blocker, blocked);
  return { w, blocker, blocked };
}

function other(side: Side): Side {
  return side === 'a' ? 'b' : 'a';
}

/** The texts that name one side or its content: its id, handle, post and comments. */
function marksOf(w: BlockWorld, side: Side): string[] {
  return side === 'a'
    ? [w.a.id, w.a.handle, w.posts.a, w.comments.aOnC]
    : [w.b.id, w.b.handle, w.posts.b, w.comments.bOnC, w.comments.bReplyToA];
}

async function get(
  path: string,
  auth: TestAuth | null,
  query: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const response = await testApp.request.get(path, { auth, query });
  return { status: response.status, body: await response.text() };
}

/** 404 with exactly the body a missing resource of the same route gets. */
async function expectMissing(
  seen: { status: number; body: string },
  missingPath: string,
  auth: TestAuth | null,
  label: string,
): Promise<void> {
  const missing = await get(missingPath, auth);
  expect(missing.status, label).toBe(404);
  expect(seen.status, label).toBe(404);
  expect(JSON.parse(seen.body), label).toEqual(JSON.parse(missing.body));
}

function expectNone(body: string, marks: readonly string[], label: string): void {
  for (const mark of marks) {
    expect(body, `${label}: ${mark}`).not.toContain(mark);
  }
}

function expectAll(body: string, marks: readonly string[], label: string): void {
  for (const mark of marks) {
    expect(body, `${label}: ${mark}`).toContain(mark);
  }
}

/**
 * A route that reads one side's content: hidden from the other side of the pair (404 like a
 * missing resource when `single`, else a 200 without it), shown to C and, when public, to a
 * logged-out reader, and shown again to both after the unblock.
 */
type SideRead = {
  read(
    w: BlockWorld,
    about: Side,
    auth: TestAuth | null,
  ): Promise<{ status: number; body: string }>;
  /** The texts a reader who sees `about` finds in the answer. */
  shown(w: BlockWorld, about: Side): string[];
  /** The path of a missing resource of the same route, for a single read. */
  missing?: string;
  publicRead: boolean;
};

async function runSideRead(direction: Direction, route: SideRead): Promise<void> {
  const { w, blocker, blocked } = await blockedWorld(direction);
  const sides: Array<[Side, Side]> = [
    ['a', 'b'],
    ['b', 'a'],
  ];
  // Rule 1: each side sees nothing of the other.
  for (const [viewer, about] of sides) {
    const label = `${direction}: ${viewer.toUpperCase()} reads ${about.toUpperCase()}`;
    const seen = await route.read(w, about, w[viewer].auth);
    if (route.missing === undefined) {
      expect(seen.status, label).toBe(200);
      expectNone(seen.body, marksOf(w, about), label);
    } else {
      await expectMissing(seen, route.missing, w[viewer].auth, label);
    }
  }
  // Rule 2: C sees both; a logged-out reader of a public read sees both.
  for (const about of ['a', 'b'] as const) {
    const byC = await route.read(w, about, w.c.auth);
    expect(byC.status, `${direction}: C reads ${about}`).toBe(200);
    expectAll(byC.body, route.shown(w, about), `${direction}: C reads ${about}`);
    const loggedOut = await route.read(w, about, null);
    if (route.publicRead) {
      expect(loggedOut.status, `${direction}: logged out reads ${about}`).toBe(200);
      expectAll(loggedOut.body, route.shown(w, about), `${direction}: logged out reads ${about}`);
    } else {
      expect(loggedOut.status).toBe(401);
    }
  }
  // Rule 3: after the unblock both see each other again.
  await unblockBetween(testApp, blocker, blocked);
  for (const [viewer, about] of sides) {
    const label = `${direction} lifted: ${viewer.toUpperCase()} reads ${about.toUpperCase()}`;
    const seen = await route.read(w, about, w[viewer].auth);
    expect(seen.status, label).toBe(200);
    expectAll(seen.body, route.shown(w, about), label);
  }
}

/** A list both sides appear in: neither sees the other there, C (and logged out) see both. */
type SharedList = {
  read(w: BlockWorld, auth: TestAuth | null): Promise<{ status: number; body: string }>;
  shown(w: BlockWorld, side: Side): string[];
  publicRead: boolean;
};

async function runSharedList(direction: Direction, route: SharedList): Promise<void> {
  const { w, blocker, blocked } = await blockedWorld(direction);
  for (const viewer of ['a', 'b'] as const) {
    const label = `${direction}: ${viewer.toUpperCase()}'s list`;
    const seen = await route.read(w, w[viewer].auth);
    expect(seen.status, label).toBe(200);
    expectNone(seen.body, marksOf(w, other(viewer)), label);
  }
  const byC = await route.read(w, w.c.auth);
  expect(byC.status).toBe(200);
  expectAll(byC.body, [...route.shown(w, 'a'), ...route.shown(w, 'b')], `${direction}: C's list`);
  const loggedOut = await route.read(w, null);
  if (route.publicRead) {
    expect(loggedOut.status).toBe(200);
    expectAll(
      loggedOut.body,
      [...route.shown(w, 'a'), ...route.shown(w, 'b')],
      `${direction}: logged-out list`,
    );
  } else {
    expect(loggedOut.status).toBe(401);
  }
  await unblockBetween(testApp, blocker, blocked);
  for (const viewer of ['a', 'b'] as const) {
    const label = `${direction} lifted: ${viewer.toUpperCase()}'s list`;
    const seen = await route.read(w, w[viewer].auth);
    expect(seen.status, label).toBe(200);
    expectAll(seen.body, route.shown(w, other(viewer)), label);
  }
}

describe('getUser hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSideRead(direction, {
        read: (w, about, auth) => get(`/v1/users/${w[about].handle}`, auth),
        shown: (w, about) => [w[about].id],
        missing: `/v1/users/${MISSING_HANDLE}`,
        publicRead: true,
      });
    });
  }
});

describe('listUserPosts hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSideRead(direction, {
        read: (w, about, auth) => get(`/v1/users/${w[about].handle}/posts`, auth),
        shown: (w, about) => [w.posts[about]],
        missing: `/v1/users/${MISSING_HANDLE}/posts`,
        publicRead: true,
      });
    });
  }
});

/** The cases of one follow list: the other's list, and C's list holding both. */
function followListCases(list: 'followers' | 'following'): void {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      // The other's own list is 404 like a missing user's.
      await runSideRead(direction, {
        read: (w, about, auth) => get(`/v1/users/${w[about].handle}/${list}`, auth),
        shown: (w) => [w.c.id],
        missing: `/v1/users/${MISSING_HANDLE}/${list}`,
        publicRead: false,
      });
    });
    it(`${direction}, in C's list`, async () => {
      // C's list holds both; neither of the pair finds the other in it.
      await runSharedList(direction, {
        read: (w, auth) => get(`/v1/users/${w.c.handle}/${list}`, auth),
        shown: (w, side) => [w[side].id],
        publicRead: false,
      });
    });
  }
}

describe('listUserFollowers hides each from the other', () => {
  followListCases('followers');
});

describe('listUserFollowing hides each from the other', () => {
  followListCases('following');
});

describe('listMyBlocks never lists who blocked the viewer', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, blocker, blocked } = await blockedWorld(direction);
      const mine = async (user: WorldUser) => get('/v1/me/blocks', user.auth);
      const byBlocker = await mine(blocker);
      expect(byBlocker.status).toBe(200);
      expect(byBlocker.body).toContain(blocked.id);
      const byBlocked = await mine(blocked);
      expect(byBlocked.status).toBe(200);
      expectNone(byBlocked.body, [blocker.id, blocker.handle], `${direction}: the blocked's list`);
      const byC = await mine(w.c);
      expectNone(byC.body, [w.a.id, w.b.id], `${direction}: C's list`);
      expect((await get('/v1/me/blocks', null)).status).toBe(401);
      await unblockBetween(testApp, blocker, blocked);
      expectNone((await mine(blocker)).body, [blocked.id], `${direction} lifted`);
    });
  }
});

describe('getPost hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSideRead(direction, {
        read: (w, about, auth) => get(`/v1/posts/${w.posts[about]}`, auth),
        shown: (w, about) => [w.posts[about], w[about].id],
        missing: `/v1/posts/${UNKNOWN_ID}`,
        publicRead: true,
      });
    });
  }
});

describe('listComments hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      // C's post holds A's and B's comments and B's reply to A.
      await runSharedList(direction, {
        read: (w, auth) => get(`/v1/posts/${w.posts.c}/comments`, auth),
        shown: (w, side) => (side === 'a' ? [w.comments.aOnC] : [w.comments.bOnC]),
        publicRead: true,
      });
    });
    it(`${direction}, on the other's post`, async () => {
      await runSideRead(direction, {
        read: (w, about, auth) => get(`/v1/posts/${w.posts[about]}/comments`, auth),
        shown: () => [],
        missing: `/v1/posts/${UNKNOWN_ID}/comments`,
        publicRead: true,
      });
    });
  }
});

describe('listReplies hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, blocker, blocked } = await blockedWorld(direction);
      const path = `/v1/comments/${w.comments.aOnC}/replies`;
      // A reads the replies to its own comment: B's reply is not there.
      const byA = await get(path, w.a.auth);
      expect(byA.status).toBe(200);
      expectNone(byA.body, marksOf(w, 'b'), `${direction}: A`);
      // B cannot reach A's comment at all.
      await expectMissing(
        await get(path, w.b.auth),
        `/v1/comments/${UNKNOWN_ID}/replies`,
        w.b.auth,
        `${direction}: B`,
      );
      for (const auth of [w.c.auth, null]) {
        const seen = await get(path, auth);
        expect(seen.status).toBe(200);
        expect(seen.body).toContain(w.comments.bReplyToA);
      }
      await unblockBetween(testApp, blocker, blocked);
      for (const viewer of [w.a, w.b]) {
        const seen = await get(path, viewer.auth);
        expect(seen.status).toBe(200);
        expect(seen.body).toContain(w.comments.bReplyToA);
      }
    });
  }
});

describe('listOfficePosts hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSharedList(direction, {
        read: (w, auth) => get(`/v1/offices/${w.officeId}/posts`, auth),
        shown: (w, side) => [w.posts[side]],
        publicRead: true,
      });
    });
  }
});

describe('listPersonPosts hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSharedList(direction, {
        read: (w, auth) => get(`/v1/people/${w.personId}/posts`, auth),
        shown: (w, side) => [w.posts[side]],
        publicRead: true,
      });
    });
  }
});

describe('office declarations hide each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSharedList(direction, {
        read: (w, auth) => get(`/v1/offices/${w.officeId}/declarations`, auth),
        shown: (w, side) => [w[side].id],
        publicRead: true,
      });
    });
  }
});

describe('office page declared runners hide each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, blocker, blocked } = await blockedWorld(direction);
      const runners = async (auth: TestAuth | null) => {
        const seen = await get(`/v1/offices/${w.officeId}`, auth);
        expect(seen.status).toBe(200);
        const detail = OfficeDetailSchema.parse(JSON.parse(seen.body));
        return {
          users: detail.declaredRunners.map((runner) => runner.user.id).sort(),
          count: detail.declaredRunnersCount,
        };
      };
      const both = [w.a.id, w.b.id].sort();
      expect(await runners(w.a.auth), `${direction}: A`).toEqual({ users: [w.a.id], count: 1 });
      expect(await runners(w.b.auth), `${direction}: B`).toEqual({ users: [w.b.id], count: 1 });
      expect(await runners(w.c.auth), `${direction}: C`).toEqual({ users: both, count: 2 });
      expect(await runners(null), `${direction}: logged out`).toEqual({ users: both, count: 2 });
      await unblockBetween(testApp, blocker, blocked);
      expect(await runners(w.a.auth)).toEqual({ users: both, count: 2 });
      expect(await runners(w.b.auth)).toEqual({ users: both, count: 2 });
    });
  }
});

describe('explore posts hide each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSharedList(direction, {
        read: (w, auth) => get('/v1/explore', auth, { limit: '48' }),
        shown: (w, side) => [w.posts[side]],
        publicRead: false,
      });
    });
  }
});

describe('user search hides each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      await runSharedList(direction, {
        read: (w, auth) => get('/v1/search', auth, { q: 'test_bw', type: 'user' }),
        shown: (w, side) => [w[side].id],
        publicRead: false,
      });
    });
  }
});

describe('notifications hide each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      // A holds B's like, B holds A's like, and C holds both of theirs.
      await runSharedList(direction, {
        read: (w, auth) => get('/v1/notifications', auth),
        shown: (w, side) => [w[side].id],
        publicRead: false,
      });
    });
  }
});

describe('tagging is refused between the pair', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, blocker, blocked } = await blockedWorld(direction);
      const tag = async (author: WorldUser, target: WorldUser): Promise<TestResponse> => {
        const upload = await insertUpload(testApp.deps.db, { userId: author.id, purpose: 'post' });
        return testApp.request.post('/v1/posts', {
          auth: author.auth,
          body: {
            id: idAt(testApp.deps.clock.now()),
            caption: 'Fixture tagging post.',
            media: [{ uploadKey: upload.key }],
            tags: [{ targetType: 'user', targetId: target.id }],
          },
        });
      };
      for (const [author, target] of [
        [w.a, w.b],
        [w.b, w.a],
      ] as const) {
        const refused = await tag(author, target);
        expect(refused.status, direction).toBe(ERROR_CODES.tag_not_allowed.status);
        expect((await refused.json<{ error: { code: string } }>()).error.code).toBe(
          'tag_not_allowed',
        );
      }
      expect((await tag(w.c, w.a)).status).toBe(201);
      expect((await tag(w.c, w.b)).status).toBe(201);
      await unblockBetween(testApp, blocker, blocked);
      expect((await tag(w.a, w.b)).status).toBe(201);
      expect((await tag(w.b, w.a)).status).toBe(201);
    });
  }
});

describe('blocking deletes follows and mutual tags', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const w = await buildBlockWorld(testApp, testApp.deps.db, {
        now: testApp.deps.clock.now(),
      });
      const { db } = testApp.deps;
      // Each of the pair tags the other, and A also tags C.
      await insertPostTag(db, { postId: w.posts.a, targetType: 'user', targetId: w.b.id });
      await insertPostTag(db, { postId: w.posts.b, targetType: 'user', targetId: w.a.id });
      await insertPostTag(db, { postId: w.posts.a, targetType: 'user', targetId: w.c.id });
      const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
      await blockBetween(testApp, blocker, blocked);
      const userFollows = await db
        .select({ follower: follows.followerId, target: follows.targetId })
        .from(follows)
        .where(
          and(
            eq(follows.targetType, 'user'),
            inArray(follows.followerId, [w.a.id, w.b.id, w.c.id]),
          ),
        );
      const pairs = userFollows.map((row) => `${row.follower}:${row.target}`).sort();
      expect(pairs).toEqual(
        [
          `${w.a.id}:${w.c.id}`,
          `${w.b.id}:${w.c.id}`,
          `${w.c.id}:${w.a.id}`,
          `${w.c.id}:${w.b.id}`,
        ].sort(),
      );
      const userTags = await db
        .select({ post: postTags.postId, target: postTags.targetId })
        .from(postTags)
        .where(
          and(
            eq(postTags.targetType, 'user'),
            or(eq(postTags.postId, w.posts.a), eq(postTags.postId, w.posts.b)),
          ),
        );
      expect(userTags).toEqual([{ post: w.posts.a, target: w.c.id }]);
      // The unblock restores neither.
      await unblockBetween(testApp, blocker, blocked);
      const after = await db
        .select({ follower: follows.followerId })
        .from(follows)
        .where(
          or(
            and(eq(follows.followerId, w.a.id), eq(follows.targetId, w.b.id)),
            and(eq(follows.followerId, w.b.id), eq(follows.targetId, w.a.id)),
          ),
        );
      expect(after).toEqual([]);
      expect(
        await db
          .select({ post: postTags.postId })
          .from(postTags)
          .where(and(eq(postTags.targetType, 'user'), eq(postTags.targetId, blocked.id))),
      ).toEqual([]);
    });
  }
});

describe('a suspended or deleting author is hidden from everyone', () => {
  for (const status of ['suspended', 'deleting'] as const) {
    it(status, async () => {
      const { db } = testApp.deps;
      const w = await buildBlockWorld(testApp, db, { now: testApp.deps.clock.now() });
      await db
        .update(users)
        .set(
          status === 'suspended'
            ? { status, suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' }
            : { status },
        )
        .where(eq(users.id, w.a.id));
      for (const [who, auth] of [
        ['B', w.b.auth],
        ['C', w.c.auth],
        ['logged out', null],
      ] as const) {
        const label = `${status}: ${who}`;
        await expectMissing(
          await get(`/v1/users/${w.a.handle}`, auth),
          `/v1/users/${MISSING_HANDLE}`,
          auth,
          label,
        );
        await expectMissing(
          await get(`/v1/posts/${w.posts.a}`, auth),
          `/v1/posts/${UNKNOWN_ID}`,
          auth,
          label,
        );
        for (const path of [
          `/v1/offices/${w.officeId}/posts`,
          `/v1/people/${w.personId}/posts`,
          `/v1/posts/${w.posts.c}/comments`,
          `/v1/offices/${w.officeId}/declarations`,
        ]) {
          const seen = await get(path, auth);
          expect(seen.status, `${label} ${path}`).toBe(200);
          expectNone(seen.body, marksOf(w, 'a'), `${label} ${path}`);
        }
      }
      for (const viewer of [w.b, w.c]) {
        for (const path of [
          `/v1/users/${w.c.handle}/followers`,
          '/v1/explore',
          '/v1/notifications',
        ]) {
          const seen = await get(path, viewer.auth, path === '/v1/explore' ? { limit: '48' } : {});
          expect(seen.status, `${status}: ${path}`).toBe(200);
          expectNone(seen.body, marksOf(w, 'a'), `${status}: ${path}`);
        }
        const found = await get('/v1/search', viewer.auth, { q: 'test_bw', type: 'user' });
        expectNone(found.body, [w.a.id], `${status}: search`);
      }
      // The rows are kept; only their visibility changed.
      expect(
        await db.select({ id: postsTable.id }).from(postsTable).where(eq(postsTable.id, w.posts.a)),
      ).toHaveLength(1);
    });
  }
});

// The feed. A and B live in the world office's district and pick an issue the office
// has, so each finds the other's post through the issue source once no block stands between them;
// C reposts B's post, and each of the pair has a suggestion naming the other and one naming D.

const FEED_PAGE = '30';
const FEED_FILLER_POSTS = 20;
const NEXT_BUILD_MS = 2 * FEED_CONSTANTS.snapshotMinIntervalSeconds * 1000;

type FeedWorld = { w: BlockWorld; reposted: string; outsider: string };

async function feedWorld(): Promise<FeedWorld> {
  const { db } = testApp.deps;
  const w = await buildBlockWorld(testApp, db, { now: testApp.deps.clock.now() });
  const [office] = await db
    .select({ districtId: offices.districtId })
    .from(offices)
    .where(eq(offices.id, w.officeId));
  const [issue] = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit 1`,
    'objects',
  );
  if (office === undefined || issue === undefined) {
    throw new Error('The feed world has no office district or issue.');
  }
  await setOfficeIssues(db, w.officeId, [{ issueId: issue.id, relevance: 3 }]);
  for (const side of [w.a, w.b]) {
    await setUserDistricts(db, side.id, [office.districtId]);
    await setUserIssues(db, side.id, [{ issueId: issue.id }]);
  }
  const repost = await insertRepost(db, {
    original: w.posts.b,
    authorId: w.c.id,
    createdAt: new Date(testApp.deps.clock.now().getTime() - 30 * 60_000),
  });
  // Enough posts from an author both follow that the suggested-follows module has its place.
  const author = await insertUser(db, { handle: 'test_bw_e' });
  for (const side of [w.a, w.b]) {
    await insertFollow(db, { followerId: side.id, targetType: 'user', targetId: author.id });
  }
  for (let i = 0; i < FEED_FILLER_POSTS; i += 1) {
    await insertPost(db, {
      authorId: author.id,
      createdAt: new Date(testApp.deps.clock.now().getTime() - (90 + i) * 60_000),
    });
  }
  const outsider = await insertUser(db, { handle: 'test_bw_d' });
  await insertSuggestion(db, { userId: w.a.id, targetType: 'user', targetId: w.b.id, score: 2 });
  await insertSuggestion(db, { userId: w.b.id, targetType: 'user', targetId: w.a.id, score: 2 });
  for (const side of [w.a, w.b]) {
    await insertSuggestion(db, { userId: side.id, targetType: 'user', targetId: outsider.id });
  }
  return { w, reposted: repost.id, outsider: outsider.id };
}

/** Every page of the viewer's current snapshot (one more read without a cursor, or a refresh). */
async function wholeFeed(
  viewer: WorldUser,
  query: Record<string, string> = {},
): Promise<{ pages: FeedPage[]; body: string }> {
  const pages: FeedPage[] = [];
  let response = await get('/v1/feed', viewer.auth, { limit: FEED_PAGE, ...query });
  for (;;) {
    expect(response.status, response.body).toBe(200);
    const current = FeedPageSchema.parse(JSON.parse(response.body));
    pages.push(current);
    const [row] = await testApp.deps.db.execute<{ n: number }>(
      sql`select jsonb_array_length(items)::int as n from feed_snapshots
          where id = ${current.snapshotId}::uuid`,
      'objects',
    );
    const cursor = current.nextCursor;
    if (cursor === null || parseFeedCursor(cursor).o >= (row?.n ?? 0)) {
      break;
    }
    response = await get('/v1/feed', viewer.auth, { limit: FEED_PAGE, cursor });
  }
  return { pages, body: pages.map((p) => JSON.stringify(p)).join('\n') };
}

function suggestedIds(pages: readonly FeedPage[]): string[] | null {
  for (const p of pages) {
    for (const item of p.items) {
      if (item.key === SUGGESTIONS_ITEM_KEY && item.type === 'suggested_follows') {
        return item.suggestions.map((suggestion) => {
          switch (suggestion.targetType) {
            case 'user':
              return suggestion.user.id;
            case 'person':
              return suggestion.person.id;
            case 'office':
              return suggestion.office.id;
          }
        });
      }
    }
  }
  return null;
}

describe('feed: a blocked pair sees nothing of each other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, outsider } = await feedWorld();
      const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
      await blockBetween(testApp, blocker, blocked);
      for (const viewer of ['a', 'b'] as const) {
        const label = `${direction}: ${viewer.toUpperCase()}'s feed`;
        const { pages, body } = await wholeFeed(w[viewer]);
        expectNone(body, marksOf(w, other(viewer)), label);
        // The suggestion naming the other is left out; the module stays for D.
        expect(suggestedIds(pages), label).toEqual([outsider]);
      }
      // C sees both, the original of its own repost included.
      const byC = await wholeFeed(w.c);
      expectAll(byC.body, [w.posts.a, w.posts.b], `${direction}: C's feed`);
    });
  }
});

describe('feed: a snapshot built before the block drops on read', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w } = await feedWorld();
      const before = await wholeFeed(w.a);
      expectAll(before.body, [w.posts.b], `${direction}: before the block`);
      const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
      await blockBetween(testApp, blocker, blocked);
      const after = await wholeFeed(w.a);
      // The same snapshot, still holding the key, is read without it.
      expect(after.pages[0]?.snapshotId).toBe(before.pages[0]?.snapshotId);
      const [stored] = await testApp.deps.db.execute<{ items: string }>(
        sql`select items::text as items from feed_snapshots
            where id = ${before.pages[0]?.snapshotId ?? ''}::uuid`,
        'objects',
      );
      expect(stored?.items).toContain(w.posts.b);
      expectNone(after.body, marksOf(w, 'b'), `${direction}: after the block`);
    });
  }
});

describe('feed: after unblocking both see each other again', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w } = await feedWorld();
      const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
      await blockBetween(testApp, blocker, blocked);
      for (const viewer of ['a', 'b'] as const) {
        expectNone((await wholeFeed(w[viewer])).body, [w.posts[other(viewer)]], direction);
      }
      await unblockBetween(testApp, blocker, blocked);
      testApp.deps.clock.advance(NEXT_BUILD_MS);
      for (const viewer of ['a', 'b'] as const) {
        const label = `${direction} lifted: ${viewer.toUpperCase()}'s feed`;
        const { body } = await wholeFeed(w[viewer], { refresh: '1' });
        expectAll(body, [w.posts[other(viewer)]], label);
      }
    });
  }
});

// The suggestions of the desktop right column (E-FEED-04): A and B each have a
// suggestion naming the other, and C has one naming each. The block-world follows of these targets
// are lifted, so only the block stands between a suggestion and its reader.

async function suggestionWorld(): Promise<BlockWorld> {
  const { db } = testApp.deps;
  const w = await buildBlockWorld(testApp, db, { now: testApp.deps.clock.now() });
  const pair = [w.a.id, w.b.id];
  await db
    .delete(follows)
    .where(
      and(
        inArray(follows.followerId, [w.a.id, w.b.id, w.c.id]),
        eq(follows.targetType, 'user'),
        inArray(follows.targetId, pair),
      ),
    );
  await insertSuggestion(db, { userId: w.a.id, targetType: 'user', targetId: w.b.id, score: 2 });
  await insertSuggestion(db, { userId: w.b.id, targetType: 'user', targetId: w.a.id, score: 2 });
  for (const target of pair) {
    await insertSuggestion(db, { userId: w.c.id, targetType: 'user', targetId: target });
  }
  return w;
}

/** What `viewer` is suggested: the full list and the right column's three. */
async function suggestedTo(viewer: WorldUser): Promise<{ all: string; column: string }> {
  const all = await get('/v1/suggestions', viewer.auth, { limit: '30' });
  const column = await get('/v1/suggestions', viewer.auth, { limit: '3' });
  expect(all.status, all.body).toBe(200);
  expect(column.status, column.body).toBe(200);
  return { all: all.body, column: column.body };
}

describe('suggestions: a blocked pair sees nothing', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const w = await suggestionWorld();
      const [blocker, blocked] = direction === 'A blocks B' ? [w.a, w.b] : [w.b, w.a];
      await blockBetween(testApp, blocker, blocked);
      for (const viewer of ['a', 'b'] as const) {
        const label = `${direction}: ${viewer.toUpperCase()}'s suggestions`;
        const { all, column } = await suggestedTo(w[viewer]);
        const marks = [w[other(viewer)].id, w[other(viewer)].handle];
        expectNone(all, marks, label);
        expectNone(column, marks, `${label}, right column`);
      }
      // C sees both.
      const byC = await suggestedTo(w.c);
      expectAll(byC.all, [w.a.id, w.b.id], `${direction}: C's suggestions`);
      expectAll(byC.column, [w.a.id, w.b.id], `${direction}: C's right column`);
      // After the unblock both appear again.
      await unblockBetween(testApp, blocker, blocked);
      for (const viewer of ['a', 'b'] as const) {
        const label = `${direction} lifted: ${viewer.toUpperCase()}'s suggestions`;
        const { all, column } = await suggestedTo(w[viewer]);
        expectAll(all, [w[other(viewer)].id], label);
        expectAll(column, [w[other(viewer)].id], `${label}, right column`);
      }
    });
  }
});

// The conversation reads: A, B and C with conversations A-B, A-C and B-C, each holding messages.
type ConversationWorld = {
  a: WorldUser;
  b: WorldUser;
  c: WorldUser;
  ab: string;
  ac: string;
  bc: string;
};

const MINUTE_MS = 60_000;

async function conversationWorld(): Promise<ConversationWorld> {
  const { db } = testApp.deps;
  const now = testApp.deps.clock.now().getTime();
  const at = (minutesAgo: number): Date => new Date(now - minutesAgo * MINUTE_MS);
  const user = async (): Promise<WorldUser> => {
    const row = await insertUser(db);
    return { id: row.id, handle: row.handle ?? '', auth: await signIn(db, row, 'bearer') };
  };
  const [a, b, c] = [await user(), await user(), await user()];
  const talk = async (first: WorldUser, second: WorldUser, minutesAgo: number): Promise<string> => {
    const conversation = await insertConversation(db, { users: [first.id, second.id] });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: first.id,
      createdAt: at(minutesAgo + 1),
    });
    await insertMessage(db, {
      conversationId: conversation.id,
      senderId: second.id,
      createdAt: at(minutesAgo),
    });
    return conversation.id;
  };
  // Each conversation's last message is from its second user, so it is unread for its first.
  return { a, b, c, ab: await talk(a, b, 30), ac: await talk(a, c, 20), bc: await talk(b, c, 10) };
}

async function boxes(auth: TestAuth): Promise<string> {
  const inbox = await get('/v1/conversations', auth, { box: 'inbox' });
  const requests = await get('/v1/conversations', auth, { box: 'requests' });
  expect(inbox.status).toBe(200);
  expect(requests.status).toBe(200);
  return `${inbox.body}${requests.body}`;
}

async function unreadOf(auth: TestAuth): Promise<unknown> {
  const seen = await get('/v1/messages/unread-count', auth);
  expect(seen.status).toBe(200);
  return JSON.parse(seen.body);
}

/** Blocks the pair in `direction`, runs `check`, lifts the block. */
async function eachDirection(
  check: (cw: ConversationWorld, direction: Direction) => Promise<void>,
): Promise<void> {
  for (const direction of DIRECTIONS) {
    const cw = await conversationWorld();
    const [blocker, blocked] = direction === 'A blocks B' ? [cw.a, cw.b] : [cw.b, cw.a];
    await blockBetween(testApp, blocker, blocked);
    await check(cw, direction);
    await unblockBetween(testApp, blocker, blocked);
  }
}

describe('conversation lists hide each from the other', () => {
  it("neither sees the other's conversation in the inbox or Requests", async () => {
    await eachDirection(async (cw, direction) => {
      const ofA = await boxes(cw.a.auth);
      const ofB = await boxes(cw.b.auth);
      expectNone(ofA, [cw.ab, cw.b.id], `${direction}: A's boxes`);
      expectNone(ofB, [cw.ab, cw.a.id], `${direction}: B's boxes`);
      expectAll(ofA, [cw.ac], `${direction}: A's boxes`);
      expectAll(ofB, [cw.bc], `${direction}: B's boxes`);
    });
  });

  it('C still sees both conversations', async () => {
    await eachDirection(async (cw, direction) => {
      expectAll(await boxes(cw.c.auth), [cw.ac, cw.bc, cw.a.id, cw.b.id], `${direction}: C`);
      for (const id of [cw.ac, cw.bc]) {
        expect((await get(`/v1/conversations/${id}`, cw.c.auth)).status).toBe(200);
        expect((await get(`/v1/conversations/${id}/messages`, cw.c.auth)).status).toBe(200);
      }
    });
  });

  it('after the unblock both see it again', async () => {
    for (const direction of DIRECTIONS) {
      const cw = await conversationWorld();
      const [blocker, blocked] = direction === 'A blocks B' ? [cw.a, cw.b] : [cw.b, cw.a];
      await blockBetween(testApp, blocker, blocked);
      await unblockBetween(testApp, blocker, blocked);
      for (const viewer of [cw.a, cw.b]) {
        const label = `${direction} lifted`;
        expectAll(await boxes(viewer.auth), [cw.ab], label);
        expect((await get(`/v1/conversations/${cw.ab}`, viewer.auth)).status, label).toBe(200);
        expect((await get(`/v1/conversations/${cw.ab}/messages`, viewer.auth)).status).toBe(200);
      }
      const other = (await get(`/v1/conversations/with/${cw.b.id}`, cw.a.auth)).body;
      expectAll(other, [cw.ab], `${direction} lifted: lookup`);
      expect(await unreadOf(cw.a.auth)).toEqual({ messages: 2, requests: 0 });
    }
  });
});

describe('conversation reads hide each from the other', () => {
  it('the thread and the conversation answer 404 both ways, indistinguishable from a missing one', async () => {
    await eachDirection(async (cw, direction) => {
      for (const viewer of [cw.a, cw.b]) {
        const label = `${direction}: ${viewer === cw.a ? 'A' : 'B'}`;
        await expectMissing(
          await get(`/v1/conversations/${cw.ab}`, viewer.auth),
          `/v1/conversations/${UNKNOWN_ID}`,
          viewer.auth,
          label,
        );
        await expectMissing(
          await get(`/v1/conversations/${cw.ab}/messages`, viewer.auth),
          `/v1/conversations/${UNKNOWN_ID}/messages`,
          viewer.auth,
          label,
        );
      }
    });
  });
});

describe('the conversation lookup hides each from the other', () => {
  it('the lookup answers 404 both ways', async () => {
    await eachDirection(async (cw, direction) => {
      await expectMissing(
        await get(`/v1/conversations/with/${cw.b.id}`, cw.a.auth),
        `/v1/conversations/with/${UNKNOWN_ID}`,
        cw.a.auth,
        `${direction}: A looks up B`,
      );
      await expectMissing(
        await get(`/v1/conversations/with/${cw.a.id}`, cw.b.auth),
        `/v1/conversations/with/${UNKNOWN_ID}`,
        cw.b.auth,
        `${direction}: B looks up A`,
      );
      expectAll(
        (await get(`/v1/conversations/with/${cw.a.id}`, cw.c.auth)).body,
        [cw.ac],
        `${direction}: C looks up A`,
      );
    });
  });
});

describe('the unread message count leaves a blocked pair out', () => {
  it('the unread count leaves the blocked conversation out', async () => {
    const cw = await conversationWorld();
    // A: A-B (from B) and A-C (from C); B: B-C is from C; C: none.
    expect(await unreadOf(cw.a.auth)).toEqual({ messages: 2, requests: 0 });
    expect(await unreadOf(cw.b.auth)).toEqual({ messages: 1, requests: 0 });
    await eachDirection(async (world, direction) => {
      expect(await unreadOf(world.a.auth), direction).toEqual({ messages: 1, requests: 0 });
      expect(await unreadOf(world.b.auth), direction).toEqual({ messages: 1, requests: 0 });
    });
  });
});

describe('a suspended or deleting member hides the conversation from everyone', () => {
  it("a suspended or deleting member's conversation is hidden from everyone", async () => {
    for (const status of ['suspended', 'deleting'] as const) {
      const cw = await conversationWorld();
      await testApp.deps.db
        .update(users)
        .set(
          status === 'suspended'
            ? { status, suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' }
            : { status },
        )
        .where(eq(users.id, cw.b.id));
      expectNone(await boxes(cw.a.auth), [cw.ab, cw.b.id], `${status}: A`);
      expectNone(await boxes(cw.c.auth), [cw.bc, cw.b.id], `${status}: C`);
      expectAll(await boxes(cw.a.auth), [cw.ac], `${status}: A`);
      for (const [viewer, id] of [
        [cw.a, cw.ab],
        [cw.c, cw.bc],
      ] as const) {
        await expectMissing(
          await get(`/v1/conversations/${id}`, viewer.auth),
          `/v1/conversations/${UNKNOWN_ID}`,
          viewer.auth,
          status,
        );
        await expectMissing(
          await get(`/v1/conversations/${id}/messages`, viewer.auth),
          `/v1/conversations/${UNKNOWN_ID}/messages`,
          viewer.auth,
          status,
        );
      }
      expect(await unreadOf(cw.a.auth), status).toEqual({ messages: 1, requests: 0 });
    }
  });
});
