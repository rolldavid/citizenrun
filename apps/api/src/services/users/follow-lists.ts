import {
  activeOffices,
  activePeople,
  governmentEndedOnSql,
  offices,
  officeTodaySql,
  people,
  users,
  visibleUser,
} from '@citizenrun/db';
import { ApiError, LIMITS } from '@citizenrun/shared';
import type {
  FollowListItem,
  ListUserFollowersQuery,
  ListUserFollowingQuery,
  OfficeSummary,
  Page,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { readCountedCursor, signCountedCursor } from '../../lib/counted-cursor.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf, loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import { ownedPersonId, resolveVisibleUser } from './resolve-user.ts';
import { loadUserSummaries } from './user-summary.ts';

// E-USR-03 and E-USR-04 (CTL-28, INV-05). Anyone but the list's owner is served at
// most FOLLOW_LIST_MAX_FOR_OTHERS entries, counted in a cursor signed for this list of this user.
// The cursor keeps `at` as the microsecond text SQL wrote: a Date would drop the microseconds and
// repeat or skip rows that share a millisecond.

/** The most entries of a follow list served to anyone but its owner. */
export const FOLLOW_LIST_MAX_FOR_OTHERS = LIMITS.followListMaxForOthers;

const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The place in E-USR-03's list: the last follow's time and follower. */
export const FollowersCursorSchema = z.object({
  at: z.string().regex(AT_PATTERN),
  id: z.uuid(),
});

/** The place in E-USR-04's list: the last follow's time and target. */
export const FollowingCursorSchema = z.object({
  at: z.string().regex(AT_PATTERN),
  type: z.enum(['user', 'person', 'office']),
  id: z.uuid(),
});

/** What one page may read: nothing once a non-owner has been served the cap, else up to the cap. */
function pageSize(
  isOwner: boolean,
  served: number,
  limit: number,
): { take: number; done: boolean } {
  const remaining = isOwner ? Number.POSITIVE_INFINITY : FOLLOW_LIST_MAX_FOR_OTHERS - served;
  if (remaining <= 0) {
    return { take: 0, done: true };
  }
  return { take: Math.min(limit, remaining) + 1, done: false };
}

/** Whether another page may follow one that returned `returned` rows of `take`. */
function hasMore(
  rows: number,
  take: number,
  isOwner: boolean,
  served: number,
  returned: number,
): boolean {
  return rows === take && (isOwner || served + returned < FOLLOW_LIST_MAX_FOR_OTHERS);
}

const fu = alias(users, 'fu');

type FollowerRow = { at: string; followerId: string };

/** E-USR-03: the user's followers, and the followers of the person they own listed once. */
export async function listUserFollowers(
  deps: Deps,
  viewer: Viewer,
  handle: string,
  query: ListUserFollowersQuery,
  now: Date,
): Promise<Page<UserSummary>> {
  const user = await resolveVisibleUser(deps.db, viewer.userId, handle);
  if (user === null) {
    throw new ApiError('not_found');
  }
  const own = { list: 'followers', userId: user.id } as const;
  const from =
    query.cursor === undefined ? null : readCountedCursor(deps.keyRing, own, query.cursor, now);
  const cursor = from === null ? null : decodeCursor(FollowersCursorSchema, from.cursor);
  const isOwner = viewer.userId === user.id;
  const served = from?.taken ?? 0;
  const { take, done } = pageSize(isOwner, served, query.limit);
  if (done) {
    return { items: [], nextCursor: null };
  }
  const personId = await ownedPersonId(deps.db, user.id);
  const at = cursor?.at ?? null;
  const afterId = cursor?.id ?? null;
  // Each branch applies the visibility test before its own limit, so a hidden row never shortens
  // a page that has more rows.
  // index: follows_target
  const rows = await deps.db.execute<FollowerRow>(
    sql`with page as (
          (select f.created_at, f.follower_id from follows f join ${users} ${fu} on ${fu.id} = f.follower_id
            where f.target_type = 'user' and f.target_id = ${user.id}::uuid
              and ${visibleUser(viewer.userId, fu)}
              and (${at}::timestamptz is null
                   or (f.created_at, f.follower_id) < (${at}::timestamptz, ${afterId}::uuid))
            order by f.created_at desc, f.follower_id desc limit ${take})
          union all
          (select f.created_at, f.follower_id from follows f join ${users} ${fu} on ${fu.id} = f.follower_id
            where ${personId}::uuid is not null and f.target_type = 'person'
              and f.target_id = ${personId}::uuid and ${visibleUser(viewer.userId, fu)}
              and not exists (select 1 from follows f2
                              where f2.follower_id = f.follower_id and f2.target_type = 'user'
                                and f2.target_id = ${user.id}::uuid)
              and (${at}::timestamptz is null
                   or (f.created_at, f.follower_id) < (${at}::timestamptz, ${afterId}::uuid))
            order by f.created_at desc, f.follower_id desc limit ${take})
        )
        select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
               follower_id as "followerId"
        from page order by created_at desc, follower_id desc limit ${take}`,
    'objects',
  );
  const page = rows.length === take ? rows.slice(0, take - 1) : rows;
  const last = page.at(-1);
  const nextCursor =
    last !== undefined && hasMore(rows.length, take, isOwner, served, page.length)
      ? signCountedCursor(
          deps.keyRing,
          own,
          {
            cursor: encodeCursor(FollowersCursorSchema, { at: last.at, id: last.followerId }),
            taken: served + page.length,
          },
          now,
        )
      : null;
  const summaries = await loadUserSummaries(
    deps.db,
    viewer.userId,
    page.map((row) => row.followerId),
    { media: deps.storage.media, now },
  );
  const items = page.flatMap((row) => {
    const summary = summaries.get(row.followerId);
    return summary === undefined ? [] : [summary];
  });
  return { items, nextCursor };
}

const tu = alias(users, 'tu');
const tp = alias(people, 'tp');
const tof = alias(offices, 'tof');

type FollowingRow = {
  targetType: 'user' | 'person' | 'office';
  targetId: string;
  at: string;
  followedAt: string;
};

/**
 * E-USR-04: what the user follows. Offices and unclaimed people are listed to the owner alone;
 * a followed user the viewer may not see is left out.
 */
export async function listUserFollowing(
  deps: Deps,
  viewer: Viewer,
  handle: string,
  query: ListUserFollowingQuery,
  now: Date,
): Promise<Page<FollowListItem>> {
  const user = await resolveVisibleUser(deps.db, viewer.userId, handle);
  if (user === null) {
    throw new ApiError('not_found');
  }
  const own = { list: 'following', userId: user.id } as const;
  const from =
    query.cursor === undefined ? null : readCountedCursor(deps.keyRing, own, query.cursor, now);
  const cursor = from === null ? null : decodeCursor(FollowingCursorSchema, from.cursor);
  const isOwner = viewer.userId === user.id;
  const served = from?.taken ?? 0;
  const { take, done } = pageSize(isOwner, served, query.limit);
  if (done) {
    return { items: [], nextCursor: null };
  }
  const at = cursor?.at ?? null;
  const afterType = cursor?.type ?? null;
  const afterId = cursor?.id ?? null;
  // index: follows_follower
  const rows = await deps.db.execute<FollowingRow>(
    sql`select f.target_type as "targetType", f.target_id as "targetId",
               to_char(f.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
               to_char(f.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "followedAt"
        from follows f
        left join ${users} ${tu} on f.target_type = 'user' and ${tu.id} = f.target_id
        left join ${people} ${tp} on f.target_type = 'person' and ${tp.id} = f.target_id
        left join ${offices} ${tof} on f.target_type = 'office' and ${tof.id} = f.target_id
        left join jurisdictions toj on toj.id = ${tof.jurisdictionId}
        where f.follower_id = ${user.id}::uuid
          and (${at}::timestamptz is null
               or (f.created_at, f.target_type, f.target_id)
                  < (${at}::timestamptz, ${afterType}::text, ${afterId}::uuid))
          and ((f.target_type = 'user' and ${tu.id} is not null and ${visibleUser(viewer.userId, tu)})
            or (f.target_type = 'person' and ${tp.id} is not null and ${activePeople(tp)}
                and (${isOwner}::boolean or ${tp.claimedBy} is not null))
            or (f.target_type = 'office' and ${isOwner}::boolean and ${tof.id} is not null
                and (${activeOffices(tof)}
                     or (${governmentEndedOnSql('toj', officeTodaySql(sql`toj.timezone`, now))}) is not null)))
        order by f.created_at desc, f.target_type desc, f.target_id desc
        limit ${take}`,
    'objects',
  );
  const page = rows.length === take ? rows.slice(0, take - 1) : rows;
  const last = page.at(-1);
  const nextCursor =
    last !== undefined && hasMore(rows.length, take, isOwner, served, page.length)
      ? signCountedCursor(
          deps.keyRing,
          own,
          {
            cursor: encodeCursor(FollowingCursorSchema, {
              at: last.at,
              type: last.targetType,
              id: last.targetId,
            }),
            taken: served + page.length,
          },
          now,
        )
      : null;
  const idsOf = (type: FollowingRow['targetType']): string[] =>
    page.filter((row) => row.targetType === type).map((row) => row.targetId);
  const userIds = idsOf('user');
  const personIds = idsOf('person');
  const officeIds = idsOf('office');
  const ctx = civicReadContextOf(deps);
  const userCards: Map<string, UserSummary> =
    userIds.length === 0
      ? new Map<string, UserSummary>()
      : await loadUserSummaries(deps.db, viewer.userId, userIds, { media: ctx.media, now });
  const personCards: Map<string, PersonSummary> =
    personIds.length === 0
      ? new Map<string, PersonSummary>()
      : await loadPersonSummaries(deps.db, { ids: personIds, viewerId: viewer.userId, now, ctx });
  const officeCards: Map<string, OfficeSummary> =
    officeIds.length === 0
      ? new Map<string, OfficeSummary>()
      : await loadOfficeSummaries(deps.db, { ids: officeIds, viewerId: viewer.userId, now, ctx });
  // An item its loader leaves out is dropped; the cursor has already moved past it.
  const items = page.flatMap((row): FollowListItem[] => {
    const { followedAt } = row;
    switch (row.targetType) {
      case 'user': {
        const card = userCards.get(row.targetId);
        return card === undefined ? [] : [{ targetType: 'user', followedAt, user: card }];
      }
      case 'person': {
        const card = personCards.get(row.targetId);
        return card === undefined ? [] : [{ targetType: 'person', followedAt, person: card }];
      }
      case 'office': {
        const card = officeCards.get(row.targetId);
        return card === undefined ? [] : [{ targetType: 'office', followedAt, office: card }];
      }
    }
  });
  return { items, nextCursor };
}
