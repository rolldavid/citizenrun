import { z } from 'zod';
import { UNREAD_NOTIFICATIONS_CAP } from '../constants/accounts.ts';
import { UNREAD_COUNT_CAP } from '../messages/constants.ts';
import { WS_PING_ID_MAX } from '../realtime/constants.ts';

// The socket frames every page of the app reads (L-ws-protocol). They carry ids and counts only. Frames
// are not strict: a client ignores keys a newer server adds. Those of rooms are in realtime-rooms.ts and
// the NOTIFY payload in os-events.ts, so that a page outside the chats carries neither.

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

/** Every frame the server sends to an app that has not asked for the notices of rooms. */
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

/** Keeps a socket open. */
export const WsPingSchema = z
  .object({ type: z.literal(WsControlFrameTypeSchema.enum.ping), id: pingId })
  .meta({ id: 'WsPing' });

export type WsPing = z.infer<typeof WsPingSchema>;
