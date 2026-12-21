import type { CommentView, PostView, TagRef } from '@citizenrun/shared';

import type { FeedOriginEvent } from '@/lib/navigation';
import type { Href, Paged } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import { commentMenu } from './item-menus';
import type { CommentEntry, PostData } from './post.types';

/** Where a tag leads: the office, the person, or the account. Null when the tag lacks its slug or handle. */
export function tagHref(tag: TagRef): Href | null {
  switch (tag.targetType) {
    case 'office':
      return tag.slug === null ? null : `/office/${tag.slug}`;
    case 'person':
      return tag.slug === null ? null : `/c/${tag.slug}`;
    case 'user':
      return tag.handle === null ? null : `/u/${tag.handle}`;
    default:
      return null;
  }
}

/** The post's tags with their links, in the post's order. */
export function tagEntries(tags: readonly TagRef[]): PostData['tags'] {
  const entries: { tag: TagRef; href: Href }[] = [];
  for (const tag of tags) {
    const href = tagHref(tag);
    if (href !== null) entries.push({ tag, href });
  }
  return entries;
}

/** The feed event a post action reports when the page was opened from a feed item; null when it reports none. */
export function postActionEvent(
  action: 'like' | 'comment',
  post: PostView,
): FeedOriginEvent | null {
  if (action === 'comment') return 'comment';
  // An unlike reports nothing.
  return post.viewer.liked ? null : 'like';
}

/** The post a page shows: a repost's original, else the post itself. */
export function shownPost(post: PostView): PostView {
  return post.kind === 'repost' && post.repostOf !== null ? post.repostOf : post;
}

/** Who may write a comment here (E-CMT-02 refuses a post that is not live). */
export function composerMode(input: {
  signedIn: boolean;
  status: PostView['status'];
  postingOpen: boolean;
}): PostData['composer']['mode'] {
  if (!input.signedIn) return 'signedOut';
  if (input.status !== 'live' || !input.postingOpen) return 'closed';
  return 'open';
}

/** A paged list's status from its query, the first rule that applies. */
export function commentsStatusOf(input: {
  hasPages: boolean;
  isFetchingNextPage: boolean;
  nextPageFailed: boolean;
  hasNextPage: boolean;
}): Paged<unknown>['status'] {
  if (!input.hasPages) return 'loading';
  if (input.isFetchingNextPage) return 'loadingMore';
  if (input.nextPageFailed) return 'moreFailed';
  if (input.hasNextPage) return 'ready';
  return 'end';
}

export type CommentContext = {
  viewerId: string | null;
  onReport: (comment: CommentView) => void;
  onBlock: (comment: CommentView) => void;
  onDelete: (comment: CommentView) => void;
  onLoadReplies: (commentId: string) => void;
};

/** The replies loaded for one comment beyond its previews. */
export type LoadedReplies = { replies: readonly CommentView[]; loading: boolean };

function entryOf(
  comment: CommentView,
  replies: readonly CommentEntry[],
  moreReplies: CommentEntry['moreReplies'],
  ctx: CommentContext,
): CommentEntry {
  return {
    comment,
    authorHref: userHref(comment.author),
    replies,
    moreReplies,
    menu: commentMenu(comment, {
      viewerId: ctx.viewerId,
      onReport: () => {
        ctx.onReport(comment);
      },
      onBlock: () => {
        ctx.onBlock(comment);
      },
      onDelete: () => {
        ctx.onDelete(comment);
      },
    }),
  };
}

/**
 * The top-level comments in the API's order (oldest first). Each holds its previews, then the reply
 * pages loaded for it with the previews' duplicates dropped by id, and "more replies" while some remain.
 */
export function buildCommentEntries(
  comments: readonly CommentView[],
  loaded: ReadonlyMap<string, LoadedReplies>,
  ctx: CommentContext,
): CommentEntry[] {
  return comments.map((comment) => {
    const seen = new Set<string>();
    const replies: CommentEntry[] = [];
    const pages = loaded.get(comment.id);
    // A preview is the reply shape, which the comment shape holds with no replies of its own.
    const previews: CommentView[] = comment.replies.map((reply) => ({ ...reply, replies: [] }));
    for (const reply of [...previews, ...(pages?.replies ?? [])]) {
      if (seen.has(reply.id)) continue;
      seen.add(reply.id);
      replies.push(entryOf(reply, [], null, ctx));
    }
    const remaining = comment.replyCount - replies.length;
    const moreReplies =
      remaining > 0
        ? {
            remaining,
            loading: pages?.loading ?? false,
            onLoad: () => {
              ctx.onLoadReplies(comment.id);
            },
          }
        : null;
    return entryOf(comment, replies, moreReplies, ctx);
  });
}
