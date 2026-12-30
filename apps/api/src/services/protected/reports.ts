import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { storeReport } from '../safety/create-report.ts';

// Reports from protected chats, and what they and other refusals do to somebody who writes to strangers.
// A report says which account it is about. Nothing of a chat can come with it, and none is named.

const DAY_MS = 24 * 60 * 60 * 1000;
/** People who turned the same person away within a day, before that person may begin no new chat. */
const TURNED_AWAY_MAX = 3;

/**
 * Stores that somebody reported an account they have a protected chat with, also when one of the two has
 * blocked the other meanwhile. Once for each account; a report made elsewhere is the same one.
 */
export async function reportPerson(deps: Deps, viewer: Viewer, person: string): Promise<void> {
  if (person === viewer.userId) {
    throw new ApiError('cannot_report_self');
  }
  // index: conversations_pair_key, chat_queues_conversation, users_pkey
  const [found] = await deps.db.execute<{ screenable: boolean }>(
    sql`select u.bio is not null and not u.bio_held as screenable
        from conversations c join chat_queues q on q.conversation_id = c.id
        join users u on u.id = ${person}::uuid and u.status <> 'deleting'
        where c.user_a = least(${person}::uuid, ${viewer.userId}::uuid)
          and c.user_b = greatest(${person}::uuid, ${viewer.userId}::uuid)`,
    'objects',
  );
  if (found === undefined) {
    throw new ApiError('not_found');
  }
  await storeReport(deps, viewer, {
    target: { type: 'user', id: person, hasScreenableBio: found.screenable },
    said: { reason: 'other', note: null },
    addrHash: null,
    now: deps.clock.now(),
  });
}

/**
 * 429 daily_limit_reached for a new chat after three people declined, blocked or reported this person
 * within a day of being written to first: with texts nobody else can read, that is what is left to see.
 */
export async function refuseTurnedAway(tx: Tx, viewerId: string, now: Date): Promise<void> {
  const v = sql`${viewerId}::uuid`;
  const since = sql`${new Date(now.getTime() - DAY_MS).toISOString()}::timestamptz`;
  // index: conversations_requested_by, blocks_pkey, reports_reporter_target_key
  const [found] = await tx.execute<{ third: string | null }>(
    sql`select to_char((array_agg(away.at order by away.at desc))[${TURNED_AWAY_MAX}::int]
                         at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as third
        from (
          select greatest(case when c.status = 'declined' then c.declined_at end, b.created_at,
                          r.created_at) as at
          from (select c.*, case when c.user_a = ${v} then c.user_b else c.user_a end as other
                from conversations c where c.requested_by = ${v}) c
          left join blocks b on b.blocker_id = c.other and b.blocked_id = ${v}
          left join reports r on r.reporter_id = c.other and r.target_type = 'user' and r.target_id = ${v}
        ) away
        where away.at > ${since}`,
    'objects',
  );
  const third = found?.third ?? null;
  if (third !== null) {
    const wait = new Date(third).getTime() + DAY_MS - now.getTime();
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: Math.ceil(wait / 1000) });
  }
}
