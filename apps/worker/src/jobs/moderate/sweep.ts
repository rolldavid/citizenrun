import {
  captionWaits,
  decidePost,
  emitEvent,
  markMessageBlocked,
  posts,
  postStatusOf,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { uuidFloor } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { lockAttachment, refuseAttachment } from '../../lib/media/chat-attachment.ts';
import { decideContextOf, failPost } from '../../lib/media/post-media.ts';
import {
  authorOf,
  commentToHeld,
  commentToLive,
  hasOpenHold,
  loadScreenItem,
  releaseBio,
  setScreenStatus,
} from '../../lib/moderation/items.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// J-moderate.sweep (PC04-39): settles, by the keyword decision, text whose screening job
// never finished, and posts and message photos whose media never did, so nothing waits for ever. Each rule takes at
// most 500 ids in id order and handles each in its own transaction, re-checking its condition
// under the row lock; an item counts only when its state changed. Ids are version 7, so
// `id < uuidFloor(t)` means "created before t" on the partial indexes.

const BATCH = 500;
const TEXT_AGE_MS = 2 * 60_000; // PC04-39: text waits 2 minutes
const MEDIA_AGE_MS = 60 * 60_000; // PC04-39: media waits 60 minutes
const PHOTO_AGE_MS = 30 * 60_000; // D-488: a message photo waits 30 minutes
const PHOTO_BATCH = 1_000; // D-488
/** What came with a chat message may be a video, which waits for others to be converted. */
const ATTACHMENT_AGE_MS = 2 * 60 * 60_000;
const ALERT_OVER = 20; // PC04-39: more items than this raise one alert
const ALERT_THROTTLE_SECONDS = 21_600; // J-ops.alert: stuck_items

async function ids(ctx: JobContext, query: ReturnType<typeof sql>): Promise<string[]> {
  const rows = await ctx.db.execute<{ id: string }>(query, 'objects');
  return rows.map((row) => row.id);
}

// Rule 1: a pending comment gets status `error` when it has none, then the keyword decision: held
// under an open keyword flag, otherwise live while its author is active.
async function settleComment(ctx: JobContext, commentId: string): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const item = await loadScreenItem(tx, 'comment', commentId, true);
    if (item?.kind !== 'comment' || item.status !== 'pending') {
      return false;
    }
    if (item.aiScreenStatus === null) {
      await setScreenStatus(tx, item, 'error');
    }
    if (await hasOpenHold(tx, item.target, 'keyword')) {
      return commentToHeld(tx, commentId);
    }
    const author = await authorOf(tx, item.authorId);
    if (author?.status !== 'active') {
      return false;
    }
    return commentToLive(tx, commentId, ctx.enqueue);
  });
}

// Rule 2: a processing post whose media are done gets status `error` while its text gate is still
// closed, then the post decision.
async function settlePost(ctx: JobContext, postId: string): Promise<boolean> {
  const decide = await decideContextOf(ctx);
  return ctx.db.transaction(async (tx: Tx) => {
    const [post] = await tx
      .select({
        id: posts.id,
        status: posts.status,
        authorId: posts.authorId,
        createdAt: posts.createdAt,
        caption: posts.caption,
        aiScreenStatus: posts.aiScreenStatus,
      })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (post === undefined || postStatusOf(post.status) !== 'processing') {
      return false;
    }
    if (post.aiScreenStatus === null && (await captionWaits(tx, post, decide.flags))) {
      await tx.update(posts).set({ aiScreenStatus: 'error' }).where(eq(posts.id, postId));
    }
    const outcome = await decidePost(tx, postId, decide);
    return outcome === 'live' || outcome === 'held';
  });
}

// Rule 3: a processing post with media unfinished after an hour fails, with its cleanup and notice.
async function failStuckPost(ctx: JobContext, postId: string): Promise<boolean> {
  const found = await ctx.db.transaction((tx) => failPost(tx, postId, ctx.enqueue));
  return found === 'processing';
}

// Rule 4: a held bio with no open hold flag and no status is shown again.
async function settleBio(ctx: JobContext, userId: string): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.execute<{ waiting: boolean }>(
      sql`select bio_held and bio_ai_screen_status is null as waiting
          from users where id = ${userId}::uuid for update`,
      'objects',
    );
    if (row?.waiting !== true) {
      return false;
    }
    return releaseBio(tx, userId);
  });
}

// Rule 5: a message photo still processing is blocked, and only its sender hears of it (E-05).
async function blockStuckPhoto(
  ctx: JobContext,
  photo: { id: string; conversation_id: string; sender_id: string },
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const { changed } = await markMessageBlocked(tx, photo.id);
    if (changed) {
      await emitEvent(tx, {
        u: photo.sender_id,
        t: 'message',
        c: photo.conversation_id,
        m: photo.id,
      });
    }
    return changed;
  });
}

