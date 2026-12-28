import { ApiError, apiResponseStatus } from '@citizenrun/shared';
import type { PostView, UploadTicket } from '@citizenrun/shared';
import type { SlideDesign } from '@citizenrun/shared/slide';
import { createPost, createUpload, discardUpload, readyUpload } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';
import type { PreparedFile } from '@/platform/upload';

/** A tag as E-POST-01 takes it. */
export type PostTagInput = { targetType: 'office' | 'person' | 'user'; targetId: string };

/** The body of E-POST-01: the client's own id, kept for every retry (D-239). */
export type CreatePostInput = {
  id: string;
  caption: string | null;
  media: readonly { uploadKey: string; slide: SlideDesign | null }[];
  tags: readonly PostTagInput[];
};

/** How long a request of a post waits for its answer (SCR-create rule 9): a browser may wait for ever. */
export const ANSWER_WAIT_MS = 60_000;

/** Runs a request that is given up, as one lost on the network, when its answer stays away. */
export async function answered<T>(call: (init: RequestInit) => Promise<T>): Promise<Outcome<T>> {
  const waiting = new AbortController();
  const timer = setTimeout(() => {
    waiting.abort();
  }, ANSWER_WAIT_MS);
  const outcome = await attempt(() => call({ signal: waiting.signal }));
  clearTimeout(timer);
  return !outcome.ok && waiting.signal.aborted
    ? { ok: false, failure: { kind: 'network' } }
    : outcome;
}

/** A ticket for one prepared file of a post (E-UPL-01); the size is the prepared file's. */
export function requestPostTicket(file: PreparedFile): Promise<Outcome<UploadTicket>> {
  return answered((init) =>
    createUpload(
      {
        kind: file.kind,
        purpose: 'post',
        contentType: file.contentType,
        size: file.size,
      },
      init,
    ),
  );
}

/**
 * Tells the server that a file has arrived and which post it is for, so that it is processed before
 * the post (E-UPL-02). A failure is nobody's concern: the post's own processing does it all.
 */
export async function announceFile(uploadId: string, postId: string): Promise<void> {
  await answered((init) => readyUpload(uploadId, { postId }, init));
}

/**
 * Throws a file away that no post will use (E-UPL-03): the server deletes it at once and gives its
 * place in the day's count back. A file that is in a post is refused there, and one that is missed
 * is swept within a day.
 */
export async function discardFile(uploadId: string): Promise<void> {
  await answered((init) => discardUpload(uploadId, init));
}

/** The statuses of a request whose content was not taken. */
const NOT_TAKEN: ReadonlySet<number | undefined> = new Set([400, 422]);

/** A refusal of the content that names no reason the app knows is one all the same, and no fault of the server. */
function asRefused(error: unknown): never {
  const unread = error instanceof ApiError && error.code === 'internal';
  throw unread && NOT_TAKEN.has(apiResponseStatus(error)) ? new ApiError('invalid_request') : error;
}

/** Creates the post (E-POST-01). A 201 and the 200 of a repeat of the same id are both success. */
export async function sendCreatePost(body: CreatePostInput): Promise<Outcome<PostView>> {
  const outcome = await answered((init) =>
    createPost(
      {
        id: body.id,
        caption: body.caption,
        media: body.media.map(({ uploadKey, slide }) =>
          slide === null ? { uploadKey } : { uploadKey, slide },
        ),
        tags: body.tags.map((tag) => ({ targetType: tag.targetType, targetId: tag.targetId })),
      },
      init,
    ).catch(asRefused),
  );
  if (!outcome.ok) return outcome;
  const post = outcome.value as PostView; // the response's schema; the generated model marks media nullable
  return { ok: true, value: post };
}
