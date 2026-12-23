import { establishedAuthor, posts, users, visiblePost } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { uuidFloor } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { homeDistrictIds } from './home-districts.ts';
import type { HomeDistricts } from './home-districts.ts';

// L-explore-mix's post stream for E-EXP-03: posts of the last 14 days that tag an office of the
// phase's scope (and of the issue set), under the block rule, "author active, content live" and
// the account-age rule (establishedAuthor), each post once across the phases, best E first. E is
// read from the ranked counters only (D-408), never the plain ones.

/** The keyset place of the post stream: the last post's E, as the database returned it, and its id. */
export type PostStreamCursor = { k: number; id: string };

/** One phase of the stream: the scope, the state of the `state` phase (and the one `nation` leaves out), the issue set. */
export type PostStreamPhase = {
  scope: 'mine' | 'state' | 'nation';
  state: string | null;
  issueIds: readonly string[];
};

/** How far back the stream reads (L-explore-mix). */
export const POST_STREAM_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

const streamPost = alias(posts, 'p');
const streamAuthor = alias(users, 'au');

/** Explore's E as SQL over the ranked counters; equal to engagementTerm of L-engagement-term. */
export function engagementSql(p: SQL): SQL {
  // The weights 1, 2 and 3 and the divisor 3 of ENGAGEMENT_WEIGHTS and ENGAGEMENT_LOG_DIVISOR,
  // written as text; a test holds the two forms equal.
  return sql`least(log(1 + ${p}.ranked_like_count + 2 * ${p}.ranked_comment_count + 3 * ${p}.ranked_repost_count)::float8 / 3, 1)`;
}

/** The offices of the home districts. */
function inMine(o: SQL, home: HomeDistricts): SQL {
  return sql`${o}.district_id in (${homeDistrictIds(home)})`;
}

/** The phase's scope on the office alias `o`, as L-office-list's scopes read them. */
function scopeOn(o: SQL, home: HomeDistricts, phase: PostStreamPhase): SQL {
  switch (phase.scope) {
    case 'mine':
      return inMine(o, home);
    case 'state':
      return phase.state === null
        ? sql`false`
        : sql`(${o}.state = ${phase.state} and ${o}.district_id not in (${homeDistrictIds(home)}))`;
    case 'nation':
      return phase.state === null ? sql`true` : sql`${o}.state <> ${phase.state}`;
  }
}

/** The scopes of the phases before this one: a post with an office tag there was offered already. */
function earlierScopes(o: SQL, home: HomeDistricts, phase: PostStreamPhase): SQL | null {
  switch (phase.scope) {
    case 'mine':
      return null;
    case 'state':
      return inMine(o, home);
    case 'nation':
      return phase.state === null
        ? null
        : sql`(${inMine(o, home)} or ${scopeOn(o, home, { ...phase, scope: 'state' })})`;
  }
}

/** The next posts of one phase's stream, best first, at most take. */
export async function postStreamPage(
  db: Db | Tx,
  viewerId: string | null,
  home: HomeDistricts,
  phase: PostStreamPhase,
  cursor: PostStreamCursor | null,
  take: number,
  now: Date,
): Promise<Array<{ id: string; e: number }>> {
  const floor = uuidFloor(new Date(now.getTime() - POST_STREAM_DAYS * DAY_MS));
  const e = engagementSql(sql`${sql.identifier('p')}`);
  const o = sql`${sql.identifier('o')}`;
  const prior = sql`${sql.identifier('o_prior')}`;
  // An empty issue set matches every office.
  const issueFilter =
    phase.issueIds.length === 0
      ? sql``
      : sql` and exists (select 1 from office_issues oi where oi.office_id = ${o}.id and oi.issue_id = any(${sql.param([...phase.issueIds])}::text[]))`;
  const earlier = earlierScopes(prior, home, phase);
  const notEarlier =
    earlier === null
      ? sql``
      : sql`
          and not exists (select 1 from post_tags pt_prior join offices ${prior} on ${prior}.id = pt_prior.target_id
                          where pt_prior.post_id = ${streamPost.id} and pt_prior.target_type = 'office'
                            and ${prior}.retired_at is null and ${earlier})`;
  const k = cursor?.k ?? null;
  const after = cursor?.id ?? null;
  // index: posts primary key (the 14-day id range); post_tags primary key; offices primary key
  const rows = await db.execute<{ id: string; e: number | string }>(
    sql`select ${streamPost.id} as id, ${e} as e
        from ${posts} ${streamPost}
        join ${users} ${streamAuthor} on ${streamAuthor.id} = ${streamPost.authorId}
        where ${streamPost.kind} = 'post' and ${streamPost.id} >= ${floor}::uuid
          and ${visiblePost(viewerId, streamPost, streamAuthor)} and ${establishedAuthor(streamAuthor)}
          and exists (select 1 from post_tags pt join offices ${o} on ${o}.id = pt.target_id
                      where pt.post_id = ${streamPost.id} and pt.target_type = 'office' and ${o}.retired_at is null
                        and ${scopeOn(o, home, phase)}${issueFilter})${notEarlier}
          and (${k}::float8 is null or ${e} < ${k}::float8
               or (${e} = ${k}::float8 and ${streamPost.id} < ${after}::uuid))
        order by e desc, ${streamPost.id} desc
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, e: Number(row.e) }));
}
