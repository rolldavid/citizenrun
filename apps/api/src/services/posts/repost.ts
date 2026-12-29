import {
  activeOffices,
  feedOpen,
  moderationFlags,
  offices,
  posts,
  users,
  visiblePost,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { ApiError, newId } from '@citizenrun/shared';
import type { PostView, ShareType } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { requireFeedOpen, requireSwitch } from '../moderation/switches.ts';
import { gateText } from '../moderation/text-gate.ts';
import type { KeywordListName } from '../moderation/text-gate.ts';
import { earlierShare } from '../shares/earlier-share.ts';
import { RELEASE_AFTER_SECONDS } from './create-post.ts';
import { loadPostViews, postViewContextOf } from './post-view.ts';
import { moveRepostCounters } from './repost-counters.ts';

// E-POST-07 to E-POST-09: reposts and office shares. A repost is one row per user and original
// (posts_one_repost), a share one per user and office (posts_one_share). A row inserted live moves
// the original's counters and raises the `repost` event in its transaction; a row whose note waits
// for screening does neither until decidePost sets it live (D-288). Notes are never logged
// and never put in a job payload.

export type RepostResult = { created: boolean; post: PostView };

/** What one insert of a repost or a share writes. */
export type RepostWrite =
  | { kind: 'repost'; originalId: string }
  | { kind: 'share'; officeId: string }
  // Every shared thing but an office (posts_one_shared_thing, D-1160).
  | {
      kind: 'thing';
      type: Exclude<ShareType, 'office'>;
      key: string;
      personId: string | null;
      officeId: string | null;
      digest: string;
    };

/** The viewer's view of a row they own. */
export async function ownView(
  deps: Deps,
  viewerId: string,
  id: string,
  now: Date,
): Promise<PostView> {
  const views = await loadPostViews(deps.db, viewerId, [id], await postViewContextOf(deps, now));
  const view = views.get(id);
  if (view === undefined) {
    throw new Error('A stored repost has no view.');
  }
  return view;
}

/** The viewer's repost of `originalId`, or null (posts_one_repost). */
async function existingRepost(
  deps: Deps,
  viewerId: string,
  originalId: string,
): Promise<string | null> {
  // index: posts_one_repost
  const [row] = await deps.db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.authorId, viewerId), eq(posts.repostOf, originalId)));
  return row?.id ?? null;
}

/** What a share's row takes beside its write: the client's id, and the earlier share it stands for. */
export type ShareRow = { id?: string; replacesId?: string | null };

/**
 * E-POST-07 step 4 and step 5 for a repost or a share: the switch, the text gate, the daily limit,
 * then one transaction, which first deletes the share the new one replaces. Returns the new row's id,
 * or null when a concurrent repeat inserted first; the replaced share then stays.
 */
export async function insertRepostRow(
  deps: Deps,
  viewer: Viewer,
  write: RepostWrite,
  rawNote: string | null,
  now: Date,
  share: ShareRow = {},
): Promise<string | null> {
  await requireSwitch(deps, 'posting_open', 'posting_paused');
  const note = normalizeSocialText(rawNote);
  const db = deps.db;
  const gate =
    note === null
      ? { keywordList: null, needsScreen: false }
      : await gateText(db, {
          kind: 'note',
          text: note,
          author: { id: viewer.userId, createdAt: viewer.createdAt },
          now,
        });
  // The posts limit counts reposts and office shares (PC3C-10).
  const allowed = await checkDailyLimit(db, 'posts', viewer, now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }
  const replacesId = share.replacesId ?? null;
  const insert: RepostInsert = {
    ...(share.id === undefined ? {} : { id: share.id }),
    viewerId: viewer.userId,
    write,
    note,
    keywordList: gate.keywordList,
    needsScreen: gate.needsScreen,
    now,
  };
  if (replacesId === null) {
    return db.transaction((tx) => insertRepostInTx(tx, deps, insert));
  }
  try {
    return await db.transaction(async (tx) => {
      // As the author deletes a post (E-POST-03): its likes and comments go with it, and a share has no
      // file and no original whose counter it moved.
      // index: posts primary key
      await tx
        .delete(posts)
        .where(and(eq(posts.id, replacesId), eq(posts.authorId, viewer.userId)));
      const id = await insertRepostInTx(tx, deps, insert);
      if (id === null) {
        throw new NothingInserted();
      }
      return id;
    });
  } catch (error) {
    if (error instanceof NothingInserted) {
      return null;
    }
    throw error;
  }
}

