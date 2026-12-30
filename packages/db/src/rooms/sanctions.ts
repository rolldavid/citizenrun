import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { insertAdminAction } from '../admin-actions.ts';
import type { Db, Tx } from '../client.ts';
import { settleInvitation } from '../notifications/settle.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { emitEvent } from '../realtime.ts';
import { isoInstant } from '../room-body.ts';
import { endMembership, lockGroup, passOnGroup } from './groups.ts';

// What the platform decides about one person in one room. A ban ends an active membership, frees its
// seat and keeps the person out by every way in; read-only lets them read and not write, for a time or
// until it is lifted. A sanction is lifted, never edited or deleted.

/** Who decides, and how the jobs that follow are queued: all of it in one transaction. */
export type AdminCall = { adminId: string; now: Date; enqueue: Enqueue };

export type Sanction = { kind: 'ban' } | { kind: 'read_only'; until: Date | null };

export type SanctionRow = {
  id: string;
  roomId: string;
  userId: string;
  kind: 'ban' | 'read_only';
  until: string | null;
  reason: string;
  createdBy: string | null;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: string | null;
};

function at(date: Date): SQL {
  return sql`${date.toISOString()}::timestamptz`;
}

async function endInvitations(tx: Tx, roomId: string, userId: string, now: Date): Promise<void> {
  // index: room_invitations_pending
  const ended = await tx.execute<{ id: string }>(
    sql`update room_invitations set status = 'revoked', decided_at = ${at(now)}
        where room_id = ${roomId}::uuid and invitee_id = ${userId}::uuid and status = 'pending'
        returning id`,
    'objects',
  );
  for (const { id } of ended) {
    await settleInvitation(tx, { userId, invitationId: id });
  }
  if (ended.length > 0) {
    await emitEvent(tx, { u: userId, t: 'unread' });
  }
}

/** Ends an active membership because of a ban. One that was left stays left. */
async function putOut(tx: Tx, roomId: string, userId: string, now: Date): Promise<void> {
  // index: room_members_pkey, rooms_pkey
  const [member] = await tx.execute<{ owner: boolean }>(
    sql`select m.role = 'owner' and r.kind = 'group' as owner
        from room_members m join rooms r on r.id = m.room_id
        where m.room_id = ${roomId}::uuid and m.user_id = ${userId}::uuid and m.status = 'active'`,
    'objects',
  );
  if (member?.owner === true) {
    await passOnGroup(tx, { roomId, ownerId: userId, status: 'removed', now });
  } else if (member !== undefined) {
    await endMembership(tx, { roomId, userId, status: 'removed', now });
  }
  await endInvitations(tx, roomId, userId, now);
}

/**
 * Puts a sanction in force; one of the same kind that stands until another time is lifted for it.
 * `unchanged` when just that one stands already.
 */
