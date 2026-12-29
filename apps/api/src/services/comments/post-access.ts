import { feedOpen, ownPost, posts, users, visiblePost } from '@citizenrun/db';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import { shareRefOf } from '../posts/post-view.ts';
import { shareIsGone } from '../shares/read-share.ts';

// Which post a comment belongs to: comments sent to a repost's id are stored against the
// original (E-CMT-01 step 1, E-CMT-02 step 1). A share that is not shown, because its thing is no longer
// in the record, has no comments to read or to write for anyone but its author (D-1160).

/** The effective post: the original of a repost. */
export type CommentPost = { id: string; authorId: string };

const p = alias(posts, 'p');
const au = alias(users, 'au');
const o = alias(posts, 'o');

async function loadPost(
  deps: Deps,
  viewerId: string | null,
  postId: string,
  admitted: SQL,
): Promise<CommentPost | null> {
  // index: posts primary key
  const [row] = await deps.db
    .select({
      id: p.id,
      authorId: p.authorId,
      repostOf: p.repostOf,
      originalAuthorId: o.authorId,
      kind: p.kind,
      sharedOfficeId: p.sharedOfficeId,
      shareType: p.shareType,
      shareKey: p.shareKey,
      sharePersonId: p.sharePersonId,
      shareDigest: p.shareDigest,
    })
    .from(p)
    .innerJoin(au, eq(au.id, p.authorId))
    .leftJoin(o, eq(o.id, p.repostOf))
    .where(and(eq(p.id, postId), admitted));
  if (row === undefined) {
    return null;
  }
  const share = shareRefOf(row);
  if (share !== null && row.authorId !== viewerId && (await shareIsGone(deps, share))) {
    return null;
  }
  return { id: row.repostOf ?? row.id, authorId: row.originalAuthorId ?? row.authorId };
}

/** For reading: the post passes visiblePost or ownPost; without the feed, ownPost alone. */
export function postForReading(
  deps: Deps,
  viewerId: string | null,
  postId: string,
): Promise<CommentPost | null> {
  const admitted = feedOpen()
    ? or(visiblePost(viewerId, p, au), ownPost(viewerId, p))
    : and(ownPost(viewerId, p), isNull(p.repostOf));
  return loadPost(deps, viewerId, postId, admitted ?? sql`(false)`);
}

/** For writing: the post passes visiblePost, or it is the viewer's own live post. */
export function postForCommenting(
  deps: Deps,
  viewerId: string,
  postId: string,
): Promise<CommentPost | null> {
  const ownLive = sql`(${p.authorId} = ${viewerId} and ${p.status} = 'live')`;
  const admitted = or(visiblePost(viewerId, p, au), ownLive);
  return loadPost(deps, viewerId, postId, admitted ?? sql`(false)`);
}
