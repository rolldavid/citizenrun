import { z } from 'zod';
import { SEALED_FILE_MAX_BYTES, SEALED_FILE_MIN_BYTES } from '../constants/uploads.ts';
import { InstantSchema } from './common.ts';

// The files of protected chats. They are encrypted on the device: the server knows how large one is and
// nothing else, neither a name nor a kind.

/** Links to this many files at once. */
const LINKS_MAX = 40;

export const ProtectedFileBodySchema = z
  .strictObject({
    /** The chat it is for; null for one that is not begun yet. */
    chat: z.uuid().nullable(),
    /** Its exact size once it is encrypted. Nothing else can be uploaded with the answer. */
    sealedBytes: z.number().int().min(SEALED_FILE_MIN_BYTES).max(SEALED_FILE_MAX_BYTES),
  })
  .meta({ id: 'ProtectedFileBody' });

export type ProtectedFileBody = z.infer<typeof ProtectedFileBodySchema>;

export const ProtectedFileTicketSchema = z
  .object({
    file: z.uuid(),
    upload: z.object({ url: z.string(), fields: z.record(z.string(), z.string()) }),
  })
  .meta({ id: 'ProtectedFileTicket' });

export type ProtectedFileTicket = z.infer<typeof ProtectedFileTicketSchema>;

export const ProtectedFileLinksBodySchema = z
  .strictObject({ files: z.array(z.uuid()).min(1).max(LINKS_MAX) })
  .meta({ id: 'ProtectedFileLinksBody' });

export type ProtectedFileLinksBody = z.infer<typeof ProtectedFileLinksBodySchema>;

/** Those the person may open. The others are left out, without a reason. */
export const ProtectedFileLinksSchema = z
  .object({
    links: z.array(z.object({ file: z.uuid(), url: z.string(), expiresAt: InstantSchema })),
  })
  .meta({ id: 'ProtectedFileLinks' });

export type ProtectedFileLinks = z.infer<typeof ProtectedFileLinksSchema>;
