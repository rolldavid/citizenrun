import { MESSAGE_BODY_MAX_CODE_POINTS, newId } from '@citizenrun/shared';
import type {
  ConversationLookup,
  ConversationView,
  MessageInput,
  MessageView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CHATS_PATH, CHAT_REQUESTS_PATH, dmPath } from '@/lib/chat-paths';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import { useAppFocused } from '@/lib/app-activity';
import { liveThread } from '@/lib/realtime';
import { pageReads } from '@/lib/realtime/page-reads-holder';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';
import { liveKeys } from '@/lib/realtime/query-keys';
import { assertRouterPath } from '@/lib/router-path';
import { holdSession } from '@/lib/session-generation';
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
import { storage } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type { PickOutcome } from '@/platform/upload';

import { useConversationActions } from '../data/use-conversation-actions';
import { useConversationLookup } from '../data/use-conversation-lookup';
import { useMessagePhoto } from '../data/use-message-photo';
import type { PhotoToast } from '../data/use-message-photo';
import {
  invalidateConversationLists,
  useLocalSends,
  useSendMessage,
} from '../data/use-send-message';
import type { LocalSend, LocalSendState } from '../data/use-send-message';
import { useStartConversation } from '../data/use-start-conversation';
import { useConversation, useThreadMessages } from '../data/use-thread';

import { pagedStatus, sharingRef, userEntryFor } from './inbox.build';
import {
  composerState,
  confirmedMessages,
  parseThreadRoute,
  readCandidate,
  refusalFrom,
  seenMessageIdFor,
  shareDecision,
  threadMessages,
  unverifiedCandidateOf,
} from './thread.build';
import type { ComposerState, ThreadBinders } from './thread.build';
import type { ThreadReady, ThreadToast, ThreadViewModel } from './thread.types';

/** An unsent text is written this long after typing stops (L-optimistic-send). */
export const DRAFT_WRITE_DELAY_MS = 500;

type ToastInput =
  | { kind: 'photoOnly' }
  | Omit<Extract<ThreadToast, { kind: 'upload' }>, 'seq'>
  | Omit<Extract<ThreadToast, { kind: 'error' }>, 'seq'>;

/** The state of one thread on screen; all of it starts again when the route's id changes. */
type ThreadLocal = {
  routeId: string;
  revealed: ReadonlySet<string>;
  toast: ThreadToast | null;
  answering: 'accept' | 'decline' | null;
  sharing: SharedItem | null;
  initialNewestId: string | null; // null until the first ready render of this thread
  toastSeq: number; // the last toast's seq; it keeps rising across threads, so a toast is never taken for one already shown
};

type PendingDraft = {
  conversationId: string;
  text: string;
  isSameSession: () => boolean; // the one it was typed in
};

const NO_IDS: ReadonlySet<string> = new Set();

function draftKey(conversationId: string): `draft:message:${string}` {
  return `draft:message:${conversationId}`;
}

function readDraft(conversationId: string | null): string {
  return conversationId === null ? '' : (storage.get(draftKey(conversationId))?.text ?? '');
}

function writeDraft({ conversationId, text, isSameSession }: PendingDraft): void {
  if (!isSameSession()) return;
  if (text === '') {
    storage.remove(draftKey(conversationId));
    return;
  }
  storage.set(draftKey(conversationId), { text, savedAt: new Date().toISOString() });
}

function freshThread(routeId: string, toastSeq: number): ThreadLocal {
  return {
    routeId,
    revealed: NO_IDS,
    toast: null,
    answering: null,
    sharing: null,
    initialNewestId: null,
    toastSeq,
  };
}

/** Replaces the route with a path built here. */
function replaceWith(router: ReturnType<typeof useRouter>, path: string): void {
  assertRouterPath(path);
  router.replace(path);
}

function nothing(): void {
  // Nothing to retry: the route names no thread.
}

/** The values the callbacks read, as of the last render. */
type Latest = {
  conversationId: string | null;
  conversation: ConversationView | null;
  confirmed: readonly MessageView[];
  local: readonly LocalSendState[];
  appFocused: boolean;
  composer: ComposerState;
  sharing: SharedItem | null;
  otherId: string | null;
};

