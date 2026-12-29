import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { moderationFlags } from '../schema/moderation.ts';
import { emitRoomChange } from './live.ts';
import { lockRoom, refreshLastMessage } from './send.ts';

// A message that nobody but its author sees until somebody has looked at it: its status is `held`, and
// one or more open flags say why.

/** Writes why a message is held. `label` is the word list it hit, or the reason of the report. */
export async function flagRoomMessage(
  tx: Tx,
  input: { messageId: string; source: 'keyword' | 'reports'; label: string; now: Date },
): Promise<void> {
  await tx.insert(moderationFlags).values({
    id: newId(),
    targetType: 'room_message',
    targetId: input.messageId,
    field: null,
    source: input.source,
    label: input.label,
    verdict: 'hold',
    createdAt: input.now,
  });
}

/**
 * Takes a message its readers reported off the room until it was looked at. Locks the room first, as
 * everything that changes what it shows. False when it was not to be seen any more.
 */
export async function holdReportedRoomMessage(
  tx: Tx,
  input: { messageId: string; roomId: string; reason: string; now: Date },
): Promise<boolean> {
  const { messageId, roomId, reason, now } = input;
  await lockRoom(tx, roomId);
  // index: room_messages_pkey, rooms_pkey
  const held = await tx.execute<never>(
    sql`with held as (
          update room_messages m set status = 'held', revision = r.revision + 1
          from rooms r
          where r.id = m.room_id and m.id = ${messageId}::uuid and m.room_id = ${roomId}::uuid
            and m.status = 'sent' and m.deleted_at is null
          returning m.room_id
        )
        update rooms r set revision = r.revision + 1, updated_at = ${now.toISOString()}::timestamptz
        from held where r.id = held.room_id`,
  );
  if ((held.rowCount ?? 0) === 0) {
    return false;
  }
  await flagRoomMessage(tx, { messageId, source: 'reports', label: reason, now });
  await refreshLastMessage(tx, roomId);
  await emitRoomChange(tx, roomId);
  return true;
}
