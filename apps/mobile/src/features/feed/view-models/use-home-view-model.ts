import type { ErrorCode, PostView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useOfficeToggles, useRunOffice } from '@/features/office';
import { postShareRequest, postUpload, usePostLikeToggle, usePostUpload } from '@/features/post';
import { useMe } from '@/features/system';
import { navigateTo } from '@/lib/navigation';
import { useShareMenu } from '@/lib/share-menu';
import { isCacheUnder, POST_CACHE_PREFIXES } from '@/lib/social-cache';
import type { ConfirmDelete, Notice } from '@/lib/view-models/common.types';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { storage } from '@/platform/storage';

import { deleteOwnPost, useOwnRecentPosts } from '../data/own-posts';
import { useHomeOffices } from '../data/use-home-offices';

import { buildHomeOffices, ownPostEntries, pagedStatusOf } from './home.build';
import type { HomeOfficesBase, HomeSocial } from './home.build';
import type { HomeOfficesViewModel } from './home.types';

type DeleteState = {
  postId: string;
  status: 'idle' | 'sending' | 'error';
  errorCode: ErrorCode | null;
};

const POSTS = { predicate: isCacheUnder(POST_CACHE_PREFIXES) };

/**
 * SCR-home before the feed: the offices of the viewer's districts, or of the nation, with the
 * upload row and the posts this session created.
 */
export function useHomeViewModel(): HomeOfficesViewModel {
  const { me, source } = useMe();
  const list = useHomeOffices();
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  const online = useIsOnline();
  const client = useQueryClient();
  const upload = usePostUpload();
  const own = useOwnRecentPosts();
  const like = usePostLikeToggle();
  const share = useShareMenu();
  const [deleting, setDeleting] = useState<DeleteState | null>(null);
  const [notice, setNotice] = useState<Notice<'error'>>(null);

  // The open dialog's post, read when a delete answers, after the render that sent it.
  const openDelete = useRef<string | null>(null);
  useEffect(() => {
    openDelete.current = deleting?.postId ?? null;
  });

  const status = pagedStatusOf({
    hasPages: list.pages !== null,
    isFetchingNextPage: list.isFetchingNextPage,
    nextPageFailed: list.nextPageFailed,
    hasNextPage: list.hasNextPage,
  });
  const { pages, fetchNext, retryNext, refetch } = list;

  const ownSources = own.sources;
  const onRefresh = useCallback(() => {
    refetch();
    for (const ownSource of ownSources) void ownSource.refetch();
  }, [ownSources, refetch]);

  // Built again only when the pages, Me, the list's status or a callback change, so the entries
  // the list holds keep their identity between renders (D-178).
  const base = useMemo<HomeOfficesBase | null>(
    () =>
      me === null || pages === null
        ? null
        : buildHomeOffices({
            me,
            pages,
            status,
            toggles,
            run,
            onEndReached: fetchNext,
            onRetryMore: retryNext,
            onRefresh,
          }),
    [me, pages, status, toggles, run, fetchNext, retryNext, onRefresh],
  );

  const confirm = useCallback(
    (postId: string) => {
      if (!online) return;
      setDeleting({ postId, status: 'sending', errorCode: null });
      void deleteOwnPost(postId).then((outcome) => {
        const open = openDelete.current === postId;
        if (outcome.ok) {
          postUpload.forgetPost(postId);
          if (open) setDeleting(null);
          void client.invalidateQueries(POSTS);
          return;
        }
        const code = failureCode(outcome.failure);
        // A refusal shows in its dialog, or as a toast once the dialog was closed.
        if (open) setDeleting({ postId, status: 'error', errorCode: code });
        else setNotice((last) => ({ seq: (last?.seq ?? 0) + 1, kind: 'error', code }));
      });
    },
    [client, online],
  );

  const onRetryMedia = useCallback(
    (postId: string) => {
      const post = own.posts.find((candidate) => candidate.id === postId);
      if (post?.status !== 'failed') return;
      // As on the post page: Create opens again with the caption as its draft.
      storage.set('draft:post', { text: post.caption ?? '', savedAt: new Date().toISOString() });
      navigateTo('/create');
    },
    [own.posts],
  );

  const confirmDelete: ConfirmDelete =
    deleting === null
      ? null
      : {
          kind: 'post',
          status: deleting.status,
          errorCode: deleting.errorCode,
          onConfirm: () => {
            if (deleting.status !== 'sending') confirm(deleting.postId);
          },
          onCancel: () => {
            setDeleting(null);
          },
        };

  const social: HomeSocial = {
    upload: upload.state,
    ownPosts:
      me === null
        ? []
        : ownPostEntries(own.posts, {
            viewerId: me.id,
            onToggleLike: like.toggle,
            onOpenComments: (postId) => {
              navigateTo(`/p/${postId}`);
            },
            onShare: (post: PostView) => {
              share.open(postShareRequest(post));
            },
            onDelete: (post) => {
              setDeleting({ postId: post.id, status: 'idle', errorCode: null });
            },
          }),
    postedSeq: upload.postedSeq,
    shareMenu: share.vm,
    confirmDelete,
    notice,
    onRetryMedia,
  };

  const view = viewStateOf([source, list.source], () => base, online);
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: { ...view.data, ...social } };
}
