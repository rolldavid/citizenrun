import type { ErrorCode } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { useAppFocused } from '@/lib/app-activity';
import { CHATS_PATH } from '@/lib/chat-paths';
import { useMe } from '@/features/system';
import { assertRouterPath } from '@/lib/router-path';
import { clearPendingShare, peekPendingShare } from '@/lib/share-handoff';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import type { ChatsFilter } from '../data/chat-types';
import { watchChats } from '../data/room-watch';
import { chatsKeys, useChats, useChatsUnread } from '../data/use-chats';
import { useConversations } from '../data/use-conversations';
import { groupKeys } from '../data/use-groups';

import { EXPLORE_PATH } from './chat-paths';
import { askingEntries, chatEntries, roomsOf, withAsking } from './inbox.build';
import type { InboxReady, InboxRouteInput, InboxToast, InboxViewModel } from './inbox.types';
import { useKeptFilter } from './kept-filter';
import { NewChatContext } from './new-chat-start';
import { useAddedNotice } from './use-added-notice';

const NO_CHATS = [] as const;

// SCR-messages
export function useInboxViewModel(input: InboxRouteInput): InboxViewModel {
  const { me, source: meSource } = useMe();
  const queryClient = useQueryClient();
  const router = useRouter();
  const online = useIsOnline();

  // While the list is on screen it hears of what is new in groups that are not open.
  const appFocused = useAppFocused();
  const inFront = useIsFocused();
  useEffect(
    () => (appFocused && inFront ? watchChats(queryClient) : undefined),
    [appFocused, inFront, queryClient],
  );

  const startNewChat = useContext(NewChatContext);
  const [toast, setToast] = useState<InboxToast | null>(null);
  const [zone] = useState(() => push.deviceTimezone());

  const [filter, setFilter] = useKeptFilter();
  const chats = useChats(filter);
  // Who asks stands with the direct messages; the server lists them apart.
  const takesAsking = filter === 'all' || filter === 'dm';
  const asking = useConversations('requests', { enabled: takesAsking });

  // The inbox renders only for a signed-in viewer whose onboarding is done (guard row 8).
  const invited = useChatsUnread()?.invitations ?? 0;

  // A chat that is opened by its address or from a page shows its row: a filter that hides it gives way.
  const { selectedId, selectedKind } = input;
  const filterNow = useRef(filter);
  useEffect(() => {
    filterNow.current = filter;
  });
  useEffect(() => {
    if (selectedId === null || selectedKind === null) return;
    if (filterNow.current !== 'all' && filterNow.current !== selectedKind) setFilter('all');
  }, [selectedId, selectedKind, setFilter]);

  const onFilter = useCallback(
    (next: ChatsFilter) => {
      setFilter(next);
      // The open chat is not of this kind: nobody's chat stays on screen beside a list without it.
      if (selectedKind === null || next === 'all' || next === selectedKind) return;
      const path: string = CHATS_PATH;
      assertRouterPath(path);
      router.replace(path);
    },
    [setFilter, selectedKind, router],
  );

  const isDmOpen = me?.flags.dmsOpen.enabled ?? null;

  const showError = useCallback((code: ErrorCode) => {
    setToast((previous) => ({ seq: (previous?.seq ?? 0) + 1, code }));
  }, []);

  const { rows: askingItems, askers } = useMemo(
    () => askingEntries(asking.data?.pages),
    [asking.data?.pages],
  );
  const chatItems = useMemo(() => chatEntries(chats.query.data), [chats.query.data]);
  const hasOlderChats = chats.query.data != null && chats.query.data.nextCursor !== null;
  const items = useMemo(
    () => withAsking(chatItems, takesAsking ? askingItems : NO_CHATS, hasOlderChats),
    [chatItems, askingItems, takesAsking, hasOlderChats],
  );

  // "Send in a message" arrives at /messages?share=1: the parameter goes at once, so a reload does not
  // open the sheet again; the pending item opens it at the people.
  const shareArrived = input.share && isDmOpen !== null;
  const dmsNow = useRef(isDmOpen);
  useEffect(() => {
    dmsNow.current = isDmOpen;
  });
  useEffect(() => {
    if (!shareArrived) return;
    router.setParams({ share: undefined });
    const item = peekPendingShare();
    if (item === null) return;
    if (dmsNow.current !== true) {
      clearPendingShare();
      showError('dms_paused');
      return;
    }
    startNewChat?.(item);
  }, [shareArrived, router, showError, startNewChat]);

  const { refetch: refetchAsking, fetchNextPage, hasNextPage, isFetching } = asking;
  const { refetch: refetchChats } = chats.query;

  const onRefresh = useCallback(() => {
    void refetchChats();
    if (takesAsking) void refetchAsking();
    void queryClient.refetchQueries({ queryKey: chatsKeys.unread(), type: 'active' });
    void queryClient.refetchQueries({ queryKey: groupKeys.invitations(), type: 'active' });
  }, [takesAsking, refetchAsking, refetchChats, queryClient]);

  const { query: chatsQuery, more, loadMore } = chats;
  const onEndReached = useCallback(() => {
    loadMore();
    if (takesAsking && hasNextPage && !isFetching) void fetchNextPage();
  }, [loadMore, takesAsking, hasNextPage, isFetching, fetchNextPage]);
  const added = useAddedNotice(me === null ? null : (chatsQuery.data?.addedByFollowsAt ?? null));
  const loaded = chatsQuery.data !== undefined;
  // A kind that is not there yet waits, or says that it failed, in the list's own place: the page and
  // its filters stay. The page itself waits only for the first list of all.
  const [hasBegun, setHasBegun] = useState(false);
  if (loaded && !hasBegun) setHasBegun(true);
  // Nobody is left out in silence: without those who ask the list is neither whole nor empty.
  const hasFailedAsking = takesAsking && (asking.isError || asking.isFetchNextPageError);
  const isWaitingForAsking = takesAsking && asking.isPending;
  const chatsStatus: InboxReady['chats']['list']['status'] =
    chatsQuery.data === undefined
      ? chatsQuery.isError
        ? 'moreFailed'
        : 'loading'
      : more === 'loading' || chatsQuery.isPlaceholderData || asking.isFetchingNextPage
        ? 'loadingMore'
        : more === 'error' || hasFailedAsking
          ? 'moreFailed'
          : isWaitingForAsking
            ? items.length === 0
              ? 'loading'
              : 'loadingMore'
            : hasOlderChats || (takesAsking && hasNextPage)
              ? 'ready'
              : 'end';
  const onRetryChats = useCallback(() => {
    if (!loaded) void refetchChats();
    else if (more === 'error') loadMore();
    if (hasFailedAsking) void (hasNextPage ? fetchNextPage() : refetchAsking());
  }, [
    loaded,
    more,
    loadMore,
    refetchChats,
    hasFailedAsking,
    hasNextPage,
    fetchNextPage,
    refetchAsking,
  ]);
  const sources = [...(hasBegun ? [] : [querySource(chatsQuery)]), meSource];
  if (me === null) {
    // Signed in, so Me arrives; until then the frame waits, or shows why it cannot load.
    const waiting = viewStateOf(sources, () => undefined, online);
    return waiting.status === 'ready' ? { status: 'loading' } : waiting;
  }
  const state = viewStateOf(
    sources,
    () => ({
      chats: {
        filter,
        onFilter,
        list: {
          items,
          status: chatsStatus,
          onEndReached,
          onRetryMore: onRetryChats,
        },
      },
      askers,
      invitations: null,
      added,
      rooms: roomsOf(chatsQuery.data),
      invited,
      zone,
      dmsOpen: me.flags.dmsOpen,
      selectedId,
      inboxHref: CHATS_PATH,
      exploreHref: EXPLORE_PATH,
      onRefresh,
      toast,
    }),
    online,
  );
  // A refresh is a refetch of the loaded pages, not the next page.
  return state.status === 'ready' ? { ...state, refreshing: chatsQuery.isRefetching } : state;
}
