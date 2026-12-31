import { MESSAGE_BODY_MAX_CODE_POINTS, newId } from '@citizenrun/shared';
import type { ConversationView, ErrorCode, SharedItem, UserSummary } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useAccountReport, useChatDetails } from '@/features/sealed';
import type { ChatSeal } from '@/features/sealed';
import { useMe } from '@/features/system';
import { useAppFocused } from '@/lib/app-activity';
import { CHATS_PATH, dmPath } from '@/lib/chat-paths';
import { heldPrivately, isSomebodyElse, privateStandingOf } from '@/lib/protected-chats';
import type { ChatOnScreen, ChatView, LineView, OpenChats } from '@/lib/protected-chats';
import { publicPageUrl } from '@/lib/navigation';
import type { PublicPagePath } from '@/lib/navigation';
import { PRIVATE_FILES_OPEN } from '@/lib/private-files';
import { useNow } from '@/lib/now';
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

import type { ChatAttachmentKind } from '../data/chat-types';
import { keepPrivateDraft, privateDraft } from '../data/private-drafts';
import { noteRead } from '../data/private-sent-files';
import { dropDraft, storedDraft } from '../data/use-draft';
import {
  invalidateConversationLists,
  useConversationActions,
} from '../data/use-conversation-actions';
import { useConversationLookup } from '../data/use-conversation-lookup';
import {
  useNamesHere,
  refreshSealed,
  rereadSealedList,
  useSealedDevice,
  useSealedList,
  useSealedNews,
  useSealedThread,
  useSeenNames,
} from '../data/use-sealed-chats';
import { useConversation } from '../data/use-thread';

import { pagedStatus, userEntryFor } from './inbox.build';
import { mayLearnOfMe } from './may-learn';
import {
  chatFor,
  contentsOf,
  lineToMark,
  linesOf,
  placedTexts,
  refusalCode,
  refusedFor,
  shutHere,
  sealedLines,
  seenText,
  standingNotes,
  withOld,
} from './sealed-thread.build';
import type { SealedBinders } from './sealed-thread.build';
import {
  composerState,
  parseThreadRoute,
  shareDecision,
  unverifiedCandidateOf,
} from './thread.build';
import type { ThreadReady, ThreadToast, ThreadViewModel } from './thread.types';
import { useChatFiles } from './use-chat-files';
import type { FilesNotice } from './use-chat-files';
import { useOldMessages } from './use-old-messages';
import { usePrivateFiles } from './use-private-files';

/** What this screen keeps of one chat; a route with another id draws it anew. */
type Local = {
  /** The texts that stood there as the chat was first drawn. */
  openedWith: ReadonlySet<string> | null;
  /** The page stood before the device had a chat of the two. */
  openedWithout: boolean;
  sentHere: ReadonlySet<string>;
  answering: 'accept' | null;
  toast: ThreadToast | null;
  /** What is to go with the next words. */
  sharing: SharedItem | null;
  begun: Begun | null;
  /** The message that could not be discarded, while it is asked whether to delete it for both. */
  removing: string | null;
  /** How often words came back into the bar. */
  returned: number;
  /** The chat was somebody else's: 'reading' while the device is asked again which chats there are. */
  lost: 'reading' | 'read' | null;
  timesLost: number;
  /** The chat that this page drew last, under the name of its person. */
  drawnAs: ChatOnScreen | null;
};
const FRESH: Local = {
  openedWith: null,
  openedWithout: false,
  sentHere: new Set(),
  answering: null,
  toast: null,
  sharing: null,
  begun: null,
  removing: null,
  returned: 0,
  lost: null,
  timesLost: 0,
  drawnAs: null,
};

type Latest = {
  chat: ChatView | null;
  opened: ChatOnScreen | null;
  isConfirmed: boolean;
  lines: readonly LineView[];
  appFocused: boolean;
};

const NOT_YET: Latest = {
  chat: null,
  opened: null,
  isConfirmed: false,
  lines: [],
  appFocused: false,
};

