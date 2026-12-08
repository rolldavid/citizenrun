import { ownPost, posts, users, visiblePost } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// Which post a comment belongs to: comments sent to a repost's id are stored against the
// original (E-CMT-01 step 1, E-CMT-02 step 1).

/** The effective post: the original of a repost. */
export type CommentPost = { id: string; authorId: string };

const p = alias(posts, 'p');
const au = alias(users, 'au');
const o = alias(posts, 'o');

async function loadPost(db: Db | Tx, postId: string, admitted: SQL): Promise<CommentPost | null> {
  // index: posts primary key
  const [row] = await db
    .select({
      id: p.id,
      authorId: p.authorId,
      repostOf: p.repostOf,
      originalAuthorId: o.authorId,
    })
    .from(p)
    .innerJoin(au, eq(au.id, p.authorId))
    .leftJoin(o, eq(o.id, p.repostOf))
    .where(and(eq(p.id, postId), admitted));
  if (row === undefined) {
    return null;
  }
  return { id: row.repostOf ?? row.id, authorId: row.originalAuthorId ?? row.authorId };
}

/** For reading: the post passes visiblePost or ownPost. */
export function postForReading(
  db: Db | Tx,
  viewerId: string | null,
  postId: string,
): Promise<CommentPost | null> {
  const admitted = or(visiblePost(viewerId, p, au), ownPost(viewerId, p));
  return loadPost(db, postId, admitted ?? sql`(false)`);
}

/** For writing: the post passes visiblePost, or it is the viewer's own live post. */
export function postForCommenting(
  db: Db | Tx,
  viewerId: string,
  postId: string,
): Promise<CommentPost | null> {
  const ownLive = sql`(${p.authorId} = ${viewerId} and ${p.status} = 'live')`;
  const admitted = or(visiblePost(viewerId, p, au), ownLive);
  return loadPost(db, postId, admitted ?? sql`(false)`);
}
