import type { Logger } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { FlagReader } from '../flags.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { users } from '../schema/accounts.ts';
import { posts } from '../schema/social.ts';
import { movePost, postStatusOf } from './post-status.ts';
import { wordsOfPost } from './post-words.ts';

// The post decision of J-media.process (step 12): after a medium or the caption's screen settles,
// the post goes live, is held, or waits. Every job that settles a part of a post calls it inside
// its own transaction, and the API where the post is made of files that are finished already.

export type DecideContext = {
  now: Date;
  log: Logger;
  enqueue: Enqueue;
  flags: Pick<FlagReader, 'isOn'>;
  platform?: 'ios' | 'android' | 'web';
};
export type DecideOutcome = 'live' | 'held' | 'waiting' | 'not_ready' | 'settled';

/** 04's repost counter statement with $2 = delta (T-posts: the ranked counter needs an account 7 days old). */
export async function applyRepostCounter(tx: Tx, repostId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts o
        set repost_count = o.repost_count + ${delta},
            ranked_repost_count = o.ranked_repost_count + ${delta} * (r.created_at >= au.created_at + interval '7 days')::int
        from posts r join users au on au.id = r.author_id
        where r.id = ${repostId}::uuid and o.id = r.repost_of`,
  );
}

/**
 * True when the post's words, its caption and those of its slides, wait for a verdict: the author
 * was under 7 days old at posts.created_at and ai_screening_on is on (D-288, D-076; no consent
 * check, Changed 2026-11-28 by D-900). A post with no words waits for nothing.
 */
export async function captionWaits(
  tx: Tx,
  post: { id: string; authorId: string; createdAt: Date; caption: string | null },
  flags: Pick<FlagReader, 'isOn'>,
): Promise<boolean> {
  if ((await wordsOfPost(tx, post)) === null) {
    return false;
  }
  const [row] = await tx.execute<{ young: boolean }>(
    sql`select ${post.createdAt.toISOString()}::timestamptz < u.created_at + interval '7 days' as young
        from users u where u.id = ${post.authorId}::uuid`,
    'objects',
  );
  if (row?.young !== true) {
    return false;
  }
  return flags.isOn('ai_screening_on');
}

async function anyUnfinishedMedia(tx: Tx, postId: string): Promise<boolean> {
  const [row] = await tx.execute<{ found: boolean }>(
    sql`select exists (select 1 from post_media where post_id = ${postId}::uuid and width is null) as found`,
    'objects',
  );
  return row?.found === true;
}

async function anyOpenHold(tx: Tx, postId: string): Promise<boolean> {
  // index: moderation_flags_target
  const [row] = await tx.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from moderation_flags f
          where f.verdict = 'hold' and f.resolved_at is null
            and ((f.target_type = 'post' and f.target_id = ${postId}::uuid)
              or (f.target_type = 'post_media'
                  and f.target_id in (select id from post_media where post_id = ${postId}::uuid)))
        ) as found`,
    'objects',
  );
  return row?.found === true;
}

/**
 * Decides one post inside the caller's transaction, locking it first: `settled` when it is gone
 * or neither processing nor held; `not_ready` while a medium is unfinished; `held` under an open
 * hold; `live` when the text gate is open and the author is active (raising a repost's original's
 * counters, or queuing `post_live`); otherwise `waiting`. It never moves a live post.
 */
export async function decidePost(
  tx: Tx,
  postId: string,
  ctx: DecideContext,
): Promise<DecideOutcome> {
  const [post] = await tx
    .select({
      id: posts.id,
      authorId: posts.authorId,
      status: posts.status,
      caption: posts.caption,
      aiScreenStatus: posts.aiScreenStatus,
      repostOf: posts.repostOf,
      createdAt: posts.createdAt,
    })
    .from(posts)
    .where(eq(posts.id, postId))
    .for('update');
  if (post === undefined) {
    return 'settled';
  }
  const status = postStatusOf(post.status);
  // An admin's decision settles held posts by resolving their flags first.
  if (status !== 'processing' && status !== 'held') {
    return 'settled';
  }
  // Another job decides once its medium is done.
  if (await anyUnfinishedMedia(tx, postId)) {
    return 'not_ready';
  }
  if (await anyOpenHold(tx, postId)) {
    if (status === 'processing') {
      await movePost(tx, postId, 'processing', 'held');
    }
    return 'held';
  }
  const gateOpen = post.aiScreenStatus !== null || !(await captionWaits(tx, post, ctx.flags));
  // CTL-61: content goes live only while its author is active.
  const [author] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, post.authorId));
  if (!gateOpen || author?.status !== 'active') {
    return 'waiting';
  }
  await movePost(tx, postId, status, 'live');
  if (post.repostOf !== null) {
    await applyRepostCounter(tx, postId, 1);
    await ctx.enqueue('notify.event', { event: 'repost', repostId: postId }, { tx });
  } else {
    await ctx.enqueue('notify.event', { event: 'post_live', postId }, { tx });
  }
  ctx.log.info('media.done', {
    postId,
    latencyMs: ctx.now.getTime() - post.createdAt.getTime(),
    ...(ctx.platform === undefined ? {} : { platform: ctx.platform }),
  });
  return 'live';
}
