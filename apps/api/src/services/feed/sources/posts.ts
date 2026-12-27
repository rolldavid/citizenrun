import {
  activeElections,
  activeOffices,
  electionStandsAloneSql,
  elections,
  establishedAuthor,
  offices,
  posts,
  users,
  visiblePost,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  FEED_CONSTANTS,
  IMPACT_WEIGHT_OTHER,
  IMPACT_WEIGHT_STARRED,
  headlineIssue,
  postItemKey,
  shareItemKey,
  uuidFloor,
} from '@citizenrun/shared';
import type { FeedCandidate, FeedSourceId, OfficeLevel, ReasonRefs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DAY_MS, dateOfEpochMs, emptyCandidate, hoursBetween } from './candidate-base.ts';
import type { ViewerContext } from './viewer-context.ts';

// The post sources S1 to S3 of L-feed-sources. Every statement filters visibility with the
// shared fragments (visiblePost, and establishedAuthor for posts reached through post_tags: S2 (a)
// and S3, never S1 or S2 (b), which reach a post through its author); no row is removed in
// TypeScript afterwards. Nothing here is logged: keys and ids are behaviour data about one viewer.

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

// The candidacy statuses that make a person a district candidate (L-feed-sources S2 (b)).
const RUNNING_STATUSES = ['committee_registered', 'filed', 'qualified', 'on_ballot', 'advanced'];

const OFFICE_LEVELS: ReadonlySet<string> = new Set<OfficeLevel>([
  'local',
  'county',
  'state',
  'federal',
  'special',
]);

const sp = alias(posts, 'p');
const sau = alias(users, 'au');
const so = alias(offices, 'o');
const se = alias(elections, 'e');

/** The smallest id of the posts of the last `days` days at `now` (the uuid floor). */
function floorOf(now: Date, days: number): string {
  return uuidFloor(new Date(now.getTime() - days * DAY_MS));
}

function uuidArray(ids: Iterable<string>): SQL {
  return sql`${sql.param([...ids])}`;
}

/** One row of a post source, before the post facts are read. */
type SourceRow = {
  postId: string;
  r: number;
  fromFollow: boolean;
  reasonRefs: ReasonRefs;
};

/** The claimed user of each person the viewer follows, as author id to person id. */
async function claimedAuthors(tx: Tx, ctx: ViewerContext): Promise<Map<string, string>> {
  const personOf = new Map<string, string>();
  if (ctx.followedPersonIds.size === 0) {
    return personOf;
  }
  // index: people_pkey
  const rows = await tx.execute<{ id: string; claimed_by: string }>(
    sql`select pe.id, pe.claimed_by from people pe
        where pe.id = any(${uuidArray(ctx.followedPersonIds)}::uuid[]) and pe.claimed_by is not null`,
    'objects',
  );
  for (const row of rows) {
    const known = personOf.get(row.claimed_by);
    if (known === undefined || row.id < known) {
      personOf.set(row.claimed_by, row.id);
    }
  }
  return personOf;
}

// ---------------------------------------------------------------------------------------------------
// Post facts

type PostFacts = {
  id: string;
  kind: string;
  repostOf: string | null;
  sharedOfficeId: string | null;
  authorId: string;
  createdAt: Date;
  rankedLikes: number;
  rankedComments: number;
  rankedReposts: number;
  mediaCount: number;
  isVideo: boolean;
  officeIds: readonly string[];
};

type TaggedOffice = {
  officeTypeId: string;
  level: OfficeLevel;
  relevance: Map<string, 1 | 2 | 3>;
};

function relevanceOf(value: number | string): 1 | 2 | 3 {
  const n = Number(value);
  if (n === 1 || n === 2 || n === 3) {
    return n;
  }
  throw new RangeError('An office issue has a relevance outside 1 to 3.');
}

function levelOf(value: string): OfficeLevel {
  if (!OFFICE_LEVELS.has(value)) {
    throw new RangeError('An office type has an unknown level.');
  }
  return value as OfficeLevel; // checked against the five levels above
}

