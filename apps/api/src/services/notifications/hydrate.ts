import {
  comments,
  ownComment,
  ownPost,
  posts,
  targetSchemaFor,
  users as usersTable,
  visibleComment,
  visiblePost,
  visibleTo,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import type {
  ActivityCommentRef,
  ActivityOfficeRef,
  ActivityPostRef,
  Logger,
  NotificationView,
  UserSummary,
} from '@citizenrun/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { isFinishedMedia, toPostMedia } from '../../lib/media.ts';
import type { MediaBucket, PostMediaRow } from '../../lib/media.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { dayFloors } from './groups.ts';
import type { GroupDescriptor } from './groups.ts';

// L-notification-groups step 5 and E-NOTIF-01 step 2: one NotificationView per group, with a fixed
// number of statements for the whole set (00 section 6.10). The deadline dates come from the stored
// target, never from `elections`; only the office's time zone is read now. Every target is parsed
// with the one schema of its type (targetSchemaFor, D-432). An actor blocked either way is in
// neither `actors` nor `actorCount`, and a post or comment the viewer may no longer see drops its
// group (L-notification-groups step 5, R-139).

const ACTORS_SHOWN = 3;
// ActivityCommentRef.excerpt: the first 140 code points of the body.
const EXCERPT_CODE_POINTS = 140;

type HeadDbRow = {
  id: string;
  type: string;
  actorId: string | null;
  target: unknown;
  pinned: boolean;
  createdAt: Date;
};

type ActorDbRow = { gk: string; lo: string; actorId: string; lastId: string };

type OfficeDbRow = {
  id: string;
  slug: string;
  title: string;
  officeTypeId: string;
  retiredAt: Date | null;
  jurisdictionName: string;
  timezone: string | null;
};

type DeclarationDbRow = {
  id: string;
  isPublic: boolean;
  endedAt: Date | null;
  hiddenAt: Date | null;
};

type PostDbRow = { id: string; repostOf: string | null; sharedOfficeId: string | null };

type MediaDbRow = {
  id: string;
  post_id: string;
  kind: 'image' | 'video';
  object_key: string;
  thumb_key: string | null;
  poster_key: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  blurhash: string | null;
};

type CommentDbRow = { id: string; postId: string; parentId: string | null; body: string };

/** What hydration needs besides the database: the avatar bucket and clock, and the logger. */
export type HydrateContext = { media: MediaBucket; now: Date; logger: Logger };

function groupId(groupKey: string, lo: string): string {
  return `${groupKey}|${lo}`;
}

function officeRefOf(office: OfficeDbRow): ActivityOfficeRef {
  return {
    id: office.id,
    slug: office.slug,
    title: office.title,
    jurisdictionName: office.jurisdictionName,
    officeTypeId: office.officeTypeId,
  };
}

/** The target's `office_id` when the type's stored target names an office. */
function officeIdOf(type: string, target: unknown): string | null {
  switch (type) {
    case 'public_declaration':
    case 'deadline_reminder':
    case 'deadline_changed': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    default:
      return null;
  }
}

/** The post a social row's stored target names, and the comment for a comment or a reply. */
function socialIdsOf(
  type: string,
  target: unknown,
): { postId: string; commentId: string | null } | null {
  switch (type) {
    case 'like':
    case 'tag': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? { postId: parsed.data.id, commentId: null } : null;
    }
    case 'comment':
    case 'reply': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? { postId: parsed.data.post_id, commentId: parsed.data.id } : null;
    }
    default:
      return null;
  }
}

/** The first `EXCERPT_CODE_POINTS` code points of a text: an emoji at the cut stays whole. */
function excerptOf(body: string): string {
  return Array.from(body).slice(0, EXCERPT_CODE_POINTS).join('');
}

