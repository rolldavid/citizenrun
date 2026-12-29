import {
  comments,
  follows,
  helpOffers,
  likes,
  posts,
  reports,
  roomMembers,
  rooms,
} from '@citizenrun/db';
import {
  insertPost,
  insertUser,
  makeComment,
  makeFollow,
  makeHelpOffer,
  makeLike,
  makePost,
  makeReport,
} from '@citizenrun/db/testing';
import { LIMITS, newId } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { checkDailyLimit } from './daily-limits.ts';
import type { DailyLimitKind } from './daily-limits.ts';

// L-social-limits, the follows kind.
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2027-03-05T18:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

/** A user `ageDays` days old at NOW. */
async function follower(ageDays: number) {
  const createdAt = new Date(NOW.getTime() - ageDays * DAY_MS);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: user.id, createdAt };
}

async function insertFollows(followerId: string, times: readonly Date[]): Promise<void> {
  const types = ['office', 'person', 'user'] as const;
  await testApp.deps.db
    .insert(follows)
    .values(
      times.map((createdAt, index) =>
        makeFollow({ followerId, targetType: types[index % types.length] ?? 'office', createdAt }),
      ),
    );
}

describe('checkDailyLimit', () => {
  it('counts every follow of the last 24 hours', async () => {
    const viewer = await follower(3);
    const limit = LIMITS.followsPerDay.newAccount;
    const times = Array.from(
      { length: limit },
      (_, index) => new Date(NOW.getTime() - (index + 1) * 60 * SECOND_MS),
    );
    await insertFollows(viewer.userId, times.slice(0, limit - 1));
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({ ok: true });
    await insertFollows(viewer.userId, times.slice(limit - 1));
    const oldest = times.at(-1) ?? NOW;
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({
      ok: false,
      retryAfterSeconds: Math.ceil((oldest.getTime() + DAY_MS - NOW.getTime()) / SECOND_MS),
    });
  });

  it('a follow 24 hours and 1 second old is not counted', async () => {
    const viewer = await follower(3);
    const limit = LIMITS.followsPerDay.newAccount;
    const inside = Array.from(
      { length: limit - 1 },
      (_, index) => new Date(NOW.getTime() - (index + 1) * SECOND_MS),
    );
    await insertFollows(viewer.userId, [...inside, new Date(NOW.getTime() - DAY_MS - SECOND_MS)]);
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({ ok: true });
    // Exactly 24 hours old is outside the window too: only rows after now - 24h count.
    await insertFollows(viewer.userId, [new Date(NOW.getTime() - DAY_MS)]);
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({ ok: true });
  });

  it('Retry-After is at least one second', async () => {
    const viewer = await follower(3);
    const limit = LIMITS.followsPerDay.newAccount;
    // The oldest counted follow leaves the window in 200 ms.
    const oldest = new Date(NOW.getTime() - DAY_MS + 200);
    const rest = Array.from({ length: limit - 1 }, () => new Date(NOW.getTime() - HOUR_MS));
    await insertFollows(viewer.userId, [oldest, ...rest]);
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({
      ok: false,
      retryAfterSeconds: 1,
    });
  });

  it('an established account has the higher limit', async () => {
    const viewer = await follower(7);
    const times = Array.from(
      { length: LIMITS.followsPerDay.newAccount },
      (_, index) => new Date(NOW.getTime() - (index + 1) * SECOND_MS),
    );
    await insertFollows(viewer.userId, times);
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toEqual({ ok: true });
  });
});

type SocialKind = Exclude<DailyLimitKind, 'follows'>;

// A user created `ageMs` before NOW.
async function userAged(ageMs: number) {
  const createdAt = new Date(NOW.getTime() - ageMs);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: user.id, createdAt };
}

