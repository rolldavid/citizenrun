import { z } from 'zod';
import { InstantSchema } from '../schemas/common.ts';

// The copy of a room's messages in `reports.context`, checked when it is written and read. Server only.

/** The file of a copied message, by the keys it is stored under. */
const ContextAttachmentSchema = z.strictObject({
  kind: z.enum(['photo', 'video', 'file']),
  name: z.string().nullable(),
  object_key: z.string(),
  thumb_key: z.string().nullable(),
  poster_key: z.string().nullable(),
});

/** One message of a room copied into a report. Without a sender the account was gone by then. */
export const RoomReportContextMessageSchema = z.strictObject({
  id: z.uuid(),
  position: z.number().int().min(1),
  sender_id: z.uuid().nullable(),
  body: z.string().nullable(),
  shared: z.strictObject({ type: z.enum(['office', 'person']), id: z.uuid() }).nullable(),
  attachment: ContextAttachmentSchema.nullable(),
  status: z.enum(['sent', 'held']),
  removed_by: z.enum(['author', 'group_admin', 'platform']).nullable(),
  created_at: InstantSchema,
});

export type RoomReportContextMessage = z.infer<typeof RoomReportContextMessageSchema>;

/**
 * `reports.context` of a report on a room or one of its messages: at most ten before the reported one
 * and ten after it, or the newest twenty of a reported room.
 */
export const RoomReportContextSchema = z.strictObject({
  room_id: z.uuid(),
  messages: z.array(RoomReportContextMessageSchema).max(21),
  reported_message_id: z.uuid().nullable(),
});

export type RoomReportContext = z.infer<typeof RoomReportContextSchema>;