/** Takes the deletion of the replaced share back when no new one came in its place. */
class NothingInserted extends Error {}

/** Step 5's insert of a repost or a share. */
export type RepostInsert = {
  /** The id the client sent; a new one when left out. */
  id?: string;
  viewerId: string;
  write: RepostWrite;
  note: string | null;
  keywordList: KeywordListName | null;
  needsScreen: boolean;
  now: Date;
};

type RowValues = {
  id: string;
  authorId: string;
  kind: string;
  caption: string | null;
  status: string;
  createdAt: Date;
};

/** The insert itself; no row when the viewer's own already exists, or the id a client sent does. */
async function insertRow(
  tx: Tx,
  values: RowValues,
  write: RepostWrite,
  clientId: boolean,
): Promise<{ id: string }[]> {
  // The conflict targets name the partial unique indexes with their predicates; beside a client's id
  // its own key may conflict as well, so none is named.
  switch (write.kind) {
    case 'repost':
      return tx
        .insert(posts)
        .values({ ...values, repostOf: write.originalId })
        .onConflictDoNothing({
          target: [posts.authorId, posts.repostOf],
          where: sql`${posts.repostOf} is not null`,
        })
        .returning({ id: posts.id });
    case 'share':
      return tx
        .insert(posts)
        .values({ ...values, sharedOfficeId: write.officeId })
        .onConflictDoNothing(
          clientId
            ? undefined
            : {
                target: [posts.authorId, posts.sharedOfficeId],
                where: sql`${posts.sharedOfficeId} is not null`,
              },
        )
        .returning({ id: posts.id });
    case 'thing':
      return tx
        .insert(posts)
        .values({
          ...values,
          kind: 'share',
          shareType: write.type,
          shareKey: write.key,
          sharePersonId: write.personId,
          shareOfficeId: write.officeId,
          shareDigest: write.digest,
        })
        .onConflictDoNothing()
        .returning({ id: posts.id });
  }
}

/**
 * E-POST-07 step 5 inside the caller's transaction: the row, a keyword flag, the screening jobs, or
 * for a live repost the counters and the `repost` event. Returns the new id, or null when the
 * viewer's row already exists.
 */
export async function insertRepostInTx(
  tx: Tx,
  deps: Deps,
  input: RepostInsert,
): Promise<string | null> {
  const { viewerId, write, note, keywordList, needsScreen, now } = input;
  const enqueue = enqueueOf(deps);
  const id = input.id ?? newId();
  const status = needsScreen ? 'processing' : 'live';
  const values = {
    id,
    authorId: viewerId,
    kind: 'repost',
    caption: note,
    status,
    createdAt: now,
  };
  const inserted = await insertRow(tx, values, write, input.id !== undefined);
  if (inserted.length === 0) {
    return null;
  }
  if (keywordList !== null) {
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'post',
      targetId: id,
      field: 'caption',
      source: 'keyword',
      label: keywordList,
      verdict: 'hold',
      createdAt: now,
    });
  }
  if (needsScreen) {
    // The note is screened as a caption; the payloads hold the row's id only.
    const reason = keywordList !== null ? 'keyword' : 'new_account';
    await enqueue('moderate.text', { kind: 'caption', targetId: id, reason }, { tx });
    if (reason === 'new_account') {
      await enqueue(
        'moderate.release',
        { kind: 'caption', targetId: id },
        { tx, startAfter: RELEASE_AFTER_SECONDS },
      );
    }
    return id;
  }
  if (write.kind === 'repost') {
    // A share has no original: no counter moves and nobody is told.
    await moveRepostCounters(tx, id, 1);
    await enqueue('notify.event', { event: 'repost', repostId: id }, { tx });
  }
  return id;
}

