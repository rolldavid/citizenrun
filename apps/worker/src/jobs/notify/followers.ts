import { readMergedPeople } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import type { Recipient } from './social-recipients.ts';

// The followers of one office or person, a page at a time along the index `follows_target`: the newest
// follow first. A page is known by the time of its last follow and never by a user, so that no job on
// file says who follows whom.

/** The keyset start of a walk by user: no user id sorts before it. */
export const FIRST_USER_ID = '00000000-0000-0000-0000-000000000000';

/** One batch of the followers of any of `targetIds`, by user id, each once. */
export type FollowerBatch = {
  targetType: FollowTarget['type'];
  targetIds: readonly string[];
  /** Only users after this one. */
  after: string;
  /** The keys of notices whose recipients are left out. */
  notTold: readonly string[];
  /** The offices whose followers are left out: they hear it with the office. */
  notOf?: readonly string[];
};

/** The active users of a batch, as `u`; a bookmark is not a follow. */
export function followerBatchSql(batch: FollowerBatch): SQL {
  const { targetType, targetIds, after, notTold, notOf = [] } = batch;
  // index: follows_target; follows_pkey; users_pkey; notifications_one_dedupe
  return sql`(select distinct f.follower_id from follows f
              where f.target_type = ${targetType} and f.target_id = any(${sql.param([...targetIds])}::uuid[])
                and f.follower_id > ${after}::uuid) mine
             join users u on u.id = mine.follower_id and u.status = 'active'
                         and not exists (
                           select 1 from notifications n
                           where n.user_id = u.id and n.dedupe_key = any(${sql.param([...notTold])}::text[]))
                         and not exists (
                           select 1 from follows o
                           where o.follower_id = u.id and o.target_type = 'office'
                             and o.target_id = any(${sql.param([...notOf])}::uuid[]))`;
}

/**
 * Of these people the ones somebody follows, each with every id a follow of them may have been made with
 * (readMergedPeople).
 */
export async function followedPeople(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const known = await readMergedPeople(db, personIds);
  if (known.size === 0) {
    return known;
  }
  // index: follows_target
  const rows = await db.execute<{ id: string }>(
    sql`select w.id from unnest(${sql.param([...new Set([...known.values()].flat())])}::uuid[]) as w(id)
        where exists (select 1 from follows f where f.target_type = 'person' and f.target_id = w.id)`,
    'objects',
  );
  const followed = new Set(rows.map((row) => row.id));
  return new Map([...known].filter(([, ids]) => ids.some((id) => followed.has(id))));
}

export type FollowTarget = { type: 'office' | 'person'; id: string };

export type FollowerPage = {
  /** The followers whose account is active. */
  followers: Recipient[];
  /** Where the next page starts, in microseconds since 1970; null when this was the last one. */
  next: number | null;
};

/**
 * One page: the follows older than `before`, all of them that share the time of the last one. `notTold`
 * is the key of a notice whose recipients are left out.
 */
export async function followerPage(
  db: Db | Tx,
  input: { target: FollowTarget; before: number | null; notTold: string | null },
): Promise<FollowerPage> {
  const { target, before, notTold } = input;
  const older =
    before === null
      ? sql``
      : sql`and f.created_at < 'epoch'::timestamptz + ${before}::bigint * interval '1 microsecond'`;
  // index: follows_target; users_pkey; notifications_one_dedupe
  const rows = await db.execute<{
    user_id: string;
    notification_settings: unknown;
    hears: boolean;
    at: string;
  }>(
    sql`with page as materialized (
          select f.follower_id, f.created_at from follows f
          where f.target_type = ${target.type} and f.target_id = ${target.id}::uuid ${older}
          order by f.created_at desc nulls first
          fetch first (${NOTIFY_BATCH_SIZE}::bigint) rows with ties)
        select p.follower_id as user_id, u.notification_settings,
               (extract(epoch from p.created_at) * 1000000)::bigint::text as at,
               u.status = 'active' and not exists (
                 select 1 from notifications n
                 where n.user_id = p.follower_id and n.dedupe_key = ${notTold}::text) as hears
        from page p join users u on u.id = p.follower_id
        order by p.created_at desc, p.follower_id`,
    'objects',
  );
  const last = rows.at(-1);
  return {
    followers: rows
      .filter((row) => row.hears)
      .map((row) => ({ userId: row.user_id, notificationSettings: row.notification_settings })),
    next: last === undefined || rows.length < NOTIFY_BATCH_SIZE ? null : Number(last.at),
  };
}
