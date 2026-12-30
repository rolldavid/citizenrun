import { MESSAGE_BODY_MAX_CODE_POINTS, newId } from '@citizenrun/shared';
import type { ConversationView, ErrorCode, UserSummary } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { shutOf, useAccountReport, useChatDetails } from '@/features/sealed';
import type { ChatSeal } from '@/features/sealed';
import { useMe } from '@/features/system';
import { useAppFocused } from '@/lib/app-activity';
import { CHATS_PATH, dmPath } from '@/lib/chat-paths';
import { usePrivateStanding } from '@/lib/protected-chats';
import type { ChatView, LineView, OpenChats } from '@/lib/protected-chats';
import { liveThread } from '@/lib/realtime';
import { liveKeys } from '@/lib/realtime/query-keys';
import { assertRouterPath } from '@/lib/router-path';
import { recipientFor } from '@/lib/share-handoff';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';
import { push } from '@/platform/push';

import { keepPrivateDraft, privateDraft } from '../data/private-drafts';
import { useConversationActions } from '../data/use-conversation-actions';
import { useConversationLookup } from '../data/use-conversation-lookup';
import {
  refreshSealed,
  useSealedDevice,
  useSealedList,
  useSealedNews,
  useSealedThread,
} from '../data/use-sealed-chats';
import {
  discardRefused,
  invalidateConversationLists,
  refusedSends,
  useLocalSends,
} from '../data/use-send-message';
import { useConversation } from '../data/use-thread';

import { pagedStatus, userEntryFor } from './inbox.build';
import {
  chatFor,
  linesOf,
  personNote,
  placeToMark,
  refusalCode,
  refusedFor,
  refusedEntry,
  refusedHere,
  sealedLines,
  seenText,
} from './sealed-thread.build';
import type { SealedBinders } from './sealed-thread.build';
import { composerState, parseThreadRoute, unverifiedCandidateOf } from './thread.build';
import type { ThreadReady, ThreadToast, ThreadViewModel } from './thread.types';

/** What this screen keeps of one chat; a route with another id draws it anew. */
type Local = {
  /** Where the newest line stood as the chat was first drawn. */
  openedAt: number | null;
  sentHere: ReadonlySet<string>;
  answering: 'accept' | null;
  toast: ThreadToast | null;
};
const FRESH: Local = { openedAt: null, sentHere: new Set(), answering: null, toast: null };

type Latest = {
  chat: ChatView | null;
  lines: readonly LineView[];
  otherId: string | null;
  mode: ThreadReady['composer']['mode'];
  isShut: boolean;
  appFocused: boolean;
};

const NOT_YET: Latest = {
  chat: null,
  lines: [],
  otherId: null,
  mode: 'closed',
  isShut: false,
  appFocused: false,
};

const nothing = (): void => undefined;
const NO_ACCESS: ThreadReady['attachments'] = {
  links: {},
  onBrokenLink: nothing,
  onAskVideo: () => Promise.resolve(null),
  onSaveFile: () => Promise.resolve(),
};

/** What a question to the chats failed with, in the app's own codes. */
function codeOf(error: unknown): ErrorCode {
  const { code, detail } = error as { code?: unknown; detail?: unknown };
  const named = [detail, code].flatMap((one) =>
    typeof one === 'string' ? [refusalCode(one)] : [],
  );
  return named.find((one) => one !== null) ?? failureCode(readApiFailure(error));
}

function replaceWith(router: ReturnType<typeof useRouter>, path: string): void {
  assertRouterPath(path);
  router.replace(path);
}

