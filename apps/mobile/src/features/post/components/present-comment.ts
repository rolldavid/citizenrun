import { assertNever, relativeAge } from '@citizenrun/shared';
import type { CommentView, TFunction } from '@citizenrun/shared';

import type { CommentEntry } from '@/features/post/view-models/post.types';
import type { ItemMenu } from '@/lib/view-models/common.types';
import type { CommentRowProps } from '@/ui/components/comment-row';

/** One row of the comment list: a comment, or a reply under the comment it answers. */
export type CommentItem = {
  /** The comment's id, which no two rows share. */
  key: string;
  entry: CommentEntry;
  isReply: boolean;
  /** Set on the last row shown of a thread that has more replies to load. */
  moreReplies: CommentEntry['moreReplies'];
};

/**
 * The rows of the comment list: each comment, then the replies shown under it. A thread that has
 * more replies to load says so on its last row.
 */
export function commentItems(comments: readonly CommentEntry[]): CommentItem[] {
  const rows: CommentItem[] = [];
  for (const entry of comments) {
    const last = entry.replies.length - 1;
    rows.push({
      key: entry.comment.id,
      entry,
      isReply: false,
      moreReplies: last < 0 ? entry.moreReplies : null,
    });
    for (const [index, reply] of entry.replies.entries()) {
      rows.push({
        key: reply.comment.id,
        entry: reply,
        isReply: true,
        moreReplies: index === last ? entry.moreReplies : null,
      });
    }
  }
  return rows;
}

/** What only the author is told of a comment that is not live yet. */
function statusText(status: CommentView['status'], t: TFunction): string | null {
  switch (status) {
    case 'pending':
      return t('post:comment.pending');
    case 'held':
      return t('post:comment.held');
    case 'live':
      return null;
    default:
      return assertNever(status);
  }
}

function offersAnything(menu: ItemMenu): boolean {
  return Object.values(menu).some((action) => action !== null);
}

/**
 * C-CommentRow's props for a comment or a reply. Only a live comment of the first level is
 * answered, and only while there is a composer to answer in; a row with nothing in its menu has
 * no menu button.
 */
export function presentComment(
  entry: CommentEntry,
  t: TFunction,
  ctx: { locale: string; now: Date },
  input: {
    isReply: boolean;
    /** Null where no menu can be opened. */
    onOpenMenu: (() => void) | null;
    /** Starts a reply to this comment; null while the composer is not open. */
    onReply: (() => void) | null;
    repliesToggle: { remaining: number; loading: boolean; onLoad: () => void } | null;
  },
): CommentRowProps {
  const { comment } = entry;
  const { avatar } = comment.author;
  const { repliesToggle } = input;
  return {
    author: {
      image: avatar === null ? null : { key: avatar.key, url: avatar.url },
      name: comment.author.name,
      handle: comment.author.handle,
      href: entry.authorHref,
    },
    body: comment.body,
    status: comment.status,
    statusText: statusText(comment.status, t),
    ageLabel: relativeAge(comment.createdAt, ctx.now, ctx.locale, t),
    isReply: input.isReply,
    onReply: !input.isReply && comment.status === 'live' ? input.onReply : null,
    replyLabel: t('post:comment.reply'),
    repliesToggle:
      repliesToggle === null
        ? null
        : {
            label: t('post:comments.viewReplies', { count: repliesToggle.remaining }),
            onPress: repliesToggle.onLoad,
          },
    onOpenMenu: offersAnything(entry.menu) ? input.onOpenMenu : null,
    testID: 'post.comment-row',
  };
}