/** E-POST-07. */
export async function repostPost(
  deps: Deps,
  viewer: Viewer,
  postId: string,
  note: string | null,
): Promise<RepostResult> {
  requireFeedOpen('posting_paused');
  const now = deps.clock.now();
  const viewerId = viewer.userId;
  // 1. The post, as the viewer may see it: a block either way, a held or removed original behind a
  //    repost and the viewer's own processing post all answer as missing.
  // index: posts primary key; users primary key
  const [post] = await deps.db
    .select({
      id: posts.id,
      kind: posts.kind,
      repostOf: posts.repostOf,
      sharedOfficeId: posts.sharedOfficeId,
    })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(eq(posts.id, postId), visiblePost(viewerId, posts, users)));
  if (post === undefined) {
    throw new ApiError('not_found');
  }
  // 2. A share is shared again as the thing it names (PC3C-21, D-1160); one's own post and an original
  //    that is not live are refused.
  if (post.sharedOfficeId !== null || post.kind === 'share') {
    throw new ApiError('repost_not_allowed');
  }
  const originalId = post.repostOf ?? post.id;
  // index: posts primary key
  const [original] = await deps.db
    .select({ authorId: posts.authorId, status: posts.status })
    .from(posts)
    .where(eq(posts.id, originalId));
  if (original === undefined) {
    throw new ApiError('not_found');
  }
  if (original.authorId === viewerId || original.status !== 'live') {
    throw new ApiError('repost_not_allowed');
  }
  // 3. One repost per user and original.
  const existing = await existingRepost(deps, viewerId, originalId);
  if (existing !== null) {
    return { created: false, post: await ownView(deps, viewerId, existing, now) };
  }
  // 4 and 5.
  const id = await insertRepostRow(deps, viewer, { kind: 'repost', originalId }, note, now);
  if (id === null) {
    // A concurrent repeat inserted first: answer as step 3.
    const raced = await existingRepost(deps, viewerId, originalId);
    if (raced === null) {
      throw new Error('A repost that conflicted on insert is gone.');
    }
    return { created: false, post: await ownView(deps, viewerId, raced, now) };
  }
  // 6.
  return { created: true, post: await ownView(deps, viewerId, id, now) };
}

/** E-POST-08. */
export async function unrepostPost(
  deps: Deps,
  viewer: Viewer,
  postId: string,
): Promise<{ reposted: false; repostCount: number }> {
  const viewerId = viewer.userId;
  // 1. The original, without the visibility test.
  // index: posts primary key
  const [post] = await deps.db
    .select({ id: posts.id, repostOf: posts.repostOf })
    .from(posts)
    .where(eq(posts.id, postId));
  if (post === undefined) {
    throw new ApiError('not_found');
  }
  const originalId = post.repostOf ?? post.id;
  // 2. One transaction; the counters move before the delete, which the statement joins.
  return deps.db.transaction(async (tx) => {
    // index: posts_one_repost
    const [repost] = await tx
      .select({ id: posts.id, status: posts.status })
      .from(posts)
      .where(and(eq(posts.authorId, viewerId), eq(posts.repostOf, originalId)))
      .for('update');
    if (repost !== undefined) {
      if (repost.status === 'live') {
        await moveRepostCounters(tx, repost.id, -1);
      }
      await tx.delete(posts).where(eq(posts.id, repost.id));
    } else if (!feedOpen()) {
      // Without the feed nobody who has nothing to take back is told that the post is there.
      throw new ApiError('not_found');
    }
    // 3. The original's count after the change.
    // index: posts primary key
    const [counted] = await tx
      .select({ repostCount: posts.repostCount })
      .from(posts)
      .where(eq(posts.id, originalId));
    return { reposted: false, repostCount: counted?.repostCount ?? 0 };
  });
}

/** E-POST-09. */
export async function shareOffice(
  deps: Deps,
  viewer: Viewer,
  officeId: string,
  note: string | null,
): Promise<RepostResult> {
  requireFeedOpen('posting_paused');
  const now = deps.clock.now();
  const viewerId = viewer.userId;
  // 1. The office, while it is active.
  // index: offices primary key
  const [office] = await deps.db
    .select({ id: offices.id })
    .from(offices)
    .where(and(eq(offices.id, officeId), activeOffices(offices)));
  if (office === undefined) {
    throw new ApiError('not_found');
  }
  // 2. One share per user and office. This address cannot say that the person chose to replace the
  //    earlier one, so it stands whatever its age (D-1160).
  const thing = { type: 'office', key: officeId } as const;
  const earlier = await earlierShare(deps, viewerId, thing, now);
  if (earlier !== null) {
    return { created: false, post: await ownView(deps, viewerId, earlier.postId, now) };
  }
  // 3. E-POST-07 steps 4 and 5 with the office instead of an original.
  const id = await insertRepostRow(deps, viewer, { kind: 'share', officeId }, note, now);
  if (id === null) {
    const raced = await earlierShare(deps, viewerId, thing, now);
    if (raced === null) {
      throw new Error('A share that conflicted on insert is gone.');
    }
    return { created: false, post: await ownView(deps, viewerId, raced.postId, now) };
  }
  return { created: true, post: await ownView(deps, viewerId, id, now) };
}