/** Per post: its own columns and the effective post's ranked counters, media and office tags. */
async function loadPostFacts(tx: Tx, postIds: readonly string[]): Promise<Map<string, PostFacts>> {
  // index: posts_pkey (both reads); post_media_position_key (post_id prefix); post_tags_pkey (post_id prefix)
  const rows = await tx.execute<{
    id: string;
    kind: string;
    repost_of: string | null;
    shared_office_id: string | null;
    author_id: string;
    created_ms: number | string;
    ranked_like_count: number;
    ranked_comment_count: number;
    ranked_repost_count: number;
    media_count: number;
    is_video: boolean;
    office_ids: string[];
  }>(
    sql`select p.id, p.kind, p.repost_of, p.shared_office_id, p.author_id,
               (extract(epoch from p.created_at) * 1000)::float8 as created_ms,
               ep.ranked_like_count, ep.ranked_comment_count, ep.ranked_repost_count,
               (select count(*) from post_media m where m.post_id = ep.id)::int as media_count,
               exists (select 1 from post_media m where m.post_id = ep.id and m.kind = 'video') as is_video,
               coalesce((select json_agg(pt.target_id order by pt.target_id) from post_tags pt
                         where pt.post_id = ep.id and pt.target_type = 'office'), '[]'::json) as office_ids
        from posts p
        join posts ep on ep.id = coalesce(p.repost_of, p.id)
        where p.id = any(${uuidArray(postIds)}::uuid[])`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        kind: row.kind,
        repostOf: row.repost_of,
        sharedOfficeId: row.shared_office_id,
        authorId: row.author_id,
        createdAt: dateOfEpochMs(row.created_ms),
        rankedLikes: row.ranked_like_count,
        rankedComments: row.ranked_comment_count,
        rankedReposts: row.ranked_repost_count,
        mediaCount: row.media_count,
        isVideo: row.is_video,
        officeIds: row.office_ids,
      },
    ]),
  );
}

/** For each tagged office: its type, the type's level and its office_issues for the viewer's issues. */
async function loadTaggedOffices(
  tx: Tx,
  ctx: ViewerContext,
  officeIds: readonly string[],
): Promise<Map<string, TaggedOffice>> {
  const tagged = new Map<string, TaggedOffice>();
  if (officeIds.length === 0 || ctx.issues.length === 0) {
    return tagged;
  }
  // index: offices_pkey; office_types_pkey; office_issues_pkey (office_id prefix)
  const rows = await tx.execute<{
    id: string;
    office_type_id: string;
    level: string;
    issue_id: string | null;
    relevance: number | string | null;
  }>(
    sql`select ${so.id} as id, ${so.officeTypeId} as office_type_id, ot.level, oi.issue_id, oi.relevance
        from ${offices} ${so}
        join office_types ot on ot.id = ${so.officeTypeId}
        left join office_issues oi on oi.office_id = ${so.id}
          and oi.issue_id = any(${sql.param(ctx.issues.map((issue) => issue.issueId))}::text[])
        where ${so.id} = any(${uuidArray(officeIds)}::uuid[]) and ${activeOffices(so)}`,
    'objects',
  );
  for (const row of rows) {
    let office = tagged.get(row.id);
    if (office === undefined) {
      office = {
        officeTypeId: row.office_type_id,
        level: levelOf(row.level),
        relevance: new Map(),
      };
      tagged.set(row.id, office);
    }
    if (row.issue_id !== null && row.relevance !== null) {
      office.relevance.set(row.issue_id, relevanceOf(row.relevance));
    }
  }
  return tagged;
}

type IssueFields = Pick<FeedCandidate, 'issueIds' | 'itemIssue' | 'officeTypeId' | 'officeLevel'>;

/**
 * Issues from tags (L-feed-candidate): the union of the viewer's issues in the tagged offices'
 * office_issues, in issues.sort order; the item issue with the largest a × R over the offices
 * (L-headline-issue per office; ties to the starred issue, then the lower sort, then the smaller
 * office id); the type and level of the office that gave it.
 */
