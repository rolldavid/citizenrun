import {
  openRoomSql,
  readRoomNames,
  roomMessages,
  users,
  visibleRoomMessage,
} from '@citizenrun/db';
import { resolveNotificationSetting, resolveNotificationSettings } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { JobContext } from '../../context.ts';
import { renderGroupActivePush } from '../../lib/push-text/chats.ts';
import { loadRecipient, loadTokens, sendAndRecord, translatorFor } from './push.ts';
import { splitByQuietHours } from './quiet-hours.ts';

// J-notify.push for a group in which something is new: it has no row in Activity, names nobody who wrote
// and holds no text.

type GroupActivePush = Extract<JobPayload<'notify.push'>, { kind: 'group_active' }>;

/** Seconds in which the end of a quiet time is told of one group once, whatever was written until then. */
const QUIET_ONCE_SECONDS = 86_400;

const m = alias(roomMessages, 'm');
const au = alias(users, 'au');

/**
 * Whether the person is in the group, has not muted it, and has not read a message there that they may see
 * and that somebody else wrote. An answer to themself does not count: it has its own notice.
 */
async function hasNews(ctx: JobContext, roomId: string, userId: string): Promise<boolean> {
  // index: room_members_pkey, rooms_pkey, room_messages_position, users_pkey, blocks_pkey
  const [row] = await ctx.db.execute<{ one: number }>(
    sql`select 1 as one from room_members me join rooms r on r.id = me.room_id
        where me.room_id = ${roomId}::uuid and me.user_id = ${userId}::uuid
          and me.status = 'active' and not me.muted and r.kind = 'group' and ${openRoomSql('r')}
          and exists (
            select 1 from ${roomMessages} ${m} left join ${users} ${au} on ${au.id} = ${m.senderId}
            where ${m.roomId} = r.id and ${m.position} > me.last_read_position
              and ${m.deletedAt} is null and ${m.senderId} <> me.user_id
              and ${visibleRoomMessage(userId, m, au, sql`me.history_floor`)}
              and not exists (select 1 from room_messages mine
                              where mine.id = ${m.replyToId} and mine.sender_id = me.user_id))`,
    'objects',
  );
  return row !== undefined;
}

export async function pushGroupActive(payload: GroupActivePush, ctx: JobContext): Promise<void> {
  const now = ctx.now();
  const { roomId, sessionIds } = payload;
  const recipient = await loadRecipient(ctx, payload.recipientId);
  if (recipient?.status !== 'active') {
    return;
  }
  const settings = recipient.notification_settings;
  if (
    !resolveNotificationSetting(settings, 'group_active', 'push') ||
    !(await hasNews(ctx, roomId, recipient.id))
  ) {
    return;
  }
  const tokens = await loadTokens(ctx, recipient.id, sessionIds, 'group_active');
  if (tokens.length === 0) {
    return;
  }
  const split = splitByQuietHours(tokens, now);
  await ctx.db.transaction(async (tx) => {
    for (const { at, sessionIds: quiet } of split.deferred) {
      const later = { ...payload, sessionIds: quiet } satisfies GroupActivePush;
      const key = `group_active:${roomId}:${recipient.id}:${at.toISOString()}`;
      await ctx.enqueue('notify.push', later, {
        tx,
        startAfter: at,
        throttle: { seconds: QUIET_ONCE_SECONDS, key },
      });
    }
  });
  if (split.awake.length === 0) {
    return;
  }
  const named = resolveNotificationSettings(settings).messagePreviews;
  const name = named ? ((await readRoomNames(ctx.db, [roomId])).get(roomId) ?? null) : null;
  const rendered = renderGroupActivePush({ roomId, name }, translatorFor(recipient.locale));
  await sendAndRecord(
    ctx,
    {
      type: 'group_active',
      messages: split.awake.map((token) => ({ to: token.token, ...rendered })),
      ticketNotificationId: null,
      carried: [],
      deferred: [],
    },
    now,
  );
}
