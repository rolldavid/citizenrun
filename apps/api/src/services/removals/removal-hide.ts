import { moderationFlags, postMedia, posts, removalRequests, users } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { RemovalTarget } from './removal-target.ts';

// L-removal-hide: a valid intimate-image request hides its content at once (D-353), in the
// caller's transaction, so the request's insert, the hide and the alert commit together. This
// function never opens or commits a transaction of its own.

export type HideInput = {
  requestId: string;
  target: RemovalTarget | null;
  avatarUserId: string | null;
  now: Date;
};

/** The post a post or post_media target names; null for any other target or a missing media row. */
async function postOf(tx: Tx, target: RemovalTarget): Promise<string | null> {
  if (target.targetType === 'post') {
    return target.targetId;
  }
  if (target.targetType !== 'post_media') {
    return null;
  }
  // index: post_media_pkey
  const [row] = await tx
    .select({ postId: postMedia.postId })
    .from(postMedia)
    .where(eq(postMedia.id, target.targetId))
    .limit(1);
  return row?.postId ?? null;
}

/**
 * Holds a live original post (never a repost or an office share: those carry no media of their
 * own and are decided with the request). `held` from `live` is written directly, not through
 * setPostStatus: an original post moves no counter (INV-61).
 */
async function holdPost(tx: Tx, postId: string, now: Date): Promise<boolean> {
  // index: posts_pkey
  const held = await tx
    .update(posts)
    .set({ status: 'held' })
    .where(and(eq(posts.id, postId), eq(posts.status, 'live'), eq(posts.kind, 'post')))
    .returning({ id: posts.id });
  if (held.length === 0) {
    return false;
  }
  await tx.insert(moderationFlags).values({
    id: newId(),
    targetType: 'post',
    targetId: postId,
    field: null,
    source: 'reports',
    label: 'intimate_image',
    verdict: 'hold',
    blurred: false,
    createdAt: now,
  });
  return true;
}

/**
 * Moves a user's avatar into the pending slot, so others see the default avatar until the
 * decision. An upload waiting in the pending slot is displaced; its objects stay until the
 * account is deleted.
 */
async function holdAvatar(tx: Tx, userId: string, now: Date): Promise<boolean> {
  // index: users_pkey
  const held = await tx
    .update(users)
    .set({ avatarPendingKey: sql`${users.avatarKey}`, avatarKey: null })
    .where(and(eq(users.id, userId), isNotNull(users.avatarKey)))
    .returning({ id: users.id });
  if (held.length === 0) {
    return false;
  }
  await tx.insert(moderationFlags).values({
    id: newId(),
    targetType: 'user',
    targetId: userId,
    field: 'avatar',
    source: 'reports',
    label: 'intimate_image',
    verdict: 'hold',
    blurred: false,
    createdAt: now,
  });
  return true;
}

/** Hides the content of a valid intimate-image request at once; returns whether anything was hidden. */
export async function hideForIntimateImageRequest(tx: Tx, input: HideInput): Promise<boolean> {
  let hidden = false;
  if (input.target !== null) {
    const postId = await postOf(tx, input.target);
    hidden = postId !== null && (await holdPost(tx, postId, input.now));
  } else if (input.avatarUserId !== null) {
    hidden = await holdAvatar(tx, input.avatarUserId, input.now);
  }
  if (hidden) {
    // index: removal_requests_pkey
    await tx
      .update(removalRequests)
      .set({ hiddenAt: input.now })
      .where(eq(removalRequests.id, input.requestId));
  }
  return hidden;
}