function issuesFromTags(
  officeIds: readonly string[],
  tagged: ReadonlyMap<string, TaggedOffice>,
  ctx: Pick<ViewerContext, 'issues' | 'issueSort'>,
): IssueFields {
  const union = new Set<string>();
  let best: {
    issueId: string;
    weight: number;
    starred: boolean;
    sort: number;
    office: TaggedOffice;
  } | null = null;
  for (const officeId of [...officeIds].sort()) {
    const office = tagged.get(officeId);
    if (office === undefined) {
      continue;
    }
    for (const issueId of office.relevance.keys()) {
      union.add(issueId);
    }
    const issueId = headlineIssue(ctx.issues, office.relevance, ctx.issueSort);
    if (issueId === null) {
      continue;
    }
    const starred = ctx.issues.some((issue) => issue.issueId === issueId && issue.starred);
    const weight =
      (starred ? IMPACT_WEIGHT_STARRED : IMPACT_WEIGHT_OTHER) *
      (office.relevance.get(issueId) ?? 0);
    const sort = ctx.issueSort.get(issueId) ?? Number.MAX_SAFE_INTEGER;
    if (
      best === null ||
      weight > best.weight ||
      (weight === best.weight && starred && !best.starred) ||
      (weight === best.weight && starred === best.starred && sort < best.sort)
    ) {
      best = { issueId, weight, starred, sort, office };
    }
  }
  const sortOf = (id: string): number => ctx.issueSort.get(id) ?? Number.MAX_SAFE_INTEGER;
  return {
    issueIds: [...union].sort((a, b) => sortOf(a) - sortOf(b)),
    itemIssue: best?.issueId ?? null,
    officeTypeId: best?.office.officeTypeId ?? null,
    officeLevel: best?.office.level ?? null,
  };
}

/** The candidates of one post source's rows, in the rows' order (05 "Ids for the stored item"). */
async function postCandidates(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
  source: FeedSourceId,
  rows: readonly SourceRow[],
  personOfAuthor: ReadonlyMap<string, string>,
): Promise<FeedCandidate[]> {
  if (rows.length === 0) {
    return [];
  }
  const facts = await loadPostFacts(
    tx,
    rows.map((row) => row.postId),
  );
  const officeIds = new Set<string>();
  for (const fact of facts.values()) {
    for (const id of fact.officeIds) {
      officeIds.add(id);
    }
  }
  const tagged = await loadTaggedOffices(tx, ctx, [...officeIds]);
  const candidates: FeedCandidate[] = [];
  for (const row of rows) {
    const fact = facts.get(row.postId);
    if (fact === undefined) {
      continue;
    }
    const share = fact.kind === 'repost' && fact.sharedOfficeId !== null;
    const common: Partial<FeedCandidate> = {
      ...issuesFromTags(fact.officeIds, tagged, ctx),
      ageHours: hoursBetween(fact.createdAt, now),
      rankedLikes: fact.rankedLikes,
      rankedComments: fact.rankedComments,
      rankedReposts: fact.rankedReposts,
      mediaCount: share ? 0 : fact.mediaCount,
      isVideo: share ? false : fact.isVideo,
      authorFollowed: ctx.followedUserIds.has(fact.authorId) || personOfAuthor.has(fact.authorId),
      fromFollow: row.fromFollow,
      reasonRefs: row.reasonRefs,
    };
    if (fact.kind === 'repost' && fact.repostOf !== null) {
      candidates.push({
        ...emptyCandidate(postItemKey(fact.repostOf), 'repost', source, row.r),
        ...common,
        postId: fact.repostOf,
        repostIds: [fact.id],
      });
    } else if (share) {
      candidates.push({
        ...emptyCandidate(shareItemKey(fact.id), 'office_share', source, row.r),
        ...common,
        postId: fact.id,
      });
    } else if (fact.kind === 'post' || fact.kind === 'share') {
      // A share is stored as a post, so a server that does not know shares still reads the snapshot;
      // the page reader names it (D-1160).
      candidates.push({
        ...emptyCandidate(postItemKey(fact.id), 'post', source, row.r),
        ...common,
        postId: fact.id,
      });
    }
  }
  return candidates;
}

function refs(partial: Partial<ReasonRefs>): ReasonRefs {
  return { follow: null, district: null, state: null, ...partial };
}

// ---------------------------------------------------------------------------------------------------
// S1 follow posts

