import {
  GROUPS_PER_PERSON,
  GROUP_MEMBER_LIMIT,
  INVITATION_DECLINES_MAX,
  INVITATION_OPEN_DAYS,
  INVITATION_REST_DAYS,
  newId,
} from '@citizenrun/shared';
import { followerByKeys } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, Tx } from '../client.ts';
import { settleInvitation } from '../notifications/settle.ts';
import { emitEvent } from '../realtime.ts';
import { insertGroupRoom, insertInvitation, isoInstant, renameGroupRoom } from '../room-body.ts';
import { users } from '../schema/accounts.ts';
import { visibleTo, visibleUser } from '../sql/visibility.ts';
import { emitRoomChange } from './live.ts';
import { noteMembersMoved } from './moved.ts';
import { lockRoom } from './send.ts';

// Groups: who runs them, who is invited and how one ends. Every change of members or roles holds the
// row of the room and then the row of its seats, in that order, so two of them never cross.

const DAY_MS = 24 * 60 * 60 * 1000;
const u = alias(users, 'u');

export type GroupRole = 'owner' | 'admin' | 'member';

function at(date: Date): SQL {
  return sql`${date.toISOString()}::timestamptz`;
}

/**
 * SQL: when a person declined, always after the invitation was made: one that never reached them is
 * stored as declined at the very time it was made.
 */
function declinedAt(now: SQL): SQL {
  return sql`greatest(${now}, created_at + interval '1 microsecond')`;
}

/** SQL: the assignments that take an invitation back; one that was declined stays declined. */
function takenBack(now: Date): SQL {
  return sql`status = case when status = 'pending' then 'revoked' else status end,
             decided_at = coalesce(decided_at, ${at(now)}),
             expires_at = least(expires_at, ${at(now)})`;
}

/** SQL: the platform keeps this person out of the room. */
function bannedFrom(roomId: string, userId: SQL): SQL {
  // index: room_sanctions_one
  return sql`exists (select 1 from room_sanctions ban
    where ban.room_id = ${roomId}::uuid and ban.user_id = ${userId} and ban.kind = 'ban'
      and ban.lifted_at is null)`;
}

/** Holds the room and its seats. */
export async function lockGroup(tx: Tx, roomId: string): Promise<void> {
  await lockRoom(tx, roomId);
  // index: room_seats_pkey
  await tx.execute<never>(
    sql`select 1 from room_seats where room_id = ${roomId}::uuid for no key update`,
  );
}

type MemberRow = {
  userId: string;
  role: GroupRole;
  status: 'active' | 'left' | 'removed';
  epoch: number;
};

async function readMember(
  db: Db | Tx,
  roomId: string,
  by: { userId: string } | { ref: string },
  alsoHidden = false,
): Promise<MemberRow | null> {
  const which = 'ref' in by ? sql`m.ref = ${by.ref}::uuid` : sql`m.user_id = ${by.userId}::uuid`;
  // index: room_members_pkey, room_members_ref_key
  const [row] = await db.execute<MemberRow>(
    sql`select m.user_id as "userId", m.role, m.status, m.epoch
        from room_members m join rooms r on r.id = m.room_id
        where m.room_id = ${roomId}::uuid and ${which} and r.kind = 'group'
          and (${alsoHidden}::boolean or r.state <> 'hidden')`,
    'objects',
  );
  return row ?? null;
}

