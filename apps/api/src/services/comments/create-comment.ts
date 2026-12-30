import { comments, moderationFlags, visibleComment } from '@citizenrun/db';
import { ApiError, newId } from '@citizenrun/shared';
import type { CommentView, CreateCommentBody } from '@citizenrun/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { rankedDelta } from '../limits/ranked.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { requireFeedOpen, requireSwitch } from '../moderation/switches.ts';
import { gateText } from '../moderation/text-gate.ts';
import { buildCommentViews, c, cu } from './comment-view.ts';
import type { CommentRow } from './comment-view.ts';
import { postForCommenting } from './post-access.ts';

// E-CMT-02: a comment or a reply. It goes `pending` when the text gate asks for a screen and
// `live` otherwise (D-288); a live comment moves the post's counters and raises `comment_live`
// in the insert's transaction. The body is never logged.

/** The commenter and the account age the gate and the daily limit read. */
export type CommentAuthor = { userId: string; createdAt: Date };

// D-288: the release job's start, in seconds after the insert.
const RELEASE_AFTER_SECONDS = 10;

async function requireParent(
  deps: Deps,
  viewerId: string,
  postId: string,
  parentId: string,
): Promise<void> {
  // index: comments primary key
  const [parent] = await deps.db
    .select({ id: c.id })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(
      and(
        eq(c.id, parentId),
        eq(c.postId, postId),
        isNull(c.parentId),
        visibleComment(viewerId, c, cu),
      ),
    );
  if (parent === undefined) {
    throw new ApiError('invalid_parent');
  }
}

/** E-CMT-02: stores the comment on the effective post and answers its CommentView. */
export async function createComment(
  deps: Deps,
  viewer: CommentAuthor,
  postId: string,
  body: CreateCommentBody,
): Promise<CommentView> {
  requireFeedOpen('posting_paused');
  const now = deps.clock.now();
  const post = await postForCommenting(deps, viewer.userId, postId);
  if (post === null) {
    throw new ApiError('not_found');
  }
  const parentId = body.parentId ?? null;
  if (parentId !== null) {
    await requireParent(deps, viewer.userId, post.id, parentId);
  }

  await requireSwitch(deps, 'posting_open', 'posting_paused');
  const text = normalizeSocialText(body.body);
  if (text === null) {
    throw new ApiError('invalid_request', { fields: { body: 'too_short' } });
  }
  const gate = await gateText(deps.db, {
    kind: 'comment',
    text,
    author: { id: viewer.userId, createdAt: viewer.createdAt },
    now,
  });
  const allowed = await checkDailyLimit(deps.db, 'comments', viewer, now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }

  const row: CommentRow = {
    id: newId(),
    postId: post.id,
    authorId: viewer.userId,
    parentId,
    body: text,
    status: gate.needsScreen ? 'pending' : 'live',
    createdAt: now,
  };
  const enqueue = enqueueOf(deps);
  await deps.db.transaction(async (tx) => {
    await tx.insert(comments).values(row);
    if (gate.keywordList !== null) {
      await tx.insert(moderationFlags).values({
        id: newId(),
        targetType: 'comment',
        targetId: row.id,
        field: null,
        source: 'keyword',
        label: gate.keywordList,
        verdict: 'hold',
        createdAt: now,
      });
    }
    if (row.status === 'live') {
      // index: posts primary key; users_pkey
      await tx.execute(
        sql`update posts p
            set comment_count = p.comment_count + 1,
                ranked_comment_count = p.ranked_comment_count
                  + ${rankedDelta(sql`${now}::timestamptz`, sql`u.created_at`)}
            from users u
            where p.id = ${post.id} and u.id = ${viewer.userId}`,
      );
      // J-notify.event writes `comment` or `reply`, never to the commenter (PC3C-45).
      await enqueue('notify.event', { event: 'comment_live', commentId: row.id }, { tx });
      return;
    }
    const reason = gate.keywordList === null ? 'new_account' : 'keyword';
    await enqueue('moderate.text', { kind: 'comment', targetId: row.id, reason }, { tx });
    if (reason === 'new_account') {
      // The job that sets the comment live moves the counters and raises the event.
      await enqueue(
        'moderate.release',
        { kind: 'comment', targetId: row.id },
        { tx, startAfter: RELEASE_AFTER_SECONDS },
      );
    }
  });

  const [view] = await buildCommentViews(
    deps.db,
    viewer.userId,
    { rows: [row], postAuthorId: post.authorId, withReplies: false },
    { ...civicReadContextOf(deps), now },
  );
  if (view === undefined) {
    throw new Error('The new comment has no author summary.');
  }
  return view;
}
