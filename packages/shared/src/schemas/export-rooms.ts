import { z } from 'zod';
import { InstantSchema } from './common.ts';

/**
 * What a person wrote in rooms, for the file with their data: their own words alone. Of a message they
 * answered only that there was one, and of an attachment only its kind.
 */
export const ExportRoomMessagesSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    room: z.strictObject({
      kind: z.enum(['discussion', 'group']),
      /** Null for a room that is hidden or whose record has no page. */
      title: z.string().nullable(),
    }),
    body: z.string().nullable(),
    attachment: z.enum(['photo', 'video', 'file']).nullable(),
    sharedType: z.enum(['office', 'person']).nullable(),
    sharedId: z.uuid().nullable(),
    isReply: z.boolean(),
    createdAt: InstantSchema,
  }),
);

export type ExportRoomMessages = z.infer<typeof ExportRoomMessagesSchema>;