/** How many groups a person is active in. */
async function countGroupsOf(tx: Tx, userId: string): Promise<number> {
  // index: room_members_user, rooms_pkey
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from room_members m join rooms r on r.id = m.room_id
        where m.user_id = ${userId}::uuid and m.status = 'active' and r.kind = 'group'`,
    'objects',
  );
  return row?.n ?? 0;
}

/**
 * Makes a group with its owner in it. The id comes from the person and their key, so a repeated
 * request finds the group it made.
 */
export async function createGroup(
  tx: Tx,
  input: { roomId: string; ownerId: string; name: string; now: Date },
): Promise<'created' | 'exists' | 'chat_limit'> {
  const { roomId, ownerId, now } = input;
  if ((await countGroupsOf(tx, ownerId)) >= GROUPS_PER_PERSON) {
    // index: rooms_pkey
    const [known] = await tx.execute<{ one: number }>(
      sql`select 1 as one from rooms where id = ${roomId}::uuid`,
      'objects',
    );
    return known === undefined ? 'chat_limit' : 'exists';
  }
  if (!(await insertGroupRoom(tx, input))) {
    return 'exists';
  }
  await tx.execute<never>(
    sql`insert into room_seats (room_id, member_limit, active_count)
        values (${roomId}::uuid, ${GROUP_MEMBER_LIMIT}, 1)`,
  );
  await tx.execute<never>(
    sql`insert into room_members (room_id, user_id, role, role_since, entry, joined_at)
        values (${roomId}::uuid, ${ownerId}::uuid, 'owner', ${at(now)}, 'created', ${at(now)})`,
  );
  return 'created';
}

/** Gives the group another name when the person runs it. */
export async function renameGroup(
  tx: Tx,
  input: { roomId: string; userId: string; name: string; now: Date },
): Promise<boolean> {
  await lockRoom(tx, input.roomId);
  const actor = await readMember(tx, input.roomId, { userId: input.userId });
  if (actor?.status !== 'active' || actor.role === 'member') {
    return false;
  }
  await renameGroupRoom(tx, input);
  await emitRoomChange(tx, input.roomId);
  return true;
}

export type LeaveGroupOutcome =
  | { outcome: 'left'; epoch: number }
  | { outcome: 'changed' }
  | { outcome: 'not_member' }
  | { outcome: 'owner_must_transfer' };

/** Ends an active membership and frees its seat. The caller holds the seats. */
export async function endMembership(
  tx: Tx,
  input: { roomId: string; userId: string; status: 'left' | 'removed'; now: Date },
): Promise<void> {
  // index: room_members_pkey, room_seats_pkey
  await tx.execute<never>(
    sql`with ended as (
          update room_members set status = ${input.status}, role = 'member', ended_at = ${at(input.now)}
          where room_id = ${input.roomId}::uuid and user_id = ${input.userId}::uuid
            and status = 'active'
          returning room_id
        )
        update room_seats s set active_count = s.active_count - 1
        from ended where s.room_id = ended.room_id`,
  );
  await endInvitationsBy(tx, { roomId: input.roomId, inviterId: input.userId, now: input.now });
  await noteMembersMoved(tx, input.roomId, [input.userId]);
  await emitEvent(tx, { u: input.userId, t: 'room_out', r: input.roomId });
}

/**
 * Takes back what somebody asked who no longer runs the group. Those that were declined go from the
 * list of the group with the open ones, so it does not tell which they were. The room is held.
 */
async function endInvitationsBy(
  tx: Tx,
  input: { roomId: string; inviterId: string; now: Date },
): Promise<void> {
  // index: room_invitations_room
  const ended = await tx.execute<{ inviteeId: string }>(
    sql`update room_invitations i set ${takenBack(input.now)}
        where i.room_id = ${input.roomId}::uuid and i.inviter_id = ${input.inviterId}::uuid
          and ${shownAsOpen(input.now)}
        returning i.invitee_id as "inviteeId"`,
    'objects',
  );
  for (const { inviteeId } of ended) {
    await emitEvent(tx, { u: inviteeId, t: 'unread' });
  }
}

/** Closes a group nobody runs any more. */
async function archiveGroup(tx: Tx, roomId: string, now: Date): Promise<void> {
  await tx.execute<never>(
    sql`update rooms set state = 'archived', revision = revision + 1, updated_at = ${at(now)}
        where id = ${roomId}::uuid and state <> 'archived'`,
  );
  await emitRoomChange(tx, roomId);
}

/** Leaves a group. Its owner first gives it to somebody else, unless nobody else is in it. */
export async function leaveGroup(
  tx: Tx,
  input: { roomId: string; userId: string; epoch: number; now: Date },
): Promise<LeaveGroupOutcome> {
  const { roomId, userId, epoch, now } = input;
  await lockGroup(tx, roomId);
  const member = await readMember(tx, roomId, { userId });
  if (member === null || member.status === 'removed') {
    return { outcome: 'not_member' };
  }
  if (member.epoch !== epoch) {
    return { outcome: 'changed' };
  }
  if (member.status === 'left') {
    return { outcome: 'left', epoch };
  }
  if (member.role === 'owner') {
    // index: room_seats_pkey
    const [seats] = await tx.execute<{ others: boolean }>(
      sql`select active_count > 1 as others from room_seats where room_id = ${roomId}::uuid`,
      'objects',
    );
    if (seats?.others === true) {
      return { outcome: 'owner_must_transfer' };
    }
  }
  await endMembership(tx, { roomId, userId, status: 'left', now });
  if (member.role === 'owner') {
    await archiveGroup(tx, roomId, now);
  }
  return { outcome: 'left', epoch };
}

/** Takes somebody out: the owner anybody else, an admin a plain member. False when it is not theirs to do. */
export async function removeGroupMember(
  tx: Tx,
  input: { roomId: string; actorId: string; ref: string; now: Date },
): Promise<boolean> {
  const { roomId, actorId, ref, now } = input;
  await lockGroup(tx, roomId);
  const actor = await readMember(tx, roomId, { userId: actorId });
  const target = await readMember(tx, roomId, { ref });
  if (actor?.status !== 'active' || target === null || target.userId === actorId) {
    return false;
  }
  const may = actor.role === 'owner' || (actor.role === 'admin' && target.role === 'member');
  if (!may) {
    return false;
  }
  if (target.status === 'active') {
    await endMembership(tx, { roomId, userId: target.userId, status: 'removed', now });
  }
  return true;
}

/** Makes a member an admin, or an admin a member again. Only the owner does. */
export async function setGroupRole(
  tx: Tx,
  input: { roomId: string; actorId: string; ref: string; role: 'admin' | 'member'; now: Date },
): Promise<boolean> {
  const { roomId, actorId, ref, role, now } = input;
  await lockGroup(tx, roomId);
  const actor = await readMember(tx, roomId, { userId: actorId });
  const target = await readMember(tx, roomId, { ref });
  if (
    actor?.status !== 'active' ||
    actor.role !== 'owner' ||
    target?.status !== 'active' ||
    target.role === 'owner'
  ) {
    return false;
  }
  // index: room_members_ref_key
  const changed = await tx.execute<never>(
    sql`update room_members set role = ${role}, role_since = ${at(now)}
        where ref = ${ref}::uuid and role <> ${role}`,
  );
  if (changed.rowCount === 1) {
    await noteMembersMoved(tx, roomId, [target.userId]);
  }
  if (role === 'member') {
    await endInvitationsBy(tx, { roomId, inviterId: target.userId, now });
  }
  return true;
}

/** Puts the group into other hands: the old owner stays as an admin. */
async function handOver(
  tx: Tx,
  input: { roomId: string; fromId: string; toId: string; now: Date },
): Promise<void> {
  // One owner at a time is a rule of the table, so the old one steps back first.
  // index: room_members_pkey
  for (const [userId, role] of [
    [input.fromId, 'admin'],
    [input.toId, 'owner'],
  ] as const) {
    await tx.execute<never>(
      sql`update room_members set role = ${role}, role_since = ${at(input.now)}
          where room_id = ${input.roomId}::uuid and user_id = ${userId}::uuid`,
    );
  }
}

/** Gives the group to an active member. Repeated after it was done it says so again. */
export async function transferGroup(
  tx: Tx,
  input: { roomId: string; actorId: string; toRef: string; now: Date },
): Promise<boolean> {
  const { roomId, actorId, toRef, now } = input;
  await lockGroup(tx, roomId);
  const actor = await readMember(tx, roomId, { userId: actorId });
  const target = await readMember(tx, roomId, { ref: toRef });
  if (actor?.status !== 'active' || target?.status !== 'active') {
    return false;
  }
  if (target.role === 'owner') {
    return true;
  }
  if (actor.role !== 'owner') {
    return false;
  }
  await handOver(tx, { roomId, fromId: actorId, toId: target.userId, now });
  await noteMembersMoved(tx, roomId, [actorId, target.userId]);
  return true;
}

/**
 * Takes a going owner out of their groups, one group to a call: whoever has been an admin longest takes
 * over, or else whoever has been a member longest, also while suspended (D-1213); a group with nobody left
 * is closed. Returns false when there is no more to do.
 */
export async function handOnOneGroup(tx: Tx, ownerId: string, now: Date): Promise<boolean> {
  // index: room_members_user, rooms_pkey
  const [owned] = await tx.execute<{ roomId: string }>(
    sql`select m.room_id as "roomId" from room_members m join rooms r on r.id = m.room_id
        where m.user_id = ${ownerId}::uuid and m.status = 'active' and m.role = 'owner'
          and r.kind = 'group'
        order by m.room_id limit 1`,
    'objects',
  );
  if (owned === undefined) {
    return false;
  }
  const { roomId } = owned;
  await lockGroup(tx, roomId);
  // Somebody else may have it by now, handed over while this waited; the next call looks again.
  const owner = await readMember(tx, roomId, { userId: ownerId }, true);
  if (owner?.status === 'active' && owner.role === 'owner') {
    await passOnGroup(tx, { roomId, ownerId, status: 'left', now });
  }
  return true;
}

/** Ends the owner's membership of a locked group and gives it to the next one, or closes it. */
export async function passOnGroup(
  tx: Tx,
  input: { roomId: string; ownerId: string; status: 'left' | 'removed'; now: Date },
): Promise<void> {
  const { roomId, ownerId, status, now } = input;
  // The devices of a private group name the next owner by its keys, and here it has to be the same one.
  const byKeys = await followerByKeys(tx, { roomId, ownerId });
  // index: room_members_room, room_members_pkey
  const [next] = await tx.execute<{ userId: string }>(
    sql`select m.user_id as "userId" from room_members m
        join users u on u.id = m.user_id and u.status in ('active', 'suspended')
        where m.room_id = ${roomId}::uuid and m.status = 'active'
          and m.user_id <> ${ownerId}::uuid
        order by m.user_id is not distinct from ${byKeys}::uuid desc,
                 m.role = 'admin' desc, m.role_since, m.user_id
        limit 1`,
    'objects',
  );
  if (next !== undefined) {
    await handOver(tx, { roomId, fromId: ownerId, toId: next.userId, now });
  }
  await endMembership(tx, { roomId, userId: ownerId, status, now });
  if (next === undefined) {
    await archiveGroup(tx, roomId, now);
  } else {
    await emitRoomChange(tx, roomId);
  }
}

export type GroupMemberRow = {
  ref: string;
  /** Null for somebody the reader does not see. */
  userId: string | null;
  /** Always. Told in a private group alone. */
  account: string;
  role: GroupRole;
};

/**
 * Who is in a group, by how long they have their place. A member does not see somebody blocked either
 * way or suspended at all; those who run the group see that there is one, so that they can remove them.
 */
export async function readGroupMembers(
  db: Db,
  input: {
    roomId: string;
    viewerId: string;
    runsGroup: boolean;
    /** The `ref` of the last one read. */
    after: string | null;
    limit: number;
  },
): Promise<GroupMemberRow[]> {
  const shown = visibleUser(input.viewerId, u);
  // index: room_members_room, room_members_ref_key, users_pkey
  return db.execute<GroupMemberRow>(
    sql`select m.ref, case when ${shown} then m.user_id end as "userId", m.user_id as account, m.role
        from room_members m join ${users} ${u} on u.id = m.user_id
        where m.room_id = ${input.roomId}::uuid and m.status = 'active'
          and (${input.runsGroup}::boolean or ${shown})
          and (${input.after}::uuid is null
               or (m.role_since, m.user_id) > (select last.role_since, last.user_id from room_members last
                                               where last.room_id = m.room_id and last.ref = ${input.after}::uuid))
        order by m.role_since, m.user_id limit ${input.limit}`,
    'objects',
  );
}

/** How many people the reader sees in a group; those who run it count everybody. */
export async function countGroupMembers(
  db: Db,
  input: { roomId: string; viewerId: string; runsGroup: boolean },
): Promise<number> {
  // index: room_members_room, users_pkey
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from room_members m join ${users} ${u} on u.id = m.user_id
        where m.room_id = ${input.roomId}::uuid and m.status = 'active'
          and (${input.runsGroup}::boolean or ${visibleUser(input.viewerId, u)})`,
    'objects',
  );
  return row?.n ?? 0;
}

