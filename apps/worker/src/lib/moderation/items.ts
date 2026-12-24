import type { ScreenKind, ScreenStatus, ScreenVerdict } from '@citizenrun/ai';
import { comments, moderationFlags, posts, users } from '@citizenrun/db';
import type { Db, Enqueue, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { applyRepostCounter } from '../media/decide-post.ts';
import { movePost, postStatusOf } from '../media/post-status.ts';
import type { PostStatus } from '../media/post-status.ts';
import { wordsOfPost } from '../media/post-words.ts';

// The text items the screening jobs act on (captions, comments and bios), their hold flags and
// their moves (CTL-61, CTL-62). Counters move only when a row's status changed, in the same
// transaction, with the ranked counter on the acting account's age (T-posts). Nothing here writes
// `users.status`: the screen never suspends anyone.

/** A flag's target: a caption, a comment or a bio, or for the photo second look a medium or an avatar. */
export type FlagTarget = {
  targetType: 'post' | 'post_media' | 'comment' | 'user' | 'person';
  targetId: string;
  field: 'caption' | 'bio' | 'avatar' | 'photo' | null;
};
export type CommentStatus = 'pending' | 'live' | 'held' | 'removed';
export type ScreenItem =
  | {
      kind: 'caption';
      target: FlagTarget;
      postId: string;
      authorId: string;
      text: string | null;
      status: PostStatus;
      aiScreenStatus: ScreenStatus | null;
      repostOf: string | null;
    }
  | {
      kind: 'comment';
      target: FlagTarget;
      commentId: string;
      postId: string;
      authorId: string;
      text: string;
      status: CommentStatus;
      aiScreenStatus: ScreenStatus | null;
    }
  | {
      kind: 'bio';
      target: FlagTarget;
      userId: string;
      authorId: string;
      text: string | null;
      bioHeld: boolean;
      aiScreenStatus: ScreenStatus | null;
    };
export type FlagSource = 'keyword' | 'image' | 'ai' | 'reports' | 'hash';

const COMMENT_STATUSES: readonly CommentStatus[] = ['pending', 'live', 'held', 'removed'];
const SCREEN_STATUSES: readonly ScreenStatus[] = ['ok', 'refused', 'error', 'budget'];
const USER_STATUSES = ['active', 'suspended', 'deleting'] as const;

function oneOf<T extends string>(values: readonly T[], value: string, what: string): T {
  const found = values.find((entry) => entry === value);
  if (found === undefined) {
    throw new RangeError(`Not a known ${what}.`);
  }
  return found;
}

function screenStatusOf(value: string | null): ScreenStatus | null {
  return value === null ? null : oneOf(SCREEN_STATUSES, value, 'screening status');
}

/** The flag target of a caption, a comment or a bio (T-moderation_flags `field`). */
export function flagTargetOf(kind: ScreenKind, targetId: string): FlagTarget {
  switch (kind) {
    case 'caption':
      return { targetType: 'post', targetId, field: 'caption' };
    case 'comment':
      return { targetType: 'comment', targetId, field: null };
    case 'bio':
      return { targetType: 'user', targetId, field: 'bio' };
  }
}

/**
 * The words of a post (its caption and those of its slides), a comment or the bio of a user, with
 * its status columns; null when the row is gone. With `forUpdate` the row is locked for the caller's transaction.
 */
export async function loadScreenItem(
  db: Db | Tx,
  kind: ScreenKind,
  targetId: string,
  forUpdate: boolean,
): Promise<ScreenItem | null> {
  const target = flagTargetOf(kind, targetId);
  switch (kind) {
    case 'caption': {
      const query = db
        .select({
          id: posts.id,
          authorId: posts.authorId,
          caption: posts.caption,
          status: posts.status,
          aiScreenStatus: posts.aiScreenStatus,
          repostOf: posts.repostOf,
        })
        .from(posts)
        .where(eq(posts.id, targetId));
      const [row] = forUpdate ? await query.for('update') : await query;
      if (row === undefined) {
        return null;
      }
      return {
        kind,
        target,
        postId: row.id,
        authorId: row.authorId,
        text: await wordsOfPost(db, row),
        status: postStatusOf(row.status),
        aiScreenStatus: screenStatusOf(row.aiScreenStatus),
        repostOf: row.repostOf,
      };
    }
    case 'comment': {
      const query = db
        .select({
          id: comments.id,
          postId: comments.postId,
          authorId: comments.authorId,
          body: comments.body,
          status: comments.status,
          aiScreenStatus: comments.aiScreenStatus,
        })
        .from(comments)
        .where(eq(comments.id, targetId));
      const [row] = forUpdate ? await query.for('update') : await query;
      if (row === undefined) {
        return null;
      }
      return {
        kind,
        target,
        commentId: row.id,
        postId: row.postId,
        authorId: row.authorId,
        text: row.body,
        status: oneOf(COMMENT_STATUSES, row.status, 'comment status'),
        aiScreenStatus: screenStatusOf(row.aiScreenStatus),
      };
    }
    case 'bio': {
      const query = db
        .select({
          id: users.id,
          bio: users.bio,
          bioHeld: users.bioHeld,
          bioAiScreenStatus: users.bioAiScreenStatus,
        })
        .from(users)
        .where(eq(users.id, targetId));
      const [row] = forUpdate ? await query.for('update') : await query;
      if (row === undefined) {
        return null;
      }
      return {
        kind,
        target,
        userId: row.id,
        authorId: row.id,
        text: row.bio,
        bioHeld: row.bioHeld,
        aiScreenStatus: screenStatusOf(row.bioAiScreenStatus),
      };
    }
  }
}

/** The words of a comment's post, sent as the comment's context; null when it has none. */
export async function parentCaptionOf(db: Db | Tx, postId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: posts.id, caption: posts.caption })
    .from(posts)
    .where(eq(posts.id, postId));
  return row === undefined ? null : wordsOfPost(db, row);
}

