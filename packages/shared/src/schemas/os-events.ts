import { z } from 'zod';

// What the servers tell each other over NOTIFY (L-emit-event): ids only. No page of the app reads it.

export const OS_EVENT_TYPES = [
  'message',
  'read',
  'request',
  'notification',
  'unread',
  'session_ended',
  'room',
  'room_reply',
  'room_out',
  'room_shut',
  'rooms_reset',
] as const;
/** The event family of the NOTIFY payload. */
export const OsEventTypeSchema = z.enum(OS_EVENT_TYPES);
export type OsEventType = z.infer<typeof OsEventTypeSchema>;

const os = OsEventTypeSchema.enum;

/**
 * The NOTIFY payload on `os_events` (D-234); never sent to a client. Each variant declares its keys in
 * the order u, t, c, m, s, which is the order on the wire. A change of a room (`t`, `r` its id, `v` its
 * revision, `g` a group, `z` read again) names nobody, whatever the number of members.
 */
export const OsEventSchema = z
  .discriminatedUnion('t', [
    z.object({ u: z.uuid(), t: z.literal(os.message), c: z.uuid(), m: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.read), c: z.uuid(), m: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.request), c: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.notification) }),
    z.object({ u: z.uuid(), t: z.literal(os.unread) }),
    z.object({ u: z.uuid(), t: z.literal(os.session_ended), s: z.uuid().optional() }),
    z.object({
      t: z.literal(os.room),
      r: z.uuid(),
      v: z.number().int().min(0),
      g: z.literal(1).optional(),
      z: z.literal(1).optional(),
    }),
    // Somebody was answered in a room: for this one person alone, and never who wrote or what.
    z.object({
      u: z.uuid(),
      t: z.literal(os.room_reply),
      r: z.uuid(),
      v: z.number().int().min(0),
    }),
    z.object({ u: z.uuid(), t: z.literal(os.room_out), r: z.uuid() }),
    z.object({ t: z.literal(os.room_shut), r: z.uuid() }),
    z.object({ u: z.uuid(), t: z.literal(os.rooms_reset) }),
  ])
  .meta({ id: 'OsEvent' });

export type OsEvent = z.infer<typeof OsEventSchema>;
