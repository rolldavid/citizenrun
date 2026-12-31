import type { ConversationView, UserSummary } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import { CHATS_PATH, dmPath } from '@/lib/chat-paths';
import { liveThread } from '@/lib/realtime';
import { liveKeys } from '@/lib/realtime/query-keys';
import { assertRouterPath } from '@/lib/router-path';
import { recipientFor, takePendingShare } from '@/lib/share-handoff';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import {
  invalidateConversationLists,
  useConversationActions,
} from '../data/use-conversation-actions';
import { useConversationLookup } from '../data/use-conversation-lookup';
import { useConversation } from '../data/use-thread';

import { userEntryFor } from './inbox.build';
import { mayLearnOfMe } from './may-learn';
import {
  closedComposer,
  parseThreadRoute,
  seenMessageIdFor,
  unverifiedCandidateOf,
} from './thread.build';
import type { ThreadReady, ThreadToast, ThreadViewModel } from './thread.types';
import type { FilesNotice } from './use-chat-files';
import { useOldMessages } from './use-old-messages';

/** Replaces the route with a path built here. */
function replaceWith(router: ReturnType<typeof useRouter>, path: string): void {
  assertRouterPath(path);
  router.replace(path);
}

function nothing(): void {
  // Nothing to retry or to answer here.
}

/**
 * SCR-messages-id where private chats are not open. A chat of two takes private words alone, so its
 * ordinary messages are read here and one line says that nothing can be written.
 */
export function useThreadViewModel(routeId: string): ThreadViewModel {
  const route = useMemo(() => parseThreadRoute(routeId), [routeId]);
  const { me, source: meSource } = useMe();
  const online = useIsOnline();
  const client = useQueryClient();
  const router = useRouter();

  const conversationId = route.kind === 'conversation' ? route.id : null;
  const newPairUserId = route.kind === 'newPair' ? route.userId : null;
  const conversationQuery = useConversation(conversationId);
  const lookup = useConversationLookup(newPairUserId);
  const lookupData = lookup.data;
  const conversation: ConversationView | null =
    conversationId === null ? null : (conversationQuery.data ?? null);
  const other: UserSummary | null =
    conversation?.other ?? (newPairUserId === null ? null : recipientFor(newPairUserId));
  const startMode = conversation === null ? (lookupData?.startMode ?? null) : null;

  // What the picker handed to this chat cannot go, and is not kept for another day.
  const otherId = other?.id ?? null;
  useEffect(() => {
    if (conversationId !== null) takePendingShare({ conversationId });
    if (otherId !== null) takePendingShare({ userId: otherId });
  }, [conversationId, otherId]);

  // A new pair whose lookup answers a conversation opens that conversation's thread.
  const foundId = newPairUserId === null ? null : (lookupData?.conversation?.id ?? null);
  useEffect(() => {
    if (foundId !== null) replaceWith(router, dmPath(foundId));
  }, [foundId, router]);

  // A new seq is a new toast; it keeps rising across threads.
  const [toast, setToast] = useState<ThreadToast | null>(null);
  const showToast = useCallback((input: FilesNotice) => {
    setToast((held) => ({ ...input, seq: (held?.seq ?? 0) + 1 }));
  }, []);
  const showFailure = useCallback(
    (error: unknown) => {
      showToast({ kind: 'error', code: failureCode(readApiFailure(error)) });
    },
    [showToast],
  );

  const actions = useConversationActions(conversationId);
  const report = useReportFlow();
  const block = useBlockFlow();
  // A block closes the thread once E-USR-07 has answered; the overlay shows its toast first.
  const blockStatus = block.status;
  const lastBlockStatus = useRef(blockStatus);
  useEffect(() => {
    const previous = lastBlockStatus.current;
    lastBlockStatus.current = blockStatus;
    if (blockStatus !== 'done' || previous === 'done') return;
    invalidateConversationLists(client);
    void client.invalidateQueries({ queryKey: liveKeys.unreadCounts(), refetchType: 'active' });
    replaceWith(router, CHATS_PATH);
  }, [blockStatus, client, router]);

  const [zone] = useState(() => push.deviceTimezone());
  const old = useOldMessages({
    conversationId,
    conversation,
    actions,
    mayLearn: mayLearnOfMe({ chat: null, isUnsure: false, state: conversation?.state ?? null }),
    onReport: report.onOpen,
    onNotice: showToast,
    onFailed: showFailure,
  });

  // The open thread (L-realtime-dispatch): while this screen is the one in front, the poll and the
  // push filter apply to its conversation.
  useFocusEffect(
    useCallback(() => {
      if (conversationId !== null) liveThread.set(conversationId);
      return () => {
        if (conversationId !== null && liveThread.get() === conversationId) liveThread.set(null);
      };
    }, [conversationId]),
  );

  const muted = conversation?.muted ?? false;
  const { setMuted, deleteConversation } = actions;
  const onToggleMute = useCallback(() => {
    if (conversationId !== null) setMuted(!muted).catch(showFailure);
  }, [conversationId, muted, setMuted, showFailure]);
  const onDeleteConversation = useCallback(() => {
    deleteConversation().then(() => {
      replaceWith(router, CHATS_PATH);
    }, showFailure);
  }, [deleteConversation, router, showFailure]);

  const { refetch: refetchConversation } = conversationQuery;
  const { refetch: refetchMessages } = old.query;
  const { refetch: refetchLookup } = lookup;
  const onRefresh = useCallback(() => {
    if (conversationId === null) {
      void refetchLookup();
      return;
    }
    void refetchConversation();
    void refetchMessages();
  }, [conversationId, refetchConversation, refetchMessages, refetchLookup]);

  if (route.kind === 'invalid') return { status: 'error', code: 'not_found', onRetry: nothing };
  const sources: QuerySource[] =
    route.kind === 'conversation'
      ? [querySource(conversationQuery), querySource(old.query), meSource]
      : [querySource(lookup), meSource];
  const state = viewStateOf(sources, () => undefined, online);
  if (state.status !== 'ready') return state;
  // The lookup found the pair's conversation: the route is being replaced.
  if (foundId !== null) return { status: 'loading' };
  if (other === null && me !== null && route.kind === 'newPair') {
    return { status: 'error', code: 'not_found', onRetry: nothing };
  }
  if (me === null || other === null) return { status: 'loading' };

  const data: ThreadReady = {
    conversation,
    other: userEntryFor(other),
    startMode,
    messages: {
      items: [...old.items],
      status: old.status,
      onEndReached: old.onEndReached,
      onRetryMore: old.onRetryMore,
    },
    attachments: old.attachments,
    seenMessageId: seenMessageIdFor(conversation, old.confirmed),
    composer: {
      ...closedComposer({
        suspended: me.status === 'suspended',
        dmsOpen: me.flags.dmsOpen,
        conversation,
        startMode,
      }),
      readDraft: () => '',
      attachment: null,
      dragging: false,
      sharing: null,
      onDraftChange: nothing,
      onAttach: nothing,
      onRetryAttachment: nothing,
      onRemoveAttachment: nothing,
      onSend: nothing,
      onAccept: nothing,
      answering: null,
    },
    muted,
    unverifiedCandidate: unverifiedCandidateOf(conversation),
    zone,
    onToggleMute,
    onDeleteConversation,
    onVisibleChange: old.onVisibleChange,
    toast,
    report,
    block,
    onRefresh,
  };
  const refreshing =
    route.kind === 'conversation'
      ? conversationQuery.isRefetching || old.query.isRefetching
      : lookup.isRefetching;
  return { status: 'ready', data, refreshing, stale: state.stale };
}
