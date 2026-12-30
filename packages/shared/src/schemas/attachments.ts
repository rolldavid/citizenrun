import { z } from 'zod';
import { ATTACHMENT_LINKS_MAX } from '../rooms/limits.ts';
import { InstantSchema } from './common.ts';

// The photo, video or file of a chat message, in a room or between two people. No answer but that of
// the links says where one lies.

/** What a message carries beside its text. `processing`: not shown to others yet. */
export const ChatAttachmentSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['photo', 'video', 'file']),
    state: z.enum(['processing', 'ready', 'blocked']),
    name: z.string().nullable(),
    contentType: z.string(),
    sizeBytes: z.number().int().min(0),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    durationMs: z.number().int().nullable(),
    blurhash: z.string().nullable(),
  })
  .meta({ id: 'ChatAttachment' });

export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/** Which object of an attachment is asked for. A file has only `full`, and `poster` is a video's. */
const AttachmentVariantSchema = z.enum(['full', 'thumb', 'poster']);

/** The attachments links are asked for. */
export const AttachmentLinksBodySchema = z
  .strictObject({
    items: z
      .array(z.strictObject({ attachmentId: z.uuid(), variant: AttachmentVariantSchema }))
      .min(1)
      .max(ATTACHMENT_LINKS_MAX),
  })
  .meta({ id: 'AttachmentLinksBody' });

export type AttachmentLinksBody = z.infer<typeof AttachmentLinksBodySchema>;

/** One link for each item the viewer may open, for a short time. The others are left out. */
export const AttachmentLinksResponseSchema = z
  .object({
    links: z.array(
      z.object({
        attachmentId: z.uuid(),
        variant: AttachmentVariantSchema,
        url: z.string(),
        expiresAt: InstantSchema,
      }),
    ),
  })
  .meta({ id: 'AttachmentLinksResponse' });

export type AttachmentLinksResponse = z.infer<typeof AttachmentLinksResponseSchema>;