/** S1: posts of followed users and of the claimed users of followed people, newest first. */
export async function followPosts(tx: Tx, ctx: ViewerContext, now: Date): Promise<FeedCandidate[]> {
  const personOfAuthor = await claimedAuthors(tx, ctx);
  const authors = new Set([...ctx.followedUserIds, ...personOfAuthor.keys()]);
  if (authors.size === 0) {
    return [];
  }
  const floor = floorOf(now, CAPS.followPostsDays);
  // index: posts_author
  const rows = await tx.execute<{ id: string; author_id: string }>(
    sql`select ${sp.id} as id, ${sp.authorId} as author_id
        from ${posts} ${sp}
        join ${users} ${sau} on ${sau.id} = ${sp.authorId}
        where ${sp.authorId} = any(${uuidArray(authors)}::uuid[]) and ${sp.id} > ${floor}::uuid
          and ${visiblePost(ctx.userId, sp, sau)}
        order by ${sp.id} desc
        limit ${CAPS.followPostsCap}`,
    'objects',
  );
  return postCandidates(
    tx,
    ctx,
    now,
    'follow_posts',
    rows.map((row) => {
      const person = personOfAuthor.get(row.author_id);
      const follow = ctx.followedUserIds.has(row.author_id)
        ? { type: 'user' as const, id: row.author_id }
        : person === undefined
          ? null
          : { type: 'person' as const, id: person };
      return {
        postId: row.id,
        r: R.followedAccount,
        fromFollow: true,
        reasonRefs: refs({ follow }),
      };
    }),
    personOfAuthor,
  );
}

// ---------------------------------------------------------------------------------------------------
// S2 tagged and district-candidate posts

/**
 * S2: (a) posts tagging an office or person the viewer follows; (b) posts by the claimed users of
 * people running for an upcoming election of an office in the viewer's districts. One row per
 * post, the higher R kept, newest first.
 */
export async function taggedPosts(tx: Tx, ctx: ViewerContext, now: Date): Promise<FeedCandidate[]> {
  const districtIds = ctx.districts.map((district) => district.id);
  if (
    ctx.followedOfficeIds.size === 0 &&
    ctx.followedPersonIds.size === 0 &&
    districtIds.length === 0
  ) {
    return [];
  }
  const personOfAuthor = await claimedAuthors(tx, ctx);
  const floor = floorOf(now, CAPS.followPostsDays);
  // index: post_tags_target (a); offices_district, elections_contest_key, candidacies_election, posts_author (b); posts_pkey
  const rows = await tx.execute<{
    post_id: string;
    branch: 'a' | 'b';
    office_ref: string | null;
    person_ref: string | null;
    district_id: string | null;
  }>(
    sql`with tagged as (
          select pt.post_id,
                 (array_agg(pt.target_id order by pt.target_id) filter (where pt.target_type = 'office'))[1] as office_ref,
                 (array_agg(pt.target_id order by pt.target_id) filter (where pt.target_type = 'person'))[1] as person_ref
          from post_tags pt
          where ((pt.target_type = 'office' and pt.target_id = any(${uuidArray(ctx.followedOfficeIds)}::uuid[]))
                 or (pt.target_type = 'person' and pt.target_id = any(${uuidArray(ctx.followedPersonIds)}::uuid[])))
            and pt.post_id > ${floor}::uuid
          group by pt.post_id
        ),
        running as (
          select pe.claimed_by as author_id,
                 (array_agg(${so.districtId} order by ${so.id}))[1] as district_id
          from ${offices} ${so}
          join ${elections} ${se} on ${se.officeId} = ${so.id}
          join candidacies c on c.election_id = ${se.id}
          join people pe on pe.id = c.person_id
          where ${so.districtId} = any(${uuidArray(districtIds)}::uuid[]) and ${activeOffices(so)}
            and ${activeElections(se)} and ${se.electionDate} >= ${ctx.todayPagoPago}::date
            and ${electionStandsAloneSql('e')}
            and c.status = any(${sql.param(RUNNING_STATUSES)}::text[])
            and pe.claimed_by is not null
          group by pe.claimed_by
        ),
        merged as (
          select t.post_id, ${R.followedOffice}::float8 as r, 'a' as branch,
                 t.office_ref, t.person_ref, null::uuid as district_id
          from tagged t
          union all
          select rp.id, ${R.district}::float8, 'b', null::uuid, null::uuid, ru.district_id
          from running ru
          join posts rp on rp.author_id = ru.author_id and rp.id > ${floor}::uuid
        ),
        best as (
          -- (a) reaches a post through a tag, so its author must be established; (b) does not.
          select distinct on (m.post_id) m.*
          from merged m
          join ${posts} ${sp} on ${sp.id} = m.post_id
          join ${users} ${sau} on ${sau.id} = ${sp.authorId}
          where ${visiblePost(ctx.userId, sp, sau)}
            and (m.branch = 'b' or ${establishedAuthor(sau)})
          order by m.post_id, m.r desc, m.branch
        )
        select b.post_id, b.branch, b.office_ref, b.person_ref, b.district_id
        from best b
        order by b.post_id desc
        limit ${CAPS.taggedPostsCap}`,
    'objects',
  );
  return postCandidates(
    tx,
    ctx,
    now,
    'tagged_posts',
    rows.map((row) => {
      if (row.branch === 'a') {
        const follow =
          row.office_ref !== null
            ? { type: 'office' as const, id: row.office_ref }
            : row.person_ref !== null
              ? { type: 'person' as const, id: row.person_ref }
              : null;
        return {
          postId: row.post_id,
          r: R.followedOffice,
          fromFollow: false,
          reasonRefs: refs({ follow }),
        };
      }
      return {
        postId: row.post_id,
        r: R.district,
        fromFollow: false,
        reasonRefs: refs({ district: row.district_id }),
      };
    }),
    personOfAuthor,
  );
}

