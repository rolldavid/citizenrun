import type { ProtectedFrame } from '@citizenrun/messaging/protected';
import { z } from 'zod';

// The frames about protected chats. They name a chat and a place, and neither a size nor who sent it.

export const WsProtectedFrameSchema = z
  .discriminatedUnion('type', [
    /** `own`: this person did it, here or on another device, so that nothing is lit for it. */
    z.object({
      type: z.literal('chat_queue'),
      chat: z.uuid(),
      head: z.number().int().min(0),
      own: z.literal(true).optional(),
    }),
    /** The own list, a pairing or a new identity changed. */
    z.object({ type: z.literal('chat_devices') }),
    z.object({ type: z.literal('chat_out'), chat: z.uuid() }),
    /** Somebody has read up to a message: this person on another device, or the other one. */
    z.object({
      type: z.literal('chat_read'),
      chat: z.uuid(),
      message: z.uuid(),
      isOwn: z.boolean(),
    }),
    /** This person deleted the chat up to that place. */
    z.object({ type: z.literal('chat_cleared'), chat: z.uuid(), place: z.number().int().min(0) }),
  ])
  .meta({ id: 'WsProtectedFrame' }) satisfies z.ZodType<ProtectedFrame>;

export type WsProtectedFrame = z.infer<typeof WsProtectedFrameSchema>;
