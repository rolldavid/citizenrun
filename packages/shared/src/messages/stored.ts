import { z } from 'zod';
import { InstantSchema } from '../schemas/common.ts';

// The stored JSON shapes of `messages.media` and `reports.context`, validated on write (A15). Keys
// stay snake_case, as every stored shape does; these shapes never reach the API.

/** `messages.media`: the thumbnail key, the pixel size, the BlurHash and the photo's hashes. */
export const MessageMediaJsonSchema = z.strictObject({
  thumb_key: z.string().regex(/^messages\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/320\.jpg$/),
  width: z.number().int().min(1).max(10_000),
  height: z.number().int().min(1).max(10_000),
  blurhash: z.string().regex(/^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{6,100}$/),
  original_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dhash: z.string().regex(/^-?[0-9]{1,19}$/), // the signed 64-bit difference hash as a decimal string (D-488)
});

export type MessageMediaJson = z.infer<typeof MessageMediaJsonSchema>;

/** One message copied into a report's context (L-report-context). */
export const ReportContextMessageSchema = z.strictObject({
  id: z.uuid(),
  sender_id: z.uuid(),
  body: z.string().nullable(),
  media_key: z.string().nullable(),
  status: z.enum(['sent', 'hidden']),
  deleted_at: InstantSchema.nullable(),
  created_at: InstantSchema,
});

/** `reports.context`: the messages around a reported message, at most 10 before and 10 after it. */
export const ReportContextSchema = z.strictObject({
  messages: z.array(ReportContextMessageSchema).min(1).max(21),
  reported_message_id: z.uuid(),
});

export type ReportContext = z.infer<typeof ReportContextSchema>;

/**
 * `reports.context` of a report on a profile: what the reporter was shown of it. Null stands for what
 * was not shown, a bio that waits for review among it. Without `avatar_key` there was a photo, and it
 * is deleted since.
 */
export const ReportedProfileSchema = z.strictObject({
  name: z.string().nullable(),
  handle: z.string().nullable(),
  bio: z.string().nullable(),
  link: z.string().nullable(),
  avatar_key: z.string().nullable().optional(),
});

export type ReportedProfile = z.infer<typeof ReportedProfileSchema>;
