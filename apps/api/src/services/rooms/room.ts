import { readMemberStanding, readRoomAtDoor, readRoomForMember } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { RoomAccess, SendState } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { roomIdOf } from './doors.ts';
import { discussionSubject, roomSubject } from './subjects.ts';

// A room by its link. A member gets the room. Everybody else, signed in or not, gets the public
// record of a discussion and nothing about the room itself, or the one 404 that a missing room, a
// group, a hidden or closed discussion and an id that is none all give.

function cannot(
  reason: Extract<SendState, { can: false }>['reason'],
  until?: Date | null,
): SendState {
  return { can: false, reason, until: until?.toISOString() ?? null };
}

/** The room of a link, as far as the viewer may see it. Reads only. */
export async function openRoom(
  deps: Deps,
  input: { viewerId: string | null; id: string; now: Date },
): Promise<RoomAccess> {
  const { viewerId, now } = input;
  const id = roomIdOf(input.id);
  const room = await readRoomAtDoor(deps.db, id, viewerId);
  if (room?.subject == null || room.state === 'hidden') {
    throw new ApiError('not_found');
  }
  const standing = await readMemberStanding(deps.db, room, now);
  if (standing === null || standing.record.standing === 'gone') {
    throw new ApiError('not_found');
  }
  if (viewerId === null || room.member?.status !== 'active') {
    const open = standing.record.standing === 'current' && room.state !== 'archived';
    const subject = open ? await discussionSubject(deps, standing.record) : null;
    if (subject === null) {
      throw new ApiError('not_found');
    }
    return { access: 'none', subject };
  }
  const own = await readRoomForMember(deps.db, id, viewerId, now);
  const subject = await roomSubject(deps, standing.record, viewerId, now);
  if (own === null || subject === null) {
    throw new ApiError('not_found');
  }
  const movedTo = standing.frozen ? await discussionSubject(deps, standing.own) : null;
  let send: SendState;
  if (standing.frozen) {
    send = cannot('moved');
  } else if (subject.standing === 'ended' || room.state === 'archived') {
    send = cannot('archived');
  } else if (room.state === 'read_only') {
    send = cannot('read_only');
  } else if (own.restricted !== null) {
    send = cannot('restricted', own.restricted.until);
  } else {
    // Nothing can be sent before the messages are built.
    send = cannot('paused');
  }
  return {
    access: 'member',
    room: {
      id,
      kind: room.kind,
      title: subject.name,
      subject,
      movedTo,
      audience: 'any_member_signed_in',
      epoch: room.member.epoch,
      role: own.role,
      muted: own.muted,
      lastReadPosition: own.lastReadPosition,
      latestPosition: own.latestPosition,
      revision: own.revision,
      send,
      memberCount: null,
    },
  };
}
