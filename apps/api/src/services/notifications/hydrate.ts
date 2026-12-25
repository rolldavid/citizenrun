import {
  comments,
  governmentEndSourceSql,
  ownComment,
  ownPost,
  posts,
  targetSchemaFor,
  users as usersTable,
  visibleComment,
  visiblePost,
  visibleTo,
  periodLinkWithdrawnSql,
} from '@citizenrun/db';
import type { Db, FlagReader, Tx } from '@citizenrun/db';
import type {
  ActivityCommentRef,
  ActivityOfficeRef,
  ActivityPostRef,
  Logger,
  NotificationView,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { isFinishedMedia, toPostMedia } from '../../lib/media.ts';
import type { MediaBucket, PostMediaRow } from '../../lib/media.ts';
import { loadPersonSummaries } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { dayFloors } from './groups.ts';
import type { GroupDescriptor } from './groups.ts';

// L-notification-groups step 5 and E-NOTIF-01 step 2: one NotificationView per group, with a fixed
// number of statements for the whole set (00 section 6.10). The deadline dates come from the stored
// target, never from `elections`; only the office's time zone is read now. Every target is parsed
// with the one schema of its type (targetSchemaFor, D-432). An actor blocked either way is in
// neither `actors` nor `actorCount`, and a post or comment the viewer may no longer see drops its
// group (L-notification-groups step 5).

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
  /** The last day of the government and the page that states it. */
  governmentEndsOn: string | null;
  governmentEndSource: string | null;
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

/**
 * What hydration needs besides the database: the avatar bucket and clock, the logger, and the flag
 * helper the record and money alerts read their switches through.
 */
export type HydrateContext = { media: MediaBucket; now: Date; logger: Logger; flags: FlagReader };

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
    case 'deadline_changed':
    case 'government_ends':
    case 'new_registration':
    case 'claim_prompt': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    case 'new_filing':
    case 'new_vote':
    case 'new_money': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.id : null;
    }
    default:
      return null;
  }
}

/** The person the target of a filing, registration, vote, money or claim decision row names. */
function personIdOf(type: string, target: unknown): string | null {
  switch (type) {
    case 'new_filing':
    case 'new_registration':
    case 'new_vote':
    case 'new_money':
    case 'claim_decision': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.person_id : null;
    }
    case 'claim_prompt': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.id : null;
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
    case 'tag':
    case 'repost': {
      // A repost row's post is the original (target.id).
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

// The record and money values of the alert rows (D-948), read now under the switches and the holds
// in force, so a hold or a switch turned off since the row was written nulls them (D-414 rule 11).
// The two statements open with the alert markers (INV-85).

type VoteRef = { rollCallId: string; personId: string };
type MoneyRef = { personId: string; scope: string; cycle: number };
type NotificationVote = NonNullable<Extract<NotificationView, { type: 'new_vote' }>['vote']>;
type MoneyValues = { totalReceiptsCents: number; asOf: string; sourceUrl: string | null };

// An FEC candidate id (L-money-links).
const FEC_CANDIDATE_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;
const FEDERAL = 'federal';

function voteKeyOf(ref: VoteRef): string {
  return `${ref.rollCallId}|${ref.personId}`;
}

function moneyKeyOf(ref: MoneyRef): string {
  return `${ref.personId}|${ref.scope}|${String(ref.cycle)}`;
}

/** No active hold and no active withdrawal on the target (L-record-hold). */
function notHeld(targetType: string, targetKey: SQL): SQL {
  return sql`not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = ${targetType} and h.target_key = ${targetKey})
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = ${targetType} and o.action = 'withdraw'
        and o.target_key = ${targetKey})`;
}

/** Each headline vote still shown: `records_on`, the body not `off`, its scope's lists on, nothing held. */
async function readVotes(
  db: Db | Tx,
  refs: readonly VoteRef[],
  flags: FlagReader,
): Promise<Map<string, NotificationVote>> {
  if (refs.length === 0 || !(await flags.isOn('records_on'))) {
    return new Map();
  }
  // index: roll_calls_pkey, member_votes_pkey, record_holds_one_target, record_overrides_one_target
  const rows = await db.execute<{
    roll_call_id: string;
    person_id: string;
    option: string;
    identifier: string;
    title: string;
    source_url: string;
  }>(
    sql`/* alert-new-vote */
        select rc.id as roll_call_id, mv.person_id, mv.option, m.identifier, m.title, rc.source_url
        from unnest(${sql.param(refs.map((ref) => ref.rollCallId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.personId))}::uuid[]) as w(rc, person)
        join roll_calls rc on rc.id = w.rc
        join record_bodies b on b.id = rc.body_id and b.stage <> 'off' and b.retired_at is null
        join record_scope_rules sr on sr.scope = b.scope and sr.lists = 'on'
        join measures m on m.id = rc.measure_id
        join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = w.person
        join people p on p.id = mv.person_id
        where ${notHeld('member_vote', sql`rc.source_key || '|' || p.source_key`)}
          and ${notHeld('measure_label', sql`m.source_key`)}`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      voteKeyOf({ rollCallId: row.roll_call_id, personId: row.person_id }),
      {
        measureNumber: row.identifier,
        measureTitle: row.title,
        option: row.option,
        itemUrl: row.source_url,
      },
    ]),
  );
}

