import type { UserProfile } from '@citizenrun/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow, useUnblockUser } from '@/features/safety';
import { useMe } from '@/features/system';
import { publicPageUrl } from '@/lib/navigation';
import { useShareMenu } from '@/lib/share-menu';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useUserFollowToggle } from '../data/user-follow';
import { useUserPostPages, useUserProfileQuery } from '../data/user-queries';

import { buildUserProfile } from './user-profile.build';
import type { UserProfileViewModel } from './user-profile.types';
import { useFollowList } from './use-follow-list';

type ReadyData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

/** The profile as it stood when the viewer blocked it on this page. */
type Blocked = { handle: string; profile: UserProfile };

// SCR-u-handle
export function useUserProfileViewModel(input: { handle: string }): UserProfileViewModel {
  const { handle } = input;
  const viewer = useMe().me;
  const viewerId = viewer?.id ?? null;
  const signedIn = viewer !== null;
  const online = useIsOnline();

  const profile = useUserProfileQuery(handle);
  const posts = useUserPostPages(handle, true);
  const { toggle } = useUserFollowToggle();
  const shareMenu = useShareMenu();
  const report = useReportFlow();
  const { unblock } = useUnblockUser();

  // The last profile read, for the block's answer, which arrives outside a render.
  const latest = useRef<UserProfile | undefined>(undefined);
  useEffect(() => {
    latest.current = profile.data;
  });

  // A block makes every later read of this user answer 404, so the page keeps the profile it held
  // and draws it blocked until Unblock or the next visit.
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const onBlocked = useCallback(
    (userId: string) => {
      const current = latest.current;
      if (current?.id === userId) setBlocked({ handle, profile: current });
    },
    [handle],
  );
  const block = useBlockFlow({ onBlocked });
  const kept = blocked !== null && blocked.handle === handle ? blocked.profile : null;

  const onUnblock = useCallback(() => {
    if (kept === null) return;
    void unblock(kept.id).then((outcome) => {
      if (outcome.ok) setBlocked(null);
    });
  }, [kept, unblock]);

  const shown = kept ?? profile.data;
  const lists = useFollowList({ handle, isSelf: shown?.isSelf ?? false, signedIn });

  const openShare = shareMenu.open;
  const shareHandle = shown?.handle ?? handle;
  const share = useCallback(() => {
    openShare({ kind: 'link', url: publicPageUrl(`/u/${shareHandle}`), title: `@${shareHandle}` });
  }, [openShare, shareHandle]);

  const profileRefetch = profile.refetch;
  const postsRefetch = posts.source.refetch;
  const onRefresh = useCallback(() => {
    void profileRefetch();
    void postsRefetch();
  }, [profileRefetch, postsRefetch]);

  const build = (from: UserProfile, blockedByViewer: boolean): ReadyData =>
    buildUserProfile({
      profile: from,
      posts: posts.posts,
      postsPaging: {
        status: posts.status,
        onEndReached: posts.onEndReached,
        onRetryMore: posts.onRetryMore,
      },
      viewerId,
      blockedByViewer,
      handlers: {
        toggleFollow: toggle,
        onUnblock,
        share,
        shareMenu: shareMenu.vm,
        report,
        block,
        followList: lists.followList,
        onOpenFollowers: lists.onOpenFollowers,
        onOpenFollowing: lists.onOpenFollowing,
        onRefresh,
      },
    });

  if (kept !== null) {
    return { status: 'ready', data: build(kept, true), refreshing: false, stale: !online };
  }
  // A 404 that a refetch is still answering (after an unblock) does not replace the profile shown.
  if (profile.notFound && profile.fetchStatus !== 'fetching') {
    return {
      status: 'error',
      code: 'not_found',
      onRetry: () => {
        void profileRefetch();
      },
    };
  }
  const data = profile.data;
  const view = viewStateOf<ReadyData | null>(
    [profile, posts.source],
    () => (data === undefined ? null : build(data, false)),
    online,
  );
  if (view.status !== 'ready') return view;
  if (view.data === null) return { status: 'loading' };
  return { ...view, data: view.data };
}
