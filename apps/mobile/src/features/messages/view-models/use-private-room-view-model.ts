import { ApiError, MESSAGE_BODY_MAX_CODE_POINTS } from '@citizenrun/shared';
import type { Me, RoomView, SharedItem, UserSummary } from '@citizenrun/shared';
import { reportPrivateGroup } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { useAccountReport, useChatDetails } from '@/features/sealed';
import type { ChatNote, ChatSeal } from '@/features/sealed';
import { useMe } from '@/features/system';
import { useAppFocused } from '@/lib/app-activity';
import { CHATS_PATH } from '@/lib/chat-paths';
import { placesNoteOf, usePlacesWrites } from '@/lib/chats-places-note';
import { chatOfRoom, groupOfChat, isGroupExists, outOf } from '@/lib/private-groups-here';
import type { OpenGroups } from '@/lib/private-groups-here';
import { accountOf, privateInvitation } from '@/lib/private-rooms';
import { privateStandingOf } from '@/lib/protected-chats';
import { assertRouterPath } from '@/lib/router-path';
import { holdSession } from '@/lib/session-generation';
import { takePendingShare } from '@/lib/share-handoff';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';
import { userHref } from '@/lib/view-models/user-href';
import { push } from '@/platform/push';
import { share } from '@/platform/share';

import type { ChatAttachmentKind, RoomMessageView, RoomReply } from '../data/chat-types';
import { useChosen } from '../data/chosen';
import {
  leaveInOrder,
  mustHandOver,
  onceHandedOver,
  useGroupInFront,
  useGroupNames,
  useGroupPeople,
  useNewcomers,
  useRoomGroup,
  useStillLeaving,
} from '../data/private-groups';
import { groupKeys, useGroupActions, useInvitations, useMembers } from '../data/use-groups';
import { useRoomAccess } from '../data/use-room';
import { useRoomActions } from '../data/use-room-actions';
import { refreshSealed, useSealedList } from '../data/sealed-list';
import {
  useSealedDevice,
  useSealedNews,
  useSealedThread,
  useSeenNames,
} from '../data/use-sealed-chats';

import type { GroupEntry } from './group.types';
import { pagedStatus } from './inbox.build';
import { accountsIn, askedOf, membersByKeys, placeOf } from './private-group.build';
import {
  edgeFrom,
  namesIn,
  newestPlace,
  privateEntries,
  roomLeft,
  withoutRemoval,
} from './private-room.build';
import { closedOf, newestSeen } from './room.build';
import type { RoomInvited, RoomMember, RoomToast, RoomViewModel } from './room.types';
import {
  awayNote,
  seenTo as newestStand,
  linesOf,
  placedTexts,
  sealedLines,
  shutHere,
  standingNotes,
} from './sealed-thread.build';
import {
  WITHOUT_PASSKEY,
  codeOf,
  useBeforeChat,
  useConfirmed,
  useParts,
  usePrivateDraft,
  useReading,
  useSealedBinders,
  useSendLine,
  useShut,
  wordsBack,
} from './use-sealed-page';
import type { GroupByKeys } from './use-group-view-model';
import type { Keeping } from './use-sealed-page';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_KIND: readonly ChatAttachmentKind[] = [];
const NOTHING: ReadonlySet<string> = new Set();
const NO_NAMES: readonly RoomView[] = [];
/** So long after the group could not be begun it is tried again. */
const AGAIN_MS = 10_000;

const nothing = (): void => undefined;

/** A photo, a video or a file of a group cannot be had yet: there is nothing to open. */
const NO_FILES: RoomMember['attachments'] = {
  links: {},
  onBrokenLink: nothing,
  onSaveFile: () => Promise.resolve(),
  onAskVideo: () => Promise.resolve(null),
};

type ToastInput = RoomToast extends infer T
  ? T extends { seq: number }
    ? Omit<T, 'seq'>
    : never
  : never;

function summaryOf({ id, handle, name, avatar }: Me): UserSummary {
  return {
    id,
    handle: handle ?? '',
    name,
    avatar,
    claimedPerson: null,
    viewer: { following: false },
  };
}

/** What this page keeps of its chat; another room is another page. */
type Local = {
  /** The texts that stood there as the chat was first drawn. */
  openedWith: ReadonlySet<string> | null;
  /** The place read up to then, where something newer waited. */
  newFrom: number | null;
  sentHere: ReadonlySet<string>;
  /** The message that could not be discarded, while it is asked whether to delete it for all. */
  removing: string | null;
  returned: number;
  sharing: SharedItem | null;
  quoted: string | null;
};
const FRESH: Local = {
  openedWith: null,
  newFrom: null,
  sentHere: NOTHING,
  removing: null,
  returned: 0,
  sharing: null,
  quoted: null,
};

