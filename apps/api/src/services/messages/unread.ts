import { users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { UNREAD_COUNT_CAP } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';

// L-unread-count: the message badges. E-MSG-12 and the socket hub read the same statement, so the
// badge and the `unread` frame always agree. Muted conversations count.

const o = alias(users, 'o');

/** Unread active conversations and unread incoming requests, each capped at UNREAD_COUNT_CAP. Used by E-MSG-12 and by the socket hub. */
export async function countUnreadMessages(
  db: Db | Tx,
  userId: string,
): Promise<UnreadMessageCounts> {
  const v = sql`${userId}::uuid`;
  const cap = sql`${UNREAD_COUNT_CAP}::int`;
  // index: conversation_members_user
  const [row] = await db.execute<{ messages: number; requests: number }>(
    sql`select
          least(${cap}, count(*) filter (where c.status = 'active'))::int as messages,
          least(${cap}, count(*) filter (where c.status = 'request'))::int as requests
        from conversation_members cm
        join conversations c on c.id = cm.conversation_id
        join ${users} ${o} on o.id = (case when c.user_a = ${v} then c.user_b else c.user_a end)
        where cm.user_id = ${v}
          and (c.status = 'active' or (c.status = 'request' and c.requested_by <> ${v}))
          and c.last_message_id is not null
          and c.last_sender_id <> ${v}
          and c.last_message_id > coalesce(cm.last_read_id, '00000000-0000-0000-0000-000000000000'::uuid)
          and c.last_message_at > coalesce(cm.cleared_at, '-infinity'::timestamptz)
          and ${visibleUser(userId, o)}`,
    'objects',
  );
  return { messages: row?.messages ?? 0, requests: row?.requests ?? 0 };
}

/** E-MSG-12: the viewer's message badges. */
export async function getUnreadMessageCounts(
  deps: Deps,
  viewer: Viewer,
): Promise<UnreadMessageCounts> {
  return countUnreadMessages(deps.db, viewer.userId);
}
