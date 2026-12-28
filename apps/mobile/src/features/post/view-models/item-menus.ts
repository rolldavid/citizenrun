import type { CommentView, PostView } from '@citizenrun/shared';

import type { ItemMenu } from '@/lib/view-models/common.types';
import { isSharedOut } from '@/lib/share-target';

const NOTHING: ItemMenu = {
  onShare: null,
  onWhy: null,
  onHide: null,
  onReport: null,
  onBlock: null,
  onRemoveTag: null,
  onDelete: null,
};

/**
 * A post's menu: Share while the post is live (anyone else gets 404 otherwise) and what it shares is
 * neither held nor gone;
 * the author deletes and never reports or blocks; another signed-in viewer reports, blocks and
 * removes a tag of their own account; a visitor only shares.
 */
export function postMenu(
  post: PostView,
  ctx: {
    viewerId: string | null;
    onShare: () => void;
    onReport: () => void;
    onBlock: () => void;
    onRemoveTag: () => void;
    onDelete: () => void;
  },
): ItemMenu {
  const onShare = post.status === 'live' && !isSharedOut(post) ? ctx.onShare : null;
  const { viewerId } = ctx;
  if (viewerId === null) return { ...NOTHING, onShare };
  if (post.viewer.isAuthor || post.author.id === viewerId) {
    return { ...NOTHING, onShare, onDelete: ctx.onDelete };
  }
  // Only a tag of the viewer's own account is offered; a claimed person's tag is not yet.
  const tagged = post.tags.some((tag) => tag.targetType === 'user' && tag.id === viewerId);
  return {
    ...NOTHING,
    onShare,
    onReport: ctx.onReport,
    onBlock: ctx.onBlock,
    onRemoveTag: tagged ? ctx.onRemoveTag : null,
  };
}

/** A comment's menu: report and block another's comment; delete when the API allows it. */
export function commentMenu(
  comment: CommentView,
  ctx: {
    viewerId: string | null;
    onReport: () => void;
    onBlock: () => void;
    onDelete: () => void;
  },
): ItemMenu {
  const isOther = ctx.viewerId !== null && comment.author.id !== ctx.viewerId;
  return {
    ...NOTHING,
    onReport: isOther ? ctx.onReport : null,
    onBlock: isOther ? ctx.onBlock : null,
    onDelete: comment.viewer.canDelete ? ctx.onDelete : null,
  };
}
