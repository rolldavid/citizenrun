import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { assertRouterPath } from '@/lib/router-path';
import {
  addressPendingShare,
  clearPendingShare,
  peekPendingShare,
  rememberRecipient,
} from '@/lib/share-handoff';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import type { ChatsFilter, ChatsUnread } from '../data/chat-types';
import { chatsKeys, useChats, useChatsUnread } from '../data/use-chats';
import { fetchConversationLookup } from '../data/use-conversation-lookup';
import { useConversations } from '../data/use-conversations';
import { useRecipientSearch } from '../data/use-recipient-search';

import { CHATS_PATH, CHAT_REQUESTS_PATH, EXPLORE_PATH } from './chat-paths';
import {
  PICKER_DEBOUNCE_MS,
  chatEntries,
  conversationEntries,
  normalizePickerQuery,
  pagedStatus,
  pickOutcome,
  pickerResults,
  pickerStatus,
  recentRecipients,
  sharingRef,
} from './inbox.build';
import type { InboxReady, InboxRouteInput, InboxToast, InboxViewModel } from './inbox.types';
import { useKeptFilter } from './kept-filter';
import { PICKER_CLOSED, usePickerHold } from './picker-hold';

const NO_COUNTS: Pick<ChatsUnread, 'requests' | 'invitations'> = { requests: 0, invitations: 0 };

/** The code a failed lookup shows: the API's, or 'internal' when the error carries none. */
function lookupErrorCode(error: unknown): ErrorCode {
  return error instanceof ApiError ? error.code : 'internal';
}