const codeIn = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;
/** Who leads has to hand the group over first. The device says so, or the room. */

/**
 * Begins the encrypted group of a room that has none yet, once it is known who is in it. Its owner asked for
 * it when they made the group; what came between is made up for here, without a word.
 */
function useBeginning(
  { chats }: OpenGroups,
  { room, name, people }: { room: string; name: string; people: readonly string[] | null },
  onFailed: (error: unknown) => void,
): void {
  const client = useQueryClient();
  const [tries, setTries] = useState(0);
  const isBusy = useRef(false);
  const now = people === null ? null : people.join(' ');
  useEffect(() => {
    if (now === null || isBusy.current) return undefined;
    isBusy.current = true;
    let isLive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    chats
      .beginGroup({ room, name, chosen: [], people: now === '' ? [] : now.split(' ') })
      .then(
        () => void refreshSealed(client),
        (error: unknown) => {
          if (!isLive) return;
          // Another group has this room here. Asked again, it would be the same.
          if (isGroupExists(error)) {
            onFailed(error);
            return;
          }
          timer = setTimeout(() => {
            setTries((count) => count + 1);
          }, AGAIN_MS);
        },
      )
      .finally(() => {
        isBusy.current = false;
      });
    return () => {
      isLive = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [chats, client, name, now, onFailed, room, tries]);
}

/** When somebody came back to their chats here. It is read again with each note that is written. */
function backAtOf(account: string | null, _writes: number): string | undefined {
  return account === null ? undefined : placesNoteOf(account).backAt;
}

/** As `usePrivateRoomViewModel`, without what its sheet knows. */
function usePrivateRoom(
  routeId: string,
  open: OpenGroups,
  onSync: (isHere: boolean) => void,
  keeping: Keeping,
): RoomViewModel {
  const { chats, place } = open;
  const isRoute = ID.test(routeId);
  const roomId = routeId.toLowerCase();
  const client = useQueryClient();
  const router = useRouter();
  const online = useIsOnline();
  const appFocused = useAppFocused();
  const inFront = useIsFocused();
  const { me, source: meSource } = useMe();
  const account = me?.id ?? null;
  const isPaused = me !== null && privateStandingOf(me) === 'paused';
  const [zone] = useState(() => push.deviceTimezone());
  const [local, setLocal] = useState<Local>(FRESH);
  const [toast, setToast] = useState<RoomToast | null>(null);
  const [show, setShow] = useState<RoomMember['show']>({ seq: 0, key: null });
  const [toEnd, setToEnd] = useState(0);
  const [atEnd, setAtEnd] = useState(true);
  const [seenTo, setSeenTo] = useState(0);
  const [busy, setBusy] = useState<'leaving' | 'join' | 'notNow' | null>(null);
  const [panel, setPanel] = useState<{ seq: number; open: boolean; entry: GroupEntry } | null>(
    null,
  );
  /** The question, answered with no, that the person has opened once more. */
  const [again, setAgain] = useState<string | null>(null);
  const [answering, setAnswering] = useState<'yes' | 'no' | null>(null);

  const showToast = useCallback((input: ToastInput) => {
    setToast((last) => ({ ...input, seq: (last?.seq ?? 0) + 1 }));
  }, []);
  const showFailure = useCallback(
    (error: unknown) => {
      showToast({ kind: 'error', code: codeOf(error) });
    },
    [showToast],
  );

  useSealedNews(open);
  const device = useSealedDevice(open);
  const list = useSealedList(open);
  useStillLeaving(list.data);
  const accessQuery = useRoomAccess(roomId, isRoute && me !== null);
  const access = accessQuery.data ?? null;
  const ofServer: RoomView | null =
    access?.access === 'member' && access.room.kind === 'group' ? access.room : null;
  const isShut = accessQuery.error instanceof ApiError && accessQuery.error.code === 'not_found';
  const isOwner = ofServer?.role === 'owner';

  const chat = chatOfRoom(list.data, roomId);
  const isAsked =
    isRoute && list.data !== undefined && chat === null && (ofServer !== null || isShut);
  const groupQuery = useRoomGroup(open, isAsked ? roomId : null, isOwner);
  const group = groupOfChat(chat) ?? groupQuery.data ?? null;
  const stand = group?.stand ?? null;
  const spot = stand === null ? null : placeOf(stand, { isOwner, again });
  // Out of the group, or out of its room with a device that has not heard so yet: what was written up to then
  // is on this device, and the room is as it was last seen from here.
  const isOut = chat !== null && spot?.page === 'chat' && (outOf(stand) !== null || isShut);
  // Somebody whose word counts has signed what it is called. What the room says counts only where its owner
  // begins it from here, and signs just that. Empty where nobody knows.
  const called = group?.name ?? (spot?.page === 'begins' ? ofServer?.title : null) ?? '';
  const room = useMemo(() => {
    const held = isOut ? roomLeft(roomId, ofServer) : ofServer;
    return held === null ? null : { ...held, title: called };
  }, [called, isOut, ofServer, roomId]);
  useGroupNames(open, list.data, isOut || ofServer === null ? NO_NAMES : [ofServer]);

  // The invitation of this room, where there is one: whoever was put in without one has none.
  const seeksInvitation = isRoute && me !== null && (isShut || spot?.page === 'invited');
  const invitations = useInvitations(seeksInvitation);
  const invitation = useMemo(
    () =>
      invitations.data?.pages
        .flatMap((page) => page.invitations)
        .find((one) => privateInvitation(one)?.room === roomId) ?? null,
    [invitations.data, roomId],
  );
  const { hasNextPage: hasMoreInvitations, isFetching: isReading } = invitations;
  const { fetchNextPage: readInvitations } = invitations;
  const seeksFurther = seeksInvitation && invitation === null && hasMoreInvitations;
  useEffect(() => {
    if (seeksFurther && !isReading) void readInvitations();
  }, [isReading, readInvitations, seeksFurther]);

  // Another device than the inviter's was faster: the person says once more whether they join.
  const letIn = stand?.is === 'invited' ? stand.letInBy : null;
  const isLetIn = letIn !== null && letIn !== invitation?.inviter.id;
  // The yes was said on another device of this person: it comes here by itself.
  const isJoining =
    spot?.page === 'invited' &&
    letIn === null &&
    invitation === null &&
    invitations.data !== undefined &&
    !hasMoreInvitations;

  // Nothing of the group is known for sure yet, so nothing of it can be changed from here.
  const isComing = isJoining || (spot?.page === 'chat' && spot.shut === 'joining');
  if (panel?.open === true && (isComing || spot?.page === 'invited')) {
    setPanel({ ...panel, open: false });
  }

  const isIn = room !== null && (spot?.page === 'chat' || spot?.page === 'begins');
  const members = useMembers(roomId, ofServer !== null && ((isIn && !isOut) || isLetIn));
  const memberPages = members.data?.pages;
  const memberRows = useMemo(
    () => memberPages?.flatMap((page) => page.members) ?? [],
    [memberPages],
  );
  const { hasNextPage: hasMoreMembers, isFetching: isReadingMembers, isError } = members;
  const { fetchNextPage: readMembers } = members;

  const opened = isIn && chat !== null ? chat.onScreen : null;
  const thread = useSealedThread(open, opened, 0);
  const pages = thread.isFetchedAfterMount ? thread.data?.pages : undefined;
  const lines = useMemo(() => linesOf(pages), [pages]);
  const people = pages?.[0]?.people;
  const viewer = useMemo(() => (me === null ? null : summaryOf(me)), [me]);
  const nameOf = useMemo(
    () => (viewer === null ? () => null : namesIn(viewer, memberRows, people ?? [])),
    [memberRows, people, viewer],
  );

  // The list of the room is read on for as long as somebody on this page has no name, and to its end where
  // the group is begun with it.
  const begins = spot?.page === 'begins';
  const question = spot?.page === 'chat' ? spot.question : null;
  const asked = useMemo(
    () => (question === null || viewer === null ? null : askedOf(question, { viewer, of: nameOf })),
    [nameOf, question, viewer],
  );
  const letInBy = letIn === null ? null : nameOf(letIn);
  const isNameless =
    question !== null ||
    (isLetIn && letInBy === null) ||
    lines.some((line) => line.type === 'text' && !line.isOwn && nameOf(line.from) === null);
  const readsOn =
    !isOut && (begins || isNameless) && hasMoreMembers && !isReadingMembers && !isError;
  useEffect(() => {
    if (readsOn) void readMembers();
  }, [readMembers, readsOn]);
  const isWhole = memberPages !== undefined && !hasMoreMembers;
  const unlisted = useMemo(() => {
    const listed = new Set(memberRows.flatMap((one) => accountOf(one) ?? []));
    return lines.flatMap((line) =>
      line.type !== 'text' || line.isOwn || listed.has(line.from) || nameOf(line.from) !== null
        ? []
        : [line.from],
    );
  }, [lines, memberRows, nameOf]);
  const isAsking = useNewcomers(roomId, unlisted, isIn && !isOut && isWhole);
  // Whom a question is about has often just joined as well.
  const unnamed = useMemo(
    () =>
      question === null
        ? []
        : accountsIn(question).filter(
            (one) =>
              one !== viewer?.id &&
              nameOf(one) === null &&
              !memberRows.some((row) => accountOf(row) === one),
          ),
    [memberRows, nameOf, question, viewer],
  );
  const isAskingAbout = useNewcomers(roomId, unnamed, isIn && !isOut && isWhole);
  /** The question comes with the names, and not before them. */
  const isNaming =
    unnamed.length > 0 &&
    (isAskingAbout || members.isLoading || members.isFetchingNextPage || readsOn);
  const inRoom = useMemo(
    () => (begins && isWhole ? memberRows.flatMap((one) => accountOf(one) ?? []) : null),
    [begins, isWhole, memberRows],
  );
  useBeginning(open, { room: roomId, name: called, people: inRoom }, showFailure);

  // What the server calls them now, for the lines of a day on which it says nothing.
  const told = useMemo(() => {
    const known = new Map(people?.map(({ account: one, named }) => [one, named?.now ?? null]));
    return memberRows.flatMap(({ user }) => {
      const held = user === null ? null : known.get(user.id);
      return user === null || (held?.handle === user.handle && held.name === (user.name ?? ''))
        ? []
        : [user];
    });
  }, [memberRows, people]);
  useSeenNames(open, told, pages === undefined && opened !== null ? undefined : null);

  const block = useBlockFlow();
  const reportFlow = useReportFlow();
  const press = useChosen(open);
  const actions = useRoomActions(roomId);
  const groups = useGroupActions();

  const toList = useCallback(() => {
    void refreshSealed(client);
    const path: string = CHATS_PATH;
    assertRouterPath(path);
    router.replace(path);
  }, [client, router]);
  const openPanel = useCallback((entry: GroupEntry) => {
    setPanel((held) => ({ seq: (held?.seq ?? 0) + 1, open: true, entry }));
  }, []);
  const onHandOver = useCallback(() => {
    openPanel('successor');
  }, [openPanel]);

  const epoch = room?.epoch ?? null;
  /** The others' devices are told first, where this one is in the group; then the room. */
  const leave = useCallback(
    async (isHandedOver: boolean): Promise<void> => {
      if (epoch === null) return;
      const go = (): Promise<void> => actions.leave(epoch);
      if (opened !== null) {
        const tell = (): Promise<unknown> => chats.leaveGroup({ chat: opened });
        await leaveInOrder(roomId, isHandedOver ? () => onceHandedOver(tell) : tell, go);
      } else if (isOwner) await go();
      else await press({ do: 'decline', room: roomId }, go);
    },
    [actions, chats, epoch, isOwner, opened, press, roomId],
  );
  const leaveNow = useCallback(
    (isHandedOver = false): Promise<void> => {
      setBusy('leaving');
      return leave(isHandedOver)
        .then(toList)
        .finally(() => {
          setBusy(null);
        });
    },
    [leave, toList],
  );
  const onLeaveFailed = useCallback(
    (error: unknown) => {
      if (mustHandOver(error) && !isComing) onHandOver();
      else showFailure(error);
    },
    [isComing, onHandOver, showFailure],
  );
  const onLeave = useCallback(() => {
    leaveNow().catch(onLeaveFailed);
  }, [leaveNow, onLeaveFailed]);
  /** Once somebody else was chosen to lead it. */
  const onLeaveNext = useCallback(() => {
    leaveNow(true).catch(showFailure);
  }, [leaveNow, showFailure]);

  // Whoever reports a group leaves it as well. `reporting`: somebody in it, or null for the group.
  const reporting = useRef<string | null>(null);
  const report = useAccountReport(
    useCallback(
      async (id: string) => {
        const person = reporting.current;
        if (person === null) {
          await reportPrivateGroup({ room: roomId });
          return;
        }
        await chats.report({ id, person });
        void client.invalidateQueries({ queryKey: groupKeys.members(roomId) });
      },
      [chats, client, roomId],
    ),
  );
  const title = room?.title ?? '';
  const openReport = report.onOpen;
  const onReport = useCallback(() => {
    reporting.current = null;
    openReport({ kind: 'group', name: title });
  }, [openReport, title]);
  const onReportPerson = useCallback(
    ({ id, name, handle }: UserSummary) => {
      reporting.current = id;
      openReport({ kind: 'person', name: name ?? `@${handle}` });
    },
    [openReport],
  );
  const isReported = report.status === 'done';
  const wasReported = useRef(isReported);
  useEffect(() => {
    if (isReported && !wasReported.current && reporting.current === null) onLeave();
    wasReported.current = isReported;
  }, [isReported, onLeave]);
  const { details, onDetails } = useChatDetails({
    chats,
    account: device.data?.account ?? null,
    other: null,
    isGroup: true,
    person: null,
    onBlock: nothing,
    onReport,
    onFailed: showFailure,
  });

  const onHad = useCallback((message: string) => {
    setLocal((now) => ({ ...now, removing: message }));
  }, []);
  const bind = useSealedBinders({
    chats,
    account,
    opened,
    onHad,
    onFailed: showFailure,
    onRemoveFailed: showFailure,
  });

  const hasLines = opened === null || pages !== undefined;
  const openedWith = useMemo(
    () => local.openedWith ?? placedTexts(lines),
    [lines, local.openedWith],
  );
  if (isIn && hasLines && local.openedWith === null) {
    setLocal((now) => ({
      ...now,
      openedWith,
      newFrom: chat !== null && chat.unread > 0 ? chat.readPlace : null,
    }));
  }
  const drawn = useMemo(
    () =>
      sealedLines({
        lines,
        conversationId: roomId,
        openedWith,
        sentHere: local.sentHere,
        bind,
        other: null,
      }),
    [bind, lines, local.sentHere, openedWith, roomId],
  );
  const entries = useMemo(() => {
    // A text whose writer is being asked for comes a moment later, with the name.
    const all = privateEntries(drawn.messages, lines, nameOf).filter(
      ({ message }) => !isAsking || message.own || message.author !== null,
    );
    // Nobody of the group hears of this device any more.
    return isOut ? withoutRemoval(all) : all;
  }, [drawn.messages, isAsking, isOut, lines, nameOf]);

  // Whether anything can be written: by the group alone, once this device can take part at all.
  const ofDevice = shutHere({
    device: device.data,
    chat: null,
    lines: [],
    isOld: place === 'nextVersion' || chat?.isTooOld === true,
  });
  // The device answers for a group before its list of chats has it: until then a text has nowhere to go.
  const isAhead = spot?.page === 'chat' && stand?.is === 'open' && chat === null;
  useEffect(() => {
    if (isAhead) void refreshSealed(client);
  }, [client, isAhead]);
  const ofStand =
    begins || isAhead
      ? 'waiting'
      : isJoining
        ? 'joining'
        : spot?.page === 'chat'
          ? spot.shut
          : null;
  // Why one is out of the room is for the device to hear; that one is, the server has said.
  const ofGroup = isOut && ofStand !== 'leaving' ? (outOf(stand) ?? 'outside') : ofStand;
  const isUndecided = ofDevice === null && !isPaused && ofGroup === 'undecided';
  const shut = useShut({
    reason: isPaused ? 'paused' : (ofDevice ?? (ofGroup === 'undecided' ? null : ofGroup)),
    device: device.data,
    me,
    hasThemHere: place === 'here' && device.data?.state !== 'new',
    onSync,
    keeping,
  });
  const waiting = stand?.is === 'unanswered' ? stand.question.key : null;
  const onAsk = useCallback(() => {
    setAgain(waiting);
  }, [waiting]);

  const { removing } = local;
  const onRemovingClose = useCallback(() => {
    setLocal((now) => ({ ...now, removing: null }));
  }, []);
  const isClockWrong = device.data?.isClockWrong === true;
  const backAt = backAtOf(account, usePlacesWrites());
  const away = useMemo(() => awayNote(lines, backAt), [backAt, lines]);
  const isEncrypted = spot?.page === 'chat' && stand?.is !== 'notBegun';
  const notes = useMemo<ChatNote[]>(
    () => [
      ...(isEncrypted ? [{ key: 'encrypted', after: null, kind: 'encrypted' } as const] : []),
      ...drawn.notes,
      ...(away === null ? [] : [away]),
      ...standingNotes({
        chat,
        lines,
        person: null,
        other: null,
        isClockWrong,
        hasWaitedLong: false,
      }),
    ],
    [away, chat, drawn.notes, isClockWrong, isEncrypted, lines],
  );
  const seal: ChatSeal = {
    notes,
    standing: drawn.standing,
    shut: isUndecided ? { reason: 'undecided', onAsk } : shut,
    isRequest: null,
    asks: false,
    canDelete: false,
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
    onDetails,
    report,
    onReport,
    details,
  };

  useGroupInFront(open, {
    chat: isOut ? null : opened,
    waits: stand?.is === 'joining' || stand?.is === 'invited',
    isInFront: appFocused && inFront && online,
  });
  const isConfirmed = useConfirmed(appFocused && inFront, opened?.chat ?? null, thread);
  const onShown = useReading({
    chats,
    chat,
    opened,
    lines,
    isConfirmed,
    appFocused,
    address: isRoute ? roomId : null,
    onSomebodyElse: nothing,
  });
  const onVisible = useCallback(
    (keys: readonly string[]) => {
      onShown(keys);
      const place = newestSeen(entries, new Set(keys));
      if (place !== null) setSeenTo((held) => Math.max(held, place));
    },
    [entries, onShown],
  );

  // What the picker handed to this chat, taken once and only where it can go.
  const canSend = opened !== null && seal.shut === null && question === null;
  const closed = room === null || isOut ? null : closedOf(room, me?.status === 'suspended');
  const takesShare = canSend && closed === null;
  const takenShare = useRef<SharedItem | null>(null);
  useEffect(() => {
    if (!takesShare) return;
    // Taken from the hand-over module, an outside store, then shown.
    takenShare.current = takePendingShare({ conversationId: roomId });
    const item = takenShare.current;
    if (item !== null) setLocal((now) => ({ ...now, sharing: item }));
  }, [roomId, takesShare]);

  const { readDraft, onDraftChange } = usePrivateDraft(roomId, roomId);
  const beforeChat = useBeforeChat({ chat, list: list.data, name: null, account, keeping });
  const inLine = useSendLine();
  const { partsOf, onUnsent } = useParts();
  const { sharing } = local;
  // What is answered may be taken back: its words go from the bar too.
  const replyTo: RoomMessageView | null =
    entries.find(({ message }) => message.id === local.quoted && message.status === 'sent')
      ?.message ?? null;
  const quoted = replyTo?.id ?? null;
  const onSend = useCallback(
    (text: string) => {
      const body = text.trim();
      if (!canSend || closed !== null) {
        // The bar closed under the press, and empties itself after it: the words stand in it again then.
        void Promise.resolve().then(() => {
          wordsBack(roomId, text);
          setLocal((now) => ({ ...now, returned: now.returned + 1 }));
        });
        return;
      }
      if (Array.from(body).length > MESSAGE_BODY_MAX_CODE_POINTS) return;
      const words = { to: roomId, body, sharing };
      const parts = partsOf(words);
      if (parts.length === 0) return;
      setLocal((now) => ({
        ...now,
        sentHere: new Set([...now.sentHere, ...parts.map(({ message }) => message)]),
        sharing: null,
        quoted: null,
      }));
      onDraftChange('');
      setToEnd((count) => count + 1);
      const send = async (): Promise<void> => {
        for (const [at, part] of parts.entries()) {
          await chats.send({ chat: opened, ...part, replyTo: at === 0 ? quoted : null });
        }
        void refreshSealed(client);
      };
      const isHere = holdSession();
      const bringBack = (): void => {
        // Of a session that is over nothing is kept.
        if (!isHere()) return;
        wordsBack(roomId, text);
        setLocal((now) => ({ ...now, sharing, quoted, returned: now.returned + 1 }));
      };
      beforeChat(() => {
        inLine(send, (error) => {
          onUnsent(words, parts);
          bringBack();
          if (codeIn(error) === 'content_invalid') showToast({ kind: 'unsendable' });
          else showFailure(error);
        });
      }, bringBack);
    },
    [
      beforeChat,
      canSend,
      chats,
      client,
      closed,
      inLine,
      onDraftChange,
      onUnsent,
      opened,
      partsOf,
      quoted,
      roomId,
      sharing,
      showFailure,
      showToast,
    ],
  );

  // A message that is answered and not read so far is read up to, and then shown.
  const [sought, setSought] = useState<string | null>(null);
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = thread;
  const isFound = sought !== null && entries.some(({ key }) => key === sought);
  if (sought !== null && (isFound || (!hasNextPage && !isFetching))) {
    setSought(null);
    if (isFound) setShow(({ seq }) => ({ seq: seq + 1, key: sought }));
  }
  const seeks = sought !== null && !isFound && hasNextPage && !isFetching && !isFetchNextPageError;
  useEffect(() => {
    if (seeks) void fetchNextPage();
  }, [fetchNextPage, seeks]);
  const onQuote = useCallback(({ messageId, position }: RoomReply) => {
    if (position !== null) setSought(messageId);
  }, []);
  const onOlder = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching]);

  const onOpenAuthor = useCallback(
    (author: UserSummary) => {
      const path: string = userHref(author);
      assertRouterPath(path);
      router.push(path);
    },
    [router],
  );
  const onCopy = useCallback(
    (messageId: string) => {
      const text = entries.find(({ key }) => key === messageId)?.message.body ?? null;
      if (text === null) return;
      void share.copyText(text).then((copied) => {
        showToast(copied ? { kind: 'copied' } : { kind: 'error', code: 'internal' });
      });
    },
    [entries, showToast],
  );
  const { setMuted } = actions;
  const isMuted = room?.muted ?? false;
  const onToggleMute = useCallback(() => {
    setMuted(!isMuted).catch(showFailure);
  }, [isMuted, setMuted, showFailure]);

  const answer = useCallback(
    (key: string, isYes: boolean) => {
      if (opened === null || answering !== null) return;
      setAnswering(isYes ? 'yes' : 'no');
      chats
        .answerGroup({ chat: opened, key, isYes })
        .then(
          () => {
            setAgain(null);
          },
          (error: unknown) => {
            // The one that is open by now takes its place, without a word.
            if (codeIn(error) !== 'question_changed') showFailure(error);
          },
        )
        .finally(() => {
          void refreshSealed(client).finally(() => {
            setAnswering(null);
          });
        });
    },
    [answering, chats, client, opened, showFailure],
  );

  // The two answers to the invitation. The name that stood there goes to the device with the yes.
  const named = invitation === null ? null : privateInvitation(invitation);
  // Never who the group itself says leads it: a stranger may have written that.
  const inviter = invitation?.inviter.id ?? letIn;
  const joins = group?.name ?? invitation?.groupName ?? null;
  const invitationId = invitation?.id ?? null;
  const decide = useCallback(
    (way: 'join' | 'notNow', ask: () => Promise<unknown>, then: () => void) => {
      setBusy(way);
      ask()
        .then(then, (error: unknown) => {
          showFailure(error);
          void client.invalidateQueries({ queryKey: ['/v1/invitations'] });
        })
        .finally(() => {
          setBusy(null);
        });
    },
    [client, showFailure],
  );
  const onJoin = useCallback(() => {
    if (inviter === null || joins === null) return;
    decide(
      'join',
      () =>
        press({ do: 'join', room: roomId, name: joins, inviter, letInBy: letIn }, async () => {
          if (invitationId !== null) await groups.accept(invitationId);
        }),
      nothing,
    );
  }, [decide, groups, invitationId, inviter, joins, letIn, press, roomId]);
  const onNotNow = useCallback(() => {
    decide(
      'notNow',
      () =>
        press({ do: 'decline', room: roomId }, async () => {
          if (invitationId !== null) await groups.decline(invitationId);
          else if (epoch !== null) await actions.leave(epoch);
        }),
      toList,
    );
  }, [actions, decide, epoch, groups, invitationId, press, roomId, toList]);

  const onDelete = useCallback(() => {
    if (opened === null) return;
    chats
      .deleteChat({ chat: opened, upTo: newestStand(lines) })
      .then(() => {
        onDraftChange('');
        toList();
      })
      .catch(showFailure);
  }, [chats, lines, onDraftChange, opened, showFailure, toList]);

  const { refetch: refetchAccess } = accessQuery;
  const onRefresh = useCallback(() => {
    void refetchAccess();
    chats
      .sync(null)
      .catch(nothing)
      .finally(() => {
        void refreshSealed(client);
      });
  }, [chats, client, refetchAccess]);

  if (!isRoute) return { status: 'error', code: 'not_found', onRetry: nothing };
  // It was this person's once, and nothing of it is on this device.
  const isGone = chat === null && outOf(stand) !== null && invitation === null;
  const isInvited = (spot?.page === 'invited' && !isJoining) || (isShut && invitation !== null);
  const sources: QuerySource[] = [
    meSource,
    querySource(device),
    querySource(list),
    ...(isShut || isOut ? [] : [querySource(accessQuery)]),
    ...(isAsked ? [querySource(groupQuery)] : []),
    ...(opened === null ? [] : [querySource(thread)]),
    ...(seeksInvitation ? [querySource(invitations)] : []),
    ...(isLetIn && ofServer !== null ? [querySource(members)] : []),
  ];
  const state = viewStateOf(sources, () => undefined, online);
  if (isGone) return { status: 'error', code: 'not_found', onRetry: nothing, wasMember: true };
  if (state.status !== 'ready') return state;
  const around = { zone, toast, onRefresh };
  const refreshing = accessQuery.isRefetching;

  if (isInvited) {
    if (invitation === null && seeksFurther) return { status: 'loading' };
    if (isLetIn && letInBy === null && hasMoreMembers) return { status: 'loading' };
    if (invitation === null && room === null) {
      return { status: 'error', code: 'not_found', onRetry: nothing };
    }
    const data: RoomInvited = {
      access: 'invited',
      name: joins,
      ...(invitation === null ? {} : { inviter: invitation.inviter }),
      ...(isLetIn ? { letInBy } : {}),
      people: named?.people ?? room?.memberCount ?? 0,
      isFull: named?.isFull === true,
      answering: busy === 'join' || busy === 'notNow' ? busy : null,
      onJoin: inviter === null || joins === null ? null : onJoin,
      onNotNow,
    };
    return { status: 'ready', data: { ...data, ...around }, refreshing, stale: state.stale };
  }
  if ((isShut && !isOut) || room === null) {
    return seeksFurther
      ? { status: 'loading' }
      : { status: 'error', code: 'not_found', onRetry: nothing };
  }
  if (opened !== null && pages === undefined) return { status: 'loading' };
  // By the keys, where this device is in the group.
  const role = group?.role ?? (begins ? room.role : 'member');
  const memberCount = group?.count ?? room.memberCount;
  const data: RoomMember = {
    access: 'member',
    room: { ...room, role, memberCount },
    recordHref: null,
    entries,
    older: opened === null ? 'end' : edgeFrom(pagedStatus(thread)),
    newer: 'end',
    onOlder,
    onNewer: nothing,
    newFrom: local.newFrom,
    hasUnseen: seenTo > 0 && newestPlace(entries) > seenTo,
    show,
    toEnd,
    atEnd,
    seal,
    question:
      asked === null || isNaming
        ? null
        : {
            ...asked,
            answering,
            onYes: (key) => {
              answer(key, true);
            },
            onNo: (key) => {
              answer(key, false);
            },
          },
    attachments: NO_FILES,
    onNewest: () => {
      setToEnd((count) => count + 1);
    },
    onOpenAuthor,
    onQuote,
    onVisible,
    onAtEnd: setAtEnd,
    composer: {
      closed,
      attach: NO_KIND,
      nextAt: null,
      readDraft,
      onDraftChange,
      returned: local.returned,
      replyTo,
      onReply: (messageId) => {
        setLocal((now) => ({ ...now, quoted: messageId }));
      },
      sharing,
      attachment: null,
      dragging: false,
      onAttach: nothing,
      onRetryAttachment: nothing,
      onRemoveAttachment: () => {
        setLocal((now) => ({ ...now, sharing: null }));
      },
      onSend,
    },
    onRetry: bind.retry,
    onDiscard: bind.discard,
    onCopy,
    onRemove: bind.remove,
    // No single message of a private group can be reported.
    onReportMessage: nothing,
    onReportRoom: onReport,
    onToggleMute,
    onLeave,
    onDelete: outOf(stand) === null ? null : onDelete,
    leaving: busy === 'leaving',
    onOpenGroup: isComing
      ? null
      : () => {
          openPanel('members');
        },
    onHandOver: role === 'owner' && memberCount !== 1 ? onHandOver : null,
    group:
      panel === null
        ? null
        : {
            ...panel,
            onClose: () => {
              setPanel((held) => (held === null ? held : { ...held, open: false }));
            },
            onLeave: onLeaveNext,
            onAnswer: setAgain,
            onReport: onReportPerson,
          },
    onDiscuss: nothing,
    discussing: false,
    report: reportFlow,
    block,
  };
  return { status: 'ready', data: { ...data, ...around }, refreshing, stale: state.stale };
}

/**
 * A private group, by its address: who is in it from the room, what is written in it from this device.
 * `byKeys`: what its sheet has to know besides.
 */
export function usePrivateRoomViewModel(
  routeId: string,
  open: OpenGroups,
  onSync: (isHere: boolean) => void,
  keeping: Keeping = WITHOUT_PASSKEY,
): { vm: RoomViewModel; byKeys: GroupByKeys } {
  const vm = usePrivateRoom(routeId, open, onSync, keeping);
  const view = chatOfRoom(useSealedList(open).data, routeId.toLowerCase());
  const group = groupOfChat(view);
  // Of a group that is left, not entered yet, or without a signed name, nothing can be changed from here.
  const isIn = group !== null && group.role !== null && group.name !== null;
  const chat = isIn ? (view?.onScreen ?? null) : null;
  const people = useGroupPeople(open, chat).data ?? null;
  const press = useChosen(open);
  const stand = group?.stand ?? null;
  const membersOf = useCallback<GroupByKeys['membersOf']>(
    (listed, isWhole) =>
      people === null ? listed : membersByKeys(listed, people, { isWhole, stand }),
    [people, stand],
  );
  return { vm, byKeys: { chat, membersOf, press } };
}
