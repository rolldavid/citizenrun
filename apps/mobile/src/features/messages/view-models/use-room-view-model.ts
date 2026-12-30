import { ApiError, MESSAGE_BODY_MAX_CODE_POINTS, newId } from '@citizenrun/shared';
import type { DiscussionDoor, RoomView, SharedItem, UserSummary } from '@citizenrun/shared';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useMe } from '@/features/system';
import { CHATS_PATH } from '@/lib/chat-paths';
import { useAppFocused } from '@/lib/app-activity';
import { liveThread } from '@/lib/realtime';
import { assertRouterPath } from '@/lib/router-path';
import { takePendingShare } from '@/lib/share-handoff';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';
import { userHref } from '@/lib/view-models/user-href';
import { push } from '@/platform/push';
import { share } from '@/platform/share';

import type { ChatAttachmentKind, RoomMessageView, RoomReply } from '../data/chat-types';
import { dropDraft, useDraftWriter } from '../data/use-draft';
import { isGone } from '../data/room-window';
import type { SubjectRef } from '../data/room-requests';
import { useRoomAccess, useRoomMessages } from '../data/use-room';
import { useDiscussionDoor, useRoomActions } from '../data/use-room-actions';
import { useRoomRead } from '../data/use-room-read';
import { useRoomSends, useSendsOf } from '../data/use-room-sends';

import { chatPath } from './chat-paths';
import {
  closedOf,
  edgeOf,
  keyOf,
  newestSeen,
  nextAtOf,
  pictureOf,
  recordHrefOf,
  replyOf,
  roomEntries,
} from './room.build';
import type { GroupEntry } from './group.types';
import type {
  RoomComposer,
  RoomEntry,
  RoomMember,
  RoomOutside,
  RoomToast,
  RoomViewModel,
} from './room.types';
import { messageIdTime } from './thread.build';
import { useChatFiles } from './use-chat-files';

const NOTHING: ReadonlySet<string> = new Set();
const NO_KINDS: readonly ChatAttachmentKind[] = [];
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A discussion by its subject, for a page of it before there is a chat to name. */
const DOOR = /^(office|person)-(.+)$/;

type ToastInput = RoomToast extends infer T
  ? T extends { seq: number }
    ? Omit<T, 'seq'>
    : never
  : never;

function pictureAt({ key, message, localAttachment }: RoomEntry): {
  key: string;
  picture: ReturnType<typeof pictureOf>;
} {
  return { key, picture: pictureOf(message.attachment, localAttachment) };
}

function nothing(): void {
  // Nothing to ask again: the address names no room.
}

/** A shared office or person as a message names it; a room takes nothing else. */
function sharedRef(item: SharedItem | null): { type: 'office' | 'person'; id: string } | null {
  if (item?.type === 'office' && item.office !== null)
    return { type: 'office', id: item.office.id };
  if (item?.type === 'person' && item.person !== null)
    return { type: 'person', id: item.person.id };
  return null;
}

