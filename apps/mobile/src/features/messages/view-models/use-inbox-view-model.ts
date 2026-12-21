import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, SharedItem, UnreadMessageCounts } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { liveKeys } from '@/lib/realtime/query-keys';
import { assertRouterPath } from '@/lib/router-path';
import {
  addressPendingShare,
  clearPendingShare,
  peekPendingShare,
  rememberRecipient,
} from '@/lib/share-handoff';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { fetchConversationLookup } from '../data/use-conversation-lookup';
import { useConversations } from '../data/use-conversations';
import { useRecipientSearch } from '../data/use-recipient-search';
import { useUnreadMessageCounts } from '../data/use-unread-message-counts';

import {
  PICKER_DEBOUNCE_MS,
  conversationEntries,
  normalizePickerQuery,
  pagedStatus,
  pickOutcome,
  pickerResults,
  pickerStatus,
  recentRecipients,
  sharingRef,
} from './inbox.build';
import type { InboxRouteInput, InboxToast, InboxViewModel } from './inbox.types';

type PickerState = { open: boolean; sharing: SharedItem | null };

const PICKER_CLOSED: PickerState = { open: false, sharing: null };
const NO_COUNTS: UnreadMessageCounts = { messages: 0, requests: 0 };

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

  const [picker, setPicker] = useState<PickerState>(PICKER_CLOSED);
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [toast, setToast] = useState<InboxToast | null>(null);
  const lookupBusy = useRef(false);

  const list = useConversations(input.box);
  // The picker's recent people come from the inbox; on Requests it is fetched only while the picker
  // is open. On the inbox this observer shares the list's query.
  const inboxList = useConversations('inbox', {
    enabled: input.box === 'requests' && picker.open,
  });
  const inboxPages = (input.box === 'inbox' ? list : inboxList).data?.pages;

  // The inbox and Requests render only for a signed-in viewer whose onboarding is done (guard row 8).
  const counts = useUnreadMessageCounts({ enabled: true }) ?? NO_COUNTS;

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
  }, []);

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
  const items = useMemo(() => conversationEntries(list.data?.pages), [list.data?.pages]);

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
  }, [shareArrived, router, showError, resetQuery]);

  const onNewMessage = useCallback(() => {
    setPicker({ open: true, sharing: null });
    resetQuery();
  }, [resetQuery]);

  const onClose = useCallback(() => {
    if (latest.current.picker.sharing !== null) clearPendingShare();
    setPicker(PICKER_CLOSED);
    resetQuery();
  }, [resetQuery]);

  const onQueryChange = useCallback((text: string) => {
    setRawQuery(text);
  }, []);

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
    [queryClient, router, showError, resetQuery],
  );

  const { refetch, fetchNextPage, hasNextPage, isFetching } = list;

  const onRefresh = useCallback(() => {
    void refetch();
    void queryClient.refetchQueries({ queryKey: liveKeys.unreadCounts(), type: 'active' });
  }, [refetch, queryClient]);

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);

  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  const status = pagedStatus(list);
  const sources = [querySource(list), meSource];
  if (me === null) {
    // Signed in, so Me arrives; until then the frame waits, or shows why it cannot load.
    const waiting = viewStateOf(sources, () => undefined, online);
    return waiting.status === 'ready' ? { status: 'loading' } : waiting;
  }
  const state = viewStateOf(
    sources,
    () => ({
      box: input.box,
      conversations: { items, status, onEndReached, onRetryMore },
      counts,
      dmsOpen: me.flags.dmsOpen,
      selectedId: input.selectedId,
      picker: {
        open: picker.open,
        sharing: sharingRef(picker.sharing),
        recent,
        results,
        status: pickerStatus(pickerQuery, search.status, search.users.length),
        onQueryChange,
        onPick,
        onClose,
      },
      inboxHref: '/messages',
      requestsHref: '/messages/requests',
      onNewMessage,
      onRefresh,
      toast,
    }),
    online,
  );
  // A refresh is a refetch of the loaded pages, not the next page.
  return state.status === 'ready' ? { ...state, refreshing: list.isRefetching } : state;
}
