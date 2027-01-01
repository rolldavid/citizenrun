import {
  alertMoneyKey,
  alertMoneyRefOf,
  alertVoteKey,
  alertVoteRefOf,
  comments,
  governmentEndSourceSql,
  listedNotificationSql,
  loadReminderElections,
  namedInResultSql,
  reminderRowOf,
  officeZoneSql,
  ownComment,
  ownPost,
  posts,
  readAlertMoney,
  readAlertVotes,
  readStandingNews,
  targetSchemaFor,
  users as usersTable,
  visibleComment,
  visiblePost,
} from '@citizenrun/db';
import type {
  AlertMoney,
  AlertMoneyRef,
  AlertVoteRef,
  Db,
  FlagReader,
  NoticeReader,
  Tx,
} from '@citizenrun/db';
import { holderVotes, localDateTimeIn, peopleNamed, sendableAddress } from '@citizenrun/shared';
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
import { periodSourceUrl } from '../funding/figures.ts';
import { candidateLetterOf } from '../funding/race-outside.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { readChatRows } from './chat-rows.ts';
import { dayFloors } from './groups.ts';
import type { GroupDescriptor } from './groups.ts';

// L-notification-groups step 5 and E-NOTIF-01 step 2: one NotificationView per group, with a fixed
// number of statements for the whole set (00 section 6.10). The deadline dates come from the stored
// target, never from `elections`; the office's time zone and the closing hour of that same day are
// read now, by the rule of the push (currentDeadline). Every target is parsed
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

type PostDbRow = {
  id: string;
  kind: string;
  repostOf: string | null;
  sharedOfficeId: string | null;
};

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
 * What hydration needs besides the database: the avatar bucket and clock, the logger, the flag
 * helper the record and money alerts read their switches through, and what the asking app can draw.
 */
export type HydrateContext = {
  media: MediaBucket;
  now: Date;
  logger: Logger;
  flags: FlagReader;
  /** What the app that asks can draw. */
  reader: NoticeReader;
};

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
    case 'candidacy_changed':
    case 'claim_prompt': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    case 'new_filing':
    case 'new_vote':
    case 'new_money':
    case 'result_certified':
    case 'holder_changed': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.id : null;
    }
    default:
      return null;
  }
}

