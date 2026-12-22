import { sql } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import { SUGGESTION_RULES, buildSuggestionsFor } from '../../sql/suggestions.ts';
import { SEED_USER_IDS } from '../ids.ts';
import type { SeedContext, SeedStep } from '../index.ts';
import { SeedError } from '../step.ts';

// Seed step 060-feed (TEST-seed-feed): suggestions for every seed user from the suggestions build
// run in process, and personalisation off for seed_user_44. seed_user_42 gets one office bookmark
// and one office follow chosen from the loaded sample so that a similar office in the same state
// is among its first three suggestions. No feed event, snapshot, hide, seen row or affinity is
// written.
//
// The similar-office rule reads office_issues, which J-score.issues fills from the jobs step 020
// enqueues; the seed runs before any worker does, so this step first rebuilds office_issues with
// J-score.issues' statement over every live office, as its weekly full run does. The worker's
// later run writes the same rows.

const SEED_USERS: readonly string[] = Object.values(SEED_USER_IDS);
/** The seed user whose suggestions certainly hold a similar office. */
const OFFICE_SUGGESTED_USER = SEED_USER_IDS['42'];
const OFFICE_SUGGESTED_NUMBER = 42;

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

/** A time of the pair's rows: after step 030's rows of the same user, which use `NN × 60 + j` seconds. */
function pairAt(anchor: Date, j: number): string {
  return new Date(
    anchor.getTime() - DAY_MS + (OFFICE_SUGGESTED_NUMBER * 60 + j) * SECOND_MS,
  ).toISOString();
}

/** J-score.issues' delete and insert, for every live office in one go. */
async function rebuildOfficeIssues(tx: Tx): Promise<void> {
  // index: office_issues_pkey (office_id prefix); office_powers_pkey; issue_powers_power
  await tx.execute(
    sql`delete from office_issues
        where office_id in (select o.id from offices o where o.retired_at is null)`,
  );
  await tx.execute(
    sql`insert into office_issues (office_id, issue_id, relevance)
        select op.office_id, ip.issue_id, max(op.relevance)
        from office_powers op
        join issue_powers ip on ip.power_id = op.power_id
        where op.office_id in (select o.id from offices o where o.retired_at is null)
        group by op.office_id, ip.issue_id`,
  );
}

/** The state of the first office (by slug) the user follows. */
async function followedState(tx: Tx, userId: string): Promise<string> {
  const [row] = await tx.execute<{ state: string }>(
    sql`select o.state from follows f join offices o on o.id = f.target_id
        where f.follower_id = ${userId}::uuid and f.target_type = 'office'
        order by o.slug collate "C"
        limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new SeedError('seed user 42 follows no office');
  }
  return row.state;
}

/**
 * A, the first live office of the state (by slug) that the user neither follows nor bookmarks and
 * that has at least two live offices of its type and state matching one of its top issues, and B,
 * its first match by slug.
 */
async function officePair(
  tx: Tx,
  userId: string,
  state: string,
): Promise<{ bookmark: string; follow: string }> {
  const min = SUGGESTION_RULES.similarOfficeMinRelevance;
  const [row] = await tx.execute<{ a_id: string; b_id: string }>(
    sql`with excluded as (
          select f.target_id as office_id from follows f
          where f.follower_id = ${userId}::uuid and f.target_type = 'office'
          union
          select b.office_id from bookmarks b where b.user_id = ${userId}::uuid
        ),
        top as (
          select x.office_id, x.issue_id
          from (select oi.office_id, oi.issue_id, oi.relevance,
                       max(oi.relevance) over (partition by oi.office_id) as top_rel
                from office_issues oi) x
          where x.relevance = x.top_rel and x.top_rel >= ${min}::int
        ),
        pairs as (
          select a.id as a_id, a.slug as a_slug, c.id as c_id, c.slug as c_slug
          from offices a
          join top t on t.office_id = a.id
          join offices c on c.office_type_id = a.office_type_id and c.state = a.state and c.id <> a.id
                        and c.retired_at is null and not c.placeholder
          join office_issues ci on ci.office_id = c.id and ci.issue_id = t.issue_id
                               and ci.relevance >= ${min}::int
          where a.state = ${state} and a.retired_at is null and not a.placeholder
            and a.id not in (select office_id from excluded)
            and c.id not in (select office_id from excluded)
        ),
        first_a as (
          select a_id from pairs group by a_id, a_slug
          having count(distinct c_id) >= 2
          order by a_slug collate "C" limit 1
        )
        select p.a_id, p.c_id as b_id
        from first_a fa join pairs p on p.a_id = fa.a_id
        order by p.c_slug collate "C" limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new SeedError('no office pair for similar office suggestions');
  }
  return { bookmark: row.a_id, follow: row.b_id };
}

/** seed_user_42's office bookmark and office follow; step 030 deleted the previous run's rows. */
async function seedOfficePair(tx: Tx, anchor: Date): Promise<void> {
  const userId = OFFICE_SUGGESTED_USER;
  const state = await followedState(tx, userId);
  const pair = await officePair(tx, userId, state);
  await tx.execute(
    sql`insert into bookmarks (user_id, office_id, created_at)
        values (${userId}::uuid, ${pair.bookmark}::uuid, ${pairAt(anchor, 20)}::timestamptz)
        on conflict do nothing`,
  );
  await tx.execute(
    sql`insert into follows (follower_id, target_type, target_id, created_at)
        values (${userId}::uuid, 'office', ${pair.follow}::uuid, ${pairAt(anchor, 21)}::timestamptz)
        on conflict do nothing`,
  );
}

/** Writes the seed users' personalisation switch and their suggestions; a re-run leaves the same rows. */
export async function seedFeed(tx: Tx, anchor: Date): Promise<void> {
  await tx.execute(
    sql`update users set personalize = (id <> ${SEED_USER_IDS['44']}::uuid)
        where id = any(${sql.param(SEED_USERS)}::uuid[])`,
  );
  await rebuildOfficeIssues(tx);
  await seedOfficePair(tx, anchor);
  await buildSuggestionsFor(tx, SEED_USERS, anchor);
}

export const step: SeedStep = {
  name: '060-feed',
  run: (tx: Tx, ctx: SeedContext) => seedFeed(tx, ctx.anchor),
};