/** SCR-messages-id of a private chat: its texts come from this device, who it is with from the server. */
export function useSealedThreadViewModel(routeId: string, open: OpenChats): ThreadViewModel {
  const { chats, place } = open;
  const route = useMemo(() => parseThreadRoute(routeId), [routeId]);
  const conversationId = route.kind === 'conversation' ? route.id : null;
  const newPairUserId = route.kind === 'newPair' ? route.userId : null;
  const { me, source: meSource } = useMe();
  const online = useIsOnline();
  const isPaused = usePrivateStanding(me) === 'paused';
  const appFocused = useAppFocused();
  const client = useQueryClient();
  const router = useRouter();
  const [zone] = useState(() => push.deviceTimezone());
  const [local, setLocal] = useState<Local>(FRESH);
  // What the callbacks read, written after each render.
  const latest = useRef<Latest>(NOT_YET);

  useSealedNews(open);
  const device = useSealedDevice(open);
  const list = useSealedList(open);
  const conversationQuery = useConversation(conversationId);
  const lookup = useConversationLookup(newPairUserId);
  const actions = useConversationActions(conversationId);

  const conversation: ConversationView | null = conversationQuery.data ?? null;
  const other: UserSummary | null =
    conversation?.other ?? (newPairUserId === null ? null : recipientFor(newPairUserId));
  // The one person of this screen: whose name stands on it, whose chat it shows, and who is written to.
  const otherId = other?.id ?? null;
  const known = lookup.data?.conversation ?? null;
  const found = useMemo(
    () => chatFor(list.data, { id: conversationId ?? known?.id ?? null, person: otherId }),
    [list.data, conversationId, known, otherId],
  );
  const isUnsure = found.isUnsure || (known !== null && known.other.id !== otherId);
  const chat = isUnsure ? null : found.chat;
  const chatId = chat?.chat ?? null;
  const thread = useSealedThread(open, chatId);
  const otherName = other?.name ?? other?.handle ?? '';

  // Once the server knows the pair, its conversation is the address.
  const foundId =
    newPairUserId === null || isUnsure ? null : (chat?.conversation ?? known?.id ?? null);
  useEffect(() => {
    if (foundId !== null) replaceWith(router, dmPath(foundId));
  }, [foundId, router]);

  const showToast = useCallback((toast: { kind: 'error'; code: ErrorCode }) => {
    setLocal((now) => ({ ...now, toast: { ...toast, seq: (now.toast?.seq ?? 0) + 1 } }));
  }, []);
  const showFailure = useCallback(
    (error: unknown) => {
      showToast({ kind: 'error', code: codeOf(error) });
    },
    [showToast],
  );
  const leave = useCallback(() => {
    invalidateConversationLists(client);
    refreshSealed(client);
    void client.invalidateQueries({ queryKey: liveKeys.unreadCounts(), refetchType: 'active' });
    replaceWith(router, CHATS_PATH);
  }, [client, router]);

  // Blocking goes to the server as everywhere in the app, and hides the chat on this device.
  const hide = useCallback(
    (person: string) => {
      chats.block({ person, isBlocked: true }).catch(showFailure);
    },
    [chats, showFailure],
  );
  const block = useBlockFlow({ onBlocked: hide });
  const reportFlow = useReportFlow();
  const report = useAccountReport(
    useCallback(
      (id: string) =>
        otherId === null ? Promise.resolve() : chats.report({ id, person: otherId }),
      [chats, otherId],
    ),
  );
  const isOver = block.status === 'done' || report.status === 'done';
  const wasOver = useRef(isOver);
  useEffect(() => {
    if (isOver && !wasOver.current) leave();
    wasOver.current = isOver;
  }, [isOver, leave]);

  const pages = thread.data?.pages;
  const lines = useMemo(() => linesOf(pages), [pages]);
  const person = useMemo(
    () => pages?.[0]?.people.find(({ account }) => account === otherId) ?? null,
    [pages, otherId],
  );
  const openBlock = block.onOpen;
  const onBlock = useCallback(() => {
    if (other !== null) openBlock({ userId: other.id, handle: other.handle });
  }, [openBlock, other]);
  const openReport = report.onOpen;
  const onReport = useCallback(() => {
    openReport({ kind: 'person', name: otherName });
  }, [openReport, otherName]);
  const { details, onDetails, onCompare } = useChatDetails({
    chats,
    account: device.data?.account ?? null,
    other: other === null ? null : { id: other.id, name: otherName, handle: other.handle },
    person,
    onBlock,
    onReport,
    onFailed: showFailure,
  });

  const bind = useMemo<SealedBinders>(
    () => ({
      retry: (message) => {
        chats.sendAgain({ message }).catch(showFailure);
      },
      discard: (message) => {
        chats.discard({ message }).catch(showFailure);
      },
      remove: (message) => {
        if (chatId !== null) chats.remove({ chat: chatId, message }).catch(showFailure);
      },
    }),
    [chats, chatId, showFailure],
  );

  const hasLines = list.data !== undefined && (chat === null || thread.data !== undefined);
  const hasData =
    me !== null &&
    hasLines &&
    (conversationId === null ? lookup.data !== undefined : conversationQuery.data !== undefined);
  const newestPlaced = lines.reduce(
    (most, line) =>
      line.type !== 'text' || line.place !== null ? Math.max(most, line.order) : most,
    0,
  );
  const openedAt = local.openedAt ?? newestPlaced;
  if (hasData && local.openedAt === null) setLocal((now) => ({ ...now, openedAt }));

  const drawn = useMemo(
    () =>
      sealedLines({
        lines,
        conversationId: conversationId ?? '',
        openedAt,
        sentHere: local.sentHere,
        bind,
      }),
    [lines, conversationId, openedAt, local.sentHere, bind],
  );
  const notes = useMemo(() => {
    const note = personNote({ person, name: otherName, messages: drawn.messages, onCompare });
    return note === null ? drawn.notes : [...drawn.notes, note];
  }, [person, otherName, drawn, onCompare]);

  const shut = isPaused
    ? 'paused'
    : isUnsure
      ? 'unsure'
      : device.data === undefined
        ? null
        : (shutOf({
            // The first round with the server makes it a device; nothing is in the way of writing.
            device:
              device.data.state === 'new' && !device.data.hasOthers ? 'active' : device.data.state,
            chat,
            isTooOld: place === 'nextVersion' || chat?.isTooOld === true,
          }) ?? refusedHere(lines));
  const onSync = useCallback(() => {
    const path: string = CHATS_PATH;
    assertRouterPath(path);
    router.push(path);
  }, [router]);
  const seal: ChatSeal = {
    notes,
    standing: drawn.standing,
    shut: shut === null ? null : shut === 'notLinked' ? { reason: shut, onSync } : { reason: shut },
    onDetails,
    report,
    onReport,
    details,
  };

  const startMode = conversation === null ? (lookup.data?.startMode ?? null) : null;
  const plain = composerState({
    suspended: me?.status === 'suspended',
    dmsOpen: me?.flags.dmsOpen ?? { enabled: true, message: null },
    // Photos, videos and files of private chats come with a later step.
    uploadsOpen: false,
    conversation,
    startMode,
    refusal: refusedFor(lines),
  });
  // Whether it is a request is what this device knows: the server's answer may still be the one before.
  const composer: typeof plain =
    plain.mode === 'closed'
      ? plain
      : chat?.isRequest === true
        ? { ...plain, mode: 'request' }
        : { ...plain, mode: plain.mode === 'request' && chat !== null ? 'open' : plain.mode };

  useEffect(() => {
    latest.current = {
      chat,
      lines,
      otherId,
      mode: composer.mode,
      isShut: shut !== null,
      appFocused,
    };
  });

  const onSend = useCallback(
    (text: string) => {
      const { chat: own, otherId: to, mode, isShut } = latest.current;
      const body = text.trim();
      if (mode !== 'open' || isShut || to === null || body === '') return;
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      const message = newId(); // once for a press: the same id again changes nothing
      setLocal((now) => ({ ...now, sentHere: new Set([...now.sentHere, message]) }));
      const send = async (): Promise<void> => {
        const into = own?.chat ?? (await chats.chatWith({ person: to }));
        await chats.send({
          chat: into,
          message,
          content: { t: 'text', body, files: [] },
          replyTo: null,
        });
        refreshSealed(client);
      };
      send().catch(showFailure);
    },
    [chats, client, showFailure],
  );

  const ordinary = refusedSends(useLocalSends({ conversationId, recipientId: otherId }));
  const canSendAgain = composer.mode === 'open' && shut === null;
  const unsent = ordinary.map((send) =>
    refusedEntry(send, {
      viewerId: me?.id ?? '',
      conversationId: conversationId ?? '',
      retry: canSendAgain
        ? ({ variables: { input } }) => {
            discardRefused(client, input.id);
            onSend(input.body ?? '');
          }
        : null,
      discard: (message) => {
        discardRefused(client, message);
      },
    }),
  );

  const onAccept = useCallback(() => {
    const own = latest.current.chat;
    if (own === null) return;
    setLocal((now) => ({ ...now, answering: 'accept' }));
    chats
      .accept({ chat: own.chat })
      .then(() => {
        invalidateConversationLists(client);
        if (conversationId === null) return;
        void client.invalidateQueries({ queryKey: liveKeys.conversation(conversationId) });
      }, showFailure)
      .finally(() => {
        setLocal((now) => ({ ...now, answering: null }));
      });
  }, [chats, client, conversationId, showFailure]);

  // Reading: the furthest message on screen, while the app and this chat are in front.
  const visible = useRef<ReadonlySet<string>>(new Set());
  const marked = useRef(0);
  const isFocused = useRef(false);
  const maybeMark = useCallback(() => {
    const { chat: own, lines: held, appFocused: inFront } = latest.current;
    if (own === null || !inFront || !isFocused.current) return;
    const place = placeToMark(own, held, visible.current);
    if (place === null || place <= marked.current) return;
    marked.current = place;
    chats.markRead({ chat: own.chat, place }).catch(() => {
      marked.current = 0;
    });
  }, [chats]);
  useEffect(() => {
    maybeMark();
  }, [lines, chat, appFocused, maybeMark]);
  const onVisibleChange = useCallback(
    (ids: readonly string[]) => {
      visible.current = new Set(ids);
      maybeMark();
    },
    [maybeMark],
  );
  useFocusEffect(
    useCallback(() => {
      isFocused.current = true;
      if (conversationId !== null) liveThread.set(conversationId);
      maybeMark();
      return () => {
        isFocused.current = false;
        if (conversationId !== null && liveThread.get() === conversationId) liveThread.set(null);
      };
    }, [conversationId, maybeMark]),
  );

  const readDraft = useCallback(() => privateDraft(routeId), [routeId]);
  const onDraftChange = useCallback(
    (text: string) => {
      keepPrivateDraft(routeId, text);
    },
    [routeId],
  );

  const muted = conversation?.muted ?? false;
  const { setMuted, deleteConversation } = actions;
  const onToggleMute = useCallback(() => {
    setMuted(!muted).catch(showFailure);
  }, [muted, setMuted, showFailure]);
  const onDeleteConversation = useCallback(() => {
    const remove = async (): Promise<void> => {
      const own = latest.current.chat;
      // With the texts goes the server's conversation of the same two people.
      await (own === null ? deleteConversation() : chats.deleteChat({ chat: own.chat }));
      keepPrivateDraft(routeId, '');
      leave();
    };
    remove().catch(showFailure);
  }, [chats, deleteConversation, leave, routeId, showFailure]);

  const { refetch: refetchConversation } = conversationQuery;
  const { refetch: refetchLookup } = lookup;
  const onRefresh = useCallback(() => {
    void (conversationId === null ? refetchLookup() : refetchConversation());
    chats
      .sync(null)
      .catch(nothing)
      .finally(() => {
        refreshSealed(client);
      });
  }, [chats, client, conversationId, refetchConversation, refetchLookup]);

  const { fetchNextPage, hasNextPage, isFetching } = thread;
  const status = chat === null ? 'end' : pagedStatus(thread);
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching && status !== 'moreFailed') void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching, status]);
  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  if (route.kind === 'invalid') return { status: 'error', code: 'not_found', onRetry: nothing };
  const sources: QuerySource[] = [
    querySource(device),
    querySource(list),
    ...(chat === null ? [] : [querySource(thread)]),
    querySource(conversationId === null ? lookup : conversationQuery),
    meSource,
  ];
  const state = viewStateOf(sources, () => undefined, online);
  if (state.status !== 'ready') return state;
  if (foundId !== null) return { status: 'loading' };
  if (other === null) return { status: 'error', code: 'not_found', onRetry: nothing };

  const data: ThreadReady = {
    conversation,
    other: userEntryFor(other),
    startMode,
    messages: { items: [...drawn.messages, ...unsent], status, onEndReached, onRetryMore },
    attachments: NO_ACCESS,
    seenMessageId: seenText(chat, lines),
    composer: {
      ...composer,
      readDraft,
      attachment: null,
      dragging: false,
      sharing: null,
      onDraftChange,
      onAttach: nothing,
      onRetryAttachment: nothing,
      onRemoveAttachment: nothing,
      onSend,
      onAccept,
      onDecline: nothing,
      answering: local.answering,
    },
    seal,
    muted,
    unverifiedCandidate: unverifiedCandidateOf(conversation),
    zone,
    onToggleMute,
    onDeleteConversation,
    onVisibleChange,
    toast: local.toast,
    report: reportFlow,
    block,
    onRefresh,
  };
  return { status: 'ready', data, refreshing: conversationQuery.isRefetching, stale: state.stale };
}