/** The person the target of a row about a person names. */
function personIdOf(type: string, target: unknown): string | null {
  switch (type) {
    case 'new_filing':
    case 'new_registration':
    case 'candidacy_changed':
    case 'new_vote':
    case 'new_money':
    case 'holder_changed':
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

/** The candidacy the target of a filing, a registration or a change of one names. */
function candidacyIdOf(type: string, target: unknown): string | null {
  switch (type) {
    case 'new_filing': {
      const parsed = targetSchemaFor(type).safeParse(target);
      return parsed.success ? parsed.data.candidacy_id : null;
    }
    case 'new_registration':
    case 'candidacy_changed': {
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
// in force (readAlertVotes, readAlertMoney): a row whose vote or total is not shown is left out.

/** The filing a total links to: the FEC page of the campaign for the office, or the state's search page. */
function moneySourceUrl(
  ref: AlertMoneyRef,
  total: AlertMoney,
  officeTypeId: string,
): string | null {
  return periodSourceUrl(
    { ...ref, candidateIds: total.candidateIds },
    total.stateSiteUrl,
    candidateLetterOf(ref.scope, officeTypeId),
  );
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

/** The groups as the common table `g`: the key and the id bounds of the day of each. */
function groupsSql(groups: readonly GroupDescriptor[]): SQL {
  const bounds = groups.map((group) => dayFloors(group.day));
  return sql`g(gk, lo, hi) as (
          select * from unnest(${sql.param(groups.map((group) => group.groupKey))}::text[],
                               ${sql.param(bounds.map((bound) => bound.lo))}::uuid[],
                               ${sql.param(bounds.map((bound) => bound.hi))}::uuid[])
        )`;
}

type AlertDbRow = { gk: string; lo: string; type: string; target: unknown };

/** The listed rows of each vote and money group, newest first, keyed by group. */
async function readAlertRows(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
  reader: NoticeReader,
): Promise<Map<string, AlertDbRow[]>> {
  const byGroup = new Map<string, AlertDbRow[]>();
  if (groups.length === 0) {
    return byGroup;
  }
  // index: notifications_user
  const rows = await db.execute<AlertDbRow>(
    sql`with ${groupsSql(groups)}
        select g.gk, g.lo::text as lo, n.type, n.target
        from g
        join notifications n on n.user_id = ${viewerId}::uuid
                            and coalesce(n.group_key, 'id:' || n.id::text) = g.gk
                            and n.id >= g.lo and n.id < g.hi
        where n.type in ('new_vote', 'new_money') and ${listedNotificationSql(viewerId, reader)}
        order by n.id desc`,
    'objects',
  );
  for (const row of rows) {
    const key = groupId(row.gk, row.lo);
    byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
  }
  return byGroup;
}

/** The actors of each group's listed rows, newest first, keyed by group. */
async function readActors(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
  reader: NoticeReader,
): Promise<Map<string, string[]>> {
  // index: notifications_user
  const rows = await db.execute<ActorDbRow>(
    sql`with ${groupsSql(groups)}
        select g.gk, g.lo::text as lo, n.actor_id as "actorId",
               max(n.id::text collate "C") as "lastId"
        from g
        join notifications n on n.user_id = ${viewerId}::uuid
                            and coalesce(n.group_key, 'id:' || n.id::text) = g.gk
                            and n.id >= g.lo and n.id < g.hi
        where n.actor_id is not null and ${listedNotificationSql(viewerId, reader)}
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
               o.retired_at as "retiredAt", j.name as "jurisdictionName", ${officeZoneSql('j')} as timezone,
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

/** The ballot lines of the viewer's own runs that reminders name, by run, open or ended. */
async function readBallotLines(
  db: Db | Tx,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: declarations_pkey
  const rows = await db.execute<{ id: string; ballotLine: string | null }>(
    sql`select id, ballot_line as "ballotLine" from declarations
        where id = any(${sql.param(ids)}::uuid[]) and user_id = ${viewerId}::uuid`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.ballotLine]));
}

type OfficeDay = { officeId: string; electionDate: string };
type OfficePerson = { officeId: string; personId: string };

/** The page each office's certified results of a day are from, by `<office>:<day>`. */
async function readResultSources(
  db: Db | Tx,
  refs: readonly OfficeDay[],
): Promise<Map<string, string>> {
  if (refs.length === 0) {
    return new Map();
  }
  // index: results_contest_key
  const rows = await db.execute<{ key: string; url: string }>(
    sql`select distinct on (r.office_id, r.election_date)
               r.office_id::text || ':' || r.election_date::text as key, r.source_url as url
        from unnest(${sql.param(refs.map((ref) => ref.officeId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.electionDate))}::date[]) as x(office_id, day)
        join results r on r.office_id = x.office_id and r.election_date = x.day
                      and r.certified and r.source_url is not null
        order by r.office_id, r.election_date, r.checked_at desc nulls last, r.id`,
    'objects',
  );
  return new Map(rows.map((row) => [row.key, row.url]));
}

/** The election day of each candidacy. */
async function readElectionDays(db: Db | Tx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: candidacies_pkey; elections_pkey
  const rows = await db.execute<{ id: string; day: string }>(
    sql`select c.id, e.election_date::text as day
        from candidacies c join elections e on e.id = c.election_id
        where c.id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.day]));
}

// The survivor of a merged person is at most this many steps away (PersonSummary).
const MAX_MERGE_HOPS = 5;

/**
 * Of each office and election day, somebody the viewer follows who was in the race, a winner first, by
 * `<office>:<day>`. Read when the row is listed: no row says for whose sake it was written.
 */
async function readFollowedInRaces(
  db: Db | Tx,
  viewerId: string,
  refs: readonly OfficeDay[],
): Promise<Map<string, string>> {
  if (refs.length === 0) {
    return new Map();
  }
  // index: follows_pkey; people_pkey; elections_contest_key; candidacies_election; results_election
  const rows = await db.execute<{ key: string; personId: string }>(
    sql`with recursive mine (id, hops) as (
          select f.target_id, 0 from follows f
          where f.follower_id = ${viewerId}::uuid and f.target_type = 'person'
          union
          select p.merged_into, m.hops + 1 from mine m join people p on p.id = m.id
          where p.merged_into is not null and m.hops < ${MAX_MERGE_HOPS}::int
        )
        select distinct on (x.office_id, x.day)
               x.office_id::text || ':' || x.day::text as key, c.person_id as "personId"
        from unnest(${sql.param(refs.map((ref) => ref.officeId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.electionDate))}::date[]) as x(office_id, day)
        join elections e on e.office_id = x.office_id and e.election_date = x.day
        join candidacies c on c.election_id = e.id and ${namedInResultSql('c')}
        where c.person_id in (select id from mine)
        order by x.office_id, x.day, c.status desc, c.person_id`,
    'objects',
  );
  return new Map(rows.map((row) => [row.key, row.personId]));
}

/** Each holder's first day in the office as it is stored now, and the page that states it, by `<office>:<person>`. */
async function readHolderDays(
  db: Db | Tx,
  refs: readonly OfficePerson[],
): Promise<Map<string, { since: string; url: string | null }>> {
  if (refs.length === 0) {
    return new Map();
  }
  // index: people_pkey; officeholders_person
  const rows = await db.execute<{ key: string; since: string; url: string | null }>(
    sql`select distinct on (x.office_id, x.person_id)
               x.office_id::text || ':' || x.person_id::text as key, h.since::text as since,
               h.field_meta -> 'since' ->> 'source_url' as url
        from unnest(${sql.param(refs.map((ref) => ref.officeId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.personId))}::uuid[]) as x(office_id, person_id)
        join people p on p.id = x.person_id
        join officeholders h on h.person_id in (p.id, p.merged_into) and h.office_id = x.office_id
                            and h.since is not null
        order by x.office_id, x.person_id, h.since desc`,
    'objects',
  );
  return new Map(rows.map((row) => [row.key, { since: row.since, url: row.url }]));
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
    .select({
      id: posts.id,
      kind: posts.kind,
      repostOf: posts.repostOf,
      sharedOfficeId: posts.sharedOfficeId,
    })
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
    } else if (post.kind === 'share') {
      kind = 'share';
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
    readActors(db, viewerId, groups, ctx.reader),
  ]);
  // A row for many offices speaks for those whose news still stands, and names the newest of them.
  const standing = await readStandingNews(db, [...heads.values()]);
  for (const [id, { target }] of standing) {
    const head = heads.get(id);
    if (head !== undefined) {
      heads.set(id, { ...head, target });
    }
  }
  const officeIds: string[] = [];
  const declarationIds: string[] = [];
  const postIds: string[] = [];
  const commentIds: string[] = [];
  const personIds: string[] = [];
  const candidacyIds: string[] = [];
  const resultRefs: OfficeDay[] = [];
  const resultCounts: number[] = [];
  const holderRefs: OfficePerson[] = [];
  const reminderElectionIds: string[] = [];
  const reminderRunIds: string[] = [];
  // A vote or money row speaks for every shown row of its group, so all of them are read.
  const alertRows = await readAlertRows(
    db,
    viewerId,
    groups.filter((group) => {
      const type = heads.get(group.headId)?.type;
      return type === 'new_vote' || type === 'new_money';
    }),
    ctx.reader,
  );
  const voteRefs: AlertVoteRef[] = [];
  const moneyRefs: AlertMoneyRef[] = [];
  for (const row of [...alertRows.values()].flat()) {
    const voteRef = alertVoteRefOf(row);
    if (voteRef !== null) {
      voteRefs.push(voteRef);
    }
    const moneyRef = alertMoneyRefOf(row);
    if (moneyRef !== null) {
      moneyRefs.push(moneyRef);
    }
  }
  for (const head of heads.values()) {
    const officeId = officeIdOf(head.type, head.target);
    if (officeId !== null) {
      officeIds.push(officeId);
    }
    const candidacyId = candidacyIdOf(head.type, head.target);
    if (candidacyId !== null) {
      candidacyIds.push(candidacyId);
    }
    const personId = personIdOf(head.type, head.target);
    if (personId !== null) {
      personIds.push(personId);
    }
    if (head.type === 'result_certified') {
      const parsed = targetSchemaFor('result_certified').safeParse(head.target);
      if (parsed.success) {
        resultRefs.push({ officeId: parsed.data.id, electionDate: parsed.data.election_date });
        resultCounts.push(standing.get(head.id)?.officeCount ?? 1);
      }
    }
    if (head.type === 'holder_changed' && officeId !== null && personId !== null) {
      holderRefs.push({ officeId, personId });
    }
    if (head.type === 'deadline_reminder') {
      const parsed = targetSchemaFor('deadline_reminder').safeParse(head.target);
      if (parsed.success) {
        reminderElectionIds.push(parsed.data.id);
        if (parsed.data.declaration_id !== null) {
          reminderRunIds.push(parsed.data.declaration_id);
        }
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
  const racers = await readFollowedInRaces(
    db,
    viewerId,
    resultRefs.filter((_, index) => (resultCounts[index] ?? 1) === 1),
  );
  personIds.push(...racers.values());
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
    resultSources,
    holderDays,
    electionDays,
    reminderElections,
    ballotLines,
    chats,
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
    readAlertVotes(db, voteRefs, ctx.flags),
    readAlertMoney(db, moneyRefs, ctx.flags),
    readResultSources(db, resultRefs),
    readHolderDays(db, holderRefs),
    readElectionDays(db, candidacyIds),
    loadReminderElections(db, [...new Set(reminderElectionIds)]),
    readBallotLines(db, viewerId, reminderRunIds),
    readChatRows(db, viewerId, heads.values(), ctx.now),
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
  // The person a row names, unless retired or left out (roster-only).
  const livePerson = (id: string): PersonSummary | null => {
    const person = people.get(id);
    return person === undefined || person.retiredAt !== null ? null : person;
  };

  // The votes of a group's rows whose headline vote is shown now, newest first.
  const shownVotes = (key: string) =>
    (alertRows.get(key) ?? []).flatMap((row) => {
      const ref = alertVoteRefOf(row);
      const parsed = targetSchemaFor('new_vote').safeParse(row.target);
      return ref === null || !parsed.success || !votes.has(alertVoteKey(ref))
        ? []
        : [
            {
              personId: ref.personId,
              rollCallCount: parsed.data.roll_call_count,
              issues: parsed.data.issue_ids,
            },
          ];
    });
  // The people of a group's rows whose total is shown now.
  const shownTotals = (key: string) =>
    (alertRows.get(key) ?? []).flatMap((row) => {
      const ref = alertMoneyRefOf(row);
      return ref === null || !money.has(alertMoneyKey(ref)) ? [] : [ref];
    });

  const views: NotificationView[] = [];
  for (const group of groups) {
    const head = heads.get(group.headId);
    if (head === undefined) {
      continue;
    }
    const key = groupId(group.groupKey, dayFloors(group.day).lo);
    const actorIdsOfGroup = actorsByGroup.get(key) ?? [];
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
      case 'new_chat': {
        const parsed = targetSchemaFor('new_chat').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({ ...common, type: 'new_chat', conversationId: parsed.data.id });
        break;
      }
      case 'group_invited': {
        const parsed = targetSchemaFor('group_invited').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const groupName = chats.invitations.get(parsed.data.id);
        if (groupName !== undefined) {
          views.push({
            ...common,
            type: 'group_invited',
            invitationId: parsed.data.id,
            groupName,
          });
        }
        break;
      }
      case 'discussion_added': {
        const parsed = targetSchemaFor('discussion_added').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const added = chats.added.get(parsed.data.day);
        const room = added === undefined ? undefined : chats.rooms.get(added.roomId);
        if (added !== undefined && room !== undefined) {
          views.push({ ...common, type: 'discussion_added', room, discussionCount: added.count });
        }
        break;
      }
      case 'room_reply': {
        const parsed = targetSchemaFor('room_reply').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const room = chats.rooms.get(parsed.data.room_id);
        if (room !== undefined) {
          views.push({
            ...common,
            type: 'room_reply',
            room,
            messageId: parsed.data.id,
            position: parsed.data.position,
          });
        }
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
          electionDate: electionDays.get(parsed.data.candidacy_id) ?? null,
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
        const stored = { closesOn: parsed.data.closes_on, closesTime: parsed.data.closes_time };
        const run = parsed.data.declaration_id;
        const election = reminderElections.get(parsed.data.id);
        const declared =
          run === null || !ballotLines.has(run)
            ? null
            : { ballotLine: ballotLines.get(run) ?? null };
        const about = {
          office: officeRefOf(office),
          electionId: parsed.data.id,
          declarationId: run,
        };
        const unsettled = parsed.data.unsettled === true;
        const row = reminderRowOf(
          election,
          { ...stored, unsettled },
          declared,
          localDateTimeIn(office.timezone, ctx.now).date,
        );
        // The list and the count leave out what is not drawn here (`hiddenReminderIds`).
        if (row.kind === 'gone' || (row.kind === 'unsettled' && !ctx.reader.hasChats)) {
          break;
        }
        if (row.kind === 'unsettled') {
          views.push({ ...common, type: 'deadline_unsettled', ...about });
          break;
        }
        const current = row.deadline;
        const closesOn = unsettled && current !== null ? current.closesOn : stored.closesOn;
        views.push({
          ...common,
          type: 'deadline_reminder',
          ...about,
          days: parsed.data.days,
          closesOn,
          // The hour of the stored day as it stands now; a deadline that moved leaves the row as written.
          closesTime: current?.closesOn === closesOn ? current.closesTime : stored.closesTime,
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
      case 'result_certified': {
        const parsed = targetSchemaFor('result_certified').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.id);
        if (office === null) {
          break;
        }
        const { election_date: electionDate } = parsed.data;
        const racer = racers.get(`${office.id}:${electionDate}`);
        const officeCount = standing.get(head.id)?.officeCount ?? 1;
        views.push({
          ...common,
          type: 'result_certified',
          office: officeRefOf(office),
          person: racer === undefined || officeCount > 1 ? null : livePerson(racer),
          electionDate,
          officeCount,
          sourceUrl: sendableAddress(resultSources.get(`${office.id}:${electionDate}`) ?? null),
        });
        break;
      }
      case 'holder_changed': {
        const parsed = targetSchemaFor('holder_changed').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.id);
        const person = livePerson(parsed.data.person_id);
        if (office === null || person === null) {
          break;
        }
        const day = holderDays.get(`${office.id}:${parsed.data.person_id}`);
        views.push({
          ...common,
          type: 'holder_changed',
          office: officeRefOf(office),
          person,
          since: day?.since ?? null,
          moreCount: parsed.data.more_count,
          officeCount: standing.get(head.id)?.officeCount ?? 1,
          sourceUrl: sendableAddress(day?.url ?? null),
        });
        break;
      }
      case 'account_notice': {
        const parsed = targetSchemaFor('account_notice').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const { notice, subject_type: subjectType, subject_id: subjectId } = parsed.data;
        const room =
          notice === 'content_removed' && chats.noticeRooms.has(subjectId)
            ? (chats.rooms.get(subjectId) ?? null)
            : null;
        views.push({
          ...common,
          type: 'account_notice',
          notice,
          subjectType,
          subjectId,
          room,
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
        const person = livePerson(parsed.data.person_id);
        if (office === null || person === null) {
          break;
        }
        views.push({
          ...common,
          type: 'new_registration',
          office: officeRefOf(office),
          person,
          candidacyId: parsed.data.id,
          electionDate: electionDays.get(parsed.data.id) ?? null,
        });
        break;
      }
      case 'candidacy_changed': {
        const parsed = targetSchemaFor('candidacy_changed').safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        const person = livePerson(parsed.data.person_id);
        if (office === null || person === null) {
          break;
        }
        views.push({
          ...common,
          type: 'candidacy_changed',
          office: officeRefOf(office),
          person,
          candidacyId: parsed.data.id,
          news: parsed.data.news,
          electionDate: electionDays.get(parsed.data.id) ?? null,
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
        const person = livePerson(parsed.data.person_id);
        // A headline vote held, or switched off, since the row was written leaves the row out.
        const vote = votes.get(
          alertVoteKey({
            rollCallId: parsed.data.headline_roll_call_id,
            personId: parsed.data.person_id,
          }),
        );
        const said = holderVotes(shownVotes(key));
        if (office === null || person === null || vote === undefined || said.votes === 0) {
          break;
        }
        views.push({
          ...common,
          type: 'new_vote',
          office: officeRefOf(office),
          person,
          voteDate: parsed.data.vote_date,
          rollCallCount: said.votes,
          issueIds: said.issues,
          vote: {
            measureNumber: vote.measureIdentifier,
            measureTitle: vote.measureTitle,
            option: vote.option,
            voteBasis: vote.voteBasis,
            itemUrl: vote.sourceUrl,
          },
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
        const person = livePerson(parsed.data.person_id);
        const ref: AlertMoneyRef = {
          personId: parsed.data.person_id,
          scope: parsed.data.scope,
          cycle: parsed.data.cycle,
        };
        const total = money.get(alertMoneyKey(ref));
        const people = peopleNamed(shownTotals(key));
        if (office === null || person === null || total === undefined || people === 0) {
          break;
        }
        views.push({
          ...common,
          // The people the row stands for: two loads of one person's report are one.
          count: people,
          type: 'new_money',
          office: officeRefOf(office),
          person,
          scope: parsed.data.scope,
          cycle: parsed.data.cycle,
          totalReceiptsCents: total.totalReceiptsCents,
          asOf: total.asOf,
          before: total.before,
          sourceUrl: moneySourceUrl(ref, total, office.officeTypeId),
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
