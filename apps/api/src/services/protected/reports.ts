import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { storeReport } from '../safety/create-report.ts';
import { storeRoomReport } from '../safety/report-room.ts';

// Reports from protected chats, and what they and other refusals do to somebody who writes to strangers.
// A report says which account or which group it is about. Nothing of a chat can come with it, and none is named.

const DAY_SECONDS = 24 * 60 * 60;
/** So many people turn the same person away within a day until that person may write to nobody new. */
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
 * Stores that somebody reported a private group: who is in it now, was in it, or was invited. Once for
 * each group, and a report made elsewhere is the same one.
 */
export async function reportGroup(deps: Deps, viewer: Viewer, room: string): Promise<void> {
  const v = sql`${viewer.userId}::uuid`;
  // index: rooms_pkey, room_members_pkey, room_invitations_room
  const [found] = await deps.db.execute<{ id: string }>(
    sql`select r.id from rooms r
        where r.id = ${room}::uuid and r.kind = 'group'
          and (exists (select 1 from room_members m where m.room_id = r.id and m.user_id = ${v})
               or exists (select 1 from room_invitations i
                          where i.room_id = r.id and i.invitee_id = ${v}))`,
    'objects',
  );
  if (found === undefined) {
    throw new ApiError('not_found');
  }
  const { id } = found;
  const said = { reason: 'other', note: null, addrHash: null, now: deps.clock.now() } as const;
  await deps.db.transaction(async (tx) => {
    await countInTurn(tx, viewer.userId);
    await storeRoomReport(tx, viewer, { type: 'room', id }, said);
  });
}

/**
 * 429 daily_limit_reached for a request to somebody new, for a day from the third person who turned this
 * one away. Only people count whom this person wrote to first, in the day before; each counts once, with
 * the first of what they did. Nothing is stored for it, and the answer is that of every daily limit: it
 * names no time from which somebody could tell when they were declined.
 */
export async function refuseTurnedAway(tx: Tx, viewerId: string, now: Date): Promise<void> {
  const v = sql`${viewerId}::uuid`;
  const at = sql`${now.toISOString()}::timestamptz`;
  // index: conversations_requested_by, chat_queues_conversation, blocks_pkey, reports_reporter_target_key
  const rows = await tx.execute<never>(
    sql`with met as materialized (
          select q.id, q.created_at as met_at,
                 least(case when c.status = 'declined' and c.declined_at >= q.created_at
                            then c.declined_at end,
                       case when b.created_at >= q.created_at then b.created_at end,
                       case when r.created_at >= q.created_at then r.created_at end) as away_at
          from (select c.*, case when c.user_a = ${v} then c.user_b else c.user_a end as other
                from conversations c where c.requested_by = ${v}) c
          join chat_queues q on q.conversation_id = c.id
               and q.created_at > ${at} - interval '48 hours'
          left join blocks b on b.blocker_id = c.other and b.blocked_id = ${v}
          left join reports r on r.reporter_id = c.other and r.target_type = 'user' and r.target_id = ${v}
        ), away as (
          select * from met where away_at < met_at + interval '24 hours'
        )
        select 1 from away last
        where last.away_at > ${at} - interval '24 hours'
          and (select count(*) from away one
               where (one.away_at, one.id) <= (last.away_at, last.id)
                 and one.met_at > last.away_at - interval '24 hours') = ${TURNED_AWAY_MAX}
        limit 1`,
    'objects',
  );
  if (rows.length > 0) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: DAY_SECONDS });
  }
}
