import { containsLink } from '@citizenrun/shared';
import type { CommentView, ErrorCode, PostView } from '@citizenrun/shared';
import { getGetPostQueryKey, getListCommentsInfiniteQueryKey } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import { canGoBack, goBack, navigateTo, signInHref, useFeedOriginReporter } from '@/lib/navigation';
import { askForAccount, takeCommentFocus, useCommentFocusAsked } from '@/lib/pending-action';
import { useAssumedPresence } from '@/lib/session-state';
import { useShareMenu } from '@/lib/share-menu';
import { isCacheUnder, POST_CACHE_PREFIXES } from '@/lib/social-cache';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import type { ConfirmDelete, Notice } from '@/lib/view-models/common.types';
import { buildUserEntry } from '@/lib/view-models/user-href';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { useViewerPresence } from '@/lib/viewer';
import { sharedAgain } from '@/lib/share-target';
import { openShare, useShareOffer } from '@/lib/shares-open';
import { links } from '@/platform/links';
import { storage } from '@/platform/storage';
import { video } from '@/platform/video';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { usePostLikeToggle } from '../data/post-like';
import { useRepostMutations } from '../data/use-repost-mutations';
import { useCommentPages, usePostQuery, useReplyPages } from '../data/post-queries';
import type { ReplyRequest } from '../data/post-queries';
import { usePostPageAnswer } from '../data/use-post-page-answer';
import { postUploadState } from '../data/post-upload-state';
import {
  sendComment,
  sendDeleteComment,
  sendDeletePost,
  sendRemoveMyTag,
} from '../data/post-writes';

import { canRepost } from './can-repost';
import { postMenu } from './item-menus';
import {
  buildCommentEntries,
  commentsStatusOf,
  composerMode,
  postActionEvent,
  shownPost,
  tagEntries,
} from './post.build';
import type { LoadedReplies } from './post.build';
import { buildPostEntry, postShareRequest } from './post-entry';
import type { PostData, PostViewModel } from './post.types';
import { postSubject } from './sign-up-subject';
import { useRepostFlow } from './use-repost-flow';

type DeleteTarget = { kind: 'post' } | { kind: 'comment'; commentId: string };
type DeleteState = {
  target: DeleteTarget;
  status: 'idle' | 'sending' | 'error';
  errorCode: ErrorCode | null;
};
type ComposerState = {
  replyingTo: PostData['composer']['replyingTo'];
  sending: boolean;
  errorCode: ErrorCode | null;
  sentCount: number;
};

const COMPOSER_IDLE: ComposerState = {
  replyingTo: null,
  sending: false,
  errorCode: null,
  sentCount: 0,
};

const REPLIES = { predicate: isCacheUnder(['/v1/comments/']) };
const POSTS = { predicate: isCacheUnder(POST_CACHE_PREFIXES) };

/** The top-level comment and handle a reply answers: a reply's own parent, or the comment itself. */
function replyTargetOf(
  comments: readonly CommentView[],
  loaded: ReadonlyMap<string, LoadedReplies>,
  commentId: string,
): { commentId: string; handle: string } | null {
  for (const comment of comments) {
    if (comment.id === commentId) return { commentId: comment.id, handle: comment.author.handle };
    const replies = [...comment.replies, ...(loaded.get(comment.id)?.replies ?? [])];
    const reply = replies.find((candidate) => candidate.id === commentId);
    if (reply !== undefined) return { commentId: comment.id, handle: reply.author.handle };
  }
  return null;
}

/**
 * SCR-p-id: the post, its comments and replies, the composer, deleting, removing a tag, reporting,
 * blocking and sharing. When the route was pushed from another screen of the app (the router can go
 * back), at expanded the page is a dialog over that screen; on a direct load it is a page (PC6B-09).
 */
