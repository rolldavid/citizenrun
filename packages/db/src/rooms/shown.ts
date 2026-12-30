import type { ShownRoomMessage, StoredRoomMessage } from '../room-body.ts';

// What one reader may see of messages that were read once for all who asked. The same rule as
// visibleRoomMessage and shownRoomMessage, applied in memory: the row knows whether its author's
// account is active, and the reader brings their floor and the authors they have a block with.

export type RoomEyes = { viewerId: string; floor: number; blocked: ReadonlySet<string> };

const NOBODY: ReadonlySet<string> = new Set();

/** The eyes of one reader. */
export function roomEyes(
  viewerId: string,
  floor: number,
  blocks: ReadonlyMap<string, ReadonlySet<string>>,
): RoomEyes {
  return { viewerId, floor, blocked: blocks.get(viewerId) ?? NOBODY };
}

type Placed = {
  position: number | null;
  senderId: string | null;
  authorActive: boolean;
  status: StoredRoomMessage['status'];
};

function authorShown({ senderId, authorActive }: Placed, eyes: RoomEyes): boolean {
  return senderId === null || (authorActive && !eyes.blocked.has(senderId));
}

/** A message another member may see, or its placeholder when it was removed. */
export function visibleToEyes(message: Placed, eyes: RoomEyes): boolean {
  return (
    message.position !== null &&
    message.position > eyes.floor &&
    message.status === 'sent' &&
    authorShown(message, eyes)
  );
}

function isOwn(message: Placed, eyes: RoomEyes): boolean {
  return message.senderId === eyes.viewerId;
}

/** The same with the reader's own held messages. */
function shownToEyes(message: Placed, eyes: RoomEyes): boolean {
  return (
    visibleToEyes(message, eyes) ||
    (message.position !== null && message.position > eyes.floor && isOwn(message, eyes))
  );
}

/** The message as one reader sees it: a removed one has neither text nor sender. */
export function shownMessage(message: StoredRoomMessage, viewerId: string): ShownRoomMessage {
  const { id, position, revision, removed, status, at } = message;
  const own = message.senderId === viewerId;
  return {
    id,
    position,
    revision,
    senderId: removed ? null : message.senderId,
    own,
    sendKey: own ? message.sendKey : null,
    body: message.body,
    replyToId: message.replyToId,
    sharedType: message.sharedType,
    sharedId: message.sharedId,
    status,
    removed,
    at,
  };
}

/** The changes of a room after one revision, by revision; `cut` when there were more than were read. */
export type RoomLog = { rows: readonly StoredRoomMessage[]; upTo: number; cut: boolean };

/**
 * What changed for one reader since `after`. `gone` holds a message they could see at `after` and may
 * not see now; one they never saw is in neither list.
 */
export function changesInLog(
  log: RoomLog,
  eyes: RoomEyes,
  after: number,
  limit: number,
): { rows: ShownRoomMessage[]; gone: string[]; upTo: number; more: boolean } {
  const found = log.rows.filter((row) => row.revision > after);
  const taken = found.slice(0, limit);
  const rest = found.length > limit;
  // What was not read is not claimed: the reader goes on from the last row there is.
  const end = log.cut ? Math.max(after, log.rows.at(-1)?.revision ?? 0) : log.upTo;
  const wasShown = (row: StoredRoomMessage): boolean =>
    row.sentRevision !== null &&
    row.sentRevision <= after &&
    row.position !== null &&
    row.position > eyes.floor &&
    row.status === 'held' &&
    !isOwn(row, eyes) &&
    authorShown(row, eyes);
  const rows: ShownRoomMessage[] = [];
  const gone: string[] = [];
  for (const row of taken) {
    // One of the reader's own that was refused has no place, and is told to them alone.
    if (shownToEyes(row, eyes) || (isOwn(row, eyes) && row.position === null && !row.removed)) {
      rows.push(shownMessage(row, eyes.viewerId));
    } else if (wasShown(row)) {
      gone.push(row.id);
    }
  }
  return {
    rows,
    gone,
    upTo: rest ? (taken.at(-1)?.revision ?? end) : end,
    more: rest || log.cut,
  };
}

/**
 * The newest page of one reader by rising position, out of the newest messages of the room, the newest
 * first. Null when so many of them are not for this reader that the page has to be read for them alone.
 */
export function newestInRoom(
  newest: { rows: readonly StoredRoomMessage[]; cut: boolean },
  eyes: RoomEyes,
  limit: number,
): { rows: ShownRoomMessage[]; hasBefore: boolean } | null {
  const shown = newest.rows.filter((row) => shownToEyes(row, eyes));
  const oldest = newest.rows.at(-1)?.position ?? 0;
  if (shown.length <= limit && newest.cut && oldest > eyes.floor + 1) {
    return null;
  }
  return {
    rows: shown
      .slice(0, limit)
      .reverse()
      .map((row) => shownMessage(row, eyes.viewerId)),
    hasBefore: shown.length > limit,
  };
}
