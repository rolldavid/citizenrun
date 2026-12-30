import {
  leaveDiscussion,
  leaveGroup,
  readRoomAtDoor,
  readViewerDiscussions,
  subjectKey,
} from '@citizenrun/db';
import type { DiscussionSubjectRef, EnterResult, Tx } from '@citizenrun/db';
import { ApiError, DISCUSS_LOCK_MS } from '@citizenrun/shared';
import type { DiscussionDoor, LeftRoom } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { enterAs, roomTransaction } from './enter.ts';
import { roomSubject } from './subjects.ts';

// Discuss, Rejoin and Leave. Opening a door creates nothing; only an explicit press joins, and a press
// that finds the room busy leaves nothing behind that would open a chat later.

export type RoomViewer = { userId: string; createdAt: Date };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The room id of a path, or the one answer for everything nobody may see. */
export function roomIdOf(text: string): string {
  if (!UUID_PATTERN.test(text)) {
    throw new ApiError('not_found');
  }
  return text.toLowerCase();
}

/** The viewer's own state in the discussion of a public record; 404 for any other. */
export async function openDoor(
  deps: Deps,
  input: { viewerId: string; subject: DiscussionSubjectRef; now: Date },
): Promise<DiscussionDoor> {
  const { viewerId, subject, now } = input;
  const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
  const states = await readViewerDiscussions(deps.db, {
    viewerId,
    subjects: [subject],
    joinsOpen,
    now,
  });
  const own = states.get(subjectKey(subject));
  const about = own === undefined ? null : await roomSubject(deps, own.record, viewerId, now);
  if (own === undefined || about === null) {
    throw new ApiError('not_found');
  }
  return { subject: about, state: own.state, roomId: own.roomId, epoch: own.epoch };
}

async function press(
  deps: Deps,
  input: {
    viewer: RoomViewer;
    subject: DiscussionSubjectRef;
    rejoinEpoch?: number;
    now: Date;
    first?: (tx: Tx) => Promise<void>;
  },
): Promise<EnterResult> {
  const { viewer, ...rest } = input;
  const result = await enterAs(deps, {
    ...rest,
    userId: viewer.userId,
    source: 'discuss',
    lockMs: DISCUSS_LOCK_MS,
  });
  if (result === null) {
    throw new ApiError('not_found');
  }
  // The account was suspended or given up while the request was on its way.
  if (result.state === 'inactive') {
    throw new ApiError('account_suspended');
  }
  return result;
}

/** Discuss: the door after the join. A person who left gets `left` and is asked first. */
export async function joinDiscussion(
  deps: Deps,
  input: { viewer: RoomViewer; subject: DiscussionSubjectRef; now: Date },
): Promise<DiscussionDoor> {
  const { viewer, subject, now } = input;
  const viewerId = viewer.userId;
  const before = await openDoor(deps, { viewerId, subject, now });
  const isNew = (state: string | undefined): boolean => state === 'none' || state === 'pending';
  const result = await press(deps, {
    ...input,
    first: async (tx) => {
      if (!isNew(before.state)) {
        return;
      }
      await countInTurn(tx, viewerId);
      // The same press, sent twice, is in by now and counts once.
      const states = await readViewerDiscussions(tx, {
        viewerId,
        subjects: [subject],
        joinsOpen: true,
        now,
      });
      if (!isNew(states.get(subjectKey(subject))?.state)) {
        return;
      }
      const allowed = await checkDailyLimit(tx, 'discussJoins', viewer, now);
      if (!allowed.ok) {
        throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
      }
    },
  });
  const state = result.state === 'inactive' ? 'unavailable' : result.state;
  return { ...before, state, roomId: result.roomId, epoch: result.epoch };
}

/** Rejoin: takes up the membership the person left, if it is still the one they saw. */
export async function rejoinRoom(
  deps: Deps,
  input: { viewer: RoomViewer; roomId: string; epoch: number; now: Date },
): Promise<DiscussionDoor> {
  const { viewer, roomId, epoch, now } = input;
  const room = await readRoomAtDoor(deps.db, roomId, viewer.userId);
  if (room?.subject == null || room.member === null || room.member.status === 'removed') {
    throw new ApiError('not_found');
  }
  const { member } = room;
  // The room's own record, whatever the person came for: that one may have been parted from it since.
  const { subject } = room;
  const before = await openDoor(deps, { viewerId: viewer.userId, subject, now });
  if (before.state === 'unavailable') {
    throw new ApiError('not_found');
  }
  // Another room stands for the record now, or this membership is over: the app reads the door again.
  const again = member.status === 'active' && member.epoch === epoch + 1;
  if (before.roomId !== roomId || (member.epoch !== epoch && !again)) {
    throw new ApiError('membership_changed');
  }
  if (again) {
    return before;
  }
  const result = await press(deps, { viewer, subject, rejoinEpoch: epoch, now });
  if (result.state === 'left' || (result.state === 'joined' && result.roomId !== roomId)) {
    throw new ApiError('membership_changed');
  }
  const state = result.state === 'inactive' ? 'unavailable' : result.state;
  return { ...before, state, roomId: result.roomId, epoch: result.epoch };
}

/** Leave: ends the membership the person saw, once. It works in a hidden room too. */
export async function leaveRoom(
  deps: Deps,
  input: { userId: string; roomId: string; epoch: number; now: Date },
): Promise<LeftRoom> {
  const { roomId, userId } = input;
  const room = await readRoomAtDoor(deps.db, roomId, userId);
  const leave = room?.kind === 'group' ? leaveGroup : leaveDiscussion;
  const left = await roomTransaction(deps, DISCUSS_LOCK_MS, (tx) => leave(tx, input));
  switch (left.outcome) {
    case 'left':
      return { state: 'left', epoch: left.epoch };
    case 'not_member':
      throw new ApiError('not_found');
    case 'changed':
      throw new ApiError('membership_changed');
    case 'owner_must_transfer':
      throw new ApiError('owner_must_transfer');
  }
}
