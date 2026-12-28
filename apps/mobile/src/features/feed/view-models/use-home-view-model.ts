import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, FeedItem, OfficeSummary } from '@citizenrun/shared';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useUnreadMessageCounts } from '@/features/messages';
import { useGetAppCard } from '@/features/nudges';
import {
  postShareRequest,
  usePostUpload,
  useRepostFlow,
  useRepostMutations,
} from '@/features/post';
import type { RepostTarget } from '@/features/post';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import { openShare } from '@/features/share';
import { openCreate, useMe } from '@/features/system';
import { getI18n } from '@/lib/i18n';
import { navigateTo, publicPageUrl, rememberFeedOrigin } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { feedQueryKey } from '@/lib/optimistic-feed';
import { useShareMenu } from '@/lib/share-menu';
import type { ShareMenuExtras } from '@/lib/share-menu';
import type { OfficeActions } from '@/lib/view-models/common.types';
import { useIsOnline } from '@/lib/view-models/query';
import { officeShareTarget, sharedAgain } from '@/lib/share-target';
import { video } from '@/platform/video';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { useFeedEventTracker } from '../data/feed-events';
import { useOwnRecentPosts } from '../data/own-posts';
import { useAsideSuggestions, useDeadlinesNearYou } from '../data/use-aside';
import { useFeed } from '../data/use-feed';
import { useFeedLocation } from '../data/use-feed-location';
import { useDeleteFeedPost, useRemoveFeedTag } from '../data/use-feed-post-actions';
import { useFeedRun } from '../data/use-feed-run';
import { useFeedToggles } from '../data/use-feed-toggles';
import { useHideFeedItem } from '../data/use-hide-feed-item';

import { createHomeBinders } from './home-binders';
import {
  buildHomeItems,
  eventKeyFor,
  flattenFeed,
  homeListStatus,
  isStaleSnapshot,
  openActionFor,
  originFor,
  ownNewPostPending,
  suggestionEntriesFor,
  toastForError,
} from './home.build';
import type { ShareTarget } from './home.build';
import { toastForLocation } from './home-location';
import type { HomeData, HomeItem, HomeToast, HomeToastBody, HomeViewModel } from './home.types';

type PromptDevice = Extract<HomeItem, { kind: 'prompt' }>['device'];
type LocationStatus = PromptDevice['status'];
type LocationFailure = PromptDevice['failure'];
type DeleteState = NonNullable<HomeData['deletePost']> & { itemKey: string | null };
type FeedEventName = 'open' | 'follow' | 'bookmark' | 'run' | 'like';

const PERSONALIZE_HREF = '/settings/privacy';
const ADDRESS_HREF = '/settings/location';
const MESSAGES_HREF = '/messages';
const NO_BLOCKED: ReadonlySet<string> = new Set();
const NO_DELETED: ReadonlySet<string> = new Set();

function errorCodeOf(error: unknown): ErrorCode {
  return error instanceof ApiError ? error.code : 'internal';
}

function runPlanPath(office: { slug: string }): string {
  return `/office/${office.slug}/run`;
}