/**
 * Each cycle total still shown, as the Funding section shows it (fundingShown): `funding_on`, the
 * scope with a loaded cycle, the period covered, no finance link of the person held and none of the
 * period withdrawn. The as-of date
 * is the period's `through`, else the day it was checked; the link is the FEC candidate page of the
 * period, or the state's search page.
 */
async function readMoney(
  db: Db | Tx,
  refs: readonly MoneyRef[],
  flags: FlagReader,
): Promise<Map<string, MoneyValues>> {
  if (refs.length === 0 || !(await flags.isOn('funding_on'))) {
    return new Map();
  }
  // index: money_person_cycles_person_key, money_scopes_scope_key, record_holds_active_person,
  // finance_filer_links_person, record_overrides_one_target
  const rows = await db.execute<{
    person_id: string;
    scope: string;
    cycle: number;
    total: number | string;
    as_of: string;
    candidate_ids: string[];
    state_site_url: string | null;
  }>(
    sql`/* alert-new-money */
        select pc.person_id, pc.scope, pc.cycle, pc.total_receipts_cents::float8 as total,
               coalesce(pc.through, (pc.checked_at at time zone 'UTC')::date)::text as as_of,
               pc.candidate_ids, ms.state_site_url
        from unnest(${sql.param(refs.map((ref) => ref.personId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.scope))}::text[],
                    ${sql.param(refs.map((ref) => ref.cycle))}::int[]) as w(person, scope, cycle)
        join money_person_cycles pc on pc.person_id = w.person and pc.scope = w.scope
                                   and pc.cycle = w.cycle and pc.coverage = 'covered'
                                   and pc.total_receipts_cents is not null
        join money_scopes ms on ms.scope = pc.scope and cardinality(ms.cycles) > 0
        where not exists (
          select 1 from record_holds h
          where h.status = 'active' and h.target_type = 'finance_link'
            and h.person_id = pc.person_id)
          and not ${periodLinkWithdrawnSql('pc')}`,
    'objects',
  );
  const values = new Map<string, MoneyValues>();
  for (const row of rows) {
    const { cycle } = row;
    let sourceUrl: string | null = null;
    if (row.scope === FEDERAL) {
      const candidate = row.candidate_ids.find((id) => FEC_CANDIDATE_ID.test(id));
      sourceUrl =
        candidate === undefined
          ? null
          : `https://www.fec.gov/data/candidate/${candidate}/?cycle=${String(cycle)}`;
    } else if (row.state_site_url?.startsWith('https://') === true) {
      sourceUrl = row.state_site_url;
    }
    values.set(moneyKeyOf({ personId: row.person_id, scope: row.scope, cycle }), {
      totalReceiptsCents: Number(row.total),
      asOf: row.as_of,
      sourceUrl,
    });
  }
  return values;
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
               o.retired_at as "retiredAt", j.name as "jurisdictionName", j.timezone,
               j.ended_on::text as "governmentEndsOn",
               ${governmentEndSourceSql('j')} as "governmentEndSource"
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
  const personIds: string[] = [];
  const voteRefs: VoteRef[] = [];
  const moneyRefs: MoneyRef[] = [];
  for (const head of heads.values()) {
    const officeId = officeIdOf(head.type, head.target);
    if (officeId !== null) {
      officeIds.push(officeId);
    }
    const personId = personIdOf(head.type, head.target);
    if (personId !== null) {
      personIds.push(personId);
    }
    if (head.type === 'new_vote') {
      const parsed = targetSchemaFor('new_vote').safeParse(head.target);
      if (parsed.success) {
        voteRefs.push({
          rollCallId: parsed.data.headline_roll_call_id,
          personId: parsed.data.person_id,
        });
      }
    }
    if (head.type === 'new_money') {
      const parsed = targetSchemaFor('new_money').safeParse(head.target);
      if (parsed.success) {
        moneyRefs.push({
          personId: parsed.data.person_id,
          scope: parsed.data.scope,
          cycle: parsed.data.cycle,
        });
      }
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
  const [
    offices,
    declarations,
    users,
    visiblePosts,
    firstMedia,
    visibleComments,
    people,
    votes,
    money,
  ] = await Promise.all([
    readOffices(db, officeIds),
    readDeclarations(db, declarationIds),
    loadUserSummaries(db, viewerId, actorIds, { media: ctx.media, now: ctx.now }),
    readPosts(db, viewerId, postIds),
    readFirstMedia(db, postIds),
    readComments(db, viewerId, commentIds),
    personIds.length === 0
      ? Promise.resolve(new Map<string, PersonSummary>())
      : loadPersonSummaries(db, {
          ids: personIds,
          viewerId,
          now: ctx.now,
          ctx: { media: ctx.media, log: ctx.logger },
        }),
    readVotes(db, voteRefs, ctx.flags),
    readMoney(db, moneyRefs, ctx.flags),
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
  // The person a filing, prompt or claim decision names, unless retired or left out (roster-only).
  const livePerson = (id: string): PersonSummary | null => {
    const person = people.get(id);
    return person === undefined || person.retiredAt !== null ? null : person;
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
      case 'tag':
      case 'repost': {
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
      case 'help_offer': {
        // The offerers are the actors; the Supporters list is E-HELP-03.
        const parsed = targetSchemaFor('help_offer').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({ ...common, type: 'help_offer' });
        break;
      }
      case 'new_filing': {
        const parsed = targetSchemaFor('new_filing').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.id);
        const person = livePerson(parsed.data.person_id);
        if (office === null || person === null) {
          break;
        }
        views.push({
          ...common,
          type: 'new_filing',
          office: officeRefOf(office),
          person,
          candidacyId: parsed.data.candidacy_id,
        });
        break;
      }
      case 'claim_prompt': {
        const parsed = targetSchemaFor('claim_prompt').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        const person = livePerson(parsed.data.id);
        if (office === null || person === null) {
          break;
        }
        views.push({
          ...common,
          type: 'claim_prompt',
          office: officeRefOf(office),
          person,
          candidacyId: parsed.data.candidacy_id,
        });
        break;
      }
      case 'claim_decision': {
        const parsed = targetSchemaFor('claim_decision').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const person = livePerson(parsed.data.person_id);
        if (person === null) {
          break;
        }
        views.push({
          ...common,
          type: 'claim_decision',
          person,
          claimId: parsed.data.id,
          decision: parsed.data.decision,
        });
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
      case 'government_ends': {
        const parsed = targetSchemaFor('government_ends').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        // The office of a government that ended is retired, so it is not asked to be live.
        const office = offices.get(parsed.data.office_id);
        if (
          office === undefined ||
          office.governmentEndsOn === null ||
          office.governmentEndSource === null
        ) {
          break;
        }
        views.push({
          ...common,
          type: 'government_ends',
          office: officeRefOf(office),
          declarationId: parsed.data.id,
          endsOn: office.governmentEndsOn,
          timezone: office.timezone,
          sourceUrl: office.governmentEndSource,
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
      case 'new_registration': {
        const parsed = targetSchemaFor('new_registration').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        const person = people.get(parsed.data.person_id);
        if (office === null || person === undefined) {
          break;
        }
        views.push({
          ...common,
          type: 'new_registration',
          office: officeRefOf(office),
          person,
          candidacyId: parsed.data.id,
        });
        break;
      }
      case 'new_vote': {
        const parsed = targetSchemaFor('new_vote').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.id);
        const person = people.get(parsed.data.person_id);
        if (office === null || person === undefined) {
          break;
        }
        // A headline vote held, or switched off, since the row was written shows the count only.
        const vote = votes.get(
          voteKeyOf({
            rollCallId: parsed.data.headline_roll_call_id,
            personId: parsed.data.person_id,
          }),
        );
        views.push({
          ...common,
          type: 'new_vote',
          office: officeRefOf(office),
          person,
          voteDate: parsed.data.vote_date,
          rollCallCount: parsed.data.roll_call_count,
          issueIds: parsed.data.issue_ids,
          vote: vote ?? null,
        });
        break;
      }
      case 'new_money': {
        const parsed = targetSchemaFor('new_money').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.id);
        const person = people.get(parsed.data.person_id);
        if (office === null || person === undefined) {
          break;
        }
        const values = money.get(
          moneyKeyOf({
            personId: parsed.data.person_id,
            scope: parsed.data.scope,
            cycle: parsed.data.cycle,
          }),
        );
        views.push({
          ...common,
          type: 'new_money',
          office: officeRefOf(office),
          person,
          scope: parsed.data.scope,
          cycle: parsed.data.cycle,
          totalReceiptsCents: values?.totalReceiptsCents ?? null,
          asOf: values?.asOf ?? null,
          sourceUrl: values?.sourceUrl ?? null,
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