/** Writes one row of `kind` by `userId` at each time; ids come from idAt, so the uuid floor sees them at those times. */
async function insertRows(kind: SocialKind, userId: string, times: readonly Date[]): Promise<void> {
  const db = testApp.deps.db;
  switch (kind) {
    case 'posts':
      await db
        .insert(posts)
        .values(times.map((createdAt) => makePost({ authorId: userId, createdAt })));
      return;
    case 'comments': {
      const post = await insertPost(db);
      await db
        .insert(comments)
        .values(
          times.map((createdAt) => makeComment({ postId: post.id, authorId: userId, createdAt })),
        );
      return;
    }
    case 'likes': {
      // One post per like: a user likes a post once.
      const author = await insertUser(db);
      const liked = times.map(() => makePost({ authorId: author.id }));
      await db.insert(posts).values(liked);
      await db
        .insert(likes)
        .values(
          times.map((createdAt, index) =>
            makeLike({ userId, postId: liked[index]?.id ?? newId(), createdAt }),
          ),
        );
      return;
    }
    case 'reports':
      // One target per report: a reporter reports a target once.
      await db
        .insert(reports)
        .values(
          times.map((createdAt) =>
            makeReport({ reporterId: userId, targetId: newId(), createdAt }),
          ),
        );
      return;
    case 'helpOffers': {
      // One candidate per offer: a user offers help to a candidate once.
      const candidates: string[] = [];
      for (let index = 0; index < times.length; index += 1) {
        candidates.push((await insertUser(db)).id);
      }
      await db.insert(helpOffers).values(
        times.map((createdAt, index) =>
          makeHelpOffer({
            userId,
            candidateUserId: candidates[index] ?? newId(),
            createdAt,
          }),
        ),
      );
      return;
    }
    case 'discussJoins':
      await insertMemberships(userId, 'discuss', times);
      return;
  }
}

/** One room per membership: a person is in a room once. */
async function insertMemberships(
  userId: string,
  entry: 'discuss' | 'follow',
  times: readonly Date[],
  status: 'active' | 'left' = 'active',
): Promise<void> {
  const db = testApp.deps.db;
  const joined = times.map((joinedAt) => ({ roomId: newId(), joinedAt }));
  await db.insert(rooms).values(
    joined.map(({ roomId }) => ({
      id: roomId,
      kind: 'discussion' as const,
      subjectKind: 'office' as const,
      subjectId: newId(),
    })),
  );
  await db.insert(roomMembers).values(
    joined.map(({ roomId, joinedAt }) => ({
      roomId,
      userId,
      entry,
      joinedAt,
      status,
      endedAt: status === 'left' ? NOW : null,
    })),
  );
}

/** `count` times inside the window, the oldest 23 hours before NOW. */
function windowTimes(count: number): Date[] {
  return Array.from({ length: count }, (_, index) =>
    index === 0
      ? new Date(NOW.getTime() - 23 * HOUR_MS)
      : new Date(NOW.getTime() - index * SECOND_MS),
  );
}

// The limits of L-social-limits: [kind, new account, established account].
const SOCIAL_LIMITS: readonly (readonly [SocialKind, number, number])[] = [
  ['posts', 5, 20],
  ['comments', 30, 200],
  ['likes', 1_000, 1_000],
  ['reports', 20, 20],
  ['helpOffers', 20, 20],
  ['discussJoins', 50, 200],
];
const ACCOUNTS = [
  ['a new account', 2 * DAY_MS],
  ['an established account', 30 * DAY_MS],
] as const;

describe.each(SOCIAL_LIMITS)('checkDailyLimit %s', (kind, newLimit, establishedLimit) => {
  describe.each(ACCOUNTS)('for %s', (_label, ageMs) => {
    const limit = ageMs < 7 * DAY_MS ? newLimit : establishedLimit;

    it(`${kind} at the limit minus one passes`, async () => {
      const viewer = await userAged(ageMs);
      await insertRows(kind, viewer.userId, windowTimes(limit - 1));
      expect(await checkDailyLimit(testApp.deps.db, kind, viewer, NOW)).toEqual({ ok: true });
    });

    it(`${kind} at the limit is refused with Retry-After`, async () => {
      const viewer = await userAged(ageMs);
      await insertRows(kind, viewer.userId, windowTimes(limit));
      expect(await checkDailyLimit(testApp.deps.db, kind, viewer, NOW)).toEqual({
        ok: false,
        retryAfterSeconds: 3_600,
      });
    });
  });
});

