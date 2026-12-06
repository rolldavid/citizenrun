// Who sees a post, by status (L-post-visibility). The query fragments of L-visible-to implement the same table.
import { assertNever } from '../errors.ts';

export type PostStatus = 'processing' | 'held' | 'live' | 'removed' | 'failed';
export type AuthorStatus = 'active' | 'suspended' | 'deleting';
export type ViewerRelation = 'author' | 'other' | 'blocked' | 'logged_out';
export type OriginalPost = { status: PostStatus; authorStatus: AuthorStatus; blocked: boolean };

/** Whether a post's own status and author let the viewer see it, before its original is read. */
function canSeeOwnState(
  status: PostStatus,
  authorStatus: AuthorStatus,
  viewer: ViewerRelation,
): boolean {
  switch (status) {
    case 'removed':
      return false;
    case 'processing':
    case 'held':
    case 'failed':
      return viewer === 'author';
    case 'live':
      switch (authorStatus) {
        case 'deleting':
          return false;
        case 'suspended':
          return viewer === 'author';
        case 'active':
          return viewer === 'author' || viewer === 'other' || viewer === 'logged_out';
        default:
          return assertNever(authorStatus);
      }
    default:
      return assertNever(status);
  }
}

/** Whether a viewer sees a post in lists and on its page; original is null for an original post or an office share. */
export function canSeePost(
  status: PostStatus,
  authorStatus: AuthorStatus,
  viewer: ViewerRelation,
  original: OriginalPost | null,
): boolean {
  if (viewer === 'blocked') {
    return false;
  }
  if (!canSeeOwnState(status, authorStatus, viewer)) {
    return false;
  }
  // The author sees their own repost whatever its original's state (L-visible-to, ownPost).
  if (original === null || viewer === 'author') {
    return true;
  }
  return original.status === 'live' && original.authorStatus === 'active' && !original.blocked;
}
