import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { postMedia, posts } from '../schema/social.ts';
import { applyRepostCounter } from './decide-post.ts';

// The one deletion of a post and of a comment: what their author does in the app, what an admin does
// at the author's request, and what a restore does again. The rows go, and with them the words.

/**
 * Deletes a post whose row the caller has locked: a live repost first leaves its original's counters;
 * media rows, tags, likes, comments and the reposts of it go with the row; the objects are
 * J-uploads.cleanup's to delete.
 */
export async function erasePost(
  tx: Tx,
  post: { id: string; status: string; repostOf: string | null },
  enqueue: Enqueue,
): Promise<void> {
  // index: post_media_position_key (post prefix)
  const media = await tx
    .select({ uploadId: postMedia.uploadId })
    .from(postMedia)
    .where(eq(postMedia.postId, post.id));
  if (post.status === 'live' && post.repostOf !== null) {
    await applyRepostCounter(tx, post.id, -1);
  }
  await tx.delete(posts).where(eq(posts.id, post.id));
  if (media.length > 0) {
    const uploadIds = media.flatMap((row) => (row.uploadId === null ? [] : [row.uploadId]));
    await enqueue('uploads.cleanup', { scope: 'post', postId: post.id, uploadIds }, { tx });
  }
}

/**
 * Deletes a comment and its replies in one statement: the post's counters fall by the live rows
 * deleted, the ranked one by those whose author's account was 7 days old at the time.
 */
export async function eraseComment(
  db: Pick<Tx, 'execute'>,
  comment: { id: string; postId: string },
): Promise<void> {
  // index: comments primary key; comments_parent
  await db.execute(
    sql`with del as (
          delete from comments where id = ${comment.id}::uuid or parent_id = ${comment.id}::uuid
          returning status, author_id, created_at
        ),
        s as (
          select count(*) filter (where d.status = 'live')::int as live,
                 count(*) filter (where d.status = 'live'
                   and d.created_at >= u.created_at + interval '7 days')::int as ranked
          from del d join users u on u.id = d.author_id
        )
        update posts p
        set comment_count = p.comment_count - s.live,
            ranked_comment_count = p.ranked_comment_count - s.ranked
        from s
        where p.id = ${comment.postId}::uuid and s.live > 0`,
  );
}
