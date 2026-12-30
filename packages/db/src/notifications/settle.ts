import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { emitEvent } from '../realtime.ts';
import { openInvitationSql } from '../sql/open-room.ts';
import { newChatKey, roomReplyGroup } from './storage.ts';
import type { NotificationRowInput } from './storage.ts';

// Reading a chat reads the rows of Activity about it, never the other way round. Each of these marks
// what is still unread, and tells the person's open apps only when there was something.

async function settle(db: Db | Tx, userId: string, rows: SQL): Promise<void> {
  // index: notifications_one_dedupe, notifications_unread
  const settled = await db.execute<{ one: number }>(
    sql`update notifications set read_at = now()
        where user_id = ${userId}::uuid and read_at is null and ${rows}
        returning 1 as one`,
    'objects',
  );
  if (settled.length > 0) {
    await db.transaction((tx) => emitEvent(tx, { u: userId, t: 'notification' }));
  }
}

/** The person has read the conversation. */
export async function settleNewChat(
  db: Db | Tx,
  input: { userId: string; conversationId: string },
): Promise<void> {
  await settle(db, input.userId, sql`dedupe_key = ${newChatKey(input.conversationId)}`);
}

/**
 * These people have read the room, each up to a place. One statement for all of them; rows are held in one
 * order, so two of these never wait for each other.
 */
export async function settleRoomReplies(
  db: Db,
  roomId: string,
  readers: ReadonlyMap<string, { position: number }>,
): Promise<void> {
  if (readers.size === 0) {
    return;
  }
  const places = [...readers.values()].map(({ position }) => String(position));
  // index: notifications_unread, notifications_pkey
  const settled = await db.execute<{ userId: string }>(
    sql`with held as (
          select n.id
          from unnest(${sql.param([...readers.keys()])}::uuid[], ${sql.param(places)}::bigint[])
            as r (user_id, position)
          join notifications n on n.user_id = r.user_id
          where n.read_at is null and n.type = 'room_reply' and n.group_key = ${roomReplyGroup(roomId)}
            and (n.target ->> 'position')::bigint <= r.position
          order by n.id for no key update of n
        )
        update notifications n set read_at = now()
        from held
        where n.id = held.id and n.read_at is null
        returning n.user_id as "userId"`,
    'objects',
  );
  const told = new Set(settled.map(({ userId }) => userId));
  if (told.size > 0) {
    await db.transaction(async (tx) => {
      for (const userId of told) {
        await emitEvent(tx, { u: userId, t: 'notification' });
      }
    });
  }
}

/**
 * The day's row about a person's invitations names another one once its own is no longer open. The row is
 * unread again only if nothing but the taking back had read it; whether it was pushed stays as it is.
 */
export async function renewInvitation(
  db: Db | Tx,
  input: { userId: string; row: NotificationRowInput },
): Promise<void> {
  const { userId, row } = input;
  // index: notifications_one_dedupe, room_invitations_pkey
  const renewed = await db.execute<{ one: number }>(
    sql`update notifications n
        set target = ${JSON.stringify(row.target)}::jsonb,
            read_at = case when old.status = 'revoked' and n.read_at >= old.decided_at - interval '1 minute'
                           then null else n.read_at end
        from notifications mine
        left join room_invitations old on old.id = (mine.target ->> 'id')::uuid
        where n.id = mine.id and mine.user_id = ${userId}::uuid and mine.dedupe_key = ${row.dedupeKey}
          and not coalesce(old.status = 'pending' and old.expires_at > now(), false)
        returning 1 as one`,
    'objects',
  );
  if (renewed.length > 0) {
    await db.transaction((tx) => emitEvent(tx, { u: userId, t: 'notification' }));
  }
}

/**
 * The invitation is answered or taken back, which is stored already. The day's row that names it goes on to
 * the newest one of the same person that is open and that no other row names, read or unread as it was, and
 * without a push. It is settled when there is none.
 */
export async function settleInvitation(
  db: Db | Tx,
  input: { userId: string; invitationId: string },
): Promise<void> {
  const { userId, invitationId } = input;
  // index: room_invitations_pkey, room_invitations_invitee, rooms_pkey, notifications_user
  const moved = await db.execute<{ one: number }>(
    sql`with next as (
          select lst_i.id, lst_i.room_id
          from room_invitations ended
          join room_invitations lst_i on lst_i.inviter_id = ended.inviter_id and lst_i.id <> ended.id
          join rooms lst_rm on lst_rm.id = lst_i.room_id
          where ended.id = ${invitationId}::uuid and ${openInvitationSql(userId)}
            and not exists (select 1 from notifications o
                            where o.user_id = ${userId}::uuid and o.type = 'group_invited'
                              and o.target ->> 'id' = lst_i.id::text)
          order by lst_i.created_at desc, lst_i.id desc limit 1)
        update notifications n
        set target = jsonb_build_object('type', 'invitation', 'id', next.id, 'room_id', next.room_id)
        from next
        where n.user_id = ${userId}::uuid and n.type = 'group_invited'
          and n.target ->> 'id' = ${invitationId}::text
        returning 1 as one`,
    'objects',
  );
  if (moved.length > 0) {
    await db.transaction((tx) => emitEvent(tx, { u: userId, t: 'notification' }));
    return;
  }
  await settle(db, userId, sql`type = 'group_invited' and target ->> 'id' = ${invitationId}::text`);
}