export type SentInvitationRow = {
  id: string;
  inviteeId: string;
  /** With microseconds, for a list goes on after it. */
  createdAt: string;
  expiresAt: string;
};

/** SQL: an invitation that those who run the group see as open, whatever became of it. */
function shownAsOpen(now: Date): SQL {
  return sql`(i.status in ('pending', 'declined') and i.expires_at > ${at(now)})`;
}

const SENT_COLUMNS = sql`i.id, i.invitee_id as "inviteeId",
  to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
  ${isoInstant(sql`i.expires_at`)} as "expiresAt"`;

/** The invitations of a group that look open to those who run it, the newest first. */
export async function readSentInvitations(
  db: Db | Tx,
  input: {
    roomId: string;
    now: Date;
    before?: { at: string; id: string } | null;
    limit: number;
  },
): Promise<SentInvitationRow[]> {
  const { roomId, now, before = null, limit } = input;
  // index: room_invitations_room
  return db.execute<SentInvitationRow>(
    sql`select ${SENT_COLUMNS} from room_invitations i
        where i.room_id = ${roomId}::uuid and ${shownAsOpen(now)}
          and (${before === null}::boolean
               or (i.created_at, i.id) < (${before?.at ?? null}::timestamptz, ${before?.id ?? null}::uuid))
        order by i.created_at desc, i.id desc limit ${limit}`,
    'objects',
  );
}