// Rule 5 for what a chat carries: its job is lost, so the message is refused.
async function refuseStuckAttachment(ctx: JobContext, id: string): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const target = await lockAttachment(tx, id);
    return target?.state === 'processing' && (await refuseAttachment(tx, target, ctx.now()));
  });
}

async function countActed(
  found: readonly string[],
  act: (id: string) => Promise<boolean>,
): Promise<number> {
  let acted = 0;
  for (const id of found) {
    if (await act(id)) {
      acted += 1;
    }
  }
  return acted;
}

/** J-moderate.sweep, rules 1 to 6. */
export const moderateSweep: JobDefinition<'moderate.sweep'> = {
  name: 'moderate.sweep',
  queue: QUEUE_OPTIONS['moderate.sweep'].queue,
  work: QUEUE_OPTIONS['moderate.sweep'].work,
  async handle(_payload, ctx) {
    const now = ctx.now();
    const textFloor = uuidFloor(new Date(now.getTime() - TEXT_AGE_MS));
    const mediaFloor = uuidFloor(new Date(now.getTime() - MEDIA_AGE_MS));

    // index: comments_pending
    const pendingComments = await ids(
      ctx,
      sql`select id from comments
          where status = 'pending' and id < ${textFloor}::uuid
          order by id limit ${BATCH}`,
    );
    const comments = await countActed(pendingComments, (id) => settleComment(ctx, id));
    await ctx.touch();

    // index: posts_processing
    const processedPosts = await ids(
      ctx,
      sql`select p.id from posts p
          where p.status = 'processing' and p.id < ${textFloor}::uuid
            and not exists (select 1 from post_media m where m.post_id = p.id and m.width is null)
          order by p.id limit ${BATCH}`,
    );
    const settledPosts = await countActed(processedPosts, (id) => settlePost(ctx, id));
    await ctx.touch();

    const stuckPosts = await ids(
      ctx,
      sql`select p.id from posts p
          where p.status = 'processing' and p.id < ${mediaFloor}::uuid
            and exists (select 1 from post_media m where m.post_id = p.id and m.width is null)
          order by p.id limit ${BATCH}`,
    );
    const failedPosts = await countActed(stuckPosts, (id) => failStuckPost(ctx, id));
    await ctx.touch();

    // index: users_bio_held
    const heldBios = await ids(
      ctx,
      sql`select u.id from users u
          where u.bio_held and u.bio_ai_screen_status is null and u.status <> 'deleting'
            and not exists (
              select 1 from moderation_flags f
              where f.target_type = 'user' and f.target_id = u.id and f.field = 'bio'
                and f.verdict = 'hold' and f.resolved_at is null
            )
          order by u.id limit ${BATCH}`,
    );
    const bios = await countActed(heldBios, (id) => settleBio(ctx, id));
    await ctx.touch();

    const photoCutoff = new Date(now.getTime() - PHOTO_AGE_MS);
    // index: messages_media_unsettled
    const stuckPhotos = await ctx.db.execute<{
      id: string;
      conversation_id: string;
      sender_id: string;
    }>(
      sql`select id, conversation_id, sender_id from messages
          where status = 'processing' and media_key is not null
            and created_at < ${photoCutoff.toISOString()}::timestamptz
            and not exists (select 1 from chat_attachments a where a.message_id = messages.id)
          limit ${PHOTO_BATCH}`,
      'objects',
    );
    let photos = 0;
    for (const photo of stuckPhotos) {
      if (await blockStuckPhoto(ctx, photo)) {
        photos += 1;
      }
    }

    // index: chat_attachments_unsettled
    const stuckAttachments = await ids(
      ctx,
      sql`select id from chat_attachments
          where state = 'processing' and object_deleted_at is null
            and created_at < ${new Date(now.getTime() - ATTACHMENT_AGE_MS).toISOString()}::timestamptz
          order by created_at limit ${BATCH}`,
    );
    photos += await countActed(stuckAttachments, (id) => refuseStuckAttachment(ctx, id));

    // Rule 6.
    const count = comments + settledPosts + failedPosts + bios + photos;
    if (count > ALERT_OVER) {
      await ctx.enqueue(
        'ops.alert',
        { kind: 'stuck_items', values: { what: 'moderation', count } },
        { throttle: { seconds: ALERT_THROTTLE_SECONDS, key: 'stuck_items:moderation' } },
      );
    }
    ctx.log.info('moderate.sweep.done', {
      comments,
      posts: settledPosts,
      failedPosts,
      bios,
      photos,
    });
  },
};
