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

/** A ticket for one prepared file of a post (E-UPL-01); the size is the prepared file's. */
export function requestPostTicket(file: PreparedFile): Promise<Outcome<UploadTicket>> {
  return attempt(() =>
    createUpload({
      kind: file.kind,
      purpose: 'post',
      contentType: file.contentType,
      size: file.size,
    }),
  );
}

/** Creates the post (E-POST-01). A 201 and the 200 of a repeat of the same id are both success. */
export async function sendCreatePost(body: CreatePostInput): Promise<Outcome<PostView>> {
  const outcome = await attempt(() =>
    createPost({
      id: body.id,
      caption: body.caption,
      media: body.media.map(({ uploadKey, slide }) =>
        slide === null ? { uploadKey } : { uploadKey, slide },
      ),
      tags: body.tags.map((tag) => ({ targetType: tag.targetType, targetId: tag.targetId })),
    }),
  );
  if (!outcome.ok) return outcome;
  const post = outcome.value as PostView; // the response's schema; the generated model marks media nullable
  return { ok: true, value: post };
}
