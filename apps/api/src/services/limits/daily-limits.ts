import { comments, follows, helpOffers, likes, posts, reports, roomMembers } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { DISCUSS_JOINS_PER_DAY, LIMITS, isNewAccount, uuidFloor } from '@citizenrun/shared';
import { and, eq, gt, gte, sql } from 'drizzle-orm';

// L-social-limits: the daily product limits counted from the real tables over the 24 hours
// before `now` (D-240, D-472). The numbers are LIMITS' (D-475).

/** The kinds of row a daily limit counts. */
export type DailyLimitKind =
  'follows' | 'posts' | 'comments' | 'likes' | 'reports' | 'helpOffers' | 'discussJoins'; // L-social-limits

/** Whether one more row may be added, or the seconds until the oldest counted row leaves the window. */
export type DailyLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

// The window, in milliseconds and seconds as the clock counts them.
const SECOND_MS = 1000;
const WINDOW_MS = 24 * 60 * 60 * SECOND_MS;

type Counted = { n: number; oldest: Date | null };

/** The 24-hour window: `since` for created_at tests, `floor` for primary-key ranges (the uuid floor). */
type Window = { since: Date; floor: string };

const LIMIT_OF: Record<DailyLimitKind, (isNew: boolean) => number> = {
  follows: (isNew) => (isNew ? LIMITS.followsPerDay.newAccount : LIMITS.followsPerDay.established),
  posts: (isNew) => (isNew ? LIMITS.postsPerDay.newAccount : LIMITS.postsPerDay.established),
  comments: (isNew) =>
    isNew ? LIMITS.commentsPerDay.newAccount : LIMITS.commentsPerDay.established,
  // One value for every account age.
  likes: () => LIMITS.likesPerDay,
  reports: () => LIMITS.reportsPerDay,
  helpOffers: () => LIMITS.helpOffersPerDay,
  discussJoins: (isNew) =>
    isNew ? DISCUSS_JOINS_PER_DAY.newAccount : DISCUSS_JOINS_PER_DAY.established,
};

async function countFollows(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: follows_follower
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${follows.createdAt})`.mapWith(follows.createdAt),
    })
    .from(follows)
    .where(and(eq(follows.followerId, userId), gt(follows.createdAt, window.since)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countPosts(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: posts_author
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${posts.createdAt})`.mapWith(posts.createdAt),
    })
    .from(posts)
    .where(and(eq(posts.authorId, userId), gte(posts.id, window.floor)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countComments(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: comments_author
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${comments.createdAt})`.mapWith(comments.createdAt),
    })
    .from(comments)
    .where(and(eq(comments.authorId, userId), gte(comments.id, window.floor)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countLikes(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: likes_user
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${likes.createdAt})`.mapWith(likes.createdAt),
    })
    .from(likes)
    .where(and(eq(likes.userId, userId), gt(likes.createdAt, window.since)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countReports(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: reports_reporter_target_key (reporter prefix)
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${reports.createdAt})`.mapWith(reports.createdAt),
    })
    .from(reports)
    .where(and(eq(reports.reporterId, userId), gte(reports.id, window.floor)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countHelpOffers(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: help_offers_user
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${helpOffers.createdAt})`.mapWith(helpOffers.createdAt),
    })
    .from(helpOffers)
    .where(and(eq(helpOffers.userId, userId), gt(helpOffers.createdAt, window.since)));
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

async function countDiscussJoins(tx: Db | Tx, userId: string, window: Window): Promise<Counted> {
  // index: room_members_user, room_members_ended
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${roomMembers.joinedAt})`.mapWith(roomMembers.joinedAt),
    })
    .from(roomMembers)
    .where(
      and(
        eq(roomMembers.userId, userId),
        eq(roomMembers.entry, 'discuss'),
        gt(roomMembers.joinedAt, window.since),
      ),
    );
  return { n: row?.n ?? 0, oldest: row?.oldest ?? null };
}

const COUNT_OF: Record<
  DailyLimitKind,
  (tx: Db | Tx, userId: string, window: Window) => Promise<Counted>
> = {
  // Every target type counts: offices, people and users.
  follows: countFollows,
  // Every kind and status: posts, reposts and office shares (PC3C-10).
  posts: countPosts,
  // Every status, replies included.
  comments: countComments,
  likes: countLikes,
  reports: countReports,
  // A re-offer that clears a withdrawal adds no row, so it is not counted again (PC3C-27).
  helpOffers: countHelpOffers,
  // A chat that a follow brought counts as that follow and not here.
  discussJoins: countDiscussJoins,
};

/**
 * Holds the person's row to the end of the transaction, so that what they ask for at the same moment is
 * counted one after another. Taken before the row of a room, of its seats or of a conversation.
 */
export async function countInTurn(tx: Tx, userId: string): Promise<void> {
  // index: users_pkey
  await tx.execute<never>(sql`select 1 from users where id = ${userId}::uuid for no key update`);
}

/** Whether the viewer may add one more row of `kind` in the 24 hours before `now`. */
export async function checkDailyLimit(
  tx: Db | Tx,
  kind: DailyLimitKind,
  viewer: { userId: string; createdAt: Date },
  now: Date,
): Promise<DailyLimitResult> {
  const limit = LIMIT_OF[kind](isNewAccount(viewer.createdAt, now));
  const since = new Date(now.getTime() - WINDOW_MS);
  const counted = await COUNT_OF[kind](tx, viewer.userId, { since, floor: uuidFloor(since) });
  if (counted.n < limit || counted.oldest === null) {
    return { ok: true };
  }
  const waitMs = counted.oldest.getTime() + WINDOW_MS - now.getTime();
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND_MS)) };
}