// ---------------------------------------------------------------------------------------------------
// S3 issue-tagged posts

/**
 * S3: posts tagging an office with an office_issues row for one of the viewer's issues, by the
 * best tier of its matching offices (the viewer's districts, the viewer's state, the nation), then
 * newest first.
 */
export async function issuePosts(tx: Tx, ctx: ViewerContext, now: Date): Promise<FeedCandidate[]> {
  if (ctx.issues.length === 0) {
    return [];
  }
  const personOfAuthor = await claimedAuthors(tx, ctx);
  const floor = floorOf(now, CAPS.issuePostsDays);
  const issueIds = sql.param(ctx.issues.map((issue) => issue.issueId));
  const districtIds = uuidArray(ctx.districts.map((district) => district.id));
  const t0 = alias(offices, 't0');
  // index: offices_district, office_issues_pkey, post_tags_target (tier 0); posts_pkey, post_tags_pkey, offices_pkey, office_issues_pkey (tiers 1 and 2)
  const rows = await tx.execute<{ post_id: string; tier: number; district_id: string | null }>(
    sql`with district_offices as (
          select ${t0.id} as id, ${t0.districtId} as district_id
          from ${offices} ${t0}
          where ${t0.districtId} = any(${districtIds}::uuid[]) and ${activeOffices(t0)}
            and exists (select 1 from office_issues oi where oi.office_id = ${t0.id} and oi.issue_id = any(${issueIds}::text[]))
        ),
        tier_district as (
          select pt.post_id, 0 as tier, d.id as office_id, d.district_id
          from district_offices d
          join post_tags pt on pt.target_type = 'office' and pt.target_id = d.id and pt.post_id > ${floor}::uuid
        ),
        tier_wide as (
          select pt.post_id, case when ${so.state} = ${ctx.state}::text then 1 else 2 end as tier,
                 ${so.id} as office_id, null::uuid as district_id
          from posts wp
          join post_tags pt on pt.post_id = wp.id and pt.target_type = 'office'
          join ${offices} ${so} on ${so.id} = pt.target_id
          where wp.id > ${floor}::uuid and wp.kind = 'post' and ${activeOffices(so)}
            and not (${so.districtId} = any(${districtIds}::uuid[]))
            and exists (select 1 from office_issues oi where oi.office_id = ${so.id} and oi.issue_id = any(${issueIds}::text[]))
        ),
        best as (
          select distinct on (a.post_id) a.post_id, a.tier, a.district_id
          from (select * from tier_district union all select * from tier_wide) a
          order by a.post_id, a.tier, a.office_id
        )
        select b.post_id, b.tier, b.district_id
        from best b
        join ${posts} ${sp} on ${sp.id} = b.post_id
        join ${users} ${sau} on ${sau.id} = ${sp.authorId}
        where ${sp.kind} = 'post' and ${visiblePost(ctx.userId, sp, sau)} and ${establishedAuthor(sau)}
        order by b.tier, b.post_id desc
        limit ${CAPS.issuePostsCap}`,
    'objects',
  );
  return postCandidates(
    tx,
    ctx,
    now,
    'issue_posts',
    rows.map((row) => {
      const tier = row.tier;
      if (tier === 0) {
        return {
          postId: row.post_id,
          r: R.district,
          fromFollow: false,
          reasonRefs: refs({ district: row.district_id }),
        };
      }
      if (tier === 1) {
        return {
          postId: row.post_id,
          r: R.state,
          fromFollow: false,
          reasonRefs: refs({ state: ctx.state }),
        };
      }
      return { postId: row.post_id, r: R.nation, fromFollow: false, reasonRefs: refs({}) };
    }),
    personOfAuthor,
  );
}
