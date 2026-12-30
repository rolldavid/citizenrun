import type { UserProfile } from '@citizenrun/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import { useBlockFlow, useReportFlow, useUnblockUser } from '@/features/safety';
import { useMe } from '@/features/system';
import { publicPageUrl, replaceWith, useFeedOriginReporter } from '@/lib/navigation';
import { askForAccount } from '@/lib/pending-action';
import { useShareMenu } from '@/lib/share-menu';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { useViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';

import { helpPressEvent } from '../data/help-offer';
import { useHelpOffer } from '../data/use-help-offer';
import { useMessageHref } from '../data/use-message-href';
import { useUserPageAnswer } from '../data/use-user-page-answer';
import { useUserFollowToggle } from '../data/user-follow';
import { useUserPostPages } from '../data/user-queries';
import { useUserProfileQuery } from '../data/use-user-profile';

import { buildUserProfile, redirectFor, userFollowEvent } from './user-profile.build';
import type { UserProfileViewModel } from './user-profile.types';
import { userSubject } from './sign-up-subject';
import { useFollowList } from './use-follow-list';

type ReadyData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

/** The profile as it stood when the viewer blocked it on this page. */
type Blocked = { handle: string; profile: UserProfile };

// SCR-u-handle
export function useUserProfileViewModel(input: { handle: string }): UserProfileViewModel {
  const { handle } = input;
  // The page's own data and the public footer, asked for on every render and every platform; only
  // their results are gated.
  const page = useUserPageAnswer(handle);
  const chrome = usePublicPageChrome(`/u/${handle}`);
  const presence = useViewerPresence();
  // While the session is not known yet the visitor counts as having none.
  const publicPage = links.appPromotionSupported && presence !== 'signedIn' ? chrome : null;
  const viewer = useMe().me;
  const viewerId = viewer?.id ?? null;
  const signedIn = viewer !== null;
  const online = useIsOnline();

  const profile = useUserProfileQuery(handle, page);
  const posts = useUserPostPages(handle, true);
  const { toggle } = useUserFollowToggle();
  const shareMenu = useShareMenu();
  const report = useReportFlow();
  // The feed item this page was opened from, if any: actions on the user report to it.
  const { report: reportFeed, origin: feedOrigin } = useFeedOriginReporter(`/u/${handle}`);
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
  // Called on every render; once the viewer blocks this user no lookup is enabled. A logged-out
  // viewer gets canMessage false from the API, so null.
  const messageHref = useMessageHref(kept !== null ? null : (profile.data ?? null));

  const openShare = shareMenu.open;
  const shareHandle = shown?.handle ?? handle;
  // "Send in a message" hands this account to the recipient picker; a signed-in viewer only.
  const sendInMessage = signedIn && shown !== undefined ? shown : null;
  const share = useCallback(() => {
    openShare(
      { kind: 'link', url: publicPageUrl(`/u/${shareHandle}`), title: `@${shareHandle}` },
      {
        feedOrigin,
        extras: {
          onRepost: null,
          onShareToFollowers: null,
          sendInMessage: sendInMessage === null ? null : { type: 'user', user: sendInMessage },
        },
      },
    );
  }, [feedOrigin, openShare, sendInMessage, shareHandle]);

  // A claimed user's page is the person's: the route is replaced before anything is drawn.
  const redirect = profile.data === undefined || kept !== null ? null : redirectFor(profile.data);
  useEffect(() => {
    if (redirect !== null) replaceWith(redirect);
  }, [redirect]);

  // "I'll help", for a user with a public declaration who accepts offers (L-help-eligibility).
  const helpOf = kept === null ? (profile.data?.help ?? null) : null;
  const askedOf = profile.data;
  const askToHelp = useCallback(() => {
    if (askedOf === undefined) return;
    askForAccount(
      { kind: 'help', userId: askedOf.id, handle: askedOf.handle },
      { subject: userSubject(askedOf) },
    );
  }, [askedOf]);
  const offer = useHelpOffer({
    candidateUserId: helpOf === null ? null : (profile.data?.id ?? null),
    offered: helpOf?.offered ?? false,
    signedIn,
    onAsk: askToHelp,
  });
  const help: ReadyData['help'] =
    helpOf === null
      ? null
      : {
          offered: offer.offered,
          sending: offer.sending,
          errorCode: offer.errorCode,
          onToggle: () => {
            // Reported at the press that makes the offer, before it is sent.
            const event = helpPressEvent({
              offered: offer.offered,
              sending: offer.sending,
              signedIn,
            });
            if (event !== null) reportFeed(event);
            offer.toggle();
          },
        };

  const profileRefetch = profile.refetch;
  const postsRefetch = posts.source.refetch;
  const onRefresh = useCallback(() => {
    void profileRefetch();
    void postsRefetch();
  }, [profileRefetch, postsRefetch]);

  const build = (from: UserProfile, blockedByViewer: boolean): ReadyData =>
    buildUserProfile({
      profile: from,
      messageHref: blockedByViewer ? null : messageHref,
      help: blockedByViewer ? null : help,
      publicPage,
      posts: posts.posts,
      postsPaging: {
        status: posts.status,
        onEndReached: posts.onEndReached,
        onRetryMore: posts.onRetryMore,
      },
      viewerId,
      blockedByViewer,
      handlers: {
        toggleFollow: (user) => {
          // Reported on the press that follows, with the profile as it is at the press.
          const event = online ? userFollowEvent(from) : null;
          if (event !== null) reportFeed(event);
          toggle(user);
        },
        askToFollow: () => {
          askForAccount(
            { kind: 'follow_user', userId: from.id, handle: from.handle },
            { subject: userSubject(from) },
          );
        },
        askToMessage: () => {
          askForAccount(
            { kind: 'message', userId: from.id, handle: from.handle },
            { subject: userSubject(from) },
          );
        },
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

  const statusOf = (): UserProfileViewModel => {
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
    if (redirect !== null) return { status: 'loading' };
    const data = profile.data;
    const view = viewStateOf<ReadyData | null>(
      [profile, posts.source],
      () => (data === undefined ? null : build(data, false)),
      online,
    );
    if (view.status !== 'ready') return view;
    if (view.data === null) return { status: 'loading' };
    return { ...view, data: view.data };
  };
  const vm = statusOf();
  usePublicHeroRemoval({
    tookPageData: page !== null,
    chromeShown: publicPage !== null,
    ready: vm.status === 'ready',
  });
  return vm;
}
