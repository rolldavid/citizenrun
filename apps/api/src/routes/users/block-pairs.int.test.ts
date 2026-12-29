import { follows, offices, postTags, posts as postsTable, users } from '@citizenrun/db';
import {
  captureOsEvents,
  getTestDb,
  idAt,
  insertConversation,
  insertFollow,
  insertHelpOffer,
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
  withFeedOpen,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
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
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { blockBetween, buildBlockWorld, unblockBetween } from '../../testing/block-world.ts';
import type { BlockWorld, WorldUser } from '../../testing/block-world.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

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
      // A visitor without an account is in no block and sees the public posts of both (D-1088).
      await runSharedList(direction, {
        read: (w, auth) => get('/v1/explore', auth, { limit: '48' }),
        shown: (w, side) => [w.posts[side]],
        publicRead: true,
      });
    });
    it(`${direction}, and a session that ended is refused, not shown what a visitor sees`, async () => {
      const { w } = await blockedWorld(direction);
      const expiresAt = new Date(testApp.deps.clock.now().getTime() - 1);
      for (const viewer of ['a', 'b'] as const) {
        for (const kind of ['cookie', 'bearer'] as const) {
          const label = `${direction}: ${viewer.toUpperCase()}'s ${kind}`;
          const live = await signIn(testApp.deps.db, w[viewer], kind);
          const seen = await get('/v1/explore', live, { limit: '48' });
          expect(seen.status, label).toBe(200);
          expectNone(seen.body, marksOf(w, other(viewer)), label);
          const ended = await signIn(testApp.deps.db, w[viewer], kind, { expiresAt });
          const refused = await get('/v1/explore', ended, { limit: '48' });
          expect(refused.status, label).toBe(401);
          expectNone(refused.body, [...marksOf(w, 'a'), ...marksOf(w, 'b')], label);
        }
      }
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

// The writes and live events of a blocked pair (TEST-block-visibility rules 1, 3 and 4 for
// conversations, reposts and socket events). Users A, B and C, plus D, whom nobody follows.

type Pair = { a: WorldUser; b: WorldUser; c: WorldUser; d: WorldUser };

let pairCapture: OsEventCapture | null = null;

afterEach(async () => {
  const capture = pairCapture;
  pairCapture = null;
  await capture?.stop();
});

async function pairWorld(): Promise<Pair> {
  const { db } = testApp.deps;
  // Five seconds into a minute, so no case crosses a rate-limit window.
  const at = testApp.deps.clock.now().getTime();
  testApp.deps.clock.set(new Date(Math.floor(at / MINUTE_MS) * MINUTE_MS + 5_000));
  const user = async (): Promise<WorldUser> => {
    const row = await insertUser(db);
    return { id: row.id, handle: row.handle ?? '', auth: await signIn(db, row, 'bearer') };
  };
  return { a: await user(), b: await user(), c: await user(), d: await user() };
}

function sides(p: Pair, direction: Direction): [WorldUser, WorldUser] {
  return direction === 'A blocks B' ? [p.a, p.b] : [p.b, p.a];
}

/** A client message id at the test clock, `offset` milliseconds on, so each call is new. */
let messageOffset = 0;
function clientMessageId(): string {
  messageOffset += 1;
  return idAt(new Date(testApp.deps.clock.now().getTime() + messageOffset));
}

async function startWith(from: WorldUser, toId: string): Promise<{ status: number; body: string }> {
  const response = await testApp.request.post('/v1/conversations', {
    auth: from.auth,
    body: { userId: toId, message: { id: clientMessageId(), body: 'Fixture hello.' } },
  });
  return { status: response.status, body: await response.text() };
}

async function repostOf(by: WorldUser, postId: string): Promise<{ status: number; body: string }> {
  const response = await testApp.request.post(`/v1/posts/${postId}/repost`, {
    auth: by.auth,
    body: {},
  });
  return { status: response.status, body: await response.text() };
}

/** A conversation between two users, `active` unless said, with one message from `from`. */
async function conversationBetween(
  from: WorldUser,
  to: WorldUser,
  status: 'active' | 'request' = 'active',
): Promise<{ id: string; messageId: string }> {
  const { db } = testApp.deps;
  const conversation = await insertConversation(db, { users: [from.id, to.id], status });
  const message = await insertMessage(db, {
    conversationId: conversation.id,
    senderId: from.id,
    body: 'Fixture message.',
    createdAt: new Date(testApp.deps.clock.now().getTime() - MINUTE_MS),
  });
  return { id: conversation.id, messageId: message.id };
}

async function conversationExists(id: string): Promise<boolean> {
  const [row] = await testApp.deps.db.execute<{ n: number }>(
    sql`select count(*)::int as n from conversations where id = ${id}::uuid`,
    'objects',
  );
  return (row?.n ?? 0) === 1;
}

describe('conversation starts between the pair', () => {
  it('starting a conversation with the other is refused both ways', async () => {
    for (const direction of DIRECTIONS) {
      const p = await pairWorld();
      const [blocker, blocked] = sides(p, direction);
      // Positive control: C may start with A and with B.
      expect((await startWith(p.c, p.a.id)).status, `${direction}: C to A`).toBe(201);
      expect((await startWith(p.c, p.b.id)).status, `${direction}: C to B`).toBe(201);
      await blockBetween(testApp, blocker, blocked);
      for (const [from, to] of [
        [p.a, p.b],
        [p.b, p.a],
      ] as const) {
        const label = `${direction}: ${from === p.a ? 'A to B' : 'B to A'}`;
        const refused = await startWith(from, to.id);
        const unknown = await startWith(from, UNKNOWN_ID);
        expect(refused.status, label).toBe(404);
        expect(unknown.status, label).toBe(404);
        // Byte-identical to an unknown user; the request id travels in a header.
        expect(refused.body, label).toBe(unknown.body);
      }
      await unblockBetween(testApp, blocker, blocked);
      // After the unblock A may start with B again.
      expect((await startWith(p.a, p.b.id)).status, `${direction} lifted`).toBe(201);
    }
  });
});

describe('reposts between the pair', () => {
  it("reposting the other's post is refused both ways", async () => {
    for (const direction of DIRECTIONS) {
      const p = await pairWorld();
      const { db } = testApp.deps;
      const ago = new Date(testApp.deps.clock.now().getTime() - 60 * MINUTE_MS);
      const postA = await insertPost(db, { authorId: p.a.id, createdAt: ago });
      const postB = await insertPost(db, { authorId: p.b.id, createdAt: ago });
      // Positive control: C reposts each; its reposts are what the pair then tries to repost.
      const ofA = await repostOf(p.c, postA.id);
      const ofB = await repostOf(p.c, postB.id);
      expect([ofA.status, ofB.status], direction).toEqual([201, 201]);
      const cRepostOfA = (JSON.parse(ofA.body) as { id: string }).id;
      const cRepostOfB = (JSON.parse(ofB.body) as { id: string }).id;
      const [blocker, blocked] = sides(p, direction);
      await blockBetween(testApp, blocker, blocked);
      const unknown = await repostOf(p.a, UNKNOWN_ID);
      expect(unknown.status).toBe(404);
      for (const [by, targets] of [
        [p.a, [postB.id, cRepostOfB]],
        [p.b, [postA.id, cRepostOfA]],
      ] as const) {
        for (const target of targets) {
          const label = `${direction}: ${by === p.a ? 'A' : 'B'} reposts ${target}`;
          const refused = await repostOf(by, target);
          expect(refused.status, label).toBe(404);
          expect(JSON.parse(refused.body), label).toEqual(JSON.parse(unknown.body));
        }
      }
      expect(
        await db
          .select({ id: postsTable.id })
          .from(postsTable)
          .where(
            and(
              inArray(postsTable.authorId, [p.a.id, p.b.id]),
              inArray(postsTable.repostOf, [postA.id, postB.id]),
            ),
          ),
        direction,
      ).toEqual([]);
      await unblockBetween(testApp, blocker, blocked);
      expect((await repostOf(p.a, postB.id)).status, `${direction} lifted: A`).toBe(201);
      expect((await repostOf(p.b, postA.id)).status, `${direction} lifted: B`).toBe(201);
    }
  });
});

type RepostFeed = Pair & { p: string; byB: string; byC: string };

/** A follows B and C; D's post P, reposted by B and then by C. */
async function repostFeedWorld(): Promise<RepostFeed> {
  const p = await pairWorld();
  const { db } = testApp.deps;
  await setUserIssues(db, p.a.id);
  for (const target of [p.b, p.c]) {
    await insertFollow(db, { followerId: p.a.id, targetType: 'user', targetId: target.id });
  }
  const post = await insertPost(db, {
    authorId: p.d.id,
    createdAt: new Date(testApp.deps.clock.now().getTime() - 120 * MINUTE_MS),
  });
  const byB = await repostOf(p.b, post.id);
  testApp.deps.clock.advance(MINUTE_MS);
  const byC = await repostOf(p.c, post.id);
  expect([byB.status, byC.status]).toEqual([201, 201]);
  return {
    ...p,
    p: post.id,
    byB: (JSON.parse(byB.body) as { id: string }).id,
    byC: (JSON.parse(byC.body) as { id: string }).id,
  };
}

/** P's one repost item in the viewer's whole snapshot: its reposters' ids and its count. */
async function repostItemOf(
  viewer: WorldUser,
  postId: string,
  query: Record<string, string> = {},
): Promise<{ snapshotId: string; reposters: string[]; count: number; body: string }> {
  const { pages, body } = await wholeFeed(viewer, query);
  const items = pages.flatMap((page) =>
    page.items.filter((item) => item.type === 'repost' && item.original.id === postId),
  );
  expect(items, 'one repost item for P').toHaveLength(1);
  const [item] = items;
  if (item?.type !== 'repost') {
    throw new Error('P is not served as a repost item.');
  }
  return {
    snapshotId: pages[0]?.snapshotId ?? '',
    reposters: item.reposts.map((entry) => entry.author.id),
    count: item.repostCount,
    body,
  };
}

describe('reposted by lines between the pair', () => {
  it('reposted by lines never name the other', async () => {
    for (const direction of DIRECTIONS) {
      const w = await repostFeedWorld();
      // Positive control: C then B, both counted.
      const before = await repostItemOf(w.a, w.p, { refresh: '1' });
      expect(before.reposters, direction).toEqual([w.c.id, w.b.id]);
      expect(before.count, direction).toBe(2);
      const [blocker, blocked] = sides(w, direction);
      await blockBetween(testApp, blocker, blocked);
      // The same snapshot, read without a refresh, and then a new one.
      const same = await repostItemOf(w.a, w.p);
      expect(same.snapshotId, direction).toBe(before.snapshotId);
      testApp.deps.clock.advance(NEXT_BUILD_MS);
      const rebuilt = await repostItemOf(w.a, w.p, { refresh: '1' });
      expect(rebuilt.snapshotId, direction).not.toBe(before.snapshotId);
      for (const [label, read] of [
        ['the same snapshot', same],
        ['a new snapshot', rebuilt],
      ] as const) {
        expect(read.reposters, `${direction}: ${label}`).toEqual([w.c.id]);
        expect(read.count, `${direction}: ${label}`).toBe(1);
        expectNone(read.body, [w.b.id, w.b.handle, w.byB], `${direction}: ${label}`);
      }
    }
  });
});

describe('socket events between the pair', () => {
  it('events about the other never reach a blocked user', async () => {
    for (const direction of DIRECTIONS) {
      const p = await pairWorld();
      const { db } = testApp.deps;
      const postA = await insertPost(db, {
        authorId: p.a.id,
        createdAt: new Date(testApp.deps.clock.now().getTime() - 60 * MINUTE_MS),
      });
      const ab = await conversationBetween(p.b, p.a);
      const ac = await conversationBetween(p.c, p.a);
      const capture = await captureOsEvents(db);
      pairCapture = capture;

      // Positive control: the same writes by C reach A, or succeed where the API raises no event.
      const fromC = await testApp.request.post(`/v1/conversations/${ac.id}/messages`, {
        auth: p.c.auth,
        body: { id: clientMessageId(), body: 'Fixture hello.' },
      });
      expect(fromC.status, `${direction}: C sends`).toBe(201);
      const removedByC = await testApp.request.delete(`/v1/messages/${ac.messageId}`, {
        auth: p.c.auth,
      });
      expect(removedByC.status, `${direction}: C removes`).toBe(204);
      expect((await repostOf(p.c, postA.id)).status, `${direction}: C reposts`).toBe(201);
      const likedByC = await testApp.request.post(`/v1/posts/${postA.id}/like`, {
        auth: p.c.auth,
      });
      expect(likedByC.status, `${direction}: C likes`).toBeLessThan(300);
      await capture.flush();
      expect(capture.forUser(p.a.id).length, `${direction}: C's writes reach A`).toBeGreaterThan(0);
      capture.clear();

      // Both are told their counts once. Only who blocks is told to read rooms again: nothing else
      // sends that, so it would tell the other one of the block.
      const [blocker, blocked] = sides(p, direction);
      const toldBoth = (label: string) => {
        expect(capture.forUser(blocker.id), label).toEqual([
          { u: blocker.id, t: 'unread' },
          { u: blocker.id, t: 'rooms_reset' },
        ]);
        expect(capture.forUser(blocked.id), label).toEqual([{ u: blocked.id, t: 'unread' }]);
      };
      await blockBetween(testApp, blocker, blocked);
      await capture.flush();
      toldBoth(direction);
      capture.clear();

      // Every write B attempts that would reach A is refused, and A hears nothing.
      expect((await startWith(p.b, p.a.id)).status, `${direction}: start`).toBe(404);
      const send = await testApp.request.post(`/v1/conversations/${ab.id}/messages`, {
        auth: p.b.auth,
        body: { id: clientMessageId(), body: 'Fixture hello.' },
      });
      expect(send.status, `${direction}: send`).toBe(404);
      const remove = await testApp.request.delete(`/v1/messages/${ab.messageId}`, {
        auth: p.b.auth,
      });
      expect(remove.status, `${direction}: remove`).toBe(404);
      expect((await repostOf(p.b, postA.id)).status, `${direction}: repost`).toBe(404);
      const like = await testApp.request.post(`/v1/posts/${postA.id}/like`, { auth: p.b.auth });
      expect(like.status, `${direction}: like`).toBe(404);
      await capture.flush();
      expect(capture.forUser(p.a.id), `${direction}: events for A`).toEqual([]);
      // B's message in their thread is still there: the removal was refused.
      const [kept] = await db.execute<{ removed: boolean }>(
        sql`select deleted_at is not null as removed from messages where id = ${ab.messageId}::uuid`,
        'objects',
      );
      expect(kept?.removed, direction).toBe(false);

      // After the unblock both are told their counts again.
      capture.clear();
      await unblockBetween(testApp, blocker, blocked);
      await capture.flush();
      toldBoth(`${direction} lifted`);
      await capture.stop();
      pairCapture = null;
    }
  });
});

describe('pending message requests between the pair', () => {
  it('blocking deletes the pending request', async () => {
    for (const direction of DIRECTIONS) {
      const p = await pairWorld();
      // B's pending request to A, and C's pending request to A as a control.
      const request = await conversationBetween(p.b, p.a, 'request');
      const control = await conversationBetween(p.c, p.a, 'request');
      const [blocker, blocked] = sides(p, direction);
      await blockBetween(testApp, blocker, blocked);
      expect(await conversationExists(request.id), `${direction}: the request`).toBe(false);
      expect(await conversationExists(control.id), `${direction}: C's request`).toBe(true);
      await unblockBetween(testApp, blocker, blocked);
      // The deleted request does not come back.
      expect(await conversationExists(request.id), `${direction} lifted`).toBe(false);

      // An active conversation is kept and hidden from both.
      const q = await pairWorld();
      const active = await conversationBetween(q.b, q.a);
      const [activeBlocker, activeBlocked] = sides(q, direction);
      await blockBetween(testApp, activeBlocker, activeBlocked);
      expect(await conversationExists(active.id), `${direction}: the active conversation`).toBe(
        true,
      );
      for (const viewer of [q.a, q.b]) {
        expectNone(await boxes(viewer.auth), [active.id], `${direction}: hidden`);
        expect((await get(`/v1/conversations/${active.id}`, viewer.auth)).status).toBe(404);
      }
      await unblockBetween(testApp, activeBlocker, activeBlocked);
    }
  });
});

describe('the pair after the unblock', () => {
  it('after the unblock both see each other again', async () => {
    for (const direction of DIRECTIONS) {
      const w = await repostFeedWorld();
      const kept = await conversationBetween(w.b, w.a);
      // A's snapshot, built before the block, names B.
      const before = await repostItemOf(w.a, w.p, { refresh: '1' });
      expect(before.reposters, direction).toEqual([w.c.id, w.b.id]);
      const [blocker, blocked] = sides(w, direction);
      await blockBetween(testApp, blocker, blocked);
      for (const viewer of [w.a, w.b]) {
        expect((await get(`/v1/conversations/${kept.id}`, viewer.auth)).status).toBe(404);
      }
      await unblockBetween(testApp, blocker, blocked);
      // The kept conversation and both profiles show again.
      for (const [viewer, other] of [
        [w.a, w.b],
        [w.b, w.a],
      ] as const) {
        const label = `${direction} lifted`;
        expect((await get(`/v1/conversations/${kept.id}`, viewer.auth)).status, label).toBe(200);
        expectAll(await boxes(viewer.auth), [kept.id], label);
        const profile = await get(`/v1/users/${other.handle}`, viewer.auth);
        expect(profile.status, label).toBe(200);
        expectAll(profile.body, [other.id], label);
      }
      // A's next read of the snapshot built before the block names B again.
      const after = await repostItemOf(w.a, w.p);
      expect(after.snapshotId, direction).toBe(before.snapshotId);
      expect(after.reposters, direction).toEqual([w.c.id, w.b.id]);
      expect(after.count, direction).toBe(2);
      // The follow the block deleted is not restored.
      const restored = await testApp.deps.db
        .select({ id: follows.targetId })
        .from(follows)
        .where(
          and(
            eq(follows.followerId, w.a.id),
            eq(follows.targetType, 'user'),
            eq(follows.targetId, w.b.id),
          ),
        );
      expect(restored, direction).toEqual([]);
    }
  });
});

describe('help offer lists hide each from the other', () => {
  for (const direction of DIRECTIONS) {
    it(direction, async () => {
      const { w, blocker, blocked } = await blockedWorld(direction);
      const { db } = testApp.deps;
      // Offers with C both ways, and offers between the pair written after the block's clean-up,
      // so the list's own visibility test is what keeps them out.
      for (const [from, to] of [
        [w.a, w.c],
        [w.b, w.c],
        [w.c, w.a],
        [w.c, w.b],
        [w.a, w.b],
        [w.b, w.a],
      ] as const) {
        await insertHelpOffer(db, { userId: from.id, candidateUserId: to.id });
      }
      const listsOf = (user: WorldUser) =>
        Promise.all(
          (['received', 'made'] as const).map(async (d) => ({
            d,
            seen: await get('/v1/me/help-offers', user.auth, { direction: d }),
          })),
        );
      for (const [viewer, about] of [
        [w.a, w.b],
        [w.b, w.a],
      ] as const) {
        for (const { d, seen } of await listsOf(viewer)) {
          const label = `${direction}: ${viewer.handle}'s ${d} list`;
          expect(seen.status, label).toBe(200);
          expectNone(seen.body, [about.id, about.handle], label);
          expectAll(seen.body, [w.c.id], label);
        }
      }
      for (const { d, seen } of await listsOf(w.c)) {
        expect(seen.status).toBe(200);
        expectAll(seen.body, [w.a.id, w.b.id], `${direction}: C's ${d} list`);
      }
      expect((await get('/v1/me/help-offers', null)).status).toBe(401);
      await unblockBetween(testApp, blocker, blocked);
      for (const [viewer, about] of [
        [w.a, w.b],
        [w.b, w.a],
      ] as const) {
        for (const { d, seen } of await listsOf(viewer)) {
          expectAll(seen.body, [about.id], `${direction} lifted: ${viewer.handle}'s ${d} list`);
        }
      }
    });
  }
});