async function readHeads(db: Db | Tx, heads: readonly string[]): Promise<Map<string, HeadDbRow>> {
  // index: notifications_pkey
  const rows = await db.execute<HeadDbRow>(
    sql`select id, type, actor_id as "actorId", target, pinned, created_at as "createdAt"
        from notifications where id = any(${sql.param(heads)}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, { ...row, createdAt: new Date(row.createdAt) }]));
}

/** Each group's active actors, newest first, keyed by group. */
async function readActors(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
): Promise<Map<string, string[]>> {
  const bounds = groups.map((group) => dayFloors(group.day));
  // index: notifications_user
  const rows = await db.execute<ActorDbRow>(
    sql`with g(gk, lo, hi) as (
          select * from unnest(${sql.param(groups.map((group) => group.groupKey))}::text[],
                               ${sql.param(bounds.map((bound) => bound.lo))}::uuid[],
                               ${sql.param(bounds.map((bound) => bound.hi))}::uuid[])
        )
        select g.gk, g.lo::text as lo, n.actor_id as "actorId",
               max(n.id::text collate "C") as "lastId"
        from g
        join notifications n on n.user_id = ${viewerId}::uuid
                            and coalesce(n.group_key, 'id:' || n.id::text) = g.gk
                            and n.id >= g.lo and n.id < g.hi
        join users au on au.id = n.actor_id and au.status = 'active'
        where ${visibleTo(viewerId, sql`n.actor_id`)}
        group by g.gk, g.lo, n.actor_id`,
    'objects',
  );
  const sorted = [...rows].sort((a, b) => (a.lastId < b.lastId ? 1 : a.lastId > b.lastId ? -1 : 0));
  const actors = new Map<string, string[]>();
  for (const row of sorted) {
    const key = groupId(row.gk, row.lo);
    const list = actors.get(key) ?? [];
    list.push(row.actorId);
    actors.set(key, list);
  }
  return actors;
}

async function readOffices(db: Db | Tx, ids: readonly string[]): Promise<Map<string, OfficeDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: offices_pkey; jurisdictions_pkey
  const rows = await db.execute<OfficeDbRow>(
    sql`select o.id, o.slug, o.title, o.office_type_id as "officeTypeId",
               o.retired_at as "retiredAt", j.name as "jurisdictionName", j.timezone
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

async function readDeclarations(
  db: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, DeclarationDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: declarations_pkey
  const rows = await db.execute<DeclarationDbRow>(
    sql`select id, is_public as "isPublic", ended_at as "endedAt", hidden_at as "hiddenAt"
        from declarations where id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** The posts the viewer may see (or owns), by id. */
async function readPosts(
  db: Db | Tx,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, PostDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: posts_pkey; users_pkey; blocks_pkey
  const rows = await db
    .select({ id: posts.id, repostOf: posts.repostOf, sharedOfficeId: posts.sharedOfficeId })
    .from(posts)
    .innerJoin(usersTable, eq(usersTable.id, posts.authorId))
    .where(
      and(
        inArray(posts.id, [...new Set(ids)]),
        or(visiblePost(viewerId, posts, usersTable), ownPost(viewerId, posts)),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/** Each post's first finished media row, by post id. */
async function readFirstMedia(
  db: Db | Tx,
  postIds: readonly string[],
): Promise<Map<string, PostMediaRow>> {
  if (postIds.length === 0) {
    return new Map();
  }
  // index: post_media_position_key
  const rows = await db.execute<MediaDbRow>(
    sql`select distinct on (post_id) id, post_id, kind, object_key, thumb_key, poster_key,
               width, height, duration_ms, blurhash
        from post_media
        where post_id = any(${sql.param([...new Set(postIds)])}::uuid[])
          and width is not null and height is not null and blurhash is not null
        order by post_id, position`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.post_id,
      {
        id: row.id,
        kind: row.kind,
        objectKey: row.object_key,
        thumbKey: row.thumb_key,
        posterKey: row.poster_key,
        width: row.width,
        height: row.height,
        durationMs: row.duration_ms,
        blurhash: row.blurhash,
      },
    ]),
  );
}

/** The comments the viewer may see (or wrote), by id. */
async function readComments(
  db: Db | Tx,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, CommentDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: comments_pkey; users_pkey; blocks_pkey
  const rows = await db
    .select({
      id: comments.id,
      postId: comments.postId,
      parentId: comments.parentId,
      body: comments.body,
    })
    .from(comments)
    .innerJoin(usersTable, eq(usersTable.id, comments.authorId))
    .where(
      and(
        inArray(comments.id, [...new Set(ids)]),
        or(visibleComment(viewerId, comments, usersTable), ownComment(viewerId, comments)),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/** ActivityPostRef of each visible post: the first finished row's thumbnail, none for a repost or a share. */
async function postRefs(
  found: Map<string, PostDbRow>,
  media: Map<string, PostMediaRow>,
  ctx: HydrateContext,
): Promise<Map<string, ActivityPostRef>> {
  const refs = new Map<string, ActivityPostRef>();
  for (const post of found.values()) {
    let kind: ActivityPostRef['kind'] = 'post';
    if (post.sharedOfficeId !== null) {
      kind = 'office_share';
    } else if (post.repostOf !== null) {
      kind = 'repost';
    }
    const first = kind === 'post' ? media.get(post.id) : undefined;
    const thumb =
      first === undefined || !isFinishedMedia(first)
        ? null
        : (await toPostMedia(first, ctx.media, ctx.now)).thumb;
    refs.set(post.id, { id: post.id, kind, thumb });
  }
  return refs;
}

/**
 * NotificationView for each group, in the given order; a group whose target fails its test is left
 * out. A fixed number of queries for the whole set, whatever its size.
 */
export async function hydrateGroups(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
  ctx: HydrateContext,
): Promise<NotificationView[]> {
  if (groups.length === 0) {
    return [];
  }
  const [heads, actorsByGroup] = await Promise.all([
    readHeads(
      db,
      groups.map((group) => group.headId),
    ),
    readActors(db, viewerId, groups),
  ]);
  const officeIds: string[] = [];
  const declarationIds: string[] = [];
  const postIds: string[] = [];
  const commentIds: string[] = [];
  for (const head of heads.values()) {
    const officeId = officeIdOf(head.type, head.target);
    if (officeId !== null) {
      officeIds.push(officeId);
    }
    if (head.type === 'public_declaration') {
      const parsed = targetSchemaFor('public_declaration').safeParse(head.target);
      if (parsed.success) {
        declarationIds.push(parsed.data.id);
      }
    }
    const social = socialIdsOf(head.type, head.target);
    if (social !== null) {
      postIds.push(social.postId);
      if (social.commentId !== null) {
        commentIds.push(social.commentId);
      }
    }
  }
  const actorIds = [...actorsByGroup.values()].flatMap((ids) => ids.slice(0, ACTORS_SHOWN));
  const [offices, declarations, users, visiblePosts, firstMedia, visibleComments] =
    await Promise.all([
      readOffices(db, officeIds),
      readDeclarations(db, declarationIds),
      loadUserSummaries(db, viewerId, actorIds, { media: ctx.media, now: ctx.now }),
      readPosts(db, viewerId, postIds),
      readFirstMedia(db, postIds),
      readComments(db, viewerId, commentIds),
    ]);
  const postsById = await postRefs(visiblePosts, firstMedia, ctx);
  const commentRef = (id: string, postId: string): ActivityCommentRef | null => {
    const comment = visibleComments.get(id);
    return comment === undefined || comment.postId !== postId
      ? null
      : { id: comment.id, postId: comment.postId, excerpt: excerptOf(comment.body) };
  };

  const liveOffice = (id: string): OfficeDbRow | null => {
    const office = offices.get(id);
    return office === undefined || office.retiredAt !== null ? null : office;
  };

  const views: NotificationView[] = [];
  for (const group of groups) {
    const head = heads.get(group.headId);
    if (head === undefined) {
      continue;
    }
    const actorIdsOfGroup =
      actorsByGroup.get(groupId(group.groupKey, dayFloors(group.day).lo)) ?? [];
    const actors = actorIdsOfGroup.slice(0, ACTORS_SHOWN).flatMap((id): UserSummary[] => {
      const summary = users.get(id);
      return summary === undefined ? [] : [summary];
    });
    const common = {
      id: head.id,
      createdAt: head.createdAt.toISOString(),
      read: group.read,
      pinned: head.pinned,
      count: group.count,
      actors,
      actorCount: actorIdsOfGroup.length,
    };
    const invalid = (): void => {
      ctx.logger.warn('notifications.target_invalid');
    };
    switch (head.type) {
      case 'like':
      case 'tag': {
        const parsed = targetSchemaFor(head.type).safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const post = postsById.get(parsed.data.id);
        if (post !== undefined) {
          views.push({ ...common, type: head.type, post });
        }
        break;
      }
      case 'comment': {
        const parsed = targetSchemaFor('comment').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const post = postsById.get(parsed.data.post_id);
        const comment = commentRef(parsed.data.id, parsed.data.post_id);
        if (post !== undefined && comment !== null) {
          views.push({ ...common, type: 'comment', post, comment });
        }
        break;
      }
      case 'reply': {
        const parsed = targetSchemaFor('reply').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const post = postsById.get(parsed.data.post_id);
        const comment = commentRef(parsed.data.id, parsed.data.post_id);
        if (post !== undefined && comment !== null) {
          views.push({
            ...common,
            type: 'reply',
            post,
            comment,
            parentCommentId: parsed.data.parent_id,
          });
        }
        break;
      }
      case 'follow': {
        const parsed = targetSchemaFor('follow').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({ ...common, type: 'follow' });
        break;
      }
      case 'report_outcome': {
        const parsed = targetSchemaFor('report_outcome').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({
          ...common,
          type: 'report_outcome',
          reportId: parsed.data.id,
          outcome: parsed.data.outcome,
        });
        break;
      }
      case 'public_declaration': {
        const parsed = targetSchemaFor('public_declaration').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        const declaration = declarations.get(parsed.data.id);
        if (
          office === null ||
          declaration === undefined ||
          !declaration.isPublic ||
          declaration.endedAt !== null ||
          declaration.hiddenAt !== null
        ) {
          break;
        }
        views.push({
          ...common,
          type: 'public_declaration',
          office: officeRefOf(office),
          declarationId: parsed.data.id,
        });
        break;
      }
      case 'deadline_reminder': {
        const parsed = targetSchemaFor('deadline_reminder').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        if (office === null) {
          break;
        }
        views.push({
          ...common,
          type: 'deadline_reminder',
          office: officeRefOf(office),
          electionId: parsed.data.id,
          declarationId: parsed.data.declaration_id,
          days: parsed.data.days,
          closesOn: parsed.data.closes_on,
          closesTime: parsed.data.closes_time,
          timezone: office.timezone,
        });
        break;
      }
      case 'deadline_changed': {
        const parsed = targetSchemaFor('deadline_changed').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        if (office === null) {
          break;
        }
        views.push({
          ...common,
          type: 'deadline_changed',
          office: officeRefOf(office),
          electionId: parsed.data.type === 'office' ? null : parsed.data.id,
          declarationId: parsed.data.declaration_id,
          changedFields: parsed.data.fields,
        });
        break;
      }
      case 'account_notice': {
        const parsed = targetSchemaFor('account_notice').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({
          ...common,
          type: 'account_notice',
          notice: parsed.data.notice,
          subjectType: parsed.data.subject_type,
          subjectId: parsed.data.subject_id,
        });
        break;
      }
      default:
        // No producer writes another type before its milestone, which adds its hydration.
        ctx.logger.warn('notifications.type_not_built', { type: head.type });
    }
  }
  return views;
}