describe('checkDailyLimit, the social kinds', () => {
  it('the limits are the shared numbers', () => {
    expect(LIMITS.postsPerDay).toEqual({ newAccount: 5, established: 20 });
    expect(LIMITS.commentsPerDay).toEqual({ newAccount: 30, established: 200 });
    expect(LIMITS.likesPerDay).toBe(1_000);
    expect(LIMITS.reportsPerDay).toBe(20);
  });

  it('a row older than 24 hours does not count', async () => {
    const viewer = await userAged(30 * DAY_MS);
    const old = new Date(NOW.getTime() - DAY_MS - SECOND_MS);
    await insertRows(
      'posts',
      viewer.userId,
      Array.from({ length: 20 }, () => old),
    );
    expect(await checkDailyLimit(testApp.deps.db, 'posts', viewer, NOW)).toEqual({ ok: true });
  });

  it('new-account limits use account age', async () => {
    const young = await userAged(6 * DAY_MS + 23 * HOUR_MS);
    const week = await userAged(7 * DAY_MS);
    await insertRows('posts', young.userId, windowTimes(5));
    await insertRows('posts', week.userId, windowTimes(5));
    expect(await checkDailyLimit(testApp.deps.db, 'posts', young, NOW)).toMatchObject({
      ok: false,
    });
    expect(await checkDailyLimit(testApp.deps.db, 'posts', week, NOW)).toEqual({ ok: true });
    await insertRows('posts', week.userId, windowTimes(15));
    expect(await checkDailyLimit(testApp.deps.db, 'posts', week, NOW)).toMatchObject({
      ok: false,
    });
  });

  it('a post counts whatever its status and kind', async () => {
    const viewer = await userAged(2 * DAY_MS);
    const at = new Date(NOW.getTime() - HOUR_MS);
    const original = await insertPost(testApp.deps.db);
    await testApp.deps.db
      .insert(posts)
      .values([
        makePost({ authorId: viewer.userId, createdAt: at, status: 'processing' }),
        makePost({ authorId: viewer.userId, createdAt: at, status: 'held' }),
        makePost({ authorId: viewer.userId, createdAt: at, status: 'failed' }),
        makePost({ authorId: viewer.userId, createdAt: at, status: 'removed' }),
      ]);
    expect(await checkDailyLimit(testApp.deps.db, 'posts', viewer, NOW)).toEqual({ ok: true });
    // A repost is the fifth row of the author's.
    await testApp.deps.db.insert(posts).values({
      ...makePost({ authorId: viewer.userId, createdAt: at, caption: null }),
      kind: 'repost',
      repostOf: original.id,
    });
    expect(await checkDailyLimit(testApp.deps.db, 'posts', viewer, NOW)).toMatchObject({
      ok: false,
    });
  });

  it('a comment counts whatever its status, replies included', async () => {
    const viewer = await userAged(2 * DAY_MS);
    const at = new Date(NOW.getTime() - HOUR_MS);
    const post = await insertPost(testApp.deps.db);
    await insertRows('comments', viewer.userId, windowTimes(25));
    const parent = makeComment({ postId: post.id, authorId: viewer.userId, createdAt: at });
    await testApp.deps.db
      .insert(comments)
      .values([
        parent,
        makeComment({ postId: post.id, authorId: viewer.userId, createdAt: at, status: 'pending' }),
        makeComment({ postId: post.id, authorId: viewer.userId, createdAt: at, status: 'held' }),
        makeComment({ postId: post.id, authorId: viewer.userId, createdAt: at, status: 'removed' }),
      ]);
    expect(await checkDailyLimit(testApp.deps.db, 'comments', viewer, NOW)).toEqual({ ok: true });
    await testApp.deps.db.insert(comments).values(
      makeComment({
        postId: post.id,
        authorId: viewer.userId,
        createdAt: at,
        parentId: parent.id,
      }),
    );
    expect(await checkDailyLimit(testApp.deps.db, 'comments', viewer, NOW)).toMatchObject({
      ok: false,
    });
  });

  it('a chat somebody left counts, and one a follow brought does not', async () => {
    const viewer = await userAged(2 * DAY_MS);
    await insertMemberships(viewer.userId, 'follow', windowTimes(50));
    await insertMemberships(viewer.userId, 'discuss', windowTimes(49), 'left');
    const check = () => checkDailyLimit(testApp.deps.db, 'discussJoins', viewer, NOW);
    expect(await check()).toEqual({ ok: true });
    await insertMemberships(viewer.userId, 'discuss', windowTimes(1));
    expect(await check()).toMatchObject({ ok: false });
  });

  it('follows still count every target type', async () => {
    const viewer = await follower(2);
    await testApp.deps.db.insert(follows).values([
      ...Array.from({ length: 99 }, (_, index) =>
        makeFollow({
          followerId: viewer.userId,
          targetType: 'office',
          createdAt: new Date(NOW.getTime() - (index + 1) * SECOND_MS),
        }),
      ),
      makeFollow({ followerId: viewer.userId, targetType: 'user', createdAt: NOW }),
    ]);
    expect(await checkDailyLimit(testApp.deps.db, 'follows', viewer, NOW)).toMatchObject({
      ok: false,
    });
  });
});
