import {
  EARLY_MEDIA_MAX_AGE_MS,
  UPLOAD_SETTLED_MS,
  earlyMedia,
  posts,
  uploads,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { ApiError, newId } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { requireSwitch } from '../moderation/switches.ts';
import { checkClientId } from '../posts/client-id.ts';

// A post's file between its arrival and its post: E-UPL-02 has it checked and converted ahead,
// E-UPL-03 throws it away. No key, no id of a post and no result is logged.

// Behind every job of a post that exists: a file whose post may never come waits for those.
const EARLY_PRIORITY = -1;

type PostUpload = {
  id: string;
  kind: string;
  createdAt: Date;
  consumedAt: Date | null;
  objectDeletedAt: Date | null;
  discardedAt: Date | null;
};

/** The viewer's own post upload, locked; 404 for any other id, whoever it belongs to. */
async function lockOwnUpload(tx: Tx, viewerId: string, uploadId: string): Promise<PostUpload> {
  // index: uploads_pkey
  const [row] = await tx
    .select({
      id: uploads.id,
      kind: uploads.kind,
      createdAt: uploads.createdAt,
      consumedAt: uploads.consumedAt,
      objectDeletedAt: uploads.objectDeletedAt,
      discardedAt: uploads.discardedAt,
    })
    .from(uploads)
    .where(and(eq(uploads.id, uploadId), eq(uploads.userId, viewerId), eq(uploads.purpose, 'post')))
    .for('update');
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  return row;
}

/**
 * E-UPL-02: the file has arrived and will go into the post `postId`. Fixes the medium's id and has
 * the file processed, once; a repeat with the same post id does nothing. In order: the post id's
 * form and window, the switches `posting_open` and `uploads_open`, 404 for an upload that is not the
 * viewer's post upload, 422 `upload_invalid` for a used, discarded or deleted one, 409 `id_conflict`
 * for a post id that exists or differs from the first one named.
 */
export async function readyUpload(
  deps: Deps,
  viewer: Pick<Viewer, 'userId'>,
  input: { uploadId: string; postId: string },
): Promise<void> {
  const now = deps.clock.now();
  const postId = checkClientId(input.postId, now, 'postId');
  await requireSwitch(deps, 'posting_open', 'posting_paused');
  await requireSwitch(deps, 'uploads_open', 'uploads_paused');
  await deps.db.transaction(async (tx) => {
    const upload = await lockOwnUpload(tx, viewer.userId, input.uploadId);
    if (
      upload.consumedAt !== null ||
      upload.discardedAt !== null ||
      upload.objectDeletedAt !== null
    ) {
      throw new ApiError('upload_invalid');
    }
    // index: posts primary key
    const [post] = await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, postId));
    if (post !== undefined) {
      throw new ApiError('id_conflict');
    }
    // Too old to be taken over: the post's own job does everything.
    if (now.getTime() - upload.createdAt.getTime() >= EARLY_MEDIA_MAX_AGE_MS) {
      return;
    }
    // index: early_media_pkey
    const inserted = await tx
      .insert(earlyMedia)
      .values({ uploadId: upload.id, postId, mediaId: newId() })
      .onConflictDoNothing({ target: earlyMedia.uploadId })
      .returning({ uploadId: earlyMedia.uploadId });
    if (inserted.length === 0) {
      const [first] = await tx
        .select({ postId: earlyMedia.postId })
        .from(earlyMedia)
        .where(eq(earlyMedia.uploadId, upload.id));
      if (first?.postId !== postId) {
        throw new ApiError('id_conflict');
      }
      return;
    }
    await enqueueOf(deps)(
      upload.kind === 'video' ? 'media.process.video' : 'media.process.image',
      { target: 'upload', uploadId: upload.id },
      { tx, priority: EARLY_PRIORITY },
    );
  });
}

/**
 * E-UPL-03: the viewer throws a post's file away before it is used; its objects go at once and its
 * place in the day's count is free again. A repeat does nothing. 404 as above; 422 `upload_invalid`
 * for a file that is in a post.
 */
export async function discardUpload(
  deps: Deps,
  viewer: Pick<Viewer, 'userId'>,
  uploadId: string,
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    const upload = await lockOwnUpload(tx, viewer.userId, uploadId);
    if (upload.consumedAt !== null) {
      throw new ApiError('upload_invalid');
    }
    if (upload.discardedAt !== null || upload.objectDeletedAt !== null) {
      return;
    }
    await tx.update(uploads).set({ discardedAt: now }).where(eq(uploads.id, upload.id));
    const enqueue = enqueueOf(deps);
    const job = { scope: 'upload', uploadId: upload.id } as const;
    await enqueue('uploads.cleanup', job, { tx });
    // The ticket may still be used for some minutes, so the file is deleted again once it cannot be.
    const settledAt = new Date(upload.createdAt.getTime() + UPLOAD_SETTLED_MS);
    if (settledAt > now) {
      await enqueue('uploads.cleanup', job, { tx, startAfter: settledAt });
    }
  });
}
