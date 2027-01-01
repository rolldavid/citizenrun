import {
  areGroupsPrivate,
  acceptInvitation,
  areGroupsPrivate,
  countGroupsMade,
  countInvitationsSent,
  createGroup,
  declineInvitation,
  inviteToGroup,
  readGroupMembers,
  readRoomNames,
  readSentInvitations,
  readSentTo,
  removeGroupMember,
  renameGroup,
  revokeInvitation,
  selectOpenInvitations,
  setGroupRole,
  strangersAmong,
  transferGroup,
} from '@citizenrun/db';
import type { Db, SentInvitationRow, Tx } from '@citizenrun/db';
import {
  ApiError,
  DISCUSS_LOCK_MS,
  FIRST_CONTACTS_PER_DAY,
  GROUPS_PER_DAY,
  GROUP_LIST_PAGE,
  GROUP_RENAMES_PER_DAY,
  INVITEES_PER_REQUEST,
  groupIdOf,
  isNewAccount,
} from '@citizenrun/shared';
import type {
  CreateGroupBody,
  CreateGroupResponse,
  GroupMembersPage,
  InvitationsPage,
  RoomView,
  SentInvitation,
  SentInvitationsPage,
  UserSummary,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { countWindow } from '../../middleware/rate-limit-store.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { canStartConversation } from '../messages/lookup.ts';
import { startCounts } from '../messages/queries.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { firstContactWait } from '../limits/first-contacts.ts';
import { matchKeywordLists } from '../moderation/text-gate.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { roomIdOf } from './doors.ts';
import { roomTransaction } from './enter.ts';
import { tellInvited } from './events.ts';
import { openAsMember } from './member.ts';
import type { OpenedRoom } from './member.ts';
import { roomViewOf } from './room.ts';

// Groups and invitations. Who may be invited is the rule of direct messages; an invitation that would
// have been a message request waits quietly among the requests. What became of an invitation is never
// told to those who sent it.

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

export type Actor = { userId: string; createdAt: Date };
type Asked = { actor: Actor; id: string; now: Date };

/** One change of a group in its own transaction. */
function change<T>(deps: Deps, work: (tx: Tx) => Promise<T>): Promise<T> {
  return roomTransaction(deps, DISCUSS_LOCK_MS, work);
}

function tooMany(oldest: Date | null, now: Date): ApiError {
  const free = (oldest ?? now).getTime() + DAY_MS - now.getTime();
  return new ApiError('daily_limit_reached', {
    retryAfterSeconds: Math.max(1, Math.ceil(free / SECOND_MS)),
  });
}

/**
 * The people written to for the first time in the last day, by a conversation or an invitation. Whoever
 * follows the person, or has an accepted chat with them, may be invited without number. It is the turn of
 * the person.
 */
async function requireFirstContacts(tx: Tx, actor: Actor, added: number, now: Date): Promise<void> {
  const limit = isNewAccount(actor.createdAt, now)
    ? FIRST_CONTACTS_PER_DAY.newAccount
    : FIRST_CONTACTS_PER_DAY.established;
  const since = new Date(now.getTime() - DAY_MS);
  const started = await startCounts(tx, { viewerId: actor.userId, now });
  const sent = await countInvitationsSent(tx, { userId: actor.userId, since });
  if (started.conversationsStartedLast24h + sent.count + added > limit) {
    throw new ApiError('daily_limit_reached', {
      retryAfterSeconds: firstContactWait([started.oldestStartedAt, sent.oldest], now),
    });
  }
}

type Invitee = { userId: string; silent: boolean };

/** Who may be invited, by the rule of direct messages. Anybody who may not refuses the request. */
async function judgeInvitees(
  deps: Deps,
  actor: Actor,
  inviteeIds: readonly string[],
): Promise<Invitee[]> {
  const invitees: Invitee[] = [];
  const refused: string[] = [];
  for (const userId of new Set(inviteeIds)) {
    const facts = await canStartConversation(deps.db, {
      viewerId: actor.userId,
      recipientId: userId,
    });
    if (facts.mode === null || facts.mode === 'not_allowed') {
      refused.push(userId);
    } else {
      invitees.push({ userId, silent: facts.mode === 'request' });
    }
  }
  if (refused.length > 0) {
    // The people who may not be invited are named by their place in the request.
    throw new ApiError('invite_not_allowed', {
      fields: Object.fromEntries(
        refused.map((id) => [`inviteeIds.${String(inviteeIds.indexOf(id))}`, 'not_allowed']),
      ),
    });
  }
  return invitees;
}

function peopleOf(
  deps: Deps,
  viewerId: string,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, UserSummary>> {
  return loadUserSummaries(deps.db, viewerId, ids, { media: civicReadContextOf(deps).media, now });
}

async function sentViews(
  deps: Deps,
  viewerId: string,
  rows: readonly SentInvitationRow[],
  now: Date,
): Promise<SentInvitation[]> {
  const people = await peopleOf(
    deps,
    viewerId,
    rows.map((row) => row.inviteeId),
    now,
  );
  const isPrivate = await areGroupsPrivate(deps.db);
  return rows.map(({ id, inviteeId, createdAt, expiresAt }) => ({
    id,
    invitee: people.get(inviteeId) ?? null,
    account: isPrivate ? inviteeId : null,
    createdAt: new Date(createdAt).toISOString(),
    expiresAt,
  }));
}

/** Stores the invitations of one request into a group the person runs. It is the person's turn. */
async function storeInvitations(
  deps: Deps,
  tx: Tx,
  input: { actor: Actor; roomId: string; invitees: readonly Invitee[]; now: Date },
): Promise<SentInvitationRow[]> {
  const { actor, roomId, invitees, now } = input;
  const asked = invitees.map(({ userId }) => userId);
  const open = new Set(
    (await readSentTo(tx, { roomId, userIds: asked, now })).map((row) => row.inviteeId),
  );
  // One that is still open is not sent a second time and counts nothing.
  const added = asked.filter((userId) => !open.has(userId));
  const strangers = await strangersAmong(tx, { inviterId: actor.userId, userIds: added });
  if (strangers.length > 0) {
    await requireFirstContacts(tx, actor, strangers.length, now);
  }
  const name = (await readRoomNames(tx, [roomId])).get(roomId) ?? '';
  // The one text of a group that reaches somebody who did not ask for it.
  const reachesStrangers = matchKeywordLists(name) === null;
  const invited = await inviteToGroup(tx, {
    roomId,
    inviterId: actor.userId,
    invitees: invitees.map((invitee) => ({
      ...invitee,
      reaches: !invitee.silent || reachesStrangers,
    })),
    now,
  });
  if (invited === null) {
    throw new ApiError('not_found');
  }
  if (invited === 'full') {
    throw new ApiError('group_full');
  }
  for (const invitationId of invited.notify) {
    await tellInvited(deps, tx, invitationId);
  }
  return invited.sent;
}

/** Sends the invitations of one request. What a person asks for at once is counted in turn. */
async function sendInvitations(
  deps: Deps,
  input: { actor: Actor; roomId: string; invitees: readonly Invitee[]; now: Date },
): Promise<SentInvitation[]> {
  const { actor, now } = input;
  const sent = await change(deps, async (tx) => {
    await countInTurn(tx, actor.userId);
    return storeInvitations(deps, tx, input);
  });
  return sentViews(deps, actor.userId, sent, now);
}

/** The first group of a day too many is refused. It is the person's turn. */
async function requireGroupLeft(tx: Tx, actor: Actor, now: Date): Promise<void> {
  const limit = isNewAccount(actor.createdAt, now)
    ? GROUPS_PER_DAY.newAccount
    : GROUPS_PER_DAY.established;
  const made = await countGroupsMade(tx, {
    userId: actor.userId,
    since: new Date(now.getTime() - DAY_MS),
  });
  if (made.count >= limit) {
    throw tooMany(made.oldest, now);
  }
}

/** Makes a group and invites its first people. The same key makes one group only. */
export async function makeGroup(
  deps: Deps,
  input: { actor: Actor; body: CreateGroupBody; now: Date },
): Promise<{ httpStatus: 200 | 201; response: CreateGroupResponse }> {
  const { actor, body, now } = input;
  const roomId = groupIdOf(actor.userId, body.createKey);
  const answer = async (httpStatus: 200 | 201, invitations: SentInvitation[]) => {
    const opened = await openAsMember(deps, { viewerId: actor.userId, id: roomId, now });
    return {
      httpStatus,
      response: { room: await roomViewOf(deps, opened, actor, now), invitations },
    };
  };
  // A repeat is answered before every other check. When nobody is asked any more it asks again.
  const repeated = (await readRoomNames(deps.db, [roomId])).has(roomId);
  if (repeated) {
    await openAsMember(deps, { viewerId: actor.userId, id: roomId, now });
    const known = await readSentInvitations(deps.db, { roomId, now, limit: INVITEES_PER_REQUEST });
    if (known.length > 0) {
      return answer(200, await sentViews(deps, actor.userId, known, now));
    }
  }
  const invitees = await judgeInvitees(deps, actor, body.inviteeIds);
  if (repeated) {
    return answer(200, await sendInvitations(deps, { actor, roomId, invitees, now }));
  }
  // Read before the transaction: a request holds one connection at a time (D-138).
  if (!(await groupsTakePeople(deps))) {
    throw new ApiError('room_paused');
  }
  // The group and its invitations are stored together or not at all.
  const sent = await change(deps, async (tx) => {
    await countInTurn(tx, actor.userId);
    if ((await readRoomNames(tx, [roomId])).has(roomId)) {
      return null;
    }
    await requireGroupLeft(tx, actor, now);
    const outcome = await createGroup(tx, {
      roomId,
      ownerId: actor.userId,
      name: body.name,
      now,
    });
    if (outcome === 'chat_limit') {
      throw new ApiError('chat_limit');
    }
    return storeInvitations(deps, tx, { actor, roomId, invitees, now });
  });
  // The same request, sent twice, made it meanwhile: this one is the repeat.
  return sent === null
    ? makeGroup(deps, input)
    : answer(201, await sentViews(deps, actor.userId, sent, now));
}

/** The switch for joining is for the discussions, and for groups only while they are not private. */
const groupsTakePeople = async (deps: Deps): Promise<boolean> =>
  (await areGroupsPrivate(deps.db)) || flagsOf(deps).isOn('room_joins_open');

/** A group for one of its members; a discussion has no such door. */
async function openGroup(deps: Deps, asked: Asked): Promise<OpenedRoom> {
  const { actor, id, now } = asked;
  const opened = await openAsMember(deps, { viewerId: actor.userId, id, now });
  if (opened.facts.kind !== 'group') {
    throw new ApiError('not_found');
  }
  return opened;
}

/** The same for somebody who runs it. */
async function openAsRunner(deps: Deps, asked: Asked): Promise<OpenedRoom> {
  const opened = await openGroup(deps, asked);
  if (opened.facts.role === 'member') {
    throw new ApiError('not_found');
  }
  return opened;
}

export async function nameGroup(deps: Deps, asked: Asked, name: string): Promise<RoomView> {
  const { actor, now } = asked;
  const opened = await openAsRunner(deps, asked);
  if (opened.facts.state === 'archived') {
    throw new ApiError('room_read_only');
  }
  if ((await readRoomNames(deps.db, [opened.id])).get(opened.id) !== name) {
    if (
      (await countWindow(deps.db, `room:${opened.id}:rename:1d`, '1d', now)) > GROUP_RENAMES_PER_DAY
    ) {
      throw tooMany(null, now);
    }
    const renamed = await change(deps, (tx) =>
      renameGroup(tx, { roomId: opened.id, userId: actor.userId, name, now }),
    );
    if (!renamed) {
      throw new ApiError('not_found');
    }
  }
  return roomViewOf(deps, await openGroup(deps, asked), actor, now);
}

/** By its `ref` alone: nobody learns from a cursor who somebody hidden is. */
const MemberCursorSchema = z.object({ m: z.uuid() });

/** Who is in the group, as far as the viewer sees them. */
export async function listGroupMembers(
  deps: Deps,
  asked: Asked & { cursor: string | undefined },
): Promise<GroupMembersPage> {
  const { actor, now, cursor } = asked;
  const after = cursor === undefined ? null : decodeCursor(MemberCursorSchema, cursor).m;
  const opened = await openGroup(deps, asked);
  const found = await readGroupMembers(deps.db, {
    roomId: opened.id,
    viewerId: actor.userId,
    runsGroup: opened.facts.role !== 'member',
    after,
    limit: GROUP_LIST_PAGE + 1,
  });
  const rows = found.slice(0, GROUP_LIST_PAGE);
  const last = found.length > rows.length ? rows.at(-1) : undefined;
  const people = await peopleOf(
    deps,
    actor.userId,
    rows.flatMap((row) => (row.userId === null ? [] : [row.userId])),
    now,
  );
  const isPrivate = await areGroupsPrivate(deps.db);
  return {
    members: rows.map(({ ref, userId, account, role }) => ({
      ref,
      user: userId === null ? null : (people.get(userId) ?? null),
      account: isPrivate ? account : null,
      role,
    })),
    nextCursor: last === undefined ? null : encodeCursor(MemberCursorSchema, { m: last.ref }),
  };
}

/** Runs one change of the members; false from it is the 404 of what the person may not do. */
async function changeMembers(
  deps: Deps,
  asked: Asked,
  work: (tx: Tx, ids: { roomId: string; actorId: string; now: Date }) => Promise<boolean>,
): Promise<void> {
  const opened = await openGroup(deps, asked);
  const ids = { roomId: opened.id, actorId: asked.actor.userId, now: asked.now };
  if (!(await change(deps, (tx) => work(tx, ids)))) {
    throw new ApiError('not_found');
  }
}

export function changeRole(
  deps: Deps,
  asked: Asked,
  to: { ref: string; role: 'admin' | 'member' },
): Promise<void> {
  return changeMembers(deps, asked, (tx, ids) => setGroupRole(tx, { ...ids, ...to }));
}

export function giveGroup(deps: Deps, asked: Asked, toRef: string): Promise<void> {
  return changeMembers(deps, asked, (tx, ids) => transferGroup(tx, { ...ids, toRef }));
}

export function takeOut(deps: Deps, asked: Asked, ref: string): Promise<void> {
  return changeMembers(deps, asked, (tx, ids) => removeGroupMember(tx, { ...ids, ref }));
}

export async function invite(
  deps: Deps,
  asked: Asked,
  inviteeIds: readonly string[],
): Promise<SentInvitation[]> {
  const { actor, now } = asked;
  const opened = await openAsRunner(deps, asked);
  if (opened.facts.state === 'archived') {
    throw new ApiError('room_read_only');
  }
  const invitees = await judgeInvitees(deps, actor, inviteeIds);
  return sendInvitations(deps, { actor, roomId: opened.id, invitees, now });
}

const InvitationCursorSchema = z.object({ t: z.iso.datetime({ precision: 6 }), i: z.uuid() });

/** The open invitations of a group, for those who run it. */
export async function listSentInvitations(
  deps: Deps,
  asked: Asked & { cursor: string | undefined },
): Promise<SentInvitationsPage> {
  const { actor, now } = asked;
  const cursor =
    asked.cursor === undefined ? null : decodeCursor(InvitationCursorSchema, asked.cursor);
  const { id: roomId } = await openAsRunner(deps, asked);
  const found = await readSentInvitations(deps.db, {
    roomId,
    now,
    before: cursor === null ? null : { at: cursor.t, id: cursor.i },
    limit: GROUP_LIST_PAGE + 1,
  });
  const rows = found.slice(0, GROUP_LIST_PAGE);
  const last = found.length > rows.length ? rows.at(-1) : undefined;
  return {
    invitations: await sentViews(deps, actor.userId, rows, now),
    nextCursor:
      last === undefined
        ? null
        : encodeCursor(InvitationCursorSchema, { t: last.createdAt, i: last.id }),
  };
}

/** The group of an invitation; null without one. */
export async function roomOfInvitation(db: Db, invitationId: string): Promise<string | null> {
  // index: room_invitations_pkey
  const [found] = await db.execute<{ roomId: string }>(
    sql`select room_id as "roomId" from room_invitations where id = ${invitationId}::uuid`,
    'objects',
  );
  return found?.roomId ?? null;
}

export async function takeBackInvitation(
  deps: Deps,
  input: { actor: Actor; invitationId: string; now: Date },
): Promise<void> {
  const { actor, invitationId, now } = input;
  const done = await change(deps, (tx) =>
    revokeInvitation(tx, { invitationId, actorId: actor.userId, now }),
  );
  if (!done) {
    throw new ApiError('not_found');
  }
}

/** What the viewer was invited to and has not answered. */
export async function listInvitations(
  deps: Deps,
  input: { viewerId: string; cursor: string | undefined; now: Date },
): Promise<InvitationsPage> {
  const { viewerId, now } = input;
  const cursor =
    input.cursor === undefined ? null : decodeCursor(InvitationCursorSchema, input.cursor);
  const found = await selectOpenInvitations(deps.db, {
    inviteeId: viewerId,
    now,
    before: cursor === null ? null : { at: cursor.t, id: cursor.i },
    limit: GROUP_LIST_PAGE + 1,
  });
  const page = found.slice(0, GROUP_LIST_PAGE);
  const people = await peopleOf(
    deps,
    viewerId,
    page.map((row) => row.inviterId),
    now,
  );
  const last = page.at(-1);
  const isPrivate = await areGroupsPrivate(deps.db);
  return {
    invitations: page.flatMap((row) => {
      const inviter = people.get(row.inviterId);
      return inviter === undefined
        ? []
        : [
            {
              id: row.id,
              groupName: row.groupName,
              inviter,
              roomId: isPrivate ? row.roomId : null,
              people: isPrivate ? row.people : null,
              isFull: isPrivate ? row.isFull : null,
              createdAt: new Date(row.createdAt).toISOString(),
              expiresAt: row.expiresAt,
            },
          ];
    }),
    nextCursor:
      found.length > page.length && last !== undefined
        ? encodeCursor(InvitationCursorSchema, { t: last.createdAt, i: last.id })
        : null,
  };
}

/** Brings the viewer into the group they were invited to. */
export async function acceptInvite(
  deps: Deps,
  input: { actor: Actor; invitationId: string; now: Date },
): Promise<RoomView> {
  const { actor, invitationId, now } = input;
  // Read before the transaction: a request holds one connection at a time (D-138).
  const joinsOpen = await groupsTakePeople(deps);
  const result = await change(deps, (tx) =>
    acceptInvitation(tx, { invitationId, userId: actor.userId, joinsOpen, now }),
  );
  switch (result.outcome) {
    case 'joined': {
      const opened = await openAsMember(deps, {
        viewerId: actor.userId,
        id: roomIdOf(result.roomId),
        now,
      });
      return roomViewOf(deps, opened, actor, now);
    }
    case 'closed':
      throw new ApiError('invitation_closed');
    case 'full':
      throw new ApiError('group_full');
    case 'chat_limit':
      throw new ApiError('chat_limit');
    case 'paused':
      throw new ApiError('room_paused');
    case 'not_found':
      throw new ApiError('not_found');
  }
}

export async function declineInvite(
  deps: Deps,
  input: { actor: Actor; invitationId: string; now: Date },
): Promise<void> {
  const { actor, invitationId, now } = input;
  const done = await change(deps, (tx) =>
    declineInvitation(tx, { invitationId, userId: actor.userId, now }),
  );
  if (!done) {
    throw new ApiError('not_found');
  }
}
