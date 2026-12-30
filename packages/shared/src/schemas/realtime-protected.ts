import type { ProtectedFrame } from '@citizenrun/messaging/protected';
import { z } from 'zod';

// The frames about protected chats. They name a chat and a place, and neither a sender nor a size.

export const WsProtectedFrameSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('chat_queue'), chat: z.uuid(), head: z.number().int().min(0) }),
    /** The own list, a pairing or a new identity changed. */
    z.object({ type: z.literal('chat_devices') }),
    z.object({ type: z.literal('chat_out'), chat: z.uuid() }),
  ])
  .meta({ id: 'WsProtectedFrame' }) satisfies z.ZodType<ProtectedFrame>;

export type WsProtectedFrame = z.infer<typeof WsProtectedFrameSchema>;
