import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { legalHoldMade } from '../legal-hold-made.ts';

// What goes when one earlier post or comment is deleted, and which legal holds still need some of it.
// Parts of a `with recursive`, for the deletion at the author's request and for whoever asks what keeps
// it from happening.

/** `gone_posts` and `gone_comments`: the item and every repost, comment and reply that goes with it. */
export function goneWith(target: { type: 'post' | 'comment'; id: string }): SQL {
  const id = sql`${target.id}::uuid`;
  // index: posts_repost_of, comments_post, comments_parent
  return sql`gone_posts as (
          select id, author_id from posts where ${target.type === 'post'}::boolean and id = ${id}
          union
          select p.id, p.author_id from posts p join gone_posts g on p.repost_of = g.id
        ), gone_comments as (
          (select id, author_id from comments where ${target.type === 'comment'}::boolean and id = ${id}
           union
           select c.id, c.author_id from comments c join gone_posts g on c.post_id = g.id)
          union
          select c.id, c.author_id from comments c join gone_comments g on c.parent_id = g.id
        )`;
}

/**
 * After `goneWith`: `gone(type, id, itself)`, the rows that would go, and `holds(state, type, id, itself,
 * reason, hold_id, at)`, each legal hold on one of them or on an account that wrote one. `active` stands,
 * `making` is asked for and its job runs, `not_made` is asked for and its job failed for good or is
 * forgotten. `itself` is false for what lies only on something that would go with the item.
 */
export function holdsOnGone(target: { id: string }): SQL {
  const id = sql`${target.id}::uuid`;
  // index: post_media_position_key, legal_holds_target, admin_actions_target
  return sql`gone(type, id, itself) as (
          select 'post', id, id = ${id} from gone_posts
          union all
          select 'post_media', m.id, g.id = ${id}
            from post_media m join gone_posts g on m.post_id = g.id
          union all
          select 'comment', id, id = ${id} from gone_comments
        ), held(type, id, itself) as (
          select type, id, itself from gone
          union all
          -- A hold of an account keeps what the account wrote.
          select 'user', author_id, bool_or(id = ${id})
            from (select * from gone_posts union all select * from gone_comments) written
            group by author_id
        ), queued(type, id, itself, reason, hold_id, at, runs) as (
          select k.type, k.id, k.itself, j.data ->> 'reason', j.data ->> 'holdId', j.created_on,
                 j.state in ('created', 'retry', 'active')
            from held k join pgboss.job j on j.name = 'legal.hold' and j.state <> 'completed'
              and j.data ->> 'targetType' = k.type and j.data ->> 'targetId' = k.id::text
        ), asked(type, id, itself, reason, hold_id, at) as (
          select type, id, itself, reason, hold_id, at from queued where not runs
          union all
          select k.type, k.id, k.itself, a.target ->> 'reason', a.target ->> 'hold_id', a.created_at
            from held k join admin_actions a
              on a.target ->> 'type' = k.type and a.target ->> 'id' = k.id::text
                and a.action = 'legal_hold.request'
        ), holds(state, type, id, itself, reason, hold_id, at) as (
          select 'active', k.type, k.id, k.itself, h.reason, h.id::text, h.created_at
            from held k join legal_holds h
              on h.target_type = k.type and h.target_id = k.id and h.status = 'active'
          union all
          select 'making', type, id, itself, reason, hold_id, at from queued where runs
          union all
          select 'not_made', a.type, a.id, a.itself, a.reason, a.hold_id, a.at from asked a
            where not ${legalHoldMade({
              holdId: sql`a.hold_id`,
              type: sql`a.type`,
              id: sql`a.id::text`,
              at: sql`a.at`,
            })}
        )`;
}
