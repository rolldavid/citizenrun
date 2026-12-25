import type { PostView, UploadTicket } from '@citizenrun/shared';
import type { SlideDesign } from '@citizenrun/shared/slide';
import { createPost, createUpload } from '@citizenrun/shared/api';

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
    ),
  );
  if (!outcome.ok) return outcome;
  const post = outcome.value as PostView; // the response's schema; the generated model marks media nullable
  return { ok: true, value: post };
}
