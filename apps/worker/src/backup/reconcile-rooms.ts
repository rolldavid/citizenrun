import {
  applyRoomState,
  applySanction,
  bringBackRoomMessage,
  liftSanctionsOfKind,
  takeAwayRoomMessage,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { ModerationReplayEntry } from '../lib/replay.ts';
import type { ModerationOutcome } from './reconcile-run.ts';

// The part of a restore that brings back what the platform decided in the rooms: a message it took
// away, a sanction and the state of a room. Nobody is told again.

async function messageRemoved(tx: Tx, messageId: string, at: Date): Promise<ModerationOutcome> {
  // index: room_messages_pkey
  const [message] = await tx.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_messages where id = ${messageId}::uuid`,
    'objects',
  );
  if (message === undefined) {
    return 'target_missing';
  }
  const { roomId } = message;
  const removed = await takeAwayRoomMessage(tx, { messageId, roomId, by: 'platform', now: at });
  return removed ? 'applied' : 'unchanged';
}

async function messageRestored(tx: Tx, messageId: string, now: Date): Promise<ModerationOutcome> {
  const outcome = await bringBackRoomMessage(tx, { messageId, now, decided: 'before' });
  if (outcome === 'not_found') {
    return 'target_missing';
  }
  return typeof outcome === 'string' ? 'unchanged' : 'applied';
}

async function sanctioned(
  tx: Tx,
  entry: ModerationReplayEntry,
  userId: string,
  now: Date,
): Promise<ModerationOutcome> {
  const { sanction } = entry;
  if (sanction === undefined) {
    return 'target_missing';
  }
  const { roomId, kind, reason } = sanction;
  if (entry.kind === 'room_sanction_lifted') {
    const lifted = await liftSanctionsOfKind(tx, { roomId, userId, kind, adminId: null, now });
    return lifted ? 'applied' : 'unchanged';
  }
  const until = sanction.until === null ? null : new Date(sanction.until);
  if (until !== null && until <= now) {
    return 'unchanged';
  }
  const outcome = await applySanction(tx, {
    roomId,
    userId,
    sanction: kind === 'ban' ? { kind } : { kind, until },
    reason,
    adminId: null,
    now,
  });
  if (outcome === 'not_found') {
    return 'target_missing';
  }
  return outcome === 'unchanged' ? 'unchanged' : 'applied';
}

async function stateSet(
  tx: Tx,
  entry: ModerationReplayEntry,
  roomId: string,
  now: Date,
): Promise<ModerationOutcome> {
  if (entry.roomState === undefined) {
    return 'target_missing';
  }
  const outcome = await applyRoomState(tx, { roomId, state: entry.roomState, now });
  if (outcome === 'not_found') {
    return 'target_missing';
  }
  return typeof outcome === 'string' ? 'unchanged' : 'applied';
}

/** Applies one entry about a room. `userId` is the person of a sanction. */
export async function applyRoomEntry(
  tx: Tx,
  entry: ModerationReplayEntry,
  userId: string | null,
  now: Date,
): Promise<ModerationOutcome> {
  if (entry.kind === 'room_sanctioned' || entry.kind === 'room_sanction_lifted') {
    return userId === null ? 'target_missing' : sanctioned(tx, entry, userId, now);
  }
  if (entry.targetId === null) {
    return 'target_missing';
  }
  if (entry.kind === 'room_message_removed') {
    return messageRemoved(tx, entry.targetId, new Date(entry.at));
  }
  if (entry.kind === 'room_message_restored') {
    return messageRestored(tx, entry.targetId, now);
  }
  return stateSet(tx, entry, entry.targetId, now);
}