/** The author's status and sign-up time; null when the account is gone. */
export async function authorOf(
  db: Db | Tx,
  userId: string,
): Promise<{ status: 'active' | 'suspended' | 'deleting'; createdAt: Date } | null> {
  const [row] = await db
    .select({ status: users.status, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (row === undefined) {
    return null;
  }
  return { status: oneOf(USER_STATUSES, row.status, 'user status'), createdAt: row.createdAt };
}

/** True when an open hold flag (of `source`, when given) is on the target. */
export async function hasOpenHold(
  db: Db | Tx,
  target: FlagTarget,
  source?: FlagSource,
): Promise<boolean> {
  // index: moderation_flags_target
  const [row] = await db.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from moderation_flags
          where target_type = ${target.targetType} and target_id = ${target.targetId}::uuid
            and field is not distinct from ${target.field}::text
            and verdict = 'hold' and resolved_at is null
            ${source === undefined ? sql`` : sql`and source = ${source}`}
        ) as found`,
    'objects',
  );
  return row?.found === true;
}

/** Resolves the target's open hold flags of `source` as released; returns how many. */
export async function resolveOpenHolds(
  tx: Tx,
  target: FlagTarget,
  source: 'keyword' | 'image',
  now: Date,
): Promise<number> {
  const resolved = await tx.execute<{ id: string }>(
    sql`update moderation_flags set resolved_at = ${now.toISOString()}::timestamptz,
          resolution = 'released'
        where target_type = ${target.targetType} and target_id = ${target.targetId}::uuid
          and field is not distinct from ${target.field}::text
          and source = ${source} and verdict = 'hold' and resolved_at is null
        returning id`,
    'objects',
  );
  return resolved.length;
}

/**
 * Records a verdict of the screen: an `allow` as a resolved row (every automatic release is kept
 * for the admin to sample), a `hold` as an open flag labelled with its category. The reason
 * is the verdict's; the text sent is never stored.
 */
export async function insertAiRow(
  tx: Tx,
  target: FlagTarget,
  verdict: ScreenVerdict,
  now: Date,
): Promise<void> {
  const common = {
    id: newId(),
    targetType: target.targetType,
    targetId: target.targetId,
    field: target.field,
    source: 'ai',
    reason: verdict.reason,
    blurred: false,
    resolvedBy: null,
  };
  if (verdict.decision === 'allow') {
    await tx
      .insert(moderationFlags)
      .values({ ...common, label: null, verdict: 'allow', resolvedAt: now });
    return;
  }
  await tx
    .insert(moderationFlags)
    .values({ ...common, label: verdict.category, verdict: 'hold', resolvedAt: null });
}

// The post's comment counters for one comment, moved by `delta`: the ranked one only for an
// author 7 days old at the comment's time (T-posts).
async function moveCommentCounters(tx: Tx, commentId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts p
        set comment_count = p.comment_count + ${delta},
            ranked_comment_count = p.ranked_comment_count
              + ${delta} * (c.created_at >= u.created_at + interval '7 days')::int
        from comments c join users u on u.id = c.author_id
        where c.id = ${commentId}::uuid and p.id = c.post_id`,
  );
}

