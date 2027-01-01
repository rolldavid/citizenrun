import { MESSAGE_BODY_MAX_CODE_POINTS, newId } from '@citizenrun/shared';
import type { ConversationView, ErrorCode, SharedItem, UserSummary } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useAccountReport, useChatDetails } from '@/features/sealed';
import type { ChatNote, ChatSeal, FirstChat } from '@/features/sealed';
import { useMe } from '@/features/system';
import { useAppFocused } from '@/lib/app-activity';
import { CHATS_PATH, dmPath } from '@/lib/chat-paths';
import { usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { withoutChats } from '@/lib/chats-questions';
import { useOpening } from '@/lib/chats-unlock';
import { wakeReminder } from '@/lib/reminder-rhythm';
import { heldPrivately, isSomebodyElse, privateStandingOf } from '@/lib/protected-chats';
import type {
  ChatOnScreen,
  ChatView,
  LineView,
  OpenChats,
  ProtectedContent,
} from '@/lib/protected-chats';
import { publicPageUrl } from '@/lib/navigation';
import type { PublicPagePath } from '@/lib/navigation';
import { PRIVATE_FILES_OPEN } from '@/lib/private-files';
import { useNow } from '@/lib/now';
import { dropAnswer, dropYes, noteYes } from '@/lib/private-chats-note';
import { liveThread } from '@/lib/realtime';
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
  seenTo,
  standingNotes,
  undrawnIn,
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
import type { Starting } from './use-fresh-start';
import { useOldMessages } from './use-old-messages';
import { usePrivateFiles } from './use-private-files';

/** So many of the newest lines tell whether something came in. */
const NEWEST = 20;

/** What this screen keeps of one chat; a route with another id draws it anew. */
type Local = {
  /** The texts that stood there as the chat was first drawn. */
  openedWith: ReadonlySet<string> | null;
  /** The page stood before the device had a chat of the two. */
  openedWithout: boolean;
  sentHere: ReadonlySet<string>;
  answering: 'accept' | null;
  toast: ThreadToast | null;
  /** What is to go with the next words, and to whom. */
  sharing: { person: string; item: SharedItem } | null;
  /** Whom the page was with as it was drawn first. */
  firstWith: string | null;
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
  firstWith: null,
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

/** Words that could not be stored for sure, and the texts they became: sent again, they are the same. */
type Unsent = {
  person: string;
  body: string;
  sharing: SharedItem | null;
  parts: readonly { message: string; content: ProtectedContent }[];
};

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

/** The passkey that keeps the chats, and what comes before the first one somebody starts or accepts. */
type Keeping = {
  way: ChatsPasskey | null;
  onFirst: (first: FirstChat) => void;
  /** Begins the chats of an account that never had any. */
  starting?: Starting;
};
const WITHOUT_PASSKEY: Keeping = {
  way: null,
  onFirst: ({ go }) => {
    go();
  },
};

/** SCR-messages-id of a private chat: its texts come from this device, who it is with from the server. */
export function useSealedThreadViewModel(
  routeId: string,
  open: OpenChats,
  onSync: (isHere: boolean) => void,
  { way, onFirst, starting }: Keeping = WITHOUT_PASSKEY,
): ThreadViewModel {
  const { chats, place } = open;
  const route = useMemo(() => parseThreadRoute(routeId), [routeId]);
  const conversationId = route.kind === 'conversation' ? route.id : null;
  const newPairUserId = route.kind === 'newPair' ? route.userId : null;
  const { me, source: meSource } = useMe();
  const account = me?.id ?? null;
  const online = useIsOnline();
  const isPaused = me !== null && privateStandingOf(me) === 'paused';
  const appFocused = useAppFocused();
  const client = useQueryClient();
  const router = useRouter();
  const [zone] = useState(() => push.deviceTimezone());
  const [local, setLocal] = useState<Local>(FRESH);
  // What the callbacks read, written after each render.
  const latest = useRef<Latest>(NOT_YET);
  /** The texts that a deletion has waited for. */
  const heldBack = useRef<ReadonlySet<string>>(new Set());

  useSealedNews(open);
  const device = useSealedDevice(open);
  const list = useSealedList(open);
  const conversationQuery = useConversation(conversationId);
  const lookup = useConversationLookup(newPairUserId);
  const actions = useConversationActions(conversationId);

  const known = lookup.data?.conversation ?? null;
  const conversation: ConversationView | null = conversationQuery.data ?? known;
  // Whom the person pressed on. What the server has under that address is of them, or of somebody else.
  const meantId =
    newPairUserId ??
    (conversationId === null ? null : (heldPrivately().meant.get(conversationId) ?? null));
  const said: UserSummary | null = conversation?.other ?? null;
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
  // A page that is drawn stays as it is, with the field somebody writes in: its address alone changes.
  const isDrawn = local.openedWith !== null;
  useEffect(() => {
    if (foundId === null || newPairUserId === null) return;
    // The new address names nobody.
    heldPrivately().meant.set(foundId, newPairUserId);
    if (!isDrawn || known === null) {
      replaceWith(router, dmPath(foundId));
      return;
    }
    // Drawn at once from what the server said of the pair, and asked for again all the same.
    client.setQueryData<ConversationView>(liveKeys.conversation(foundId), known, { updatedAt: 0 });
    router.setParams({ id: foundId });
  }, [client, foundId, isDrawn, known, newPairUserId, router]);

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
  // Somebody who blocks closes the chat for the other one too, and it is there again after that. A text
  // that arrives in it says so: the server is asked once for each, and never by the clock.
  const isClosedHere = conversationQuery.error?.code === 'not_found';
  const here = list.data?.find((one) => one.conversation === conversationId);
  const newest = conversationId === null ? null : (here?.last?.message ?? null);
  const closedAt = useRef(newest);
  useEffect(() => {
    if (isClosedHere && newest !== closedAt.current) void refetchConversation();
    closedAt.current = newest;
  }, [isClosedHere, newest, refetchConversation]);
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
  const hasOld = !isUnsure && conversationId !== null && conversation?.lastMessage != null;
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
            else if (account !== null) dropAnswer(account, message);
          })
          .catch(showFailure);
      },
      remove: (message) => {
        if (opened !== null) chats.remove({ chat: opened, message }).catch(onFailed);
      },
    }),
    [account, chats, opened, onFailed, showFailure],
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
    setLocal((now) => ({
      ...now,
      openedWith,
      openedWithout: opened === null,
      firstWith: otherId,
    }));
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
  const { hasPasskey } = usePasskeyStanding(way);
  const opening = useOpening(way, account);
  const onFresh = useCallback(() => {
    onSync(hasThemHere);
  }, [hasThemHere, onSync]);
  const { removing } = local;
  const onRemovingClose = useCallback(() => {
    setLocal((now) => ({ ...now, removing: null }));
  }, []);
  const startMode = conversation === null ? (lookup.data?.startMode ?? null) : null;
  const plain = composerState({
    suspended: me?.status === 'suspended',
    uploadsOpen: files !== null,
    conversation,
    startMode,
    refusal: refusedFor(lines),
  });
  // Whether it is a request is what this device knows: the server's answer may still be the one before.
  const isAsked = chat?.isRequest ?? plain.mode === 'request';
  const asks = isAsked && plain.closedReason !== 'suspended' && shut === null;
  // The field stays open under somebody who asks: an answer is a yes.
  const composer: typeof plain =
    plain.mode === 'request' || (isAsked && plain.closedReason !== 'suspended')
      ? { ...plain, mode: 'open', closedReason: null }
      : plain;
  const seal: ChatSeal = {
    notes: drawn.notes,
    isRequest: chat?.isRequest ?? null,
    asks,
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
          ? starting !== undefined && withoutChats(device.data) === 'first'
            ? { reason: 'locked', isFirst: true, state: starting.state, onOpen: starting.onStart }
            : hasPasskey === true
              ? { reason: 'locked', state: opening.state, onOpen: opening.onOpen }
              : { reason: shut, onSync: onFresh }
          : { reason: shut },
    onDetails,
    report,
    onReport,
    details,
  };

  // Nobody is sent a file before they have said yes to the chat.
  const canAttach = composer.canAttach && shut === null && !asks;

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
  const sharing = local.sharing?.person === otherId ? local.sharing.item : null;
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
    if (keep !== null) {
      setLocal((now) => ({ ...now, sharing: { person: otherId, item: keep } }));
    }
    if (toastCode !== null) showToast({ kind: 'error', code: toastCode });
  }, [conversation, conversationId, mode, otherId, routeId, showToast, startMode, takesShare]);
  const onDropShare = useCallback(() => {
    setLocal((now) => ({ ...now, sharing: null }));
  }, []);

  const { accept: acceptOld, setMuted, deleteConversation } = actions;
  // The private chat of whoever asks. The server may name one that this device has not read yet: then it
  // reads first. Null: they asked with ordinary words, before chats were private, or for keys that this
  // person had before, and what they wrote does not come here.
  const isUnread = listed === null && conversation !== null && conversation.lastMessage === null;
  const serverId = conversation?.id ?? null;
  const askerChat = useCallback(async (): Promise<ChatOnScreen | null> => {
    if (!isUnread) return listed;
    await chats.sync(null);
    const now = chatFor(await chats.list(null), { id: serverId, person: otherId });
    if (now.isUnsure) throw new Error('unsure whose chat it is');
    if (now.chat !== null) return now.chat.onScreen;
    if ((await chats.device(null)).round === 'offline') throw new Error('not read yet');
    return null;
  }, [chats, isUnread, listed, otherId, serverId]);
  const acceptAsker = useCallback(
    async (to: ChatOnScreen | null): Promise<void> => {
      await (to === null ? acceptOld() : chats.accept({ chat: to }));
      if (to !== null && account !== null) dropYes(account, to.chat);
      invalidateConversationLists(client);
      if (conversationId === null) return;
      void client.invalidateQueries({ queryKey: liveKeys.conversation(conversationId) });
    },
    [account, acceptOld, chats, client, conversationId],
  );
  // One yes for all that is pressed while it is on its way, and until the chat asks no more.
  const yes = useRef<{ to: string; said: Promise<void> } | null>(null);
  const sayYes = useCallback(
    (asker: ChatOnScreen | null): Promise<void> => {
      const to = `${asker?.chat ?? conversationId ?? ''} ${otherId ?? ''}`;
      if (yes.current?.to === to) return yes.current.said;
      const said = acceptAsker(asker);
      yes.current = { to, said };
      said.catch(() => {
        if (yes.current?.said === said) yes.current = null;
      });
      return said;
    },
    [acceptAsker, conversationId, otherId],
  );
  useEffect(() => {
    if (!asks) yes.current = null;
  }, [asks]);
  // What is sent here goes one after the other, in the order of the presses.
  const line = useRef<Promise<void>>(Promise.resolve());
  // Chats with a yes or a text of this person in them, but for this one.
  const chatId = chat?.chat ?? null;
  const begunBefore = (list.data ?? []).filter(
    ({ isRequest, last, chat: one }) => !isRequest && last !== null && one !== chatId,
  ).length;
  const isBegun = chat?.isRequest === false && chat.last !== null;
  /** The first chat somebody starts or accepts may ask for a passkey first, and the second reminds of it. */
  const beforeChat = useCallback(
    (go: () => void, onDropped?: () => void) => {
      if (isBegun || begunBefore > 1) go();
      else if (begunBefore === 1) {
        if (way !== null && account !== null) wakeReminder(account, new Date());
        go();
      } else onFirst({ name: otherName, go, ...(onDropped === undefined ? {} : { onDropped }) });
    },
    [account, begunBefore, isBegun, onFirst, otherName, way],
  );
  const unsent = useRef<Unsent | null>(null);
  const keysSince = person?.changedAt ?? null;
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
  const onSend = useCallback(
    (text: string) => {
      const body = text.trim();
      if (!canSend || otherId === null) return;
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      const isHere = holdSession();
      const shared = sharing === null ? null : { person: otherId, item: sharing };
      // Whatever it was: the words stand in the bar again, before what was typed since.
      const bringBack = (): void => {
        // Of a session that is over nothing is kept.
        if (!isHere()) return;
        const typed = privateDraft(otherId);
        keepPrivateDraft(otherId, typed === '' ? text : `${text}\n${typed}`);
        setLocal((now) => ({ ...now, sharing: shared, returned: now.returned + 1 }));
      };
      const inLine = (send: () => Promise<void>, onLost: () => void): void => {
        const sent = line.current.then(send);
        line.current = sent.catch(nothing);
        sent.catch((error: unknown) => {
          if (!isHere()) return;
          onLost();
          bringBack();
          if ((error as { code?: unknown }).code === 'content_invalid') {
            showToast({ kind: 'unsendable' });
          } else onFailed(error);
        });
      };
      if (files !== null && chosen !== null) {
        const message = newId();
        const local = handOver(message);
        if (local === null) return;
        setLocal((now) => ({ ...now, sentHere: new Set([...now.sentHere, message]) }));
        const { size: bytes, still, ...file } = local;
        const sendFile = async (): Promise<void> => {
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
        const takeBack = (): void => {
          giveBack(message);
        };
        beforeChat(
          () => {
            inLine(sendFile, takeBack);
          },
          () => {
            takeBack();
            bringBack();
          },
        );
        return;
      }
      // The same id again changes nothing: what was stored after all does not go out twice.
      const { current: last } = unsent;
      const isLast = last?.person === otherId && last.body === body && last.sharing === sharing;
      const parts = isLast
        ? last.parts
        : contentsOf(body, sharing, (href) => publicPageUrl(href as PublicPagePath)).map(
            (content) => ({ message: newId(), content }),
          );
      if (parts.length === 0) return;
      const ids = parts.map(({ message }) => message);
      setLocal((now) => ({
        ...now,
        sentHere: new Set([...now.sentHere, ...ids]),
        sharing: null,
      }));
      // An answer to somebody who asks is stored first, where it waits by itself and outlasts this page.
      // Then the yes is said, and with it the answer goes. One that asked with ordinary words, before
      // chats were private, has no private chat that could hold it back: there the yes comes first.
      const send = async (): Promise<void> => {
        const asking = asks ? await askerChat() : null;
        if (asks && asking === null) await sayYes(null);
        const into = asking ?? opened ?? (await chats.chatWith({ person: otherId }));
        for (const part of parts) {
          if (asking !== null && account !== null) {
            noteYes(account, {
              chat: asking.chat,
              message: part.message,
              ...(keysSince === null ? {} : { keysSince }),
            });
          }
          await chats.send({ chat: into, ...part, replyTo: null });
        }
        void refreshSealed(client);
        // It is said again by itself where it does not arrive now.
        if (asking !== null) sayYes(asking).catch(onFailed);
      };
      const onLost = (): void => {
        unsent.current = { person: otherId, body, sharing, parts };
        if (account !== null) for (const message of ids) dropAnswer(account, message);
      };
      beforeChat(() => {
        inLine(send, onLost);
      }, bringBack);
    },
    [
      account,
      askerChat,
      asks,
      beforeChat,
      canSend,
      chats,
      chosen,
      client,
      files,
      giveBack,
      handOver,
      keysSince,
      onFailed,
      opened,
      otherId,
      sayYes,
      sharing,
      showToast,
    ],
  );

  const onAccept = useCallback(() => {
    beforeChat(() => {
      setLocal((now) => ({ ...now, answering: 'accept' }));
      askerChat()
        .then(sayYes)
        .catch(onFailed)
        .finally(() => {
          setLocal((now) => ({ ...now, answering: null }));
        });
    });
  }, [askerChat, beforeChat, onFailed, sayYes]);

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

  // What is typed is for this one person: under another name the field is another one, and empty. Words
  // typed before this chat was private are still there, and leave the disk with the next key. They are
  // for whom the page was drawn with first.
  const hasOldDraft = conversationId !== null && (local.firstWith ?? otherId) === otherId;
  const readDraft = useCallback((): string => {
    const now = otherId === null ? '' : privateDraft(otherId);
    return now === '' && hasOldDraft ? storedDraft(conversationId) : now;
  }, [conversationId, hasOldDraft, otherId]);
  const onDraftChange = useCallback(
    (text: string) => {
      if (otherId !== null) keepPrivateDraft(otherId, text);
      if (hasOldDraft) dropDraft(conversationId);
    },
    [conversationId, hasOldDraft, otherId],
  );

  const muted = conversation?.muted ?? false;
  const onToggleMute = useCallback(() => {
    setMuted(!muted).catch(showFailure);
  }, [muted, setMuted, showFailure]);
  const onDeleteConversation = useCallback(() => {
    const remove = async (): Promise<void> => {
      const { chat: own, lines: drawn } = latest.current;
      if (listed !== null) {
        // What came in since the page was drawn is not taken away unseen: it is drawn first. Each text holds
        // a deletion back once, whether the page then draws it or not.
        const now = await chats
          .thread({ chat: listed, before: null, limit: NEWEST })
          .catch(nothing);
        const isNew = (key: string): boolean => !heldBack.current.has(key);
        const undrawn = undrawnIn(now?.lines ?? [], drawn);
        if (undrawn.some(isNew)) {
          heldBack.current = new Set([...heldBack.current, ...undrawn]);
          await refreshSealed(client);
          return;
        }
        // With the texts goes the server's conversation of the same two people. A text that comes in from
        // here on was seen by nobody, and stays.
        await chats.deleteChat({ chat: listed, upTo: seenTo(drawn) });
      }
      // A chat that was only begun here does not know of the ordinary one.
      if (own === null || (own.conversation === null && conversationId !== null)) {
        await deleteConversation();
      }
      onDraftChange('');
      leave();
    };
    remove().catch(onFailed);
  }, [chats, client, conversationId, deleteConversation, leave, listed, onDraftChange, onFailed]);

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
  // It is said of the private part alone, and only where that is what the two have.
  const isEncrypted = !isUnsure && (chat !== null || canSend);
  const notes = useMemo(() => {
    const all: ChatNote[] = [
      ...(isEncrypted ? [{ key: 'encrypted', after: null, kind: 'encrypted' } as const] : []),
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
    isEncrypted,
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
  if ((foundId !== null && !isDrawn) || (isToBegin && other !== null)) return { status: 'loading' };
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
      ...(otherId === null ? {} : { writesTo: otherId }),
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