const nothing = (): void => undefined;
const EVERY_KIND: readonly ChatAttachmentKind[] = ['photo', 'video', 'file'];
const NO_KIND: readonly ChatAttachmentKind[] = [];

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

/** So long after nothing could be confirmed the person is told to ask the other one. */
const ASK_AFTER_MS = 3_600_000;

function useWaitedLong(since: number | null): boolean {
  const at = since === null ? null : since * 1_000 + ASK_AFTER_MS;
  const nextChange = useCallback(
    (now: Date) => (at === null || at <= now.getTime() ? null : new Date(at)),
    [at],
  );
  const now = useNow(nextChange);
  return at !== null && at <= now.getTime();
}

/** A chat with somebody that was begun on this device; `chat` is null where it could not be. */
type Begun = { person: string; chat: ChatOnScreen | null };

/** Begins the chat with somebody on this device alone, once it knows what they are called here. */
function useBegin(
  { chats }: OpenChats,
  other: UserSummary | null,
  onBegun: (begun: Begun) => void,
): void {
  const id = other?.id ?? null;
  const handle = other?.handle ?? '';
  const name = other?.name ?? '';
  useEffect(() => {
    if (id === null) return undefined;
    let isLive = true;
    const begin = async (): Promise<ChatOnScreen> => {
      await chats.sawNames({ people: [{ account: id, handle, name }] });
      return chats.chatWith({ person: id });
    };
    const settle = (chat: ChatOnScreen | null): void => {
      if (isLive) onBegun({ person: id, chat });
    };
    begin().then(settle, () => {
      settle(null);
    });
    return () => {
      isLive = false;
    };
  }, [chats, handle, id, name, onBegun]);
}

/** How often the chat of one page may turn out to be somebody else's before the page is closed. */
const LOST_AT_MOST = 2;

/** The page of a chat that is with somebody else by now: nothing of it stands under this name any longer. */
const losing = (now: Local): Local => ({
  ...now,
  lost: 'reading',
  timesLost: now.timesLost + 1,
  drawnAs: null,
  begun: null,
  removing: null,
});

const personOf = (chat: ChatOnScreen): string | null => (chat.kind === 'dm' ? chat.person : null);
const isSame = (one: ChatOnScreen | null, other: ChatOnScreen): boolean =>
  one !== null && one.chat === other.chat && personOf(one) === personOf(other);

/** Whether the list has the chat that a page drew under another name than the page. */
function isGivenAway(drawn: ChatOnScreen | null, chats: readonly ChatView[] | undefined): boolean {
  if (drawn?.kind !== 'dm') return false;
  return (chats ?? []).some(({ chat, other }) => chat === drawn.chat && other !== drawn.person);
}

/**
 * Whether the device has said, since this page came to the front, whose chat it is and what stands in
 * it. What is drawn from before says nothing of now, nor of the chat that has taken its place.
 */
function useConfirmed(
  isInFront: boolean,
  chat: string | null,
  { refetch, isError }: Pick<ReturnType<typeof useSealedThread>, 'refetch' | 'isError'>,
): boolean {
  const visit = useMemo(() => (isInFront && chat !== null ? { chat } : null), [isInFront, chat]);
  const [confirmed, setConfirmed] = useState<typeof visit>(null);
  useEffect(() => {
    if (visit === null || isError) return;
    refetch().then(
      ({ isSuccess }) => {
        if (isSuccess) setConfirmed(visit);
      },
      () => undefined,
    );
  }, [isError, refetch, visit]);
  return visit !== null && confirmed === visit;
}