/**
 * A `pending` comment goes live, raising its post's counters and queuing `comment_live`; false
 * when it was not pending. Only an admin moves a `held` comment to `live` (CTL-62).
 */
export async function commentToLive(tx: Tx, commentId: string, enqueue: Enqueue): Promise<boolean> {
  const changed = await tx
    .update(comments)
    .set({ status: 'live' })
    .where(and(eq(comments.id, commentId), eq(comments.status, 'pending')))
    .returning({ id: comments.id });
  if (changed.length === 0) {
    return false;
  }
  await moveCommentCounters(tx, commentId, 1);
  await enqueue('notify.event', { event: 'comment_live', commentId }, { tx });
  return true;
}

/** A `pending` or `live` comment is held; a live one's counters fall. False when nothing changed. */
export async function commentToHeld(tx: Tx, commentId: string): Promise<boolean> {
  const [row] = await tx
    .select({ status: comments.status })
    .from(comments)
    .where(eq(comments.id, commentId))
    .for('update');
  if (row === undefined || (row.status !== 'pending' && row.status !== 'live')) {
    return false;
  }
  await tx.update(comments).set({ status: 'held' }).where(eq(comments.id, commentId));
  if (row.status === 'live') {
    await moveCommentCounters(tx, commentId, -1);
  }
  return true;
}

/**
 * A `processing` or `live` post is held; a live repost lowers its original's counters. False when
 * the post was in neither state.
 */
export async function captionToHeld(tx: Tx, postId: string): Promise<boolean> {
  const [row] = await tx
    .select({ status: posts.status, repostOf: posts.repostOf })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update');
  if (row === undefined) {
    return false;
  }
  const status = postStatusOf(row.status);
  if (status === 'processing') {
    return movePost(tx, postId, 'processing', 'held');
  }
  if (status !== 'live') {
    return false;
  }
  const moved = await movePost(tx, postId, 'live', 'held');
  if (moved && row.repostOf !== null) {
    await applyRepostCounter(tx, postId, -1);
  }
  return moved;
}

/** A held bio is shown again, unless another hold flag on it is still open. */
export async function releaseBio(tx: Tx, userId: string): Promise<boolean> {
  const changed = await tx.execute<{ id: string }>(
    sql`update users set bio_held = false
        where id = ${userId}::uuid and bio_held
          and not exists (
            select 1 from moderation_flags f
            where f.target_type = 'user' and f.target_id = ${userId}::uuid and f.field = 'bio'
              and f.verdict = 'hold' and f.resolved_at is null
          )
        returning id`,
    'objects',
  );
  return changed.length > 0;
}

/** The bio is held from others. */
export async function holdBio(tx: Tx, userId: string): Promise<void> {
  await tx.update(users).set({ bioHeld: true }).where(eq(users.id, userId));
}

/** Writes the item's screening status column. */
export async function setScreenStatus(
  tx: Tx,
  item: ScreenItem,
  status: ScreenStatus,
): Promise<void> {
  switch (item.kind) {
    case 'caption':
      await tx.update(posts).set({ aiScreenStatus: status }).where(eq(posts.id, item.postId));
      return;
    case 'comment':
      await tx
        .update(comments)
        .set({ aiScreenStatus: status })
        .where(eq(comments.id, item.commentId));
      return;
    case 'bio':
      await tx.update(users).set({ bioAiScreenStatus: status }).where(eq(users.id, item.userId));
      return;
  }
}
