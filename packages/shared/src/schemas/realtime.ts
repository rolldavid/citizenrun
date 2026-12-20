import { z } from 'zod';
import { UNREAD_NOTIFICATIONS_CAP } from '../constants/accounts.ts';
import { UNREAD_COUNT_CAP } from '../messages/constants.ts';
import { WS_PING_ID_MAX } from '../realtime/constants.ts';

// The socket frames and the NOTIFY payload (L-ws-protocol, L-emit-event). They carry ids and counts
// only. Frames are not strict: a client ignores keys a newer server adds.

export const WS_EVENT_TYPES = [
  'message',
  'read',
  'request',
  'notification',
  'unread',
  'resync',
] as const;
/** The socket event family. */
export const WsEventTypeSchema = z.enum(WS_EVENT_TYPES);
export type WsEventType = z.infer<typeof WsEventTypeSchema>;

export const OS_EVENT_TYPES = [
  'message',
  'read',
  'request',
  'notification',
  'unread',
  'session_ended',
] as const;
/** The event family of the NOTIFY payload. */
export const OsEventTypeSchema = z.enum(OS_EVENT_TYPES);
export type OsEventType = z.infer<typeof OsEventTypeSchema>;

export const WS_CONTROL_FRAME_TYPES = ['ping', 'pong'] as const;
/** The control frames of the socket. */
export const WsControlFrameTypeSchema = z.enum(WS_CONTROL_FRAME_TYPES);
export type WsControlFrameType = z.infer<typeof WsControlFrameTypeSchema>;

const event = WsEventTypeSchema.enum;
const pingId = z.number().int().min(0).max(WS_PING_ID_MAX);

const WsMessageEventSchema = z.object({
  type: z.literal(event.message),
  conversationId: z.uuid(),
  messageId: z.uuid(),
});
const WsReadEventSchema = z.object({
  type: z.literal(event.read),
  conversationId: z.uuid(),
  messageId: z.uuid(),
});
const WsRequestEventSchema = z.object({
  type: z.literal(event.request),
  conversationId: z.uuid(),
});
const WsNotificationEventSchema = z.object({
  type: z.literal(event.notification),
  unreadNotifications: z.number().int().min(0).max(UNREAD_NOTIFICATIONS_CAP),
});
const WsUnreadEventSchema = z.object({
  type: z.literal(event.unread),
  messages: z.number().int().min(0).max(UNREAD_COUNT_CAP),
  requests: z.number().int().min(0).max(UNREAD_COUNT_CAP),
});
const WsResyncEventSchema = z.object({ type: z.literal(event.resync) });

/** A server-to-client event frame. */
export const WsEventSchema = z
  .discriminatedUnion('type', [
    WsMessageEventSchema,
    WsReadEventSchema,
    WsRequestEventSchema,
    WsNotificationEventSchema,
    WsUnreadEventSchema,
    WsResyncEventSchema,
  ])
  .meta({ id: 'WsEvent' });

export type WsEvent = z.infer<typeof WsEventSchema>;

/** The server's answer to a ping. */
export const WsPongSchema = z
  .object({ type: z.literal(WsControlFrameTypeSchema.enum.pong), id: pingId })
  .meta({ id: 'WsPong' });

export type WsPong = z.infer<typeof WsPongSchema>;

/** Every frame the server sends. */
export const WsServerFrameSchema = z
  .discriminatedUnion('type', [
    WsMessageEventSchema,
    WsReadEventSchema,
    WsRequestEventSchema,
    WsNotificationEventSchema,
    WsUnreadEventSchema,
    WsResyncEventSchema,
    WsPongSchema,
  ])
  .meta({ id: 'WsServerFrame' });

export type WsServerFrame = z.infer<typeof WsServerFrameSchema>;

/** The only client-to-server frame. */
export const WsPingSchema = z
  .object({ type: z.literal(WsControlFrameTypeSchema.enum.ping), id: pingId })
  .meta({ id: 'WsPing' });

export type WsPing = z.infer<typeof WsPingSchema>;

const os = OsEventTypeSchema.enum;

/**
 * The NOTIFY payload on `os_events` (D-234); never sent to a client. Each variant declares its keys in
 * the order u, t, c, m, s, which is the order on the wire.
 */
export const OsEventSchema = z
  .discriminatedUnion('t', [
    z.object({ u: z.uuid(), t: z.literal(os.message), c: z.uuid(), m: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.read), c: z.uuid(), m: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.request), c: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.notification) }),
    z.object({ u: z.uuid(), t: z.literal(os.unread) }),
    z.object({ u: z.uuid(), t: z.literal(os.session_ended), s: z.uuid().optional() }),
  ])
  .meta({ id: 'OsEvent' });

export type OsEvent = z.infer<typeof OsEventSchema>;
