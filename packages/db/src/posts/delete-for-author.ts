import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { insertAdminAction } from '../admin-actions.ts';
import type { Tx } from '../client.ts';
import { legalHoldMade } from '../legal-hold-made.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { eraseComment, erasePost } from './erase.ts';

// The deletion of one earlier post or comment that its author asked the support address for, as the
// privacy policy promises (D-1176). An admin does it; the outcome is the author's own deletion.

export type AuthorDeletionTarget = { type: 'post' | 'comment'; id: string };

/** The `admin_actions.action` each deletion is written as. */
export const AUTHOR_DELETION_ACTIONS = { post: 'post.delete', comment: 'comment.delete' } as const;

/**
 * Why nothing was deleted. `not_found`: there is no such row, so also after a first call;
 * `not_the_author`: it is somebody else's. The others keep what is still needed: `legal_hold`, active
 * or asked for, also when its job failed; `open_report`; `open_request`, a removal request that is not decided. For these
 * `of` says whether it lies on the item `itself` or on something that would go with it, `attached`: a
 * reply, a comment or a repost.
 */
export type AuthorDeletionRefusal =
  | { deleted: false; reason: 'not_found' | 'not_the_author' }
  | {
      deleted: false;
      reason: 'legal_hold' | 'open_report' | 'open_request';
      of: 'itself' | 'attached';
    };

export type AuthorDeletion = { deleted: true; adminActionId: string } | AuthorDeletionRefusal;

type Target = { author_id: string; status: string; repost_of: string | null; post_id: string };

async function readTarget(tx: Tx, target: AuthorDeletionTarget): Promise<Target | undefined> {
  // index: posts_pkey, comments_pkey
  const [row] = await tx.execute<Target>(
    target.type === 'post'
      ? sql`select author_id, status, repost_of, id as post_id from posts
            where id = ${target.id}::uuid`
      : sql`select author_id, status, null::uuid as repost_of, post_id from comments
            where id = ${target.id}::uuid`,
    'objects',
  );
  return row;
}

/** `gone_posts` and `gone_comments`: the item and every repost, comment and reply that goes with it. */
function goneWith(target: AuthorDeletionTarget): SQL {
  const id = sql`${target.id}::uuid`;
  // index: posts_repost_of, comments_post, comments_parent
  return sql`gone_posts as (
          select id, author_id from posts where ${target.type === 'post'}::boolean and id = ${id}
          union
          select p.id, p.author_id from posts p join gone_posts g on p.repost_of = g.id
        ), gone_comments as (
          (select id, author_id from comments where ${target.type === 'comment'}::boolean and id = ${id}
           union
           select c.id, c.author_id from comments c join gone_posts g on c.post_id = g.id)
          union
          select c.id, c.author_id from comments c join gone_comments g on c.parent_id = g.id
        )`;
}

/**
 * Locks everything that would be deleted, and its authors against a hold of their account. A comment
 * comes before its post and a repost before its original, the order in which a report or a decision
 * takes them, whose counters they lower. Again until a pass finds no more than the one before: the
 * rows then locked let no comment, reply or repost be added.
 */
async function lockAll(tx: Tx, target: AuthorDeletionTarget): Promise<void> {
  const gone = goneWith(target);
  let locked = -1;
  for (;;) {
    await tx.execute(
      sql`with recursive ${gone}
          select u.id from users u
          where u.id in (select author_id from gone_posts union select author_id from gone_comments)
          order by u.id for share of u`,
      'objects',
    );
    const comments = await tx.execute(
      sql`with recursive ${gone}
          select c.id from comments c where c.id in (select id from gone_comments)
          order by c.id for update of c`,
      'objects',
    );
    const posts = await tx.execute(
      sql`with recursive ${gone}
          select p.id from posts p where p.id in (select id from gone_posts)
          order by p.id = ${target.id}::uuid, p.id for update of p`,
      'objects',
    );
    const found = comments.length + posts.length;
    if (found === locked) {
      return;
    }
    locked = found;
  }
}

type Needed = Extract<AuthorDeletionRefusal, { of: string }>;