/** SCR-home: the feed, from the feed hooks and the pure builder and binders. */
export function useHomeViewModel(): HomeViewModel {
  // C-GetAppCard's rule, read on every render; the aside uses it only while the right column shows.
  const getAppCard = useGetAppCard();

  // 1. The viewer.
  const { me } = useMe();
  const viewerId = me?.id ?? '';
  const meIssues = me?.issues;
  const viewerIssueIds = useMemo(() => (meIssues ?? []).map((issue) => issue.issueId), [meIssues]);

  // 2. The feed. E-FEED-01 refuses an account that has not finished sign-up, so a Home mounted
  // under the sign-in flow (the landing page's, once the visitor signs in) asks for it only when
  // sign-up ends and the flow returns to it. An unknown Me does not hold the first page back.
  const feed = useFeed({ enabled: me === null || me.onboardingStep === 'done' });
  const online = useIsOnline();
  const { query, pages, pullRefresh, reload, fetchNext, retryNext, refreshErrorCode } = feed;
  const { refetch } = query;
  const retryFirst = useCallback(() => {
    void refetch();
  }, [refetch]);

  // 3. The events of Home's own presses.
  const tracker = useFeedEventTracker();
  const record = useCallback(
    (item: FeedItem, pageOfficeId: string | null, event: FeedEventName) => {
      tracker.record({ ...originFor(item, pageOfficeId), event, value: null });
    },
    [tracker],
  );

  // 4. Local state.
  const [blockedUserIds, setBlockedUserIds] = useState<ReadonlySet<string>>(NO_BLOCKED);
  const [whyItemId, setWhyItemId] = useState<string | null>(null);
  const [openMenuItemId, setOpenMenuItemId] = useState<string | null>(null);
  const [shareItemId, setShareItemId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteState | null>(null);
  const [deletedPostIds, setDeletedPostIds] = useState<ReadonlySet<string>>(NO_DELETED);
  const [toast, setToast] = useState<HomeToast | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>('idle');
  const [locationFailure, setLocationFailure] = useState<LocationFailure>(null);
  const [focusedAt, setFocusedAt] = useState(() => new Date());
  const [pending] = useState(() => {
    const keys = new Set<string>();
    return {
      start: (key: string) => {
        if (keys.has(key)) return false;
        keys.add(key);
        return true;
      },
      finish: (key: string) => keys.delete(key),
    };
  });

  const showToast = useCallback((body: HomeToastBody | null) => {
    if (body === null) return;
    setToast((last) => ({ ...body, seq: (last?.seq ?? 0) + 1 }));
  }, []);

  // The hooks Home's callbacks send through.
  const toggles = useFeedToggles();
  const hideItem = useHideFeedItem();
  const deleteFeedPost = useDeleteFeedPost();
  const removeFeedTag = useRemoveFeedTag();
  const feedRun = useFeedRun();
  const feedLocation = useFeedLocation();
  const share = useShareMenu();
  const report = useReportFlow();
  const onBlocked = useCallback((userId: string) => {
    setBlockedUserIds((last) => new Set(last).add(userId));
  }, []);
  const block = useBlockFlow({ onBlocked });
  const mute = video.useMuted();
  const { breakpoint, showsFeedAside } = useBreakpoint();
  const upload = usePostUpload();
  const own = useOwnRecentPosts();
  const onRefresh = useCallback(() => {
    pullRefresh();
    for (const source of own.sources) void source.refetch();
  }, [pullRefresh, own.sources]);

  // 5. The items and the map the callbacks look them up in.
  const flat = useMemo(() => flattenFeed(pages), [pages]);
  const byId = useMemo(() => new Map(flat.map((item) => [item.id, item])), [flat]);

  // 9. Opening an item: its open event and the feed origin; the link navigates.
  const open = useCallback(
    (item: FeedItem, pageOfficeId: string | null, destination?: string) => {
      const action = openActionFor(item, pageOfficeId);
      if (action === null) return;
      if (action.reportOpen) record(item, pageOfficeId, 'open');
      rememberFeedOrigin(action.origin, destination ?? action.path);
    },
    [record],
  );
  const onOpenItem = useCallback(
    (itemId: string, pageOfficeId: string | null, destination?: string) => {
      const item = byId.get(itemId);
      if (item !== undefined) open(item, pageOfficeId, destination);
    },
    [byId, open],
  );

  // 10. The "Why" sheet and the menu: one overlay at a time.
  const openWhy = useCallback((itemId: string) => {
    setOpenMenuItemId(null);
    setWhyItemId(itemId);
  }, []);
  const onCloseWhy = useCallback(() => {
    setWhyItemId(null);
  }, []);
  const onOpenMenu = useCallback((itemId: string) => {
    setWhyItemId(null);
    setOpenMenuItemId(itemId);
  }, []);
  const onCloseMenu = useCallback(() => {
    setOpenMenuItemId(null);
  }, []);

  // 11. "Not interested" (E-FEED-03 records it; Home sends no event).
  const { hide: sendHide } = hideItem;
  const hide = useCallback(
    (item: FeedItem) => {
      setOpenMenuItemId(null);
      setWhyItemId(null);
      if (!onlineManager.isOnline()) return;
      void sendHide({
        snapshotId: item.snapshotId,
        position: item.position,
        itemKey: item.key,
      }).then((result) => {
        showToast(result.ok ? { kind: 'hidden' } : toastForError(result.code));
      });
    },
    [sendHide, showToast],
  );

  // 12. Delete (E-POST-03).
  const askDelete = useCallback((postId: string, itemKey: string | null) => {
    setOpenMenuItemId(null);
    if (!onlineManager.isOnline()) return;
    setDeleting({ postId, status: 'idle', errorCode: null, itemKey });
  }, []);
  const { send: sendDelete } = deleteFeedPost;
  const onConfirmDelete = useCallback(() => {
    if (!onlineManager.isOnline() || deleting === null || deleting.status === 'sending') return;
    const { postId, itemKey } = deleting;
    setDeleting({ ...deleting, status: 'sending', errorCode: null });
    void sendDelete(postId, itemKey).then((result) => {
      if (result.ok) {
        setDeletedPostIds((last) => new Set(last).add(postId));
        setDeleting(null);
        return;
      }
      setDeleting({ postId, itemKey, status: 'error', errorCode: result.code });
    });
  }, [deleting, sendDelete]);
  const onCancelDelete = useCallback(() => {
    setDeleting((last) => (last?.status === 'sending' ? last : null));
  }, []);

  // 13. Remove my tag (E-POST-06).
  const { send: sendRemoveTag } = removeFeedTag;
  const removeTag = useCallback(
    (postId: string) => {
      setOpenMenuItemId(null);
      if (!onlineManager.isOnline()) return;
      void sendRemoveTag(postId, viewerId).then((result) => {
        if (!result.ok) showToast(toastForError(result.code));
      });
    },
    [sendRemoveTag, viewerId, showToast],
  );

  // 14. Repost and office share: one dialog; a confirmed one reports repost to the item it began on.
  const repostOrigin = useRef<{ item: FeedItem | null; pageOfficeId: string | null } | null>(null);
  const onRepostDone = useCallback(() => {
    const pendingOrigin = repostOrigin.current;
    repostOrigin.current = null;
    const item = pendingOrigin?.item ?? null;
    if (pendingOrigin === null || item === null) return;
    tracker.record({
      snapshotId: item.snapshotId,
      position: item.position,
      itemKey: eventKeyFor(item, pendingOrigin.pageOfficeId),
      event: 'repost',
      value: null,
    });
  }, [tracker]);
  const repostFlow = useRepostFlow({ onDone: onRepostDone });
  const { onOpen: openRepostDialog } = repostFlow;
  const openRepost = useCallback(
    (target: RepostTarget, item: FeedItem | null) => {
      // A carousel's office page would name its office; carousel menus share nothing, so it is null.
      repostOrigin.current = { item, pageOfficeId: null };
      openRepostDialog(target);
    },
    [openRepostDialog],
  );
  const { undo: undoRepost } = useRepostMutations();

  // 15. Share: the share window, or the share menu, reports the one share event.
  const { open: openShareMenu } = share;
  const shareItem = useCallback(
    (
      target: ShareTarget,
      item: FeedItem | null,
      extras: ShareMenuExtras,
      pageOfficeId: string | null = null,
    ) => {
      setOpenMenuItemId(null);
      const feedOrigin = item === null ? null : originFor(item, pageOfficeId);
      const thing =
        target.kind === 'office' ? officeShareTarget(target.office) : sharedAgain(target.post);
      if (thing !== null && openShare({ ...thing, feedOrigin })) return;
      setShareItemId(item?.id ?? (target.kind === 'post' ? 'own:' + target.post.id : null));
      if (target.kind === 'office') {
        const office = target.office;
        openShareMenu(
          {
            kind: 'office',
            officeId: office.id,
            url: publicPageUrl(`/office/${office.slug}`),
            title: office.title,
            locale: getI18n().language,
          },
          { feedOrigin, extras },
        );
        return;
      }
      openShareMenu(postShareRequest(target.post), { feedOrigin, extras });
    },
    [openShareMenu],
  );

  // 21. Run: E-RUN-01, then the feed reads Running and the plan opens.
  const { run: sendRun } = feedRun;
  const { markRunning } = toggles;
  const cache = useQueryClient().getQueryCache();
  const runOffice = useCallback(
    (office: OfficeSummary, runState: OfficeActions['runState']) => {
      if (runState === 'running') {
        navigateTo(runPlanPath(office));
        return;
      }
      if (runState !== 'idle' || !pending.start(office.id)) return;

      const original = cache.find({ queryKey: feedQueryKey() });
      void sendRun(office).then((result) => {
        pending.finish(office.id);
        if (!original || cache.get(original.queryHash) !== original) return;
        if (!result.ok) {
          showToast(toastForError(result.code));
          return;
        }
        markRunning(office.id);
        navigateTo(runPlanPath(office));
      });
    },
    [sendRun, markRunning, showToast, pending, cache],
  );

  // 20. The prompt cards' device location; its success asks for a new snapshot (D-616).
  const { run: runLocation } = feedLocation;
  const onUseDevice = useCallback(() => {
    if (!onlineManager.isOnline() || !pending.start('locating')) return;

    setLocationFailure(null);
    void runLocation(setLocationStatus).then((outcome) => {
      pending.finish('locating');
      setLocationStatus('idle');
      switch (outcome.kind) {
        case 'saved':
        case 'notCovered':
          pullRefresh();
          break;
        case 'failure':
          setLocationFailure(outcome.failure);
          break;
        case 'unsupported':
          navigateTo(ADDRESS_HREF);
          break;
        case 'refused':
        default:
          break;
      }
      showToast(toastForLocation(outcome));
    });
  }, [runLocation, pullRefresh, showToast, pending]);
  const device = useMemo<PromptDevice>(
    () => ({ supported: feedLocation.supported, status: locationStatus, failure: locationFailure }),
    [feedLocation.supported, locationStatus, locationFailure],
  );
  const prompt = useMemo(() => ({ device, onUseDevice }), [device, onUseDevice]);

  const binders = useMemo(
    () =>
      createHomeBinders({
        viewerId,
        toggles,
        record,
        open,
        navigate: navigateTo,
        runOffice,
        share: shareItem,
        openRepost,
        undoRepost,
        openWhy,
        hide,
        report,
        block,
        removeTag,
        askDelete,
        prompt,
      }),
    [
      viewerId,
      toggles,
      record,
      open,
      runOffice,
      shareItem,
      openRepost,
      undoRepost,
      openWhy,
      hide,
      report,
      block,
      removeTag,
      askDelete,
      prompt,
    ],
  );
  const items = useMemo(
    () => buildHomeItems(flat, viewerId, blockedUserIds, binders),
    [flat, viewerId, blockedUserIds, binders],
  );

  // 6. A stale snapshot: the first page's age, checked on focus and at each tick of the clock.
  const now = useNow();
  useFocusEffect(
    useCallback(() => {
      setFocusedAt(new Date());
    }, []),
  );
  const checkedAt = focusedAt.getTime() > now.getTime() ? focusedAt : now;
  const first = pages[0];
  const staleSnapshot = first !== undefined && isStaleSnapshot(first.snapshotCreatedAt, checkedAt);

  // 7. The list's end and status.
  const endOfFeed = pages[pages.length - 1]?.endOfFeed ?? false;
  const listStatus = homeListStatus({
    endOfFeed,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
  });
  useEffect(() => {
    if (refreshErrorCode !== null) {
      const timer = setTimeout(() => {
        showToast(toastForError(refreshErrorCode));
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    }
    return undefined;
  }, [refreshErrorCode, showToast]);

  // 8. Visibility goes to the tracker, which decides impressions and dwell.
  const onVisibleChange = useCallback(
    (ids: readonly string[]) => {
      const visible = [];
      for (const id of ids) {
        const item = byId.get(id);
        if (item === undefined) continue;
        visible.push({
          id,
          snapshotId: item.snapshotId,
          position: item.position,
          itemKey: item.key,
        });
      }
      tracker.visibleChanged(visible);
    },
    [byId, tracker],
  );

  // 10. The open "Why" sheet.
  const whyItem = whyItemId === null ? undefined : byId.get(whyItemId);
  const why = useMemo<HomeData['why']>(
    () =>
      whyItem === undefined
        ? null
        : {
            itemId: whyItem.id,
            reason: whyItem.reason,
            personalizeHref: PERSONALIZE_HREF,
            onHide: () => {
              hide(whyItem);
            },
          },
    [whyItem, hide],
  );

  // 16. Video sound.
  const { muted } = mute;
  const onToggleMute = useCallback(() => {
    mute.setMuted(!muted);
  }, [muted, mute]);

  // 17. The right column, asked for only while it shows.
  const deadlinesList = useDeadlinesNearYou(showsFeedAside);
  const suggestionsList = useAsideSuggestions(showsFeedAside);
  const aside = useMemo<HomeData['aside']>(() => {
    if (!showsFeedAside) return null;
    const deadlines =
      deadlinesList.status === 'ready'
        ? deadlinesList.items.map((office) => ({ office, href: `/office/${office.slug}` }))
        : deadlinesList.status;
    const suggestions =
      suggestionsList.status === 'ready'
        ? suggestionEntriesFor(suggestionsList.items, blockedUserIds, binders, null)
        : suggestionsList.status;
    return { deadlines, suggestions, showGetAppCard: getAppCard.show };
  }, [showsFeedAside, deadlinesList, suggestionsList, blockedUserIds, binders, getAppCard.show]);

  // A refused post is asked for back, and Create takes it as it opens (SCR-create rule 9).
  // Once it is sent, the row stays until the server has finished it: only then is it in the feed.
  const { state: uploadState } = upload;
  const finishingId =
    own.posts.find((post) => post.status === 'processing' && !deletedPostIds.has(post.id))?.id ??
    null;
  const uploadRow = useMemo<HomeData['upload']>(() => {
    if (uploadState === null && finishingId !== null) {
      return {
        status: 'finishing',
        onDiscard: () => {
          askDelete(finishingId, null);
        },
      };
    }
    if (uploadState?.status !== 'failed' || uploadState.onEdit === null) return uploadState;
    const { onEdit } = uploadState;
    return {
      ...uploadState,
      onEdit: () => {
        onEdit();
        openCreate(breakpoint);
      },
    };
  }, [uploadState, finishingId, askDelete, breakpoint]);

  // 18. The viewer's new posts, each from when it is finished until a loaded item holds it.
  const ownNewPosts = useMemo<HomeData['ownNewPosts']>(
    () =>
      own.posts
        .filter(
          (post) =>
            post.status !== 'processing' &&
            !deletedPostIds.has(post.id) &&
            ownNewPostPending(post.id, flat),
        )
        .map((post) => binders.post(post, null)),
    [own.posts, deletedPostIds, flat, binders],
  );

  // Home is drawn only for a signed-in, onboarded viewer.
  const unreadMessages = useUnreadMessageCounts({ enabled: true })?.messages ?? 0;

  const deletePost = useMemo<HomeData['deletePost']>(
    () =>
      deleting === null
        ? null
        : { postId: deleting.postId, status: deleting.status, errorCode: deleting.errorCode },
    [deleting],
  );

  const data = useMemo<HomeData>(
    () => ({
      kind: 'feed',
      snapshotId: first?.snapshotId ?? null,
      items,
      listStatus,
      endOfFeed,
      staleSnapshot,
      shareItemId,
      viewerIssueIds,
      // Requests are counted on the Requests tab only (PC6B-12).
      unreadMessages,
      messagesHref: MESSAGES_HREF,
      muted,
      why,
      aside,
      report,
      block,
      shareMenu: share.vm,
      onRefresh,
      onEndReached: fetchNext,
      onRetryMore: retryNext,
      onVisibleChange,
      onToggleMute,
      onCloseWhy,
      upload: uploadRow,
      postedSeq: upload.postedSeq,
      ownNewPosts,
      toast,
      openMenuItemId,
      deletePost,
      onOpenMenu,
      onCloseMenu,
      onConfirmDelete,
      onCancelDelete,
      onLoadNewer: reload,
      onOpenItem,
      repostFlow,
    }),
    [
      unreadMessages,
      repostFlow,
      items,
      listStatus,
      endOfFeed,
      staleSnapshot,
      shareItemId,
      viewerIssueIds,
      muted,
      why,
      aside,
      report,
      block,
      share.vm,
      first?.snapshotId,
      onRefresh,
      fetchNext,
      retryNext,
      onVisibleChange,
      onToggleMute,
      onCloseWhy,
      uploadRow,
      upload.postedSeq,
      ownNewPosts,
      toast,
      openMenuItemId,
      deletePost,
      onOpenMenu,
      onCloseMenu,
      onConfirmDelete,
      onCancelDelete,
      reload,
      onOpenItem,
    ],
  );

  // 2. The view state, from the feed query alone; the builder needs the viewer too.
  let vm: HomeViewModel;
  if (query.data === undefined) {
    if (query.fetchStatus === 'paused') vm = { status: 'offline', onRetry: retryFirst };
    else if (query.fetchStatus === 'fetching') vm = { status: 'loading' };
    else if (query.status === 'error') {
      vm = { status: 'error', code: errorCodeOf(query.error), onRetry: retryFirst };
    } else vm = { status: 'loading' };
  } else if (me === null) {
    vm = { status: 'loading' };
  } else {
    // A pull shows C-List's refresh state; a reload does not.
    vm = { status: 'ready', data, refreshing: feed.refreshing, stale: !online };
  }

  // 22. D-195: the splash is held until Home first leaves loading.
  const released = useRef(false);
  const leftLoading = vm.status !== 'loading';
  useEffect(() => {
    if (!leftLoading || released.current) return;
    released.current = true;
    void SplashScreen.hideAsync();
  }, [leftLoading]);

  return vm;
}