/** Those of them to these people. */
export async function readSentTo(
  db: Db | Tx,
  input: { roomId: string; userIds: readonly string[]; now: Date },
): Promise<SentInvitationRow[]> {
  // index: room_invitations_invitee_all
  return db.execute<SentInvitationRow>(
    sql`select ${SENT_COLUMNS} from room_invitations i
        where i.room_id = ${input.roomId}::uuid and ${shownAsOpen(input.now)}
          and i.invitee_id = any(${sql.param([...input.userIds])}::uuid[])
        order by i.created_at desc, i.id desc`,
    'objects',
  );
}

/**
 * How many more people a held group can invite: those in it and all invitations that look open count
 * together. One that was declined counts on until it would have run out, or the places would tell of it.
 * So a yes always finds its place, unless the group was made smaller meanwhile.
 */
async function countPlaces(tx: Tx, roomId: string, now: Date): Promise<number> {
  // index: room_seats_pkey, room_invitations_room
  const [row] = await tx.execute<{ free: number }>(
    sql`select s.member_limit - s.active_count
               - (select count(*)::int from room_invitations i
                  where i.room_id = s.room_id and ${shownAsOpen(now)}) as free
        from room_seats s where s.room_id = ${roomId}::uuid`,
    'objects',
  );
  return row?.free ?? 0;
}

