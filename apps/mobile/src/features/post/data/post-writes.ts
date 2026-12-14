import type { CommentView } from '@citizenrun/shared';
import { createComment, deleteComment, deletePost, removeMyTag } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

async function done(call: () => Promise<unknown>): Promise<Outcome<void>> {
  const outcome = await attempt(call);
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}

/** A comment, or a reply to a top-level comment (E-CMT-02). */
export function sendComment(
  postId: string,
  body: string,
  parentId: string | null,
): Promise<Outcome<CommentView>> {
  return attempt<CommentView>(() => createComment(postId, { body, parentId }));
}

/** Deletes a comment and its replies (E-CMT-03). */
export function sendDeleteComment(commentId: string): Promise<Outcome<void>> {
  return done(() => deleteComment(commentId));
}

/** Deletes the viewer's own post (E-POST-03). */
export function sendDeletePost(postId: string): Promise<Outcome<void>> {
  return done(() => deletePost(postId));
}

/** Removes the viewer's tag from a post (E-POST-06). */
export function sendRemoveMyTag(postId: string): Promise<Outcome<void>> {
  return done(() => removeMyTag(postId));
}
