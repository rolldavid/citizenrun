import {
  countGroupMembers,
  readMemberStanding,
  readRoomAtDoor,
  readRoomForMember,
  readRoomNames,
  setRoomMuted,
} from '@citizenrun/db';
import type { RoomForMember } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { DiscussionSubject, RoomAccess, RoomSubject, RoomView } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { roomIdOf } from './doors.ts';
import { openAsMember, sendStateOf } from './member.ts';
import type { OpenedRoom } from './member.ts';
import { discussionSubject, roomSubject } from './subjects.ts';

// A room by its link. A member gets the room. Everybody else, signed in or not, gets the public
// record of a discussion and nothing about the room itself, or the one 404 that a missing room, a
// group, a hidden or closed discussion and an id that is none all give.

export type Viewer = { userId: string; createdAt: Date };

/** What the view shows of the public record, and of the one whose discussion goes on elsewhere. */
type Shown = { title: string; subject: RoomSubject | null; movedTo: DiscussionSubject | null };

/** The room as the member who opened it sees it. */
export async function roomViewOf(
  deps: Deps,
  opened: OpenedRoom,
  viewer: Viewer,
  now: Date,
): Promise<RoomView> {
  const { id, standing } = opened;
  const viewerId = viewer.userId;
  const own = await readRoomForMember(deps.db, id, viewerId);
  const { record, movedTo } = standing;
  const subject = record === null ? null : await roomSubject(deps, record, viewerId, now);
  const title =
    record === null ? (await readRoomNames(deps.db, [id])).get(id) : (subject?.name ?? undefined);
  if (own === null || title === undefined) {
    throw new ApiError('not_found');
  }
  return viewOf(deps, opened, viewer, now, own, {
    title,
    subject,
    movedTo: movedTo === null ? null : await discussionSubject(deps, movedTo),
  });
}

/** The view of an opened room, from what was read for it. */
export async function viewOf(
  deps: Deps,
  opened: OpenedRoom,
  viewer: Viewer,
  now: Date,
  own: RoomForMember,
  shown: Shown,
): Promise<RoomView> {
  const { id, facts } = opened;
  const group = facts.kind === 'group';
  return {
    id,
    kind: facts.kind,
    ...shown,
    audience: group ? 'invited_members' : 'any_member_signed_in',
    epoch: facts.epoch,
    role: facts.role,
    ...own,
    revision: facts.revision,
    send: await sendStateOf(deps, opened, viewer, now),
    memberCount: group
      ? await countGroupMembers(deps.db, {
          roomId: id,
          viewerId: viewer.userId,
          runsGroup: facts.role !== 'member',
        })
      : null,
  };
}

/** The room of a link, as far as the viewer may see it. Reads only. */
export async function openRoom(
  deps: Deps,
  input: { viewer: Viewer | null; id: string; now: Date },
): Promise<RoomAccess> {
  const { viewer, now } = input;
  const id = roomIdOf(input.id);
  const room = await readRoomAtDoor(deps.db, id, viewer?.userId ?? null);
  if (room === null || room.state === 'hidden') {
    throw new ApiError('not_found');
  }
  if (viewer !== null && room.member?.status === 'active') {
    const opened = await openAsMember(deps, { viewerId: viewer.userId, id, now });
    return { access: 'member', room: await roomViewOf(deps, opened, viewer, now) };
  }
  const standing = room.subject === null ? null : await readMemberStanding(deps.db, room, now);
  const open = standing?.record.standing === 'current' && room.state !== 'archived';
  const subject = open ? await discussionSubject(deps, standing.record) : null;
  if (subject === null) {
    throw new ApiError('not_found');
  }
  return { access: 'none', subject };
}

/** Turns the notices of a room off or on for the viewer alone. */
export async function muteRoom(
  deps: Deps,
  asked: { actor: Viewer; id: string; now: Date },
  muted: boolean,
): Promise<RoomView> {
  const { actor, now } = asked;
  const opened = await openAsMember(deps, { viewerId: actor.userId, id: asked.id, now });
  if (!(await setRoomMuted(deps.db, { roomId: opened.id, userId: actor.userId, muted }))) {
    throw new ApiError('not_found');
  }
  return roomViewOf(deps, opened, actor, now);
}
