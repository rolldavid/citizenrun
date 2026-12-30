import { UNREAD_COUNT_CAP, UNREAD_NOTIFICATIONS_CAP, WS_PING_ID_MAX } from '@citizenrun/shared';
import type { WsServerFrame } from '@citizenrun/shared';

// L-ws-protocol: the frames of the socket, as WsServerFrameSchema says them. The root layout loads
// this file with every page, so it checks them without the schemas.

// A UUID as zod reads one: of versions 1 to 8, or all zeros, or all ones.
const UUID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/i;

export function isId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function isCount(value: unknown, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max;
}

/** The frame a parsed message holds, with its own keys and no other; null for anything else. */
export function serverFrameOf(raw: unknown): WsServerFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const frame: Readonly<Record<string, unknown>> = { ...raw };
  const { type, conversationId, messageId, unreadNotifications, messages, requests, id } = frame;
  switch (type) {
    case 'message':
    case 'read':
      return isId(conversationId) && isId(messageId) ? { type, conversationId, messageId } : null;
    case 'request':
      return isId(conversationId) ? { type, conversationId } : null;
    case 'notification':
      return isCount(unreadNotifications, UNREAD_NOTIFICATIONS_CAP)
        ? { type, unreadNotifications }
        : null;
    case 'unread':
      return isCount(messages, UNREAD_COUNT_CAP) && isCount(requests, UNREAD_COUNT_CAP)
        ? { type, messages, requests }
        : null;
    case 'resync':
      return { type };
    case 'pong':
      return isCount(id, WS_PING_ID_MAX) ? { type, id } : null;
    default:
      return null;
  }
}