export function usePostViewModel(input: { id: string }): PostViewModel {
  const { id } = input;
  // The page's own data and the public footer, asked for on every render and every platform; only
  // their results are gated.
  const page = usePostPageAnswer(id);
  const chrome = usePublicPageChrome(`/p/${id}`);
  const viewerPresence = useViewerPresence();
  // While the session is not known yet the visitor counts as having none.
  const publicPage = links.appPromotionSupported && viewerPresence !== 'signedIn' ? chrome : null;
  const client = useQueryClient();
  const online = useIsOnline();
  const { me } = useMe();
  // An answered Me means a session, also in the moment before the app has noted it: no Me is given
  // once the session is gone. Where nobody can say who is here, the page is a visitor's.
  const signedIn = useAssumedPresence() === 'present' || me !== null;
  const { breakpoint } = useBreakpoint();
  const mute = video.useMuted();
  const focusAsked = useCommentFocusAsked(id);
  const { muted } = mute;
  const postQuery = usePostQuery(id, page);
  const commentPages = useCommentPages(id);
  const { toggle: toggleLike } = usePostLikeToggle();
  const share = useShareMenu();
  useShareOffer();
  const report = useReportFlow();
  // The feed item this page was opened from, if any: actions on the post report to it.
  const { report: reportFeed, origin: feedOrigin } = useFeedOriginReporter(`/p/${id}`);
  const { undo: undoRepost } = useRepostMutations();
  const onRepostDone = useCallback(() => {
    reportFeed('repost');
  }, [reportFeed]);
  const repostFlow = useRepostFlow({ onDone: onRepostDone });

  const [replyCursors, setReplyCursors] = useState<
    Readonly<Record<string, readonly (string | null)[]>>
  >({});
  const replyRequests = useMemo<ReplyRequest[]>(
    () => Object.entries(replyCursors).map(([commentId, cursors]) => ({ commentId, cursors })),
    [replyCursors],
  );
  const replyPages = useReplyPages(replyRequests);
  const [composer, setComposer] = useState<ComposerState>(COMPOSER_IDLE);
  const [deleting, setDeleting] = useState<DeleteState | null>(null);
  const [notice, setNotice] = useState<Notice<'tagRemoved' | 'error'>>(null);

  const post = postQuery.post;
  const authorId = post === null ? null : shownPost(post).author.id;
  const viewerId = me?.id ?? null;

  const { refetch: refetchComments } = commentPages;
  const { refetch: refetchPost } = postQuery;
  const block = useBlockFlow({
    onBlocked: (userId) => {
      // Blocking the post's author leaves the page; a commenter's comments go.
      if (userId === authorId) goBack('/');
      else refetchComments();
    },
  });

  const invalidateThread = useCallback(() => {
    void client.invalidateQueries({ queryKey: getGetPostQueryKey(id) });
    void client.invalidateQueries({ queryKey: getListCommentsInfiniteQueryKey(id) });
    void client.invalidateQueries(REPLIES);
  }, [client, id]);

  const onLoadReplies = useCallback(
    (commentId: string) => {
      const pages = replyPages.get(commentId);
      setReplyCursors((current) => {
        const cursors = current[commentId];
        if (cursors === undefined) return { ...current, [commentId]: [null] };
        if (pages === undefined || pages.loading || pages.nextCursor === null) return current;
        return { ...current, [commentId]: [...cursors, pages.nextCursor] };
      });
    },
    [replyPages],
  );

  const raise = useCallback((kind: 'tagRemoved' | 'error', code: ErrorCode | null) => {
    setNotice((last) => ({ seq: (last?.seq ?? 0) + 1, kind, code }));
  }, []);

  const onRemoveTag = useCallback(() => {
    if (!online) return;
    void sendRemoveMyTag(id).then((outcome) => {
      if (outcome.ok) {
        void client.invalidateQueries({ queryKey: getGetPostQueryKey(id) });
        raise('tagRemoved', null);
      } else if (outcome.failure.kind !== 'aborted') {
        raise('error', failureCode(outcome.failure));
      }
    });
  }, [client, id, online, raise]);

  const onConfirmDelete = useCallback(() => {
    if (deleting === null || deleting.status === 'sending' || !online) return;
    const { target } = deleting;
    setDeleting({ target, status: 'sending', errorCode: null });
    const request =
      target.kind === 'post' ? sendDeletePost(id) : sendDeleteComment(target.commentId);
    // Each answer changes the dialog only while it is still the one that sent the request.
    const settle = (next: DeleteState | null): void => {
      setDeleting((current) => (current?.target === target ? next : current));
    };
    void request.then((outcome) => {
      if (!outcome.ok) {
        settle({ target, status: 'error', errorCode: failureCode(outcome.failure) });
        return;
      }
      settle(null);
      if (target.kind === 'post') {
        postUploadState.forgetPost(id);
        goBack('/');
        void client.invalidateQueries(POSTS);
        return;
      }
      invalidateThread();
    });
  }, [client, deleting, id, invalidateThread, online]);

  const onCancelDelete = useCallback(() => {
    setDeleting(null);
  }, []);

  const onSend = useCallback(
    (body: string) => {
      if (composer.sending || !online || me === null) return;
      const text = body.trim();
      if (text === '') return;
      if (Date.now() < Date.parse(me.newAccountUntil) && containsLink(text)) {
        setComposer((last) => ({ ...last, errorCode: 'links_not_allowed' }));
        return;
      }
      setComposer((last) => ({ ...last, sending: true, errorCode: null }));
      void sendComment(id, text, composer.replyingTo?.commentId ?? null).then((outcome) => {
        if (outcome.ok) {
          // Only a comment or reply the server took counts.
          reportFeed('comment');
          setComposer((last) => ({
            replyingTo: null,
            sending: false,
            errorCode: null,
            sentCount: last.sentCount + 1,
          }));
          invalidateThread();
          return;
        }
        const code = failureCode(outcome.failure);
        // The parent is gone: the comments are read again.
        if (code === 'invalid_parent') refetchComments();
        setComposer((last) => ({ ...last, sending: false, errorCode: code }));
      });
    },
    [
      composer.replyingTo,
      composer.sending,
      id,
      invalidateThread,
      me,
      online,
      refetchComments,
      reportFeed,
    ],
  );

  const onToggleLike = useCallback(
    (target: PostView) => {
      if (!signedIn) {
        // A signed-out press sends no request: an account is asked for in place, and the like is
        // finished after it.
        const shown = shownPost(target);
        askForAccount({ kind: 'like_post', postId: shown.id }, { subject: postSubject(shown) });
        return;
      }
      // Reported on the press that likes, with the post as it is at the press; an unlike reports nothing.
      const event = online ? postActionEvent('like', target) : null;
      if (event !== null) reportFeed(event);
      toggleLike(target);
    },
    [online, reportFeed, signedIn, toggleLike],
  );

  const onReply = useCallback(
    (commentId: string) => {
      const target = replyTargetOf(commentPages.comments ?? [], replyPages, commentId);
      if (target !== null) setComposer((last) => ({ ...last, replyingTo: target }));
    },
    [commentPages.comments, replyPages],
  );
  const onCancelReply = useCallback(() => {
    setComposer((last) => ({ ...last, replyingTo: null }));
  }, []);

  const onToggleMute = useCallback(() => {
    mute.setMuted(!mute.muted);
  }, [mute]);

  const onClose = useCallback(() => {
    goBack('/');
  }, []);

  const onRefresh = useCallback(() => {
    refetchPost();
    refetchComments();
  }, [refetchComments, refetchPost]);

  const comments = commentPages.comments;
  const commentsStatus = commentsStatusOf({
    hasPages: comments !== null,
    isFetchingNextPage: commentPages.isFetchingNextPage,
    nextPageFailed: commentPages.nextPageFailed,
    hasNextPage: commentPages.hasNextPage,
  });
  const presentation: PostData['presentation'] =
    breakpoint === 'expanded' && canGoBack() ? 'dialog' : 'page';
  const postingOpen = me?.flags.postingOpen.enabled ?? false;

  const data = useMemo<PostData | null>(() => {
    if (post === null || comments === null) return null;
    const shown = shownPost(post);
    const known = viewerId !== null;
    // For a repost URL `shown` is the original: the dialog and the undo act on its id.
    const repost: PostData['repost'] = canRepost(shown, known)
      ? {
          open: repostFlow.target?.kind === 'post',
          reposted: shown.viewer.reposted,
          sending: repostFlow.status === 'sending',
          onOpen: () => {
            repostFlow.onOpen({ kind: 'post', postId: shown.id });
          },
          onConfirm: repostFlow.onConfirm,
          onUndo: () => {
            undoRepost(shown.id);
          },
          onClose: repostFlow.onClose,
        }
      : null;
    const sharedOffice = shown.kind === 'office_share' ? shown.sharedOffice : null;
    // What the post shares, or null: it opens the share window while sharing is open.
    const thing = sharedAgain(shown);
    const openShareOf = (target: PostView): void => {
      if (thing !== null && openShare({ ...thing, feedOrigin })) return;
      share.open(postShareRequest(target), {
        feedOrigin,
        extras: {
          onRepost: repost !== null && !repost.reposted ? repost.onOpen : null,
          onShareToFollowers:
            known && sharedOffice !== null
              ? () => {
                  repostFlow.onOpen({ kind: 'office', officeId: sharedOffice.id });
                }
              : null,
          sendInMessage: known ? { type: 'post', post: shown } : null,
        },
      });
    };
    const menu = postMenu(shown, {
      viewerId,
      onShare: () => {
        openShareOf(shown);
      },
      onReport: () => {
        report.onOpen({ type: 'post', id: shown.id });
      },
      onBlock: () => {
        block.onOpen({ userId: shown.author.id, handle: shown.author.handle });
      },
      onRemoveTag,
      onDelete: () => {
        setDeleting({ target: { kind: 'post' }, status: 'idle', errorCode: null });
      },
    });
    const confirmDelete: ConfirmDelete =
      deleting === null
        ? null
        : {
            kind: deleting.target.kind,
            status: deleting.status,
            errorCode: deleting.errorCode,
            onConfirm: onConfirmDelete,
            onCancel: onCancelDelete,
          };
    const isAuthor = viewerId !== null && (shown.viewer.isAuthor || shown.author.id === viewerId);
    const entry = buildPostEntry(shown, {
      onToggleLike,
      onOpenComments: () => undefined, // the comments are on this page
      onShare: openShareOf,
      menu,
    });
    return {
      entry: {
        ...entry,
        onToggleRepost:
          repost === null
            ? // Somebody else's share is passed on as the thing itself, not as their post.
              shown.kind === 'share' && known && !isAuthor && thing !== null
              ? entry.onShare
              : null
            : () => {
                if (repost.reposted) repost.onUndo();
                else repost.onOpen();
              },
      },
      repostedBy:
        shown === post
          ? null
          : buildUserEntry(post.author, { viewerId: null, onToggleFollow: () => undefined }),
      tags: tagEntries(shown.tags),
      state: shown.status,
      comments: {
        items: buildCommentEntries(comments, replyPages, {
          viewerId,
          onReport: (comment) => {
            report.onOpen({ type: 'comment', id: comment.id });
          },
          onBlock: (comment) => {
            block.onOpen({ userId: comment.author.id, handle: comment.author.handle });
          },
          onDelete: (comment) => {
            setDeleting({
              target: { kind: 'comment', commentId: comment.id },
              status: 'idle',
              errorCode: null,
            });
          },
          onLoadReplies,
        }),
        status: commentsStatus,
        onEndReached: commentPages.fetchNext,
        onRetryMore: commentPages.retryNext,
      },
      composer: {
        mode: composerMode({ signedIn: viewerId !== null, status: shown.status, postingOpen }),
        replyingTo: composer.replyingTo,
        sending: composer.sending,
        errorCode: composer.errorCode,
        sentCount: composer.sentCount,
        onSend,
        onReply,
        onCancelReply,
        signInHref: signInHref(`/p/${id}`),
        onAskToComment: () => {
          askForAccount({ kind: 'comment', postId: id }, { subject: postSubject(shown) });
        },
        focusAsked,
        takeFocus: () => takeCommentFocus(id),
      },
      repost,
      repostFlow,
      muted,
      onToggleMute,
      onRetryMedia:
        isAuthor && shown.status === 'failed'
          ? () => {
              // Create opens again with the caption as its draft.
              storage.set('draft:post', {
                text: shown.caption ?? '',
                savedAt: new Date().toISOString(),
              });
              navigateTo('/create');
            }
          : null,
      shareMenu: share.vm,
      confirmDelete,
      notice,
      report,
      block,
      publicPage,
      presentation,
      onClose,
      onRefresh,
    };
  }, [
    block,
    commentPages.fetchNext,
    commentPages.retryNext,
    comments,
    commentsStatus,
    composer,
    deleting,
    feedOrigin,
    focusAsked,
    id,
    muted,
    notice,
    onCancelDelete,
    onCancelReply,
    onClose,
    onConfirmDelete,
    onLoadReplies,
    onRefresh,
    onRemoveTag,
    onReply,
    onSend,
    onToggleLike,
    onToggleMute,
    post,
    postingOpen,
    presentation,
    publicPage,
    replyPages,
    report,
    repostFlow,
    share,
    undoRepost,
    viewerId,
  ]);

  const view = viewStateOf([postQuery.source, commentPages.source], () => data, online);
  let vm: PostViewModel;
  if (view.status !== 'ready') vm = view;
  else if (view.data === null) vm = { status: 'loading' };
  else vm = { ...view, data: view.data };
  usePublicHeroRemoval({
    tookPageData: page !== null,
    chromeShown: publicPage !== null,
    ready: vm.status === 'ready',
  });
  return vm;
}