/** What still needs the item or something that goes with it; a hold before a report before a request. */
async function neededFor(tx: Tx, target: AuthorDeletionTarget): Promise<Needed | null> {
  const id = sql`${target.id}::uuid`;
  // index: post_media_position_key, legal_holds_target, admin_actions_target, reports_target,
  // removal_requests_queue
  const [row] = await tx.execute<{ reason: Needed['reason']; itself: boolean }>(
    sql`with recursive ${goneWith(target)}, gone(type, id, itself) as (
          select 'post', id, id = ${id} from gone_posts
          union all
          select 'post_media', m.id, g.id = ${id}
            from post_media m join gone_posts g on m.post_id = g.id
          union all
          select 'comment', id, id = ${id} from gone_comments
        ), held(type, id, itself) as (
          -- A hold of an account keeps what the account wrote.
          select type, id, itself from gone
          union all
          select 'user', author_id, id = ${id} from gone_posts
          union all
          select 'user', author_id, id = ${id} from gone_comments
        ), needed(rank, reason, itself) as (
          select 1, 'legal_hold', i.itself from held i
            join legal_holds h on h.target_type = i.type and h.target_id = i.id
              and h.status = 'active'
          union all
          select 1, 'legal_hold', i.itself from held i
            join pgboss.job j on j.name = 'legal.hold' and j.state <> 'completed'
              and (j.data ->> 'targetId')::uuid = i.id
          union all
          -- Asked for by an admin and not made: its job may have failed for good, or be forgotten.
          select 1, 'legal_hold', i.itself from held i
            join admin_actions a on a.target ->> 'type' = i.type and a.target ->> 'id' = i.id::text
              and a.action = 'legal_hold.request'
              and not ${legalHoldMade({
                holdId: sql`a.target ->> 'hold_id'`,
                type: sql`a.target ->> 'type'`,
                id: sql`a.target ->> 'id'`,
                at: sql`a.created_at`,
              })}
          union all
          select 2, 'open_report', i.itself from gone i
            join reports r on r.target_type = i.type and r.target_id = i.id and r.status = 'open'
          union all
          select 3, 'open_request', i.itself from gone i
            join removal_requests q on q.target_type = i.type and q.target_id = i.id
              and q.status = 'open'
        )
        select reason, itself from needed order by rank, itself desc limit 1`,
    'objects',
  );
  return row === undefined
    ? null
    : { deleted: false, reason: row.reason, of: row.itself ? 'itself' : 'attached' };
}

/**
 * Deletes one post or one comment for good, at the request of its author, inside the caller's
 * transaction: the row and all that hangs on it, the counters, the media objects through
 * J-uploads.cleanup, the audit row (ids and the reason only) and the replay entry that deletes it again
 * after a restore. `authorId` is the account the request came from. Whatever its status, a removed
 * item too. A refusal is an answer, not an error, and has written nothing. The transaction is read
 * committed, the default: the refusals must see what was committed while it waited. Logs nothing.
 */
export async function deleteForAuthor(
  tx: Tx,
  input: { adminId: string; authorId: string; target: AuthorDeletionTarget },
  ctx: { enqueue: Enqueue },
): Promise<AuthorDeletion> {
  const { target } = input;
  const first = await readTarget(tx, target);
  if (first === undefined) {
    return { deleted: false, reason: 'not_found' };
  }
  if (first.author_id !== input.authorId) {
    return { deleted: false, reason: 'not_the_author' };
  }
  // Everything from here is read under the locks: whoever wrote a report, a request or a hold with
  // `lockItem` is seen, and whoever comes later finds the item gone.
  await lockAll(tx, target);
  const row = await readTarget(tx, target);
  if (row === undefined) {
    return { deleted: false, reason: 'not_found' };
  }
  const needed = await neededFor(tx, target);
  if (needed !== null) {
    return needed;
  }
  const adminActionId = await insertAdminAction(tx, {
    adminId: input.adminId,
    action: AUTHOR_DELETION_ACTIONS[target.type],
    target: { type: target.type, id: target.id, reason: 'author_request' },
  });
  if (target.type === 'post') {
    await erasePost(
      tx,
      { id: target.id, status: row.status, repostOf: row.repost_of },
      ctx.enqueue,
    );
  } else {
    await eraseComment(tx, { id: target.id, postId: row.post_id });
  }
  await ctx.enqueue(
    'replay.log',
    {
      kind: target.type === 'post' ? 'post_deleted' : 'comment_deleted',
      targetId: target.id,
      adminActionId,
      reason: null,
    },
    { tx },
  );
  return { deleted: true, adminActionId };
}