/** A group or a discussion, by its address. */
export function useRoomViewModel(kind: 'group' | 'discussion', routeId: string): RoomViewModel {
  const [, by, byId] = DOOR.exec(routeId) ?? [];
  const asked = useMemo<SubjectRef | null>(
    () =>
      kind === 'discussion' && by !== undefined && byId !== undefined && ID.test(byId)
        ? { kind: by === 'office' ? 'office' : 'person', id: byId.toLowerCase() }
        : null,
    [kind, by, byId],
  );
  const isRoute = ID.test(routeId);
  const roomId = routeId.toLowerCase();
  const router = useRouter();
  const online = useIsOnline();
  const appFocused = useAppFocused();
  const inFront = useIsFocused();
  const { me, source: meSource } = useMe();

  const accessQuery = useRoomAccess(roomId, isRoute && me !== null);
  const access = accessQuery.data ?? null;
  // An address of one kind never opens the other: nothing says that such a room exists.
  const room: RoomView | null =
    access?.access === 'member' && access.room.kind === kind ? access.room : null;

  const known = access?.access === 'none' && kind === 'discussion' ? access.subject : null;
  const door = useDiscussionDoor(known ?? (me === null ? null : asked));
  const outside = known ?? (asked === null ? null : (door.data?.subject ?? null));

  const messages = useRoomMessages(roomId, room, inFront && appFocused);
  const { query, live } = messages;
  const window = query.data ?? null;
  const sends = useSendsOf(roomId);
  const sender = useRoomSends(roomId);
  const actions = useRoomActions(roomId);
  const { seen, leave: tellRead } = useRoomRead(room);
  const { onDraftChange, readDraft } = useDraftWriter(roomId);
  const report = useReportFlow();
  const block = useBlockFlow();

  const [zone] = useState(() => push.deviceTimezone());
  const [toast, setToast] = useState<RoomToast | null>(null);
  const [quoted, setQuoted] = useState<RoomMessageView | null>(null);
  // What is answered may be taken back, or its author blocked: its words go from the bar too.
  const replyTo = quoted === null || window === null || isGone(window, quoted) ? null : quoted;
  if (quoted !== null && window !== null && replyTo === null) setQuoted(null);
  const [sharing, setSharing] = useState<SharedItem | null>(null);
  const [show, setShow] = useState<RoomMember['show']>({ seq: 0, key: null });
  const [toEnd, setToEnd] = useState(0);
  const [busy, setBusy] = useState<'leaving' | 'joining' | null>(null);
  const [justLeft, setJustLeft] = useState(false);
  const [group, setGroup] = useState<{ seq: number; open: boolean; entry: GroupEntry } | null>(
    null,
  );
  const [lastSent, setLastSent] = useState<{ key: string; at: number } | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [seenTo, setSeenTo] = useState(0);
  const newestHeld = window?.messages.at(-1)?.position ?? 0;
  // The newest part did not come after something was sent: it stands under what is held.
  const [isCut, setIsCut] = useState(false);
  if (isCut && window?.hasAfter !== true) setIsCut(false);

  const showToast = useCallback((input: ToastInput) => {
    setToast((last) => ({ ...input, seq: (last?.seq ?? 0) + 1 }));
  }, []);
  const showFailure = useCallback(
    (error: unknown) => {
      showToast({ kind: 'error', code: failureCode(readApiFailure(error)) });
    },
    [showToast],
  );

  const entries = useMemo(
    () => (window === null ? [] : roomEntries({ window, sends, showsSends: isCut })),
    [window, sends, isCut],
  );

  const closed = room === null ? null : closedOf(room, me?.status === 'suspended');

  const dropSharing = useCallback(() => {
    setSharing(null);
  }, []);
  const files = useChatFiles({
    isRoom: true,
    kinds: room?.send.can === true && closed === null ? room.send.attachments : NO_KINDS,
    inFront,
    onChoose: dropSharing,
    onNotice: showToast,
  });
  const { chosen, handOff, onSeen } = files;

  // The values the callbacks read, as of the last render.
  const latest = useRef({ room, window, entries, replyTo, sharing, atEnd, closed, chosen });
  useEffect(() => {
    latest.current = { room, window, entries, replyTo, sharing, atEnd, closed, chosen };
  });

  // While the room is in front the push filter and the marks apply to it.
  const visible = useRef<ReadonlySet<string>>(NOTHING);
  const markSeen = useCallback(() => {
    const position = newestSeen(latest.current.entries, visible.current);
    live.setReader({ atEnd: latest.current.atEnd, position });
    if (position === null || !inFront || !appFocused) return;
    setSeenTo((held) => Math.max(held, position));
    seen(position);
  }, [appFocused, inFront, live, seen]);
  const onVisible = useCallback(
    (keys: readonly string[]) => {
      visible.current = new Set(keys);
      onSeen(latest.current.entries.map(pictureAt), visible.current);
      markSeen();
    },
    [markSeen, onSeen],
  );
  useEffect(() => {
    markSeen();
  }, [entries, atEnd, markSeen]);
  // What came, or was made ready, may stand where nothing has moved.
  useEffect(() => {
    onSeen(entries.map(pictureAt), visible.current);
  }, [entries, onSeen]);
  // What is left is told as the app goes to the background: it may not come back.
  useEffect(() => {
    if (!appFocused) tellRead();
  }, [appFocused, tellRead]);
  useFocusEffect(
    useCallback(() => {
      liveThread.set(roomId);
      return () => {
        tellRead();
        if (liveThread.get() === roomId) liveThread.set(null);
      };
    }, [roomId, tellRead]),
  );

  // What the picker handed to this chat, taken once.
  const isMember = room !== null;
  const takenShare = useRef<SharedItem | null>(null);
  useEffect(() => {
    if (!isMember) return;
    // Taken from the hand-over module, an outside store, then shown.
    takenShare.current = takePendingShare({ conversationId: roomId });
    const item = takenShare.current;
    if (item === null) return;
    if (sharedRef(item) === null) showToast({ kind: 'error', code: 'shared_item_unavailable' });
    else setSharing(item);
  }, [isMember, roomId, showToast]);

  const goToNewest = useCallback(
    (hasSent: boolean) => {
      const next = (): void => {
        setToEnd((count) => count + 1);
      };
      if (latest.current.window?.hasAfter !== true) {
        next();
        return;
      }
      void live.goTo(null).then((came) => {
        // Once the newest part is here nothing is cut off, and only then.
        if (came === null && hasSent) setIsCut(true);
        if (came !== null || hasSent) next();
        if (came === null) showToast({ kind: 'error', code: 'unavailable' });
      });
    },
    [live, showToast],
  );
  const onNewest = useCallback(() => {
    goToNewest(false);
  }, [goToNewest]);

  // What was sent stands in the newest part by now, which is asked for once more.
  const hasSends = sends.length > 0;
  useEffect(() => {
    if (isCut && !hasSends) void live.goTo(null);
  }, [hasSends, isCut, live]);

  const onQuote = useCallback(
    (reply: RoomReply) => {
      const { position, messageId } = reply;
      if (position === null) return;
      const held = latest.current.window?.messages.find(({ id }) => id === messageId);
      if (held !== undefined) {
        const key = keyOf(held);
        setShow(({ seq }) => ({ seq: seq + 1, key }));
        return;
      }
      void live.goTo(position).then((came) => {
        const found = came?.messages.find(({ id }) => id === messageId);
        if (found !== undefined) setShow(({ seq }) => ({ seq: seq + 1, key: keyOf(found) }));
        else if (came === null) showToast({ kind: 'error', code: 'unavailable' });
      });
    },
    [live, showToast],
  );

  const onOpenAuthor = useCallback(
    (author: UserSummary) => {
      const path = userHref(author);
      assertRouterPath(path);
      router.push(path);
    },
    [router],
  );

  const onSend = useCallback(
    (text: string) => {
      const now = latest.current;
      const body = text.trim();
      if (now.room === null || now.closed !== null) return;
      if (now.chosen !== null && now.chosen.status !== 'ready') return;
      const shared = now.chosen === null ? sharedRef(now.sharing) : null;
      if (body === '' && shared === null && now.chosen === null) return;
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      const sendKey = newId(); // once for each message, and the same for every try
      const taken = now.chosen === null ? null : handOff(sendKey);
      // Sent by a press just before this one.
      if (now.chosen !== null && taken === null) return;
      sender.send({
        roomId,
        input: {
          sendKey,
          epoch: now.room.epoch,
          ...(body === '' ? {} : { body }),
          ...(now.replyTo === null ? {} : { replyToId: now.replyTo.id }),
          ...(taken === null ? {} : { uploadId: taken.uploadId }),
          ...(taken?.name == null ? {} : { fileName: taken.name }),
          ...(shared === null ? {} : { shared }),
        },
        local: {
          sentAt: messageIdTime(sendKey),
          replyTo: now.replyTo === null ? null : replyOf(now.replyTo),
          shared: taken === null ? now.sharing : null,
          attachment: taken,
        },
      });
      dropDraft(roomId);
      setLastSent({ key: sendKey, at: Date.now() });
      setQuoted(null);
      setSharing(null);
      goToNewest(true);
    },
    [goToNewest, handOff, roomId, sender],
  );

  const onReply = useCallback((messageId: string | null) => {
    setQuoted(
      messageId === null
        ? null
        : (latest.current.window?.messages.find(({ id }) => id === messageId) ?? null),
    );
  }, []);

  const { setMuted, removeMessage, leave, join, rejoin } = actions;
  const onToggleMute = useCallback(() => {
    const now = latest.current.room;
    if (now !== null) setMuted(!now.muted).catch(showFailure);
  }, [setMuted, showFailure]);
  const onCopy = useCallback(
    (messageId: string) => {
      const text =
        latest.current.entries.find(({ message }) => message.id === messageId)?.message.body ??
        null;
      if (text === null) return;
      void share.copyText(text).then((copied) => {
        showToast(copied ? { kind: 'copied' } : { kind: 'error', code: 'internal' });
      });
    },
    [showToast],
  );
  const onRemove = useCallback(
    (messageId: string) => {
      setQuoted((held) => (held?.id === messageId ? null : held));
      removeMessage(messageId).catch(showFailure);
    },
    [removeMessage, showFailure],
  );
  const openGroup = useCallback((entry: GroupEntry) => {
    setGroup((held) => ({ seq: (held?.seq ?? 0) + 1, open: true, entry }));
  }, []);
  const onOpenGroup = useCallback(() => {
    openGroup('members');
  }, [openGroup]);
  const onHandOver = useCallback(() => {
    openGroup('successor');
  }, [openGroup]);
  const onCloseGroup = useCallback(() => {
    setGroup((held) => (held === null ? held : { ...held, open: false }));
  }, []);
  const onLeave = useCallback(() => {
    const now = latest.current.room;
    if (now === null) return;
    setBusy('leaving');
    leave(now.epoch)
      .then(() => {
        setJustLeft(true);
        // A group shows nothing to somebody who left it: the list of chats takes its place.
        if (kind === 'group') router.replace(CHATS_PATH);
      })
      .catch((error: unknown) => {
        // The room as it was read did not say that this person owns it.
        if (error instanceof ApiError && error.code === 'owner_must_transfer') onHandOver();
        else showFailure(error);
      })
      .finally(() => {
        setBusy(null);
      });
  }, [kind, leave, onHandOver, router, showFailure]);

  /** After a way in was taken: the room itself, which may be another one than this address names. */
  const enter = useCallback(
    (way: Promise<DiscussionDoor>, isElsewhere: boolean) => {
      setBusy('joining');
      setJustLeft(false);
      way
        .then((answer) => {
          const isIn = answer.state === 'joined';
          // This page says of its own chat why it cannot be opened; of another one it is said here,
          // or by that one's page to somebody who left it.
          if (answer.roomId === roomId || (!isIn && !isElsewhere)) return;
          if (answer.roomId === null || (!isIn && answer.state !== 'left')) {
            showToast({ kind: 'door', state: answer.state });
            return;
          }
          const path = chatPath('discussion', answer.roomId);
          assertRouterPath(path);
          router.replace(path);
        }, showFailure)
        .finally(() => {
          setBusy(null);
        });
    },
    [roomId, router, showFailure, showToast],
  );
  const doorHeld = door.data ?? null;
  const onJoin = useCallback(() => {
    if (outside === null) return;
    const isMine = doorHeld?.state === 'left' && doorHeld.roomId === roomId;
    enter(isMine && doorHeld.epoch !== null ? rejoin(doorHeld.epoch) : join(outside), false);
  }, [doorHeld, enter, join, outside, rejoin, roomId]);
  // The chat that this subject has by now, for somebody who is in it.
  const ownRoom = asked !== null && doorHeld?.state === 'joined' ? doorHeld.roomId : null;
  useEffect(() => {
    if (ownRoom === null) return;
    const path = chatPath('discussion', ownRoom);
    assertRouterPath(path);
    router.replace(path);
  }, [ownRoom, router]);
  const movedTo = room?.movedTo ?? null;
  const onDiscuss = useCallback(() => {
    if (movedTo !== null) enter(join(movedTo), true);
  }, [enter, join, movedTo]);

  const { onOpen: openReport } = report;
  const onReportMessage = useCallback(
    (id: string) => {
      openReport({ type: 'room_message', id });
    },
    [openReport],
  );
  const onReportRoom = useCallback(() => {
    openReport({ type: 'room', id: roomId });
  }, [openReport, roomId]);

  const onReportOutside = useCallback(() => {
    if (outside === null) return;
    const type = outside.kind === 'office' ? 'office_discussion' : 'person_discussion';
    openReport({ type, id: outside.id });
  }, [openReport, outside]);
  // The server may have held the message back: it goes from this page at once.
  const hasReported = report.status === 'sent' && report.target?.type === 'room_message';
  useEffect(() => {
    if (hasReported) void live.catchUp();
  }, [hasReported, live]);

  const epoch = room?.epoch ?? 0;
  const onRetry = useCallback(
    (key: string) => {
      setLastSent({ key, at: Date.now() });
      sender.retry(key, epoch);
    },
    [epoch, sender],
  );

  const { refetch: refetchAccess } = accessQuery;
  const { refetch: refetchDoor } = door;
  const { refetch: refetchMessages } = query;
  const onRefresh = useCallback(() => {
    if (asked !== null) {
      void refetchDoor();
      return;
    }
    void refetchAccess();
    if (latest.current.window === null) void refetchMessages();
    else void live.catchUp();
  }, [asked, live, refetchAccess, refetchDoor, refetchMessages]);

  if (!isRoute && asked === null) return { status: 'error', code: 'not_found', onRetry: nothing };

  const state = viewStateOf(
    [
      meSource,
      ...(asked === null ? [querySource(accessQuery)] : []),
      ...(room === null ? [] : [querySource(query)]),
      ...(outside === null && asked === null ? [] : [querySource(door)]),
    ],
    () => undefined,
    online,
  );
  if (state.status === 'error' && state.code === 'not_found' && room?.kind === 'group') {
    // The server says the same to everybody; that the person was in it is known here alone.
    return { status: 'error', code: 'not_found', onRetry: nothing, wasMember: true };
  }
  if (state.status !== 'ready') return state;
  const refreshing = accessQuery.isRefetching;

  if (room !== null) {
    if (window === null) return { status: 'loading' };
    // One that was not sent starts no pause.
    const wasSent =
      lastSent !== null &&
      !sends.some(({ send, status }) => status === 'error' && send.input.sendKey === lastSent.key);
    const composer: RoomComposer = {
      closed,
      attach: room.send.can ? room.send.attachments : NO_KINDS,
      nextAt: nextAtOf(room, wasSent ? lastSent.at : null),
      readDraft,
      onDraftChange,
      replyTo,
      onReply,
      sharing,
      attachment: chosen,
      dragging: files.dragging,
      onAttach: files.onAttach,
      onRetryAttachment: files.onRetry,
      onRemoveAttachment: chosen === null ? dropSharing : files.onTakeOff,
      onSend,
    };
    const data: RoomMember = {
      access: 'member',
      room,
      recordHref: room.subject === null ? null : recordHrefOf(room.subject),
      entries,
      older: edgeOf(window.hasBefore, messages.edges.older),
      newer: edgeOf(window.hasAfter, messages.edges.newer),
      onOlder: live.older,
      onNewer: live.newer,
      newFrom: messages.newFrom,
      hasUnseen: seenTo > 0 && (newestHeld > seenTo || window.hasAfter),
      show,
      toEnd,
      atEnd,
      attachments: files.access,
      onNewest,
      onQuote,
      onOpenAuthor,
      onVisible,
      onAtEnd: setAtEnd,
      composer,
      onRetry,
      onDiscard: sender.discard,
      onCopy,
      onRemove,
      onReportMessage,
      onReportRoom,
      onToggleMute,
      onLeave,
      leaving: busy === 'leaving',
      onOpenGroup: room.kind === 'group' ? onOpenGroup : null,
      // The last member is told that the group ends with them.
      onHandOver: room.role === 'owner' && room.memberCount !== 1 ? onHandOver : null,
      group: group === null ? null : { ...group, onClose: onCloseGroup, onLeave },
      onDiscuss,
      discussing: busy === 'joining',
      report,
      block,
    };
    return {
      status: 'ready',
      data: { ...data, zone, toast, onRefresh },
      refreshing,
      stale: state.stale,
    };
  }
  if (outside === null) return { status: 'error', code: 'not_found', onRetry: nothing };
  if (doorHeld === null) return { status: 'loading' };
  const data: RoomOutside = {
    access: 'none',
    subject: { ...outside, ...doorHeld.subject },
    recordHref: recordHrefOf(outside),
    state: doorHeld.state,
    justLeft,
    joining: busy === 'joining',
    onJoin,
    onReport: onReportOutside,
    report,
    block,
  };
  return {
    status: 'ready',
    data: { ...data, zone, toast, onRefresh },
    refreshing,
    stale: state.stale,
  };
}