/** SCR-messages-id of a private chat: its texts come from this device, who it is with from the server. */
export function useSealedThreadViewModel(
  routeId: string,
  open: OpenChats,
  onSync: (isHere: boolean) => void,
): ThreadViewModel {
  const { chats, place } = open;
  const route = useMemo(() => parseThreadRoute(routeId), [routeId]);
  const conversationId = route.kind === 'conversation' ? route.id : null;
  const newPairUserId = route.kind === 'newPair' ? route.userId : null;
  const { me, source: meSource } = useMe();
  const online = useIsOnline();
  const isPaused = me !== null && privateStandingOf(me) === 'paused';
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
  const known = lookup.data?.conversation ?? null;
  // Whom the person pressed on. What the server has under that address is of them, or of somebody else.
  const meantId =
    newPairUserId ??
    (conversationId === null ? null : (heldPrivately().meant.get(conversationId) ?? null));
  const said: UserSummary | null = conversation?.other ?? known?.other ?? null;
  const isOther = meantId !== null && said !== null && said.id !== meantId;
  const remembered = meantId === null ? null : recipientFor(meantId);
  // A reload forgets them. Where this device has a chat with them, it has their name as well.
  const nameless = remembered === null ? meantId : null;
  const theirs =
    nameless === null
      ? undefined
      : list.data?.find(({ kind, other: one }) => kind === 'dm' && one === nameless);
  const namesHere = useNamesHere(open, theirs === undefined ? [] : [theirs.onScreen]);
  const isNaming = theirs !== undefined && namesHere.isPending;
  const recipient = remembered ?? (nameless === null ? null : (namesHere.data?.[nameless] ?? null));
  const other = said === null || isOther ? recipient : said;
  // The one person of this screen: whose name stands on it, whose chat it shows, and who is written to.
  const otherId = other?.id ?? null;
  const found = useMemo(
    () => chatFor(list.data, { id: conversationId ?? known?.id ?? null, person: otherId }),
    [list.data, conversationId, known, otherId],
  );
  const isUnsure = found.isUnsure || isOther;
  const chat = isUnsure ? null : found.chat;
  const mayLearn = mayLearnOfMe({ chat, isUnsure, state: conversation?.state ?? null });
  // One without a word in it stands in no list. What the device knows of the person comes with it.
  const begun = !isUnsure && local.begun?.person === otherId ? local.begun : null;
  // The chat as this page draws it: every call about it names both the chat and the person.
  // Only one that the list has can be answered or deleted: there is a word in it.
  const listed = chat?.onScreen ?? null;
  const opened: ChatOnScreen | null = listed ?? begun?.chat ?? null;
  const { lost, timesLost, drawnAs } = local;
  const thread = useSealedThread(open, lost === null ? opened : null, timesLost);
  // The lines may be the first to say that the chat is with somebody else, or the list.
  if (lost === null) {
    if (isSomebodyElse(thread.error) || isGivenAway(drawnAs, list.data)) setLocal(losing);
    else if (opened !== null && !isSame(drawnAs, opened)) {
      setLocal((now) => ({ ...now, drawnAs: opened }));
    }
  }
  const otherName = other?.name ?? other?.handle ?? '';

  // Once the server has a conversation of the pair, it is the address. The one the device knows of may
  // have been deleted here, so it is taken only where the server has not said yet.
  const conversationOf =
    lookup.data === undefined ? (chat?.conversation ?? null) : (known?.id ?? null);
  const foundId = newPairUserId === null || isUnsure ? null : conversationOf;
  useEffect(() => {
    if (foundId === null || newPairUserId === null) return;
    // The new address names nobody.
    heldPrivately().meant.set(foundId, newPairUserId);
    // What was typed since the first message goes along.
    const typed = privateDraft(routeId);
    if (typed !== '') {
      keepPrivateDraft(foundId, typed);
      keepPrivateDraft(routeId, '');
    }
    replaceWith(router, dmPath(foundId));
  }, [foundId, newPairUserId, routeId, router]);

  const showToast = useCallback((toast: FilesNotice | { kind: 'unsendable' }) => {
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
    void refreshSealed(client);
    void client.invalidateQueries({ queryKey: liveKeys.unreadCounts(), refetchType: 'active' });
    replaceWith(router, CHATS_PATH);
  }, [client, router]);

  // The chat is with somebody else by now: the device is asked which chats there are, and the page shows
  // the one with this person, or closes.
  const { refetch: refetchLookup } = lookup;
  const { refetch: refetchConversation } = conversationQuery;
  const onSomebodyElse = useCallback(() => {
    setLocal(losing);
  }, []);
  const onFailed = useCallback(
    (error: unknown) => {
      if (isSomebodyElse(error)) onSomebodyElse();
      else showFailure(error);
    },
    [onSomebodyElse, showFailure],
  );
  const isAskingAgain = lost === 'reading';
  useEffect(() => {
    if (!isAskingAgain) return;
    void Promise.allSettled([
      rereadSealedList(client),
      conversationId === null ? refetchLookup() : refetchConversation(),
    ]).then(() => {
      setLocal((now) => ({ ...now, lost: 'read' }));
    });
  }, [client, conversationId, isAskingAgain, refetchConversation, refetchLookup]);
  // A page that was opened for a person has them begin anew; one of a chat that is gone closes.
  const canStay = opened !== null || newPairUserId !== null;
  const isGone = lost === 'read' && (timesLost > LOST_AT_MOST || !canStay);
  if (lost === 'read' && !isGone) setLocal((now) => ({ ...now, lost: null }));
  useEffect(() => {
    if (isGone) leave();
  }, [isGone, leave]);
  const isLost = lost !== null;

  // As everywhere in the app: the chats of this device follow what the server has taken.
  const block = useBlockFlow();
  const reportFlow = useReportFlow();
  const report = useAccountReport(
    useCallback(
      (id: string) =>
        otherId === null ? Promise.resolve() : chats.report({ id, person: otherId }),
      [chats, otherId],
    ),
  );
  // What the two wrote before their chat was private, all of it above the rest. None of it stands under
  // the name of somebody who may not have written it.
  const hasOld = !isUnsure && conversation?.lastMessage != null;
  const old = useOldMessages({
    conversationId: hasOld ? conversationId : null,
    conversation,
    actions,
    mayLearn,
    onReport: reportFlow.onOpen,
    onNotice: showToast,
    onFailed: showFailure,
  });
  const isOver = block.status === 'done' || report.status === 'done';
  const wasOver = useRef(isOver);
  useEffect(() => {
    if (isOver && !wasOver.current) leave();
    wasOver.current = isOver;
  }, [isOver, leave]);

  // What is kept from before stands under no name until the device has answered again.
  const isAnswered = !isLost && thread.isFetchedAfterMount;
  const pages = isAnswered ? thread.data?.pages : undefined;
  const lines = useMemo(() => linesOf(pages), [pages]);
  // With the first message the server has a conversation of the two: it can be muted and deleted, and has
  // an address. The device itself would hear of it at some later time, in the middle of the next words.
  const isWithout = newPairUserId !== null && lookup.data !== undefined && known === null;
  const heardOf = isWithout ? (chat?.conversation ?? null) : null;
  const arrived = isWithout
    ? lines.filter((line) => line.type === 'text' && line.isOwn && line.place !== null).length
    : 0;
  useEffect(() => {
    if (heardOf !== null || arrived > 0) void refetchLookup();
  }, [heardOf, arrived, refetchLookup]);
  const person = useMemo(
    () => pages?.[0]?.people.find(({ account }) => account === otherId) ?? null,
    [pages, otherId],
  );
  // What the server calls this person now. The device keeps what it was told before.
  useSeenNames(
    open,
    other === null || isUnsure ? [] : [other],
    pages === undefined ? undefined : (person?.named?.now ?? null),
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
        chats
          .discard({ message })
          .then((isGone) => {
            // It may have been had: then it can only be deleted for both.
            if (!isGone) setLocal((now) => ({ ...now, removing: message }));
          })
          .catch(showFailure);
      },
      remove: (message) => {
        if (opened !== null) chats.remove({ chat: opened, message }).catch(onFailed);
      },
    }),
    [chats, opened, onFailed, showFailure],
  );

  // A request the device has just opened arrives on a page that stands already: it stays, with whatever is
  // open on it, while the first lines are read.
  const isArriving = conversationId !== null && local.openedWithout && !isLost && thread.isPending;
  const hasLines = list.data !== undefined && !isLost && (opened === null || pages !== undefined);
  const hasData =
    me !== null &&
    hasLines &&
    !isNaming &&
    (conversationId === null ? lookup.data !== undefined : conversationQuery.data !== undefined);
  const openedWith = useMemo(
    () => local.openedWith ?? placedTexts(lines),
    [lines, local.openedWith],
  );
  if (hasData && local.openedWith === null) {
    setLocal((now) => ({ ...now, openedWith, openedWithout: opened === null }));
  }

  const files =
    PRIVATE_FILES_OPEN && me?.flags.protectedFiles.enabled === true ? (open.files ?? null) : null;
  const held = usePrivateFiles({
    client: files,
    chat: opened,
    lines,
    sentHere: local.sentHere,
    old: old.attachments,
    onNotice: showToast,
    onSomebodyElse,
  });
  const { drawn: heldFiles } = held;
  const drawn = useMemo(
    () =>
      sealedLines({
        lines,
        conversationId: conversationId ?? '',
        openedWith,
        sentHere: local.sentHere,
        bind,
        other: otherId === null ? null : { id: otherId, name: otherName, onCompare },
        files: heldFiles,
      }),
    [
      lines,
      conversationId,
      openedWith,
      local.sentHere,
      bind,
      otherId,
      otherName,
      onCompare,
      heldFiles,
    ],
  );
  const shut = isPaused
    ? 'paused'
    : isUnsure
      ? 'unsure'
      : shutHere({ device: device.data, chat, lines, isOld: place === 'nextVersion' });
  const hasThemHere = place === 'here' && device.data?.state !== 'new';
  const onFresh = useCallback(() => {
    onSync(hasThemHere);
  }, [hasThemHere, onSync]);
  const { removing } = local;
  const onRemovingClose = useCallback(() => {
    setLocal((now) => ({ ...now, removing: null }));
  }, []);
  const seal: ChatSeal = {
    notes: drawn.notes,
    isRequest: chat?.isRequest ?? null,
    canDelete: chat === null || chat.isRequest || !chat.isNotOpened,
    removing:
      removing === null
        ? null
        : {
            onConfirm: () => {
              onRemovingClose();
              bind.remove(removing);
            },
            onClose: onRemovingClose,
          },
    saving: held.saving,
    standing: drawn.standing,
    shut:
      shut === null
        ? null
        : shut === 'notLinked'
          ? { reason: shut, onSync: onFresh }
          : { reason: shut },
    onDetails,
    report,
    onReport,
    details,
  };

  const startMode = conversation === null ? (lookup.data?.startMode ?? null) : null;
  const plain = composerState({
    suspended: me?.status === 'suspended',
    dmsOpen: me?.flags.dmsOpen ?? { enabled: true, message: null },
    uploadsOpen: files !== null,
    conversation,
    startMode,
    refusal: refusedFor(lines),
  });
  // Whether it is a request is what this device knows: the server's answer may still be the one before.
  const isShutForAll = plain.closedReason === 'suspended' || plain.closedReason === 'dms_paused';
  const composer: typeof plain =
    chat?.isRequest === true && !isShutForAll
      ? { ...plain, mode: 'request', closedReason: null }
      : plain.mode === 'closed'
        ? plain
        : { ...plain, mode: plain.mode === 'request' && chat !== null ? 'open' : plain.mode };
  // Nobody is sent a file before they have said yes to the chat.
  const canAttach = composer.canAttach && shut === null && chat?.isRequest !== true;

  const toConfirm = isLost ? null : (opened?.chat ?? null);
  const isConfirmed = useConfirmed(appFocused, toConfirm, thread);
  useEffect(() => {
    latest.current = {
      chat,
      opened,
      isConfirmed,
      lines,
      appFocused,
    };
  });

  const { mode } = composer;
  // The device is told who this is before the first text too: another account may have the same name, and
  // the page says so before anything can be written. Nothing of it leaves the device.
  const isToBegin =
    hasData &&
    foundId === null &&
    chat === null &&
    begun === null &&
    shut === null &&
    mode === 'open';
  const onBegun = useCallback((now: Begun) => {
    setLocal((before) => ({ ...before, begun: now }));
  }, []);
  useBegin(open, isToBegin ? other : null, onBegun);

  // What the picker handed to this chat, taken once and only where it can go.
  const { sharing } = local;
  const shareTakenFor = useRef<string | null>(null);
  const takenShare = useRef<SharedItem | null>(null);
  const takesShare = hasData && foundId === null && shut === null && otherId !== null;
  useEffect(() => {
    if (!takesShare || shareTakenFor.current === routeId) return;
    shareTakenFor.current = routeId;
    // Taken from the hand-over module, an outside store, then shown.
    takenShare.current =
      (conversationId === null ? null : takePendingShare({ conversationId })) ??
      takePendingShare({ userId: otherId });
    const { keep, toastCode } = shareDecision(takenShare.current, {
      conversation,
      startMode,
      mode,
    });
    takenShare.current = null;
    if (keep !== null) setLocal((now) => ({ ...now, sharing: keep }));
    if (toastCode !== null) showToast({ kind: 'error', code: toastCode });
  }, [conversation, conversationId, mode, otherId, routeId, showToast, startMode, takesShare]);
  const onDropShare = useCallback(() => {
    setLocal((now) => ({ ...now, sharing: null }));
  }, []);

  const isScreenInFront = useIsFocused();
  const {
    chosen,
    dragging,
    onAttach,
    onRetry: onRetryAttachment,
    onTakeOff,
    handOver,
    giveBack,
  } = useChatFiles({
    way: 'private',
    kinds: canAttach ? EVERY_KIND : NO_KIND,
    inFront: files !== null && isScreenInFront,
    onChoose: onDropShare,
    onNotice: showToast,
  });

  const canSend = mode === 'open' && shut === null;
  /** Nothing was stored: the words stand in the bar again, before what was typed since. */
  const onUnstored = useCallback(
    (error: unknown, text: string) => {
      const typed = privateDraft(routeId);
      const words = [text, typed].filter((part) => part !== '').join('\n');
      keepPrivateDraft(routeId, words);
      setLocal((now) => ({ ...now, sharing, returned: now.returned + 1 }));
      if (isSomebodyElse(error)) onSomebodyElse();
      else if ((error as { code?: unknown }).code === 'content_invalid') {
        showToast({ kind: 'unsendable' });
      } else showFailure(error);
    },
    [onSomebodyElse, routeId, sharing, showFailure, showToast],
  );
  const onSend = useCallback(
    (text: string) => {
      const body = text.trim();
      if (!canSend || otherId === null) return;
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      if (files !== null && chosen !== null) {
        const message = newId();
        const local = handOver(message);
        if (local === null) return;
        setLocal((now) => ({ ...now, sentHere: new Set([...now.sentHere, message]) }));
        const { size: bytes, still, ...file } = local;
        const send = async (): Promise<void> => {
          await files.send({
            chat: opened ?? (await chats.chatWith({ person: otherId })),
            message,
            body: body === '' ? null : body,
            file: {
              ...file,
              bytes,
              small: still === undefined ? null : { uri: still.uri, bytes: still.size },
              release: () => {
                noteRead(message);
              },
            },
          });
          void refreshSealed(client);
        };
        send().catch((error: unknown) => {
          giveBack(message);
          onUnstored(error, text);
        });
        return;
      }
      // Once for a press: the same id again changes nothing.
      const parts = contentsOf(body, sharing, (href) => publicPageUrl(href as PublicPagePath)).map(
        (content) => ({ message: newId(), content }),
      );
      if (parts.length === 0) return;
      const ids = parts.map(({ message }) => message);
      setLocal((now) => ({
        ...now,
        sentHere: new Set([...now.sentHere, ...ids]),
        sharing: null,
      }));
      const send = async (): Promise<void> => {
        const into = opened ?? (await chats.chatWith({ person: otherId }));
        for (const part of parts) await chats.send({ chat: into, ...part, replyTo: null });
        void refreshSealed(client);
      };
      send().catch((error: unknown) => {
        const isElsewhere = isSomebodyElse(error);
        if (!isElsewhere && (error as { code?: unknown }).code !== 'content_invalid') {
          showFailure(error);
          return;
        }
        onUnstored(error, text);
      });
    },
    [
      canSend,
      chats,
      chosen,
      client,
      files,
      giveBack,
      handOver,
      onUnstored,
      opened,
      otherId,
      sharing,
      showFailure,
    ],
  );

  const { accept: acceptOld, setMuted, deleteConversation } = actions;
  const onAccept = useCallback(() => {
    setLocal((now) => ({ ...now, answering: 'accept' }));
    // Somebody who asked with ordinary words, before chats were private, has no private chat yet.
    (listed === null ? acceptOld() : chats.accept({ chat: listed }))
      .then(() => {
        invalidateConversationLists(client);
        if (conversationId === null) return;
        void client.invalidateQueries({ queryKey: liveKeys.conversation(conversationId) });
      }, onFailed)
      .finally(() => {
        setLocal((now) => ({ ...now, answering: null }));
      });
  }, [acceptOld, chats, client, conversationId, listed, onFailed]);

  // Reading: the furthest message on screen, while the app and this chat are in front.
  const visible = useRef<ReadonlySet<string>>(new Set());
  const marked = useRef<string | null>(null);
  const isFocused = useRef(false);
  const maybeMark = useCallback(() => {
    const { chat: own, opened: named, lines: held, appFocused: inFront } = latest.current;
    if (named === null || !inFront || !latest.current.isConfirmed || !isFocused.current) return;
    const line = lineToMark(own, held, { visible: visible.current, marked: marked.current });
    if (line === null) return;
    marked.current = line.key;
    chats.markRead({ chat: named, upTo: line.stands }).catch((error: unknown) => {
      marked.current = null;
      if (isSomebodyElse(error)) onSomebodyElse();
    });
  }, [chats, onSomebodyElse]);
  useEffect(() => {
    maybeMark();
  }, [lines, chat, appFocused, isConfirmed, maybeMark]);
  const { onVisibleChange: showOld } = old;
  const { onVisible: showFiles } = held;
  const onVisibleChange = useCallback(
    (ids: readonly string[]) => {
      visible.current = new Set(ids);
      maybeMark();
      showOld(ids);
      showFiles(ids);
    },
    [maybeMark, showFiles, showOld],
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

  // Words typed before this chat was private are still there, and leave the disk with the next key.
  const readDraft = useCallback((): string => {
    const now = privateDraft(routeId);
    return now === '' && conversationId !== null ? storedDraft(conversationId) : now;
  }, [conversationId, routeId]);
  const onDraftChange = useCallback(
    (text: string) => {
      keepPrivateDraft(routeId, text);
      if (conversationId !== null) dropDraft(conversationId);
    },
    [conversationId, routeId],
  );

  const muted = conversation?.muted ?? false;
  const onToggleMute = useCallback(() => {
    setMuted(!muted).catch(showFailure);
  }, [muted, setMuted, showFailure]);
  const onDeleteConversation = useCallback(() => {
    const remove = async (): Promise<void> => {
      const own = latest.current.chat;
      // With the texts goes the server's conversation of the same two people.
      if (listed !== null) await chats.deleteChat({ chat: listed });
      // A chat that was only begun here does not know of the ordinary one.
      if (own === null || (own.conversation === null && conversationId !== null)) {
        await deleteConversation();
      }
      onDraftChange('');
      leave();
    };
    remove().catch(onFailed);
  }, [chats, conversationId, deleteConversation, leave, listed, onDraftChange, onFailed]);

  const onRefresh = useCallback(() => {
    void (conversationId === null ? refetchLookup() : refetchConversation());
    chats
      .sync(null)
      .catch(nothing)
      .finally(() => {
        void refreshSealed(client);
      });
  }, [chats, client, conversationId, refetchConversation, refetchLookup]);

  const { fetchNextPage, hasNextPage, isFetching } = thread;
  const own = chat === null ? 'end' : pagedStatus(thread);
  // The old ones stand above all of the private ones, once those are read to their beginning.
  const isAtOld = own === 'end' && hasOld;
  const status = isAtOld ? old.status : own;
  const { onEndReached: readOlder, onRetryMore: retryOlder } = old;
  const onEndReached = useCallback(() => {
    if (isAtOld) readOlder();
    else if (hasNextPage && !isFetching && own !== 'moreFailed') void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isAtOld, isFetching, own, readOlder]);
  const onRetryMore = useCallback(() => {
    if (isAtOld) retryOlder();
    else void fetchNextPage();
  }, [fetchNextPage, isAtOld, retryOlder]);
  const { items: oldItems } = old;
  const newestOld = oldItems.at(-1)?.message.id ?? null;
  const otherHandle = other?.handle ?? '';
  const isClockWrong = device.data?.isClockWrong === true;
  const hasWaitedLong = useWaitedLong(chat?.unconfirmed?.since ?? null) && online;
  const notes = useMemo(() => {
    const all = [
      ...drawn.notes,
      ...standingNotes({
        chat: chat ?? pages?.[0]?.chat ?? null,
        lines,
        person,
        other:
          otherId === null
            ? null
            : { id: otherId, handle: otherHandle, name: otherName, onCompare },
        isClockWrong,
        hasWaitedLong,
      }),
    ];
    return !isAtOld || newestOld === null ? all : withOld(all, newestOld);
  }, [
    drawn.notes,
    chat,
    pages,
    lines,
    person,
    otherId,
    otherHandle,
    otherName,
    onCompare,
    isClockWrong,
    hasWaitedLong,
    isAtOld,
    newestOld,
  ]);

  if (route.kind === 'invalid') return { status: 'error', code: 'not_found', onRetry: nothing };
  const sources: QuerySource[] = [
    querySource(device),
    querySource(list),
    ...(isNaming ? [querySource(namesHere)] : []),
    ...(opened === null || isArriving ? [] : [querySource(thread)]),
    querySource(conversationId === null ? lookup : conversationQuery),
    meSource,
  ];
  const state = viewStateOf(sources, () => undefined, online);
  if (isLost || (opened !== null && !isAnswered && !isArriving)) return { status: 'loading' };
  if (state.status !== 'ready') return state;
  if (foundId !== null || (isToBegin && other !== null)) return { status: 'loading' };
  if (other === null) return { status: 'error', code: 'not_found', onRetry: nothing };

  const data: ThreadReady = {
    conversation,
    other: userEntryFor(other),
    startMode,
    messages: {
      items: isAtOld ? [...oldItems, ...drawn.messages] : drawn.messages,
      status,
      onEndReached,
      onRetryMore,
    },
    attachments: held.access,
    seenMessageId: seenText(lines),
    composer: {
      ...composer,
      canAttach,
      linksAllowed: composer.linksAllowed && mayLearn,
      readDraft,
      attachment: chosen,
      dragging,
      sharing,
      onDraftChange,
      onAttach,
      onRetryAttachment,
      onRemoveAttachment: chosen === null ? onDropShare : onTakeOff,
      onSend,
      returned: local.returned,
      onAccept,
      answering: local.answering,
    },
    seal: { ...seal, notes },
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