// SCR-messages-id
export function useThreadViewModel(routeId: string): ThreadViewModel {
  const route = useMemo(() => parseThreadRoute(routeId), [routeId]);
  const { me, source: meSource } = useMe();
  const online = useIsOnline();
  const appFocused = useAppFocused();
  const client = useQueryClient();
  const router = useRouter();

  const conversationId = route.kind === 'conversation' ? route.id : null;
  const newPairUserId = route.kind === 'newPair' ? route.userId : null;
  const conversationQuery = useConversation(conversationId);
  const messagesQuery = useThreadMessages(conversationId);
  const lookup = useConversationLookup(newPairUserId);

  const conversation: ConversationView | null =
    conversationId === null ? null : (conversationQuery.data ?? null);
  const lookupData: ConversationLookup | undefined = lookup.data;
  const other: UserSummary | null =
    conversation?.other ?? (newPairUserId === null ? null : recipientFor(newPairUserId));
  const startMode: ConversationLookup['startMode'] =
    conversation === null ? (lookupData?.startMode ?? null) : null;

  // A new pair whose lookup answers a conversation opens that conversation's thread.
  const foundId = newPairUserId === null ? null : (lookupData?.conversation?.id ?? null);
  useEffect(() => {
    if (foundId === null) return;
    replaceWith(router, dmPath(foundId));
  }, [foundId, router]);

  const local = useLocalSends({ conversationId, recipientId: other?.id ?? null });
  const sender = useSendMessage(conversationId ?? '');
  const starter = useStartConversation();

  const actions = useConversationActions(conversationId);
  const report = useReportFlow();
  const block = useBlockFlow();

  // Per-thread state, started again when the route's id changes.
  const [stored, setStored] = useState<ThreadLocal>(() => freshThread(routeId, 0));
  const updateThread = useCallback(
    (change: (current: ThreadLocal) => ThreadLocal) => {
      setStored((current) => (current.routeId === routeId ? change(current) : current));
    },
    [routeId],
  );

  // A new seq is a new toast.
  const showToast = useCallback(
    (input: ToastInput) => {
      updateThread((current) => {
        const toast: ThreadToast = { ...input, seq: current.toastSeq + 1 };
        return { ...current, toast, toastSeq: toast.seq };
      });
    },
    [updateThread],
  );
  const showPhotoToast = useCallback(
    (toast: PhotoToast) => {
      showToast(toast);
    },
    [showToast],
  );
  const showFailure = useCallback(
    (error: unknown) => {
      showToast({ kind: 'error', code: failureCode(readApiFailure(error)) });
    },
    [showToast],
  );
  const photo = useMessagePhoto(showPhotoToast);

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

  const pages = messagesQuery.data?.pages;
  const confirmed = useMemo(() => confirmedMessages(pages), [pages]);
  const newestConfirmedId = confirmed[confirmed.length - 1]?.id ?? null;

  const suspended = me?.status === 'suspended';
  const dmsOpen = me?.flags.dmsOpen ?? { enabled: true, message: null };
  const uploadsOpen = me?.flags.uploadsOpen.enabled ?? false;
  const composer = composerState({
    suspended,
    dmsOpen,
    uploadsOpen,
    conversation,
    startMode,
    refusal: refusalFrom(local),
  });

  const hasData =
    me !== null &&
    (route.kind === 'conversation'
      ? conversationQuery.data !== undefined && messagesQuery.data !== undefined
      : route.kind === 'newPair' &&
        lookupData !== undefined &&
        lookupData.conversation === null &&
        other !== null);

  // The thread's state: started again for a new route id; at its first ready render, what is already
  // there is history, which never animates.
  const base = stored.routeId === routeId ? stored : freshThread(routeId, stored.toastSeq);
  const initialNewestId = base.initialNewestId ?? newestConfirmedId ?? '';
  const thread = hasData && base.initialNewestId === null ? { ...base, initialNewestId } : base;
  if (thread !== stored) setStored(thread);

  // The values the callbacks read; written after each render.
  const latest = useRef<Latest>({
    conversationId,
    conversation,
    confirmed,
    local,
    appFocused,
    composer,
    sharing: thread.sharing,
    otherId: other?.id ?? null,
  });
  useEffect(() => {
    latest.current = {
      conversationId,
      conversation,
      confirmed,
      local,
      appFocused,
      composer,
      sharing: thread.sharing,
      otherId: other?.id ?? null,
    };
  });

  // The item the picker handed to this thread, taken once at its first ready render.
  const shareTakenFor = useRef<string | null>(null);
  const takenShare = useRef<SharedItem | null>(null);
  const composerMode = composer.mode;
  useEffect(() => {
    if (!hasData || shareTakenFor.current === routeId) return;
    shareTakenFor.current = routeId;
    // Taken from the hand-over module, an outside store, then shown.
    takenShare.current = takePendingShare(
      conversationId === null ? { userId: newPairUserId ?? '' } : { conversationId },
    );
    const decision = shareDecision(takenShare.current, {
      conversation,
      startMode,
      mode: composerMode,
    });
    takenShare.current = null;
    const keep = decision.keep;
    if (keep !== null) updateThread((current) => ({ ...current, sharing: keep }));
    if (decision.toastCode !== null) showToast({ kind: 'error', code: decision.toastCode });
  }, [
    hasData,
    routeId,
    conversationId,
    newPairUserId,
    conversation,
    startMode,
    composerMode,
    updateThread,
    showToast,
  ]);

  // The read marker (E-MSG-09): the newest message of the other member, once it is on screen while
  // the app and this screen have focus. A failed call is tried again at the next change.
  const visibleIds = useRef<ReadonlySet<string>>(NO_IDS);
  const lastReadSent = useRef<string | null>(null);
  const screenFocused = useRef(false);
  useEffect(() => {
    visibleIds.current = NO_IDS;
    lastReadSent.current = null;
  }, [routeId]);

  const markRead = actions.markRead;
  const maybeMarkRead = useCallback(() => {
    const current = latest.current;
    if (!current.appFocused || !screenFocused.current) return;
    const candidate = readCandidate(current.conversation, current.confirmed, visibleIds.current);
    if (candidate === null || candidate === lastReadSent.current) return;
    lastReadSent.current = candidate;
    markRead(candidate).catch(() => {
      if (lastReadSent.current === candidate) lastReadSent.current = null;
    });
  }, [markRead]);

  useEffect(() => {
    maybeMarkRead();
  }, [confirmed, conversation, appFocused, maybeMarkRead]);

  const onVisibleChange = useCallback(
    (visibleMessageIds: readonly string[]) => {
      visibleIds.current = new Set(visibleMessageIds);
      if (conversationId !== null) {
        const parts = pageReads();
        if (parts !== null) parts.showMessages(client, conversationId, visibleMessageIds);
        else
          loadPageReads().then(
            ({ showMessages }) => {
              if (latest.current.conversationId === conversationId)
                showMessages(client, conversationId, [...visibleIds.current]);
            },
            () => undefined,
          );
      }
      maybeMarkRead();
    },
    [client, conversationId, maybeMarkRead],
  );

  // The open thread (L-realtime-dispatch): while this screen is the one in front, the poll and the
  // push filter apply to its conversation.
  useFocusEffect(
    useCallback(() => {
      screenFocused.current = true;
      if (conversationId !== null) liveThread.set(conversationId);
      maybeMarkRead();
      return () => {
        screenFocused.current = false;
        if (conversationId !== null && liveThread.get() === conversationId) liveThread.set(null);
      };
    }, [conversationId, maybeMarkRead]),
  );

  // The draft: written 500 ms after typing stops, and at once when the thread goes.
  const pendingDraft = useRef<PendingDraft | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writePending = useCallback(() => {
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    const pending = pendingDraft.current;
    pendingDraft.current = null;
    if (pending !== null) writeDraft(pending);
  }, []);
  useEffect(() => writePending, [routeId, writePending]);

  const onDraftChange = useCallback(
    (text: string) => {
      if (conversationId === null) return;
      pendingDraft.current = { conversationId, text, isSameSession: holdSession() };
      if (draftTimer.current !== null) clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(writePending, DRAFT_WRITE_DELAY_MS);
    },
    [conversationId, writePending],
  );

  // What is typed and not sent, also what is not written yet, for each bar as it is drawn.
  const readUnsent = useCallback((): string => {
    const pending = pendingDraft.current;
    return pending !== null && pending.conversationId === conversationId && pending.isSameSession()
      ? pending.text
      : readDraft(conversationId);
  }, [conversationId]);

  const handOff = photo.handOff;
  const pick = photo.pick;
  const removePhoto = photo.remove;
  const attachment = photo.attachment;
  const attachmentRef = useRef(attachment);
  useEffect(() => {
    attachmentRef.current = attachment;
  });

  const onSend = useCallback(
    (text: string) => {
      const current = latest.current;
      const held = attachmentRef.current;
      if (current.composer.mode !== 'open' || current.otherId === null) return;
      const body = text.trim();
      if (held !== null && held.status !== 'ready') return;
      if (body === '' && held === null && current.sharing === null) return;
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      const id = newId(); // once per tap, kept for every retry
      const hand = held === null ? null : handOff(id);
      const shared = hand === null ? sharingRef(current.sharing) : null;
      const input: MessageInput = {
        id,
        ...(body === '' ? {} : { body }),
        ...(hand === null ? {} : { uploadKey: hand.uploadKey }),
        ...(shared === null ? {} : { shared }),
      };
      const variables: LocalSend = {
        conversationId: current.conversationId,
        recipientId: current.otherId,
        input,
        local: {
          photo: hand === null ? null : { uri: hand.uri, width: hand.width, height: hand.height },
          sharing: hand === null ? current.sharing : null,
        },
      };
      if (current.conversationId === null) starter.start(variables);
      else sender.send(variables);
      updateThread((state) => ({ ...state, sharing: null }));
    },
    [handOff, sender, starter, updateThread],
  );

  const onPickPhoto = useCallback(() => {
    if (!latest.current.composer.canAttachPhoto) return;
    updateThread((current) => ({ ...current, sharing: null }));
    // At once, inside the press: the web picker needs the person's gesture.
    pick();
  }, [pick, updateThread]);

  // On a computer a photo can be dropped on the thread or pasted into it as well. A thread that takes
  // words alone takes neither, and a file dropped there does not carry the page away.
  const takePhoto = photo.take;
  const onDrop = useCallback(
    (outcome: PickOutcome) => {
      if (!latest.current.composer.canAttachPhoto) return;
      updateThread((current) => ({ ...current, sharing: null }));
      takePhoto(outcome);
    },
    [takePhoto, updateThread],
  );
  // A thread under another one in the stack stays drawn: the one in front alone hears of files.
  const inFront = useIsFocused();
  const { dragging } = upload.useFileDrop({
    enabled: inFront && hasData && composer.canAttachPhoto,
    onDrop,
    pastes: true,
    guards: inFront,
  });

  const onRemoveAttachment = useCallback(() => {
    if (attachmentRef.current !== null) {
      removePhoto();
      return;
    }
    updateThread((current) => ({ ...current, sharing: null }));
  }, [removePhoto, updateThread]);

  const setAnswering = useCallback(
    (answering: ThreadLocal['answering']) => {
      updateThread((current) => ({ ...current, answering }));
    },
    [updateThread],
  );

  const { accept, decline, setMuted, deleteConversation, removeMessage } = actions;

  const onAccept = useCallback(() => {
    setAnswering('accept');
    accept()
      .catch(showFailure)
      .finally(() => {
        setAnswering(null);
      });
  }, [accept, setAnswering, showFailure]);

  const onDecline = useCallback(() => {
    setAnswering('decline');
    decline().then(
      () => {
        // Declining removes it from Requests and tells the sender nothing.
        replaceWith(router, CHAT_REQUESTS_PATH);
      },
      (error: unknown) => {
        showFailure(error);
        setAnswering(null);
      },
    );
  }, [decline, router, setAnswering, showFailure]);

  const onToggleMute = useCallback(() => {
    const current = latest.current.conversation;
    if (current === null) return;
    setMuted(!current.muted).catch(showFailure);
  }, [setMuted, showFailure]);

  const onDeleteConversation = useCallback(() => {
    deleteConversation().then(() => {
      replaceWith(router, CHATS_PATH);
    }, showFailure);
  }, [deleteConversation, router, showFailure]);

  const openReport = report.onOpen;
  const bind = useMemo<ThreadBinders>(
    () => ({
      // Only the hook whose key holds the failed mutation finds it.
      retry: (id) => {
        sender.retry(id);
        starter.retry(id);
      },
      discard: (id) => {
        sender.discard(id);
        starter.discard(id);
      },
      reveal: (id) => {
        updateThread((current) => ({ ...current, revealed: new Set([...current.revealed, id]) }));
      },
      remove: (id) => {
        removeMessage(id).catch(showFailure);
      },
      report: (id) => {
        openReport({ type: 'message', id });
      },
    }),
    [sender, starter, updateThread, removeMessage, showFailure, openReport],
  );

  const { refetch: refetchConversation } = conversationQuery;
  const { refetch: refetchMessages } = messagesQuery;
  const { refetch: refetchLookup } = lookup;
  const onRefresh = useCallback(() => {
    if (latest.current.conversationId === null) {
      void refetchLookup();
      return;
    }
    void refetchConversation();
    void refetchMessages();
  }, [refetchConversation, refetchMessages, refetchLookup]);

  const { fetchNextPage, hasNextPage, isFetching } = messagesQuery;
  const messagesStatus = conversationId === null ? 'end' : pagedStatus(messagesQuery);
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching && messagesStatus !== 'moreFailed') void fetchNextPage();
  }, [hasNextPage, isFetching, messagesStatus, fetchNextPage]);
  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  if (route.kind === 'invalid') return { status: 'error', code: 'not_found', onRetry: nothing };

  const sources: QuerySource[] =
    route.kind === 'conversation'
      ? [querySource(conversationQuery), querySource(messagesQuery), meSource]
      : [querySource(lookup), meSource];
  const viewerId = me?.id ?? null;

  const state = viewStateOf(sources, () => undefined, online);
  if (state.status !== 'ready') return state;
  if (route.kind === 'newPair') {
    // The lookup found the pair's conversation: the route is being replaced.
    if (lookupData?.conversation != null) return { status: 'loading' };
    if (other === null && me !== null) {
      return { status: 'error', code: 'not_found', onRetry: nothing };
    }
  }
  if (viewerId === null || other === null) return { status: 'loading' };
  const data: ThreadReady = {
    conversation,
    other: userEntryFor(other),
    startMode,
    messages: {
      items: threadMessages({
        confirmed,
        local,
        initialNewestId,
        revealed: thread.revealed,
        viewerId,
        conversationId: conversationId ?? '',
        bind,
      }),
      status: messagesStatus,
      onEndReached,
      onRetryMore,
    },
    seenMessageId: seenMessageIdFor(conversation, confirmed),
    composer: {
      ...composer,
      readDraft: readUnsent,
      attachment,
      dragging,
      sharing: thread.sharing,
      onDraftChange,
      onPickPhoto,
      onRetryAttachment: photo.retry,
      onRemoveAttachment,
      onSend,
      onAccept,
      onDecline,
      answering: thread.answering,
    },
    muted: conversation?.muted ?? false,
    unverifiedCandidate: unverifiedCandidateOf(conversation),
    zone,
    onToggleMute,
    onDeleteConversation,
    onVisibleChange,
    toast: thread.toast,
    report,
    block,
    onRefresh,
  };
  const refreshing =
    route.kind === 'conversation'
      ? conversationQuery.isRefetching || messagesQuery.isRefetching
      : lookup.isRefetching;
  return { status: 'ready', data, refreshing, stale: state.stale };
}