/**
 * Invites people into a group. Who may be invited at all was decided before; this decides whether an
 * invitation reaches the person. One that does not is stored as declined, and the answer is the same.
 * `notify` holds those the invited person is told of. Null when the person does not run the group or it
 * takes nobody; `full` when they do not all fit into it any more.
 */
export async function inviteToGroup(
  tx: Tx,
  input: {
    roomId: string;
    inviterId: string;
    invitees: readonly { userId: string; silent: boolean; reaches: boolean }[];
    now: Date;
  },
): Promise<{ sent: SentInvitationRow[]; notify: string[] } | 'full' | null> {
  const { roomId, inviterId, invitees, now } = input;
  await lockRoom(tx, roomId);
  // index: rooms_pkey, room_members_pkey
  const [actor] = await tx.execute<{ role: GroupRole }>(
    sql`select m.role from room_members m join rooms r on r.id = m.room_id
        where m.room_id = ${roomId}::uuid and m.user_id = ${inviterId}::uuid
          and m.status = 'active' and r.kind = 'group' and r.state in ('open', 'read_only')`,
    'objects',
  );
  if (actor === undefined || actor.role === 'member') {
    return null;
  }
  const ids = sql`${sql.param(invitees.map(({ userId }) => userId))}::uuid[]`;
  const restFrom = at(new Date(now.getTime() - INVITATION_REST_DAYS * DAY_MS));
  // One that ran out makes room for a new one.
  // index: room_invitations_invitee_all
  await tx.execute<never>(
    sql`update room_invitations i set status = 'expired', decided_at = i.expires_at
        where i.room_id = ${roomId}::uuid and i.invitee_id = any(${ids}) and i.status = 'pending'
          and i.expires_at <= ${at(now)}`,
  );
  // A decline of the person's own counts; one that was stored as declined from the start does not.
  // index: room_members_pkey, room_invitations_invitee_all, room_invitations_inviter
  const known = await tx.execute<{ userId: string; active: boolean; resting: boolean }>(
    sql`select w.id as "userId", coalesce(m.status = 'active', false) as active,
               coalesce(m.status = 'removed' and m.ended_at > ${restFrom}, false)
               or ${bannedFrom(roomId, sql`w.id`)}
               or exists (select 1 from room_invitations i
                          where i.invitee_id = w.id and i.room_id = ${roomId}::uuid
                            and i.status = 'declined' and i.decided_at > i.created_at
                            and i.decided_at > ${restFrom})
               or (select count(*) from room_invitations i
                   where i.invitee_id = w.id and i.inviter_id = ${inviterId}::uuid
                     and i.status = 'declined' and i.decided_at > i.created_at
                     and i.decided_at > ${restFrom}) >= ${INVITATION_DECLINES_MAX} as resting
        from unnest(${ids}) as w (id)
        left join room_members m on m.room_id = ${roomId}::uuid and m.user_id = w.id`,
    'objects',
  );
  const facts = new Map(known.map((row) => [row.userId, row]));
  const userIds = invitees.map(({ userId }) => userId);
  const open = new Set(
    (await readSentTo(tx, { roomId, userIds, now })).map((row) => row.inviteeId),
  );
  const added = invitees.filter(
    ({ userId }) => facts.get(userId)?.active !== true && !open.has(userId),
  );
  if (added.length > 0 && added.length > (await countPlaces(tx, roomId, now))) {
    return 'full';
  }
  const expiresAt = new Date(now.getTime() + INVITATION_OPEN_DAYS * DAY_MS);
  const notify: string[] = [];
  for (const { userId, silent, reaches } of added) {
    const status = reaches && facts.get(userId)?.resting !== true ? 'pending' : 'declined';
    const id = newId();
    await insertInvitation(tx, {
      id,
      roomId,
      inviterId,
      inviteeId: userId,
      status,
      silent,
      now,
      expiresAt,
    });
    if (status === 'pending') {
      await emitEvent(tx, { u: userId, t: 'unread' });
      if (!silent) {
        notify.push(id);
      }
    }
  }
  return { sent: await readSentTo(tx, { roomId, userIds, now }), notify };
}