// SCR-messages, SCR-messages-requests
export function useInboxViewModel(input: InboxRouteInput): InboxViewModel {
  const { me, source: meSource } = useMe();
  const queryClient = useQueryClient();
  const router = useRouter();
  const online = useIsOnline();

  const { picker, setPicker, text: rawQuery, setText: setRawQuery } = usePickerHold(input.box);
  const [debouncedQuery, setDebouncedQuery] = useState(rawQuery);
  const [toast, setToast] = useState<InboxToast | null>(null);
  const [zone] = useState(() => push.deviceTimezone());
  const lookupBusy = useRef(false);

  const isInbox = input.box === 'inbox';
  const [filter, setFilter] = useKeptFilter();
  const chats = useChats(filter, { enabled: isInbox });
  const requests = useConversations('requests', { enabled: !isInbox });
  // The picker's recent people are asked for only while it is open.
  const inboxPages = useConversations('inbox', { enabled: picker.open }).data?.pages;

  // The inbox and Requests render only for a signed-in viewer whose onboarding is done (guard row 8).
  const counts = useChatsUnread() ?? NO_COUNTS;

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

  const pickerQuery = normalizePickerQuery(debouncedQuery);
  const search = useRecipientSearch(picker.open ? pickerQuery : null);

  const viewerId = me?.id ?? null;
  const dmsOpen = me?.flags.dmsOpen ?? null;

  const showError = useCallback((code: ErrorCode) => {
    setToast((previous) => ({ seq: (previous?.seq ?? 0) + 1, code }));
  }, []);

  const resetQuery = useCallback(() => {
    setRawQuery('');
    setDebouncedQuery('');
  }, [setRawQuery]);

  // The search waits until the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(rawQuery);
    }, PICKER_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [rawQuery]);

  const recent = useMemo(
    () => (viewerId === null ? [] : recentRecipients(inboxPages, viewerId)),
    [inboxPages, viewerId],
  );
  const results = useMemo(
    () => (viewerId === null ? [] : pickerResults(search.users, viewerId)),
    [search.users, viewerId],
  );
  const requestItems = useMemo(
    () => conversationEntries(requests.data?.pages),
    [requests.data?.pages],
  );
  const chatItems = useMemo(() => chatEntries(chats.query.data), [chats.query.data]);

  // The latest values for the callbacks, which must stay stable.
  const latest = useRef({ picker, recent, results, dmsOpen });
  useEffect(() => {
    latest.current = { picker, recent, results, dmsOpen };
  });

  // A failed search shows its toast once per failure.
  const lastSearchStatus = useRef(search.status);
  useEffect(() => {
    const previous = lastSearchStatus.current;
    lastSearchStatus.current = search.status;
    if (search.status === 'error' && previous !== 'error') {
      showError(search.errorCode ?? 'internal');
    }
  }, [search.status, search.errorCode, showError]);

  // "Send in a message" arrives at /messages?share=1: the parameter goes at once, so a reload does not
  // open the picker again; the pending item opens the picker in sharing mode.
  const shareArrived = input.share && dmsOpen !== null;
  useEffect(() => {
    const flag = latest.current.dmsOpen;
    if (!shareArrived || flag === null) return;
    router.setParams({ share: undefined });
    const item = peekPendingShare();
    if (item === null) return;
    if (!flag.enabled) {
      clearPendingShare();
      showError('dms_paused');
      return;
    }
    setPicker({ open: true, sharing: item });
    resetQuery();
  }, [shareArrived, router, showError, setPicker, resetQuery]);

  const onNewMessage = useCallback(() => {
    setPicker({ open: true, sharing: null });
    resetQuery();
  }, [setPicker, resetQuery]);

  const onClose = useCallback(() => {
    if (latest.current.picker.sharing !== null) clearPendingShare();
    setPicker(PICKER_CLOSED);
    resetQuery();
  }, [setPicker, resetQuery]);

  const onPick = useCallback(
    (userId: string) => {
      if (lookupBusy.current) return;
      lookupBusy.current = true;
      const { recent: shownRecent, results: shownResults } = latest.current;
      const entry = [...shownRecent, ...shownResults].find((each) => each.user.id === userId);
      if (entry !== undefined) rememberRecipient(entry.user);
      void fetchConversationLookup(queryClient, userId)
        .then(
          (lookup) => {
            const outcome = pickOutcome(lookup, userId);
            if (outcome.kind === 'refuse') {
              showError(outcome.code);
              return;
            }
            if (latest.current.picker.sharing !== null) addressPendingShare(outcome.target);
            // Closed without clearing the share, so the thread can take it.
            setPicker(PICKER_CLOSED);
            resetQuery();
            const href = outcome.href;
            assertRouterPath(href);
            router.push(href);
          },
          (error: unknown) => {
            showError(lookupErrorCode(error));
          },
        )
        .finally(() => {
          lookupBusy.current = false;
        });
    },
    [queryClient, router, showError, setPicker, resetQuery],
  );

  const { refetch, fetchNextPage, hasNextPage, isFetching } = requests;
  const { refetch: refetchChats } = chats.query;

  const onRefresh = useCallback(() => {
    void (isInbox ? refetchChats() : refetch());
    void queryClient.refetchQueries({ queryKey: chatsKeys.unread(), type: 'active' });
  }, [isInbox, refetch, refetchChats, queryClient]);

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);

  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  const { query: chatsQuery, more, loadMore } = chats;
  const loaded = chatsQuery.data !== undefined;
  // A kind that is not there yet waits, or says that it failed, in the list's own place: the page and
  // its filters stay. The page itself waits only for the first list of all.
  const [hasBegun, setHasBegun] = useState(false);
  if (isInbox && loaded && !hasBegun) setHasBegun(true);
  const chatsStatus: InboxReady['chats']['list']['status'] =
    chatsQuery.data === undefined
      ? chatsQuery.isError
        ? 'moreFailed'
        : 'loading'
      : more === 'loading' || chatsQuery.isPlaceholderData
        ? 'loadingMore'
        : more === 'error'
          ? 'moreFailed'
          : chatsQuery.data.nextCursor === null
            ? 'end'
            : 'ready';
  const onRetryChats = useCallback(() => {
    if (loaded) loadMore();
    else void refetchChats();
  }, [loaded, loadMore, refetchChats]);
  const first = isInbox ? chatsQuery : requests;
  const sources = [...(isInbox && hasBegun ? [] : [querySource(first)]), meSource];
  if (me === null) {
    // Signed in, so Me arrives; until then the frame waits, or shows why it cannot load.
    const waiting = viewStateOf(sources, () => undefined, online);
    return waiting.status === 'ready' ? { status: 'loading' } : waiting;
  }
  const state = viewStateOf(
    sources,
    () => ({
      box: input.box,
      chats: {
        filter,
        onFilter,
        list: {
          items: chatItems,
          status: chatsStatus,
          onEndReached: loadMore,
          onRetryMore: onRetryChats,
        },
      },
      conversations: {
        items: requestItems,
        status: pagedStatus(requests),
        onEndReached,
        onRetryMore,
      },
      counts: { requests: counts.requests, invitations: counts.invitations },
      zone,
      dmsOpen: me.flags.dmsOpen,
      selectedId,
      picker: {
        open: picker.open,
        sharing: sharingRef(picker.sharing),
        recent,
        results,
        status: pickerStatus(pickerQuery, search.status, search.users.length),
        onQueryChange: setRawQuery,
        onPick,
        onClose,
      },
      inboxHref: CHATS_PATH,
      requestsHref: CHAT_REQUESTS_PATH,
      exploreHref: EXPLORE_PATH,
      onNewMessage,
      onRefresh,
      toast,
    }),
    online,
  );
  // A refresh is a refetch of the loaded pages, not the next page.
  return state.status === 'ready' ? { ...state, refreshing: first.isRefetching } : state;
}
