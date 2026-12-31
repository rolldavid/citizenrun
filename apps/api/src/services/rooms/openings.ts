import { readRoomForMembers, readRoomReaders, readWriteFactsOf } from '@citizenrun/db';
import type { RoomAtDoor, RoomReaderFacts } from '@citizenrun/db';
import { ApiError, ROOM_READERS_AT_ONCE, ROOM_READERS_WAITING_MAX } from '@citizenrun/shared';
import type { RoomAccess } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { roomIdOf } from './doors.ts';
import { atRoom, refuseWhenBusy } from './enter.ts';
import { readerLine, roomGateOf } from './gate.ts';
import { readStanding } from './member.ts';
import type { RoomStanding } from './member.ts';
import { openRoom, viewOf } from './room.ts';
import type { Viewer } from './room.ts';
import { discussionSubject, roomSubject } from './subjects.ts';
import { createTogether } from './together.ts';
import type { Together } from './together.ts';

// Whoever has come into a discussion opens it, and after a rush that is thousands at one moment. One
// read of the room answers all of its members who ask together, each with what is their own. A group,
// and somebody who is not in the room, is answered alone.

/** `alone`: this one is answered by a read of their own. */
type Opening = RoomAccess | 'alone';

/** The record behind the room for those who came for `via`. */
type Behind = {
  standing: RoomStanding;
  shown: Parameters<typeof viewOf>[5];
};

/** Null when the page behind the room is gone; any other failure is that of all who ask. */
async function standingOf(deps: Deps, door: RoomAtDoor, now: Date): Promise<RoomStanding | null> {
  try {
    return await readStanding(deps.db, door, now);
  } catch (error) {
    if (error instanceof ApiError) {
      return null;
    }
    throw error;
  }
}

async function openMany(
  deps: Deps,
  roomId: string,
  viewers: readonly Viewer[],
): Promise<(Opening | Error)[]> {
  const now = deps.clock.now();
  const userIds = [...new Set(viewers.map(({ userId }) => userId))];
  const room = await readRoomReaders(deps.db, roomId, userIds);
  if (room === null || room.kind === 'group' || room.state === 'hidden') {
    return viewers.map(() => 'alone');
  }
  const members = [...room.readers.keys()];
  const facts = await readWriteFactsOf(deps.db, { roomId, userIds: members, now });
  const own = await readRoomForMembers(deps.db, roomId, members);

  const doorOf = ({ epoch, viaSubjectId }: RoomReaderFacts) => ({
    id: roomId,
    kind: room.kind,
    state: room.state,
    subject: room.subject,
    member: { status: 'active' as const, epoch, viaSubjectId },
  });
  // Nearly all came for the record of the room; a few for one that was joined with it.
  const behind = new Map<string | null, Behind | null>();
  for (const [userId, reader] of room.readers) {
    if (behind.has(reader.viaSubjectId)) {
      continue;
    }
    const standing = await standingOf(deps, doorOf(reader), now);
    const subject =
      standing?.record == null ? null : await roomSubject(deps, standing.record, userId, now);
    behind.set(
      reader.viaSubjectId,
      standing === null || subject === null
        ? null
        : {
            standing,
            shown: {
              title: subject.name,
              subject,
              movedTo:
                standing.movedTo === null ? null : await discussionSubject(deps, standing.movedTo),
            },
          },
    );
  }
  return Promise.all(
    viewers.map(async (viewer): Promise<Opening> => {
      const { userId } = viewer;
      const reader = room.readers.get(userId);
      const found = reader === undefined ? undefined : behind.get(reader.viaSubjectId);
      const [mine, marks] = [facts.get(userId), own.get(userId)];
      if (reader === undefined || found == null || mine === undefined || marks === undefined) {
        return 'alone';
      }
      const opened = { id: roomId, door: doorOf(reader), facts: mine, standing: found.standing };
      return {
        access: 'member',
        room: await viewOf(deps, opened, viewer, now, marks, found.shown),
      };
    }),
  );
}

// One for each app, so two apps in one process never share one.
const openingsByDeps = new WeakMap<Deps, Together<Viewer, Opening>>();

function openingsOf(deps: Deps): Together<Viewer, Opening> {
  let openings = openingsByDeps.get(deps);
  if (openings === undefined) {
    const gate = roomGateOf(deps.db);
    openings = createTogether<Viewer, Opening>({
      atOnce: ROOM_READERS_AT_ONCE,
      waiting: ROOM_READERS_WAITING_MAX,
      turn: (id, run) => gate.run('read', `openings:${gate.ofRoom(id)}`, run),
      work: (id, viewers) => openMany(deps, id, viewers),
    });
    openingsByDeps.set(deps, openings);
  }
  return openings;
}

/** The room of a link, as far as the viewer may see it. Reads only. */
export async function openRoomInTurn(
  deps: Deps,
  { viewer, id }: { viewer: Viewer | null; id: string },
): Promise<RoomAccess> {
  const alone = (line: string): Promise<RoomAccess> =>
    atRoom(deps, 'other', line, () => openRoom(deps, { viewer, id, now: deps.clock.now() }));
  // Visitors have no line of their own.
  if (viewer === null) {
    return alone(roomGateOf(deps.db).ofRoom(id));
  }
  const opening = await refuseWhenBusy(() => openingsOf(deps).ask(roomIdOf(id), viewer));
  return opening === 'alone' ? alone(readerLine(viewer.userId)) : opening;
}