/** Takes an invitation back: who sent it can, and those who run the group. */
export async function revokeInvitation(
  tx: Tx,
  input: { invitationId: string; actorId: string; now: Date },
): Promise<boolean> {
  // index: room_invitations_pkey, room_members_pkey
  const [row] = await tx.execute<{ inviteeId: string; status: string }>(
    sql`select i.invitee_id as "inviteeId", i.status from room_invitations i
        where i.id = ${input.invitationId}::uuid
          and (i.inviter_id = ${input.actorId}::uuid
               or exists (select 1 from room_members m
                          where m.room_id = i.room_id and m.user_id = ${input.actorId}::uuid
                            and m.status = 'active' and m.role in ('owner', 'admin')))
        for update of i`,
    'objects',
  );
  if (row === undefined) {
    return false;
  }
  if (row.status === 'pending' || row.status === 'declined') {
    await tx.execute<never>(
      sql`update room_invitations
          set ${takenBack(input.now)}
          where id = ${input.invitationId}::uuid`,
    );
    await emitEvent(tx, { u: row.inviteeId, t: 'unread' });
    await settleInvitation(tx, { userId: row.inviteeId, invitationId: input.invitationId });
  }
  return true;
}

/** Declines an invitation. Nobody is told. False when there is none of this person's. */
export async function declineInvitation(
  tx: Tx,
  input: { invitationId: string; userId: string; now: Date },
): Promise<boolean> {
  // index: room_invitations_pkey
  const [row] = await tx.execute<{ reached: boolean; status: string }>(
    sql`select i.status, not (i.status = 'declined' and i.decided_at = i.created_at) as reached
        from room_invitations i
        where i.id = ${input.invitationId}::uuid and i.invitee_id = ${input.userId}::uuid
        for update`,
    'objects',
  );
  if (row === undefined || !row.reached) {
    return false;
  }
  if (row.status === 'pending') {
    await tx.execute<never>(
      sql`update room_invitations set status = 'declined', decided_at = ${declinedAt(at(input.now))}
          where id = ${input.invitationId}::uuid`,
    );
    await emitEvent(tx, { u: input.userId, t: 'unread' });
    await settleInvitation(tx, { userId: input.userId, invitationId: input.invitationId });
  }
  return true;
}

