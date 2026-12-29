import { WS_PING_ID_MAX } from '@citizenrun/shared';
import type { WsRoomFrame } from '@citizenrun/shared/rooms';

import { isCount, isId } from '@/lib/realtime/frame';

// The frames about rooms, as WsRoomFrameSchema says them. The pages of Chats load this file at once,
// so it checks them without the schemas.

function isWhole(value: unknown): value is number {
  return isCount(value, Number.MAX_SAFE_INTEGER);
}

/** The frame a parsed message holds, with its own keys and no other; null for anything else. */
export function roomFrameOf(raw: unknown): WsRoomFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const frame: Readonly<Record<string, unknown>> = { ...raw };
  const { type, roomId, seq, revision, spreadMs, reset } = frame;
  switch (type) {
    case 'watching':
      return isId(roomId) && isCount(seq, WS_PING_ID_MAX) && isWhole(revision) && isWhole(spreadMs)
        ? { type, roomId, seq, revision, spreadMs }
        : null;
    case 'watch_refused':
      return isCount(seq, WS_PING_ID_MAX) ? { type, seq } : null;
    case 'room':
      if (!isId(roomId) || !isWhole(revision) || !isWhole(spreadMs)) return null;
      if (reset === undefined) return { type, roomId, revision, spreadMs };
      return reset === true ? { type, roomId, revision, spreadMs, reset } : null;
    case 'room_out':
      return isId(roomId) ? { type, roomId } : null;
    case 'rooms_reset':
      return { type };
    default:
      return null;
  }
}
