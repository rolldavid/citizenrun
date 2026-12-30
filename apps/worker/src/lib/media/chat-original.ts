import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, headObject } from '../bucket-ops.ts';
import { sha256Of } from './photo.ts';

/** What somebody uploaded for a chat, before it has been looked at. */
export type ChatOriginal = { uploadId: string; key: string; maxBytes: number; contentType: string };

/**
 * The bytes of an original, or null when it is not there, too large, of another declared type, or not
 * what `fits` asks for. Its size and hash are noted on the upload.
 */
export async function readChatOriginal(
  ctx: JobContext,
  original: ChatOriginal,
  fits: (bytes: Uint8Array) => boolean | Promise<boolean>,
): Promise<Uint8Array | null> {
  const head = await headObject(ctx.storage.media, original.key, ctx.signal);
  if (head === null || head.size > original.maxBytes || head.contentType !== original.contentType) {
    return null;
  }
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.media, original.key, original.maxBytes, ctx.signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      return null;
    }
    throw error;
  }
  if (!(await fits(bytes))) {
    return null;
  }
  await ctx.db.execute(
    sql`update uploads set bytes = ${bytes.byteLength}, sha256 = ${sha256Of(bytes)}
        where id = ${original.uploadId}::uuid`,
  );
  return bytes;
}
