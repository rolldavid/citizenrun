import {
  activeOffices,
  activePeople,
  offices,
  people,
  postMedia,
  postTags,
  posts,
  users,
  visibleUser,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { displayPersonName, ShareTypeSchema } from '@citizenrun/shared';
import type {
  Logger,
  PostMedia,
  PostView,
  SharedThing,
  TagRef,
  UserSummary,
} from '@citizenrun/shared';
import { slideWords } from '@citizenrun/shared/slide';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import { isFinishedMedia, toPostMedia } from '../../lib/media.ts';
import type { MediaBucket, PostMediaRow } from '../../lib/media.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { resolveRecordContext } from '../records/context.ts';
import type { ShareRecordContext } from '../records/share-facts.ts';
import { loadShared } from '../shares/load-shared.ts';
import type { ShareRef } from '../shares/load-shared.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// L-post-view: the one builder of PostView. It never decides whether a post may be shown: the
// caller's query applied visiblePost or ownPost. A fixed number of statements for any number of
// ids; the ranked counters are never read.

/** The bucket and clock that sign the media URLs, and the request's logger (CivicReadContext). */
export type ViewCtx = { media: MediaBucket; now: Date; log: Logger };

/**
 * ViewCtx with the switches and scope rules under which a share may show a vote or an amount
 * (D-1160). A caller inside a transaction resolves it before the transaction opens.
 */
export type PostViewCtx = ViewCtx & { record: ShareRecordContext };

/** The context of a request's post views. */
export async function postViewContextOf(deps: Deps, now: Date): Promise<PostViewCtx> {
  return { ...civicReadContextOf(deps), now, record: await resolveRecordContext(deps, now) };
}

type PostOriginal = NonNullable<PostView['repostOf']>;
type PostBase = Omit<PostView, 'repostOf'>;

type PostDbRow = {
  id: string;
  authorId: string;
  kind: string;
  repostOf: string | null;
  sharedOfficeId: string | null;
  shareType: string | null;
  shareKey: string | null;
  sharePersonId: string | null;
  shareDigest: string | null;
  caption: string | null;
  status: string;
  likeCount: number;
  commentCount: number;
  repostCount: number;
  createdAt: Date;
};

const POST_STATUSES = ['processing', 'held', 'live', 'removed', 'failed'] as const;
type PostStatus = (typeof POST_STATUSES)[number];

function isPostStatus(value: string): value is PostStatus {
  return (POST_STATUSES as readonly string[]).includes(value);
}

function isMediaKind(value: string): value is PostMediaRow['kind'] {
  return value === 'image' || value === 'video';
}

/** The post whose counts and viewer flags a row shows: the original of a repost, else itself. */
function effectiveId(row: PostDbRow): string {
  return row.repostOf ?? row.id;
}

function viewKind(row: PostDbRow): PostView['kind'] {
  if (row.sharedOfficeId !== null) {
    return 'office_share';
  }
  if (row.kind === 'share') {
    return 'share';
  }
  return row.repostOf === null ? 'post' : 'repost';
}

type ShareColumns = Pick<
  PostDbRow,
  'id' | 'kind' | 'sharedOfficeId' | 'shareType' | 'shareKey' | 'sharePersonId' | 'shareDigest'
>;

/** What a share or an office share names; null for any other post. */
export function shareRefOf(row: ShareColumns): ShareRef | null {
  if (row.sharedOfficeId !== null) {
    return { id: row.id, type: 'office', key: row.sharedOfficeId, personId: null, digest: null };
  }
  if (row.kind !== 'share' || row.shareKey === null) {
    return null;
  }
  return {
    id: row.id,
    type: ShareTypeSchema.parse(row.shareType),
    key: row.shareKey,
    personId: row.sharePersonId,
    digest: row.shareDigest,
  };
}

function uuidArray(ids: readonly string[]) {
  return sql`${sql.param([...ids])}::uuid[]`;
}

// The original-post alias of statement 1's subquery.
const reposts = alias(posts, 'pv_repost');

async function loadPostRows(tx: Db | Tx, postIds: readonly string[]): Promise<PostDbRow[]> {
  const ids = uuidArray(postIds);
  // index: posts primary key
  return tx
    .select({
      id: posts.id,
      authorId: posts.authorId,
      kind: posts.kind,
      repostOf: posts.repostOf,
      sharedOfficeId: posts.sharedOfficeId,
      shareType: posts.shareType,
      shareKey: posts.shareKey,
      sharePersonId: posts.sharePersonId,
      shareDigest: posts.shareDigest,
      caption: posts.caption,
      status: posts.status,
      likeCount: posts.likeCount,
      commentCount: posts.commentCount,
      repostCount: posts.repostCount,
      createdAt: posts.createdAt,
    })
    .from(posts)
    .where(
      sql`${posts.id} = any(${ids}) or ${posts.id} in (select ${reposts.repostOf} from ${posts} ${reposts} where ${reposts.id} = any(${ids}) and ${reposts.repostOf} is not null)`,
    );
}

async function loadMedia(
  tx: Db | Tx,
  rows: readonly PostDbRow[],
  ctx: ViewCtx,
): Promise<{ media: Map<string, PostMedia[]>; counts: Map<string, number> }> {
  // index: post_media_position_key
  const mediaRows = await tx
    .select({
      id: postMedia.id,
      postId: postMedia.postId,
      kind: postMedia.kind,
      objectKey: postMedia.objectKey,
      thumbKey: postMedia.thumbKey,
      posterKey: postMedia.posterKey,
      width: postMedia.width,
      height: postMedia.height,
      durationMs: postMedia.durationMs,
      blurhash: postMedia.blurhash,
      slide: postMedia.slide,
    })
    .from(postMedia)
    .where(sql`${postMedia.postId} = any(${uuidArray(rows.map((row) => row.id))})`)
    .orderBy(postMedia.postId, postMedia.position);
  // Only a plain post shows media; a repost or share has none of its own.
  const plain = new Set(rows.filter((row) => viewKind(row) === 'post').map((row) => row.id));
  const counts = new Map<string, number>();
  const shown: { postId: string; row: PostMediaRow; description: string | null }[] = [];
  for (const { postId, kind, slide, ...rest } of mediaRows) {
    counts.set(postId, (counts.get(postId) ?? 0) + 1);
    if (!isMediaKind(kind)) {
      throw new Error('A post_media row has an unknown kind');
    }
    const row: PostMediaRow = { ...rest, kind };
    if (plain.has(postId) && isFinishedMedia(row)) {
      shown.push({ postId, row, description: slideWords(slide) });
    }
  }
  const built = await Promise.all(
    shown.map(async ({ postId, row, description }) => ({
      postId,
      item: {
        id: row.id,
        kind: row.kind,
        display: await toPostMedia(row, ctx.media, ctx.now),
        description,
      },
    })),
  );
  const media = new Map<string, PostMedia[]>();
  for (const { postId, item } of built) {
    media.set(postId, [...(media.get(postId) ?? []), item]);
  }
  return { media, counts };
}

async function loadTags(
  tx: Db | Tx,
  viewerId: string | null,
  rows: readonly PostDbRow[],
): Promise<Map<string, TagRef[]>> {
  // index: post_tags primary key (post prefix)
  const tagRows = await tx
    .select({
      postId: postTags.postId,
      targetType: postTags.targetType,
      targetId: postTags.targetId,
      title: offices.title,
      officeSlug: offices.slug,
      personName: people.name,
      personSlug: people.slug,
      handle: users.handle,
    })
    .from(postTags)
    .leftJoin(
      offices,
      and(
        eq(postTags.targetType, 'office'),
        eq(offices.id, postTags.targetId),
        activeOffices(offices),
      ),
    )
    .leftJoin(
      people,
      and(
        eq(postTags.targetType, 'person'),
        eq(people.id, postTags.targetId),
        activePeople(people),
      ),
    )
    .leftJoin(
      users,
      and(
        eq(postTags.targetType, 'user'),
        eq(users.id, postTags.targetId),
        visibleUser(viewerId, users),
      ),
    )
    .where(sql`${postTags.postId} = any(${uuidArray(rows.map((row) => row.id))})`)
    .orderBy(postTags.postId, postTags.createdAt, postTags.targetType, postTags.targetId);
  const tags = new Map<string, TagRef[]>();
  for (const tag of tagRows) {
    let ref: TagRef | null = null;
    if (tag.targetType === 'office' && tag.title !== null) {
      ref = {
        targetType: 'office',
        id: tag.targetId,
        label: tag.title,
        slug: tag.officeSlug,
        handle: null,
      };
    } else if (tag.targetType === 'person' && tag.personName !== null) {
      ref = {
        targetType: 'person',
        id: tag.targetId,
        label: displayPersonName(tag.personName),
        slug: tag.personSlug,
        handle: null,
      };
    } else if (tag.targetType === 'user' && tag.handle !== null) {
      ref = {
        targetType: 'user',
        id: tag.targetId,
        label: tag.handle,
        slug: null,
        handle: tag.handle,
      };
    }
    // A tag whose target the join did not find is left out.
    if (ref !== null) {
      tags.set(tag.postId, [...(tags.get(tag.postId) ?? []), ref]);
    }
  }
  return tags;
}

async function loadViewerFlags(
  tx: Db | Tx,
  viewerId: string | null,
  effective: readonly string[],
): Promise<{ liked: Set<string>; reposted: Set<string> }> {
  const liked = new Set<string>();
  const reposted = new Set<string>();
  if (viewerId === null) {
    return { liked, reposted };
  }
  const ids = uuidArray(effective);
  // index: likes primary key; posts_one_repost
  const flagRows = await tx.execute<{ f: string; id: string }>(
    sql`select 'like' as f, post_id as id from likes where user_id = ${viewerId} and post_id = any(${ids})
        union all
        select 'repost' as f, repost_of as id from posts where author_id = ${viewerId} and repost_of = any(${ids})`,
    'objects',
  );
  for (const flag of flagRows) {
    (flag.f === 'like' ? liked : reposted).add(flag.id);
  }
  return { liked, reposted };
}

/**
 * PostView for each id the caller already admitted with visiblePost or ownPost; an id with no row is
 * left out, and so is, for everyone but its author, a share whose thing is no longer in the record.
 */
export async function loadPostViews(
  tx: Db | Tx,
  viewerId: string | null,
  postIds: readonly string[],
  ctx: PostViewCtx,
): Promise<Map<string, PostView>> {
  const requested = [...new Set(postIds)];
  if (requested.length === 0) {
    return new Map();
  }
  // 1. The posts and the originals of the reposts among them.
  const rows = await loadPostRows(tx, requested);
  const byId = new Map(rows.map((row) => [row.id, row]));
  // 2. Authors.
  const authors: Map<string, UserSummary> = await loadUserSummaries(
    tx,
    viewerId,
    rows.map((row) => row.authorId),
    ctx,
  );
  // 3. Media and 4. tags.
  const { media, counts } = await loadMedia(tx, rows, ctx);
  const tags = await loadTags(tx, viewerId, rows);
  // 5. What the shares are about.
  const shared = await loadShared(tx, {
    refs: rows.flatMap((row) => shareRefOf(row) ?? []),
    viewerId,
    now: ctx.now,
    ctx: { media: ctx.media, log: ctx.log },
    record: ctx.record,
  });
  // 6. The viewer's likes and reposts of the effective posts.
  const requestedRows = requested.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
  const flags = await loadViewerFlags(tx, viewerId, [...new Set(requestedRows.map(effectiveId))]);

  function base(row: PostDbRow, effective: PostDbRow): PostBase | null {
    const author = authors.get(row.authorId);
    if (author === undefined) {
      return null;
    }
    if (!isPostStatus(row.status)) {
      throw new Error('A posts row has an unknown status');
    }
    const kind = viewKind(row);
    const thing: SharedThing | null = shared.get(row.id)?.thing ?? null;
    if (thing?.state === 'gone' && row.authorId !== viewerId) {
      return null;
    }
    return {
      id: row.id,
      kind,
      author,
      caption: row.caption,
      media: kind === 'post' ? (media.get(row.id) ?? []) : [],
      mediaCount: counts.get(row.id) ?? 0,
      tags: kind === 'post' ? (tags.get(row.id) ?? []) : [],
      // 7. As stored: every caller other than the author admitted only live rows.
      status: row.status,
      counts: {
        likes: effective.likeCount,
        comments: effective.commentCount,
        reposts: effective.repostCount,
      },
      createdAt: row.createdAt.toISOString(),
      sharedOffice:
        kind === 'office_share' && thing?.type === 'office'
          ? (thing.details?.office ?? null)
          : null,
      shared: thing,
      viewer: {
        liked: flags.liked.has(effective.id),
        reposted: flags.reposted.has(effective.id),
        isAuthor: row.authorId === viewerId,
      },
    };
  }

  const views = new Map<string, PostView>();
  for (const row of requestedRows) {
    let repostOf: PostOriginal | null = null;
    let effective = row;
    if (row.repostOf !== null) {
      const original = byId.get(row.repostOf);
      const originalBase = original === undefined ? null : base(original, original);
      if (original === undefined || originalBase === null) {
        continue;
      }
      repostOf = { ...originalBase, repostOf: null };
      effective = original;
    }
    const view = base(row, effective);
    if (view !== null) {
      views.set(row.id, { ...view, repostOf });
    }
  }
  return views;
}
