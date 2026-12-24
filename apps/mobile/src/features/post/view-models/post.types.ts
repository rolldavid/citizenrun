import type { CommentView, ErrorCode, TagRef } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';

import type {
  BlockFlow,
  ConfirmDelete,
  Href,
  ItemMenu,
  Notice,
  Paged,
  PostEntry,
  ReportFlow,
  ShareMenuViewModel,
  UserEntry,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { RepostFlow } from './repost-flow.types';

// SCR-p-id
export type CommentEntry = {
  comment: CommentView;
  authorHref: Href;
  replies: readonly CommentEntry[]; // the previews, then the pages loaded so far
  moreReplies: { remaining: number; loading: boolean; onLoad: () => void } | null;
  menu: ItemMenu; // report, block, delete (viewer.canDelete)
};

export type PostData = {
  entry: PostEntry; // for a repost URL, the original (the reposter is named by `repostedBy`)
  repostedBy: UserEntry | null;
  tags: readonly { tag: TagRef; href: Href }[];
  state: 'live' | 'processing' | 'held' | 'removed' | 'failed'; // anything but 'live' reaches the author only
  comments: Paged<CommentEntry>;
  composer: {
    mode: 'open' | 'signedOut' | 'closed'; // 'closed': the post is removed, or commenting is refused
    replyingTo: { commentId: string; handle: string } | null;
    sending: boolean;
    errorCode: ErrorCode | null; // links_not_allowed, daily_limit_reached, account_suspended, rate_limited
    sentCount: number; // SCR-p-id: rises by one each time E-CMT-02 accepts a comment; the view clears its field when it rises
    onSend: (body: string) => void; // E-CMT-02
    onReply: (commentId: string) => void;
    onCancelReply: () => void;
    signInHref: Href;
    onAskToComment: () => void; // mode 'signedOut': the sign-up prompt, then this post with the field in focus
    focusAsked: boolean; // the field should take the focus now: takeFocus answers true
    takeFocus: () => boolean; // true once, when the viewer pressed Comment before they had an account
  };
  repost: {
    // null while reposts are not offered, on one's own post and when logged out
    open: boolean;
    reposted: boolean;
    sending: boolean;
    onOpen: () => void;
    onConfirm: (note: string | null) => void; // E-POST-07
    onUndo: () => void; // E-POST-08
    onClose: () => void;
  } | null;
  repostFlow: RepostFlow; // SCR-p-id
  muted: boolean;
  onToggleMute: () => void;
  onRetryMedia: (() => void) | null; // 'failed': opens the composer again with the draft caption
  shareMenu: ShareMenuViewModel; // SCR-p-id: the menu `entry.onShare` opens
  confirmDelete: ConfirmDelete; // SCR-p-id: the delete dialog of the post or of one comment; null while it is closed
  notice: Notice<'tagRemoved' | 'error'>; // SCR-p-id: 'tagRemoved' when E-POST-06 succeeds, 'error' with its code when it is refused
  report: ReportFlow;
  block: BlockFlow;
  publicPage: PublicPageChrome | null; // not null for a web visitor with no session
  presentation: 'page' | 'dialog';
  onClose: () => void; // the dialog's close: router.back()
  onRefresh: () => void;
};

export type PostViewModel = ViewState<PostData>;
