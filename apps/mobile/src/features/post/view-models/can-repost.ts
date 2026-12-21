import type { PostView } from '@citizenrun/shared';

/** 03c E-POST-07: a signed-in viewer, another author's live original that is not an office share (PC3C-21). */
export function canRepost(post: PostView, signedIn: boolean): boolean {
  return signedIn && !post.viewer.isAuthor && post.kind === 'post' && post.status === 'live';
}
