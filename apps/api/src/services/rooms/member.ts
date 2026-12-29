import { readMemberStanding, readRoomAtDoor, readWriteFacts } from '@citizenrun/db';
import type { DiscussionRecord, WriteFacts } from '@citizenrun/db';
import { ApiError, isNewAccount } from '@citizenrun/shared';
import type { SendState } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { attachmentKindsNow } from './attachments.ts';
import { roomIdOf } from './doors.ts';

// A room opened by one of its members. Everybody else, and everybody when the room is hidden or its
// person was taken down, gets the 404 of a room that does not exist.

/** Where a discussion stands beside its own state; a group is always `current` and never `moved`. */
export type RoomStanding = {
  /** The public record behind the room; null for a group. */
  record: DiscussionRecord | null;
  /** The record this member came for, whose discussion goes on elsewhere; null unless it does. */
  movedTo: DiscussionRecord | null;
};

export type OpenedRoom = { id: string; facts: WriteFacts; standing: RoomStanding };

/** The room for its active member; 404 for anybody else. */
export async function openAsMember(
  deps: Deps,
  input: { viewerId: string; id: string; now: Date },
): Promise<OpenedRoom> {
  const { viewerId, now } = input;
  const id = roomIdOf(input.id);
  const room = await readRoomAtDoor(deps.db, id, viewerId);
  if (room === null || room.state === 'hidden' || room.member?.status !== 'active') {
    throw new ApiError('not_found');
  }
  let standing: RoomStanding = { record: null, movedTo: null };
  if (room.kind === 'discussion') {
    const found = await readMemberStanding(deps.db, room, now);
    if (found === null || found.record.standing === 'gone') {
      throw new ApiError('not_found');
    }
    standing = { record: found.record, movedTo: found.frozen ? found.own : null };
  }
  const facts = await readWriteFacts(deps.db, { roomId: id, userId: viewerId, now });
  if (facts === null) {
    throw new ApiError('not_found');
  }
  return { id, facts, standing };
}

type Refusal = Extract<SendState, { can: false }>;

/** Why nothing can be written, or null. The switch is asked last, so a closed room says it is closed. */
export function refusalOf(
  facts: Pick<WriteFacts, 'state' | 'restricted' | 'accountActive'>,
  standing: RoomStanding,
  sendsOpen: boolean,
): Refusal | null {
  const cannot = (reason: Refusal['reason'], until: Date | null = null): Refusal => ({
    can: false,
    reason,
    until: until?.toISOString() ?? null,
  });
  if (standing.movedTo !== null) {
    return cannot('moved');
  }
  if (standing.record?.standing === 'ended' || facts.state === 'archived') {
    return cannot('archived');
  }
  if (facts.state === 'read_only') {
    return cannot('read_only');
  }
  if (facts.restricted !== null) {
    return cannot('restricted', facts.restricted.until);
  }
  if (!facts.accountActive) {
    return cannot('restricted');
  }
  return sendsOpen ? null : cannot('paused');
}

/** When the pause between two messages is over; null when there is none now. */
export function slowModeEnd(
  facts: Pick<WriteFacts, 'slowModeSeconds' | 'lastSentAt'>,
  now: Date,
): Date | null {
  if (facts.slowModeSeconds === 0 || facts.lastSentAt === null) {
    return null;
  }
  const end = new Date(facts.lastSentAt.getTime() + facts.slowModeSeconds * 1000);
  return end > now ? end : null;
}

/** Whether the viewer may write in the room now, and with what. */
export async function sendStateOf(
  deps: Deps,
  opened: OpenedRoom,
  viewer: { createdAt: Date },
  now: Date,
): Promise<SendState> {
  const { facts, standing } = opened;
  const refusal = refusalOf(facts, standing, await flagsOf(deps).isOn('room_sends_open'));
  if (refusal !== null) {
    return refusal;
  }
  const trusted = facts.kind === 'group' || !isNewAccount(viewer.createdAt, now);
  return {
    can: true,
    attachments: trusted ? await attachmentKindsNow(deps) : [],
    links: trusted,
    slowModeSeconds: facts.slowModeSeconds,
    nextAt: slowModeEnd(facts, now)?.toISOString() ?? null,
  };
}