export type AcceptOutcome =
  | { outcome: 'joined'; roomId: string }
  | { outcome: 'closed' }
  | { outcome: 'full' }
  | { outcome: 'chat_limit' }
  | { outcome: 'paused' }
  | { outcome: 'not_found' };

/** Brings an invited person in. They see what is written from now on, and nothing from before. */
export async function acceptInvitation(
  tx: Tx,
  input: { invitationId: string; userId: string; joinsOpen: boolean; now: Date },
): Promise<AcceptOutcome> {
  const { invitationId, userId, joinsOpen, now } = input;
  const id = sql`${invitationId}::uuid`;
  const user = sql`${userId}::uuid`;
  // index: room_invitations_pkey
  const [asked] = await tx.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_invitations where id = ${id} and invitee_id = ${user}`,
    'objects',
  );
  if (asked === undefined) {
    return { outcome: 'not_found' };
  }
  const { roomId } = asked;
  await lockGroup(tx, roomId);
  // index: room_invitations_pkey, users_pkey, blocks_pkey, room_members_pkey
  const [row] = await tx.execute<{
    status: string;
    reached: boolean;
    open: boolean;
    member: string | null;
    free: boolean;
  }>(
    sql`select i.status, not (i.status = 'declined' and i.decided_at = i.created_at) as reached,
               i.status = 'pending' and i.expires_at > ${at(now)} and r.state in ('open', 'read_only')
                 and inviter.status = 'active' and own.status = 'active'
                 and ${visibleTo(userId, sql`i.inviter_id`)}
                 and not ${bannedFrom(roomId, sql`i.invitee_id`)}
                 and exists (select 1 from room_members runs
                             where runs.room_id = r.id and runs.user_id = i.inviter_id
                               and runs.status = 'active' and runs.role in ('owner', 'admin')) as open,
               m.status as member, s.active_count < s.member_limit as free
        from room_invitations i
        join rooms r on r.id = i.room_id
        join room_seats s on s.room_id = r.id
        join users inviter on inviter.id = i.inviter_id
        join users own on own.id = i.invitee_id
        left join room_members m on m.room_id = r.id and m.user_id = i.invitee_id
        where i.id = ${id} for update of i`,
    'objects',
  );
  if (row === undefined || !row.reached) {
    return { outcome: 'not_found' };
  }
  if (row.member === 'active' && (row.status === 'accepted' || row.status === 'pending')) {
    return { outcome: 'joined', roomId };
  }
  if (!row.open) {
    return { outcome: 'closed' };
  }
  // The invitation stays open for the time after.
  if (!joinsOpen) {
    return { outcome: 'paused' };
  }
  if (!row.free) {
    return { outcome: 'full' };
  }
  if ((await countGroupsOf(tx, userId)) >= GROUPS_PER_PERSON) {
    return { outcome: 'chat_limit' };
  }
  // index: room_members_pkey, rooms_pkey
  await tx.execute<never>(
    sql`insert into room_members as m
          (room_id, user_id, role, role_since, entry, joined_at, history_floor, last_read_position)
        select r.id, ${user}, 'member', ${at(now)}, 'invite', ${at(now)}, r.head_position,
               r.head_position
        from rooms r where r.id = ${roomId}::uuid
        on conflict (room_id, user_id) do update
        set status = 'active', role = 'member', role_since = excluded.role_since,
            epoch = m.epoch + 1, entry = excluded.entry, joined_at = excluded.joined_at,
            ended_at = null, history_floor = excluded.history_floor,
            last_read_position = excluded.last_read_position, last_visible_at = null`,
  );
  await tx.execute<never>(
    sql`update room_seats set active_count = active_count + 1 where room_id = ${roomId}::uuid`,
  );
  await tx.execute<never>(
    sql`update room_invitations set status = 'accepted', decided_at = ${at(now)} where id = ${id}`,
  );
  await noteMembersMoved(tx, roomId, [userId]);
  await emitEvent(tx, { u: userId, t: 'unread' });
  await settleInvitation(tx, { userId, invitationId });
  return { outcome: 'joined', roomId };
}

/** How many open invitations a person sees, up to `cap`. */
export async function countOpenInvitations(
  db: Db,
  input: { userId: string; now: Date; cap: number },
): Promise<number> {
  // index: room_invitations_invitee, rooms_pkey, users_pkey
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from (
          select 1 from room_invitations i
          join rooms r on r.id = i.room_id and r.state in ('open', 'read_only')
          join ${users} ${u} on u.id = i.inviter_id
          where i.invitee_id = ${input.userId}::uuid and i.status = 'pending'
            and i.expires_at > ${at(input.now)} and ${visibleUser(input.userId, u)}
          limit ${input.cap}) as open`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Ends what two people sent each other when one blocks the other. Who sent it is told nothing. */
export async function endInvitationsBetween(
  tx: Tx,
  input: { a: string; b: string },
): Promise<void> {
  // index: room_invitations_invitee
  await tx.execute<never>(
    sql`update room_invitations set status = 'declined', decided_at = ${declinedAt(sql`now()`)}
        where status = 'pending'
          and ((invitee_id = ${input.a}::uuid and inviter_id = ${input.b}::uuid)
            or (invitee_id = ${input.b}::uuid and inviter_id = ${input.a}::uuid))`,
  );
}

/** SQL: whether this person follows whoever invites them, or has a chat with them that is accepted. */
function knows(person: SQL, inviterId: string): SQL {
  const i = sql`${inviterId}::uuid`;
  // index: follows_pkey, conversations_pair_key
  return sql`(exists (select 1 from follows f
                      where f.follower_id = ${person} and f.target_type = 'user' and f.target_id = ${i})
    or exists (select 1 from conversations c
               where c.user_a = least(${person}, ${i}) and c.user_b = greatest(${person}, ${i})
                 and c.status = 'active'))`;
}

/** Those of these people for whom an invitation of this person is a first contact. */
export async function strangersAmong(
  db: Db | Tx,
  input: { inviterId: string; userIds: readonly string[] },
): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select one.id from unnest(${sql.param([...input.userIds])}::uuid[]) one (id)
        where not ${knows(sql`one.id`, input.inviterId)}`,
    'objects',
  );
  return rows.map(({ id }) => id);
}

/**
 * The people a person invited since `since` who had nothing to do with them, and when the first of them
 * was. Whoever follows the person by now, or has an accepted chat with them, is none.
 */
export async function countInvitationsSent(
  db: Db | Tx,
  input: { userId: string; since: Date },
): Promise<{ count: number; oldest: Date | null }> {
  // index: room_invitations_inviter
  const [row] = await db.execute<{ count: number; oldest: string | null }>(
    sql`select count(*)::int as count, ${isoInstant(sql`min(created_at)`)} as oldest
        from room_invitations
        where inviter_id = ${input.userId}::uuid and created_at > ${at(input.since)}
          and not ${knows(sql`invitee_id`, input.userId)}`,
    'objects',
  );
  return { count: row?.count ?? 0, oldest: row?.oldest == null ? null : new Date(row.oldest) };
}

/** The groups a person made since `since`, and when the first of them was. */
export async function countGroupsMade(
  db: Db | Tx,
  input: { userId: string; since: Date },
): Promise<{ count: number; oldest: Date | null }> {
  // index: room_members_user, room_members_ended
  const [row] = await db.execute<{ count: number; oldest: string | null }>(
    sql`select count(*)::int as count, ${isoInstant(sql`min(joined_at)`)} as oldest
        from room_members
        where user_id = ${input.userId}::uuid and entry = 'created'
          and joined_at > ${at(input.since)}`,
    'objects',
  );
  return { count: row?.count ?? 0, oldest: row?.oldest == null ? null : new Date(row.oldest) };
}