export async function applySanction(
  tx: Tx,
  input: {
    roomId: string;
    userId: string;
    sanction: Sanction;
    reason: string;
    adminId: string | null;
    now: Date;
  },
): Promise<'sanctioned' | 'unchanged' | 'not_found'> {
  const { roomId, userId, sanction, reason, adminId, now } = input;
  const until = sanction.kind === 'read_only' ? sanction.until : null;
  if (until !== null && until <= now) {
    throw new RangeError('A sanction cannot end before it begins.');
  }
  await lockGroup(tx, roomId);
  // index: rooms_pkey, users_pkey, room_sanctions_one
  const [found] = await tx.execute<{ stands: boolean }>(
    sql`select exists (select 1 from room_sanctions s
                       where s.room_id = r.id and s.user_id = u.id and s.kind = ${sanction.kind}
                         and s.lifted_at is null
                         and s.until is not distinct from ${until === null ? null : at(until)}) as stands
        from rooms r, users u where r.id = ${roomId}::uuid and u.id = ${userId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    return 'not_found';
  }
  if (found.stands) {
    return 'unchanged';
  }
  await tx.execute<never>(
    sql`update room_sanctions set lifted_at = ${at(now)}, lifted_by = ${adminId}::uuid
        where room_id = ${roomId}::uuid and user_id = ${userId}::uuid and kind = ${sanction.kind}
          and lifted_at is null`,
  );
  await tx.execute<never>(
    sql`insert into room_sanctions (id, room_id, user_id, kind, until, reason, created_by, created_at)
        values (${newId()}::uuid, ${roomId}::uuid, ${userId}::uuid, ${sanction.kind},
                ${until === null ? null : at(until)}, ${reason}, ${adminId}::uuid, ${at(now)})`,
  );
  if (sanction.kind === 'ban') {
    await putOut(tx, roomId, userId, now);
  }
  return 'sanctioned';
}

/** Lifts what stands of one kind. Nobody comes back by it: they enter again as anybody does. */
export async function liftSanctionsOfKind(
  tx: Tx,
  input: {
    roomId: string;
    userId: string;
    kind: Sanction['kind'];
    adminId: string | null;
    now: Date;
  },
): Promise<boolean> {
  await lockGroup(tx, input.roomId);
  // index: room_sanctions_one
  const lifted = await tx.execute<never>(
    sql`update room_sanctions set lifted_at = ${at(input.now)}, lifted_by = ${input.adminId}::uuid
        where room_id = ${input.roomId}::uuid and user_id = ${input.userId}::uuid
          and kind = ${input.kind} and lifted_at is null`,
  );
  return (lifted.rowCount ?? 0) > 0;
}

/** Bans a person from a room or lets them only read, and tells them so. */
export async function sanctionMember(
  tx: Tx,
  admin: AdminCall,
  input: { roomId: string; userId: string; sanction: Sanction; reason: string },
): Promise<'sanctioned' | 'unchanged' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  const { roomId, userId, sanction, reason } = input;
  const outcome = await applySanction(tx, { ...input, adminId, now });
  if (outcome !== 'sanctioned') {
    return outcome;
  }
  const until = sanction.kind === 'read_only' ? sanction.until : null;
  const adminActionId = await insertAdminAction(tx, {
    adminId,
    action: 'room.sanction',
    target: {
      type: 'user',
      id: userId,
      room_id: roomId,
      sanction: sanction.kind,
      until: until?.toISOString() ?? null,
      reason,
    },
  });
  await enqueue(
    'replay.log',
    { kind: 'room_sanctioned', targetId: userId, adminActionId, reason: null },
    { tx },
  );
  await enqueue(
    'notify.event',
    {
      event: 'account_notice',
      userId,
      kind: sanction.kind === 'ban' ? 'chat_removed' : 'chat_read_only',
      subjectType: 'room',
      subjectId: roomId,
    },
    { tx },
  );
  return 'sanctioned';
}

/** Lifts one sanction. */
export async function liftSanction(
  tx: Tx,
  admin: AdminCall,
  sanctionId: string,
): Promise<'lifted' | 'already_lifted' | 'not_found'> {
  const { adminId, now, enqueue } = admin;
  // index: room_sanctions_pkey
  const [row] = await tx.execute<Pick<SanctionRow, 'roomId' | 'userId' | 'kind' | 'reason'>>(
    sql`select room_id as "roomId", user_id as "userId", kind, reason from room_sanctions
        where id = ${sanctionId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return 'not_found';
  }
  const { roomId, userId, kind, reason } = row;
  await lockGroup(tx, roomId);
  const lifted = await tx.execute<never>(
    sql`update room_sanctions set lifted_at = ${at(now)}, lifted_by = ${adminId}::uuid
        where id = ${sanctionId}::uuid and lifted_at is null`,
  );
  if ((lifted.rowCount ?? 0) === 0) {
    return 'already_lifted';
  }
  const adminActionId = await insertAdminAction(tx, {
    adminId,
    action: 'room.lift_sanction',
    target: { type: 'user', id: userId, room_id: roomId, sanction: kind, until: null, reason },
  });
  await enqueue(
    'replay.log',
    { kind: 'room_sanction_lifted', targetId: userId, adminActionId, reason: null },
    { tx },
  );
  return 'lifted';
}

/** The sanctions of a room or of a person, the newest first; also those that were lifted. */
export async function listSanctions(
  db: Db | Tx,
  input: ({ roomId: string } | { userId: string }) & { limit: number },
): Promise<SanctionRow[]> {
  const which =
    'roomId' in input
      ? sql`s.room_id = ${input.roomId}::uuid`
      : sql`s.user_id = ${input.userId}::uuid`;
  // An admin's rare read of a small table. index: room_sanctions_one, room_sanctions_user
  return db.execute<SanctionRow>(
    sql`select s.id, s.room_id as "roomId", s.user_id as "userId", s.kind,
               ${isoInstant(sql`s.until`)} as until, s.reason, s.created_by as "createdBy",
               ${isoInstant(sql`s.created_at`)} as "createdAt",
               ${isoInstant(sql`s.lifted_at`)} as "liftedAt", s.lifted_by as "liftedBy"
        from room_sanctions s where ${which}
        order by s.created_at desc, s.id desc limit ${input.limit}`,
    'objects',
  );
}
