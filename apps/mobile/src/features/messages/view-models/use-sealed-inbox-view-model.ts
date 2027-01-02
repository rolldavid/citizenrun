import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useNeedsEmail } from '@/features/auth';
import { useOtherPlaces } from '@/features/sealed';
import type { ChatsCard, ChatsSeal, LockedChats, StillYours } from '@/features/sealed';
import { useMe } from '@/features/system';
import { passkeysKeepChats, usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import {
  noteAwayTold,
  noteBack,
  noteMissingKnown,
  placesNoteOf,
  usePlacesWrites,
} from '@/lib/chats-places-note';
import { withoutChats } from '@/lib/chats-questions';
import type { DeviceNow } from '@/lib/chats-questions';
import { lockedChats, useOpening } from '@/lib/chats-unlock';
import type { OpenChats } from '@/lib/protected-chats';
import type { ReminderKind } from '@/lib/reminder-rhythm';
import { assertRouterPath } from '@/lib/router-path';
import { recipientFor } from '@/lib/share-handoff';
import { useReminder } from '@/lib/use-reminder';
import { storage } from '@/platform/storage';

import {
  useNamesHere,
  useSealedDevice,
  useSealedList,
  useSealedNews,
  useSeenNames,
} from '../data/use-sealed-chats';

import { withAskingNear } from './inbox.build';
import type { InboxRouteInput, InboxViewModel } from './inbox.types';
import { asSilent, unnamedIn, withSealedRows } from './sealed-inbox.build';
import type { Starting } from './use-fresh-start';
import { useAskingBrowsers } from './use-asking-browsers';
import { useInboxViewModel } from './use-inbox-view-model';

const ACCOUNT_PATH = '/settings/account';
const NO_CHATS = [] as const;
const SECOND_MS = 1_000;

/** Says once, after a return, that what was sent before it may be missing: nothing is known to be. */
function useAway(
  way: ChatsPasskey | null,
  person: string | null,
): NonNullable<ChatsSeal['missing']> | null {
  const { keys } = usePasskeyStanding(way);
  const writes = usePlacesWrites();
  const until = keys?.returned?.until ?? null;
  useEffect(() => {
    if (person !== null && until !== null) noteBack(person, until);
  }, [person, until]);
  const isDue = useMemo(
    () => isAwayDue(way === null ? null : person, until, writes),
    [person, until, way, writes],
  );
  return useMemo(
    () =>
      !isDue || person === null
        ? null
        : {
            isAway: true,
            onClose: () => {
              noteAwayTold(person);
            },
          },
    [isDue, person],
  );
}

/** Not before they have said which of their places are still theirs. */
function isAwayDue(person: string | null, until: string | null, _writes: number): boolean {
  if (person === null) return false;
  const { backUntil, awayTold, answeredFor } = placesNoteOf(person);
  return (
    backUntil !== undefined &&
    backUntil !== awayTold &&
    (until === null || (until === backUntil && until === answeredFor))
  );
}

/** Whether some of the chats that came back are missing and the person has not read so. */
function useMissing(
  way: ChatsPasskey | null,
  person: string | null,
): NonNullable<ChatsSeal['missing']> | null {
  const { copy } = usePasskeyStanding(way);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const isMissing = copy !== null && (copy.isBehind || copy.isDamaged);
  const isKnown = useMemo(
    () => person === null || closedFor === person || placesNoteOf(person).knowsMissing === true,
    [closedFor, person],
  );
  return useMemo(
    () =>
      !isMissing || isKnown || person === null
        ? null
        : {
            onClose: () => {
              noteMissingKnown(person);
              // It says the same.
              noteAwayTold(person);
              setClosedFor(person);
            },
          },
    [isKnown, isMissing, person],
  );
}

/** Asks the server anew for the list of devices and for what is new, for chats that do not open now. */
function useAgain({ chats }: OpenChats): { isBusy: boolean; onAgain: () => void } {
  const [isBusy, setIsBusy] = useState(false);
  const onAgain = useCallback(() => {
    setIsBusy(true);
    const done = (): void => {
      setIsBusy(false);
    };
    chats.sync(null).then(done, done);
  }, [chats]);
  return { isBusy, onAgain };
}

/** Making the passkey from the reminder: how often it failed. */
function useKeep(way: ChatsPasskey | null): { failures: number; onKeep: () => void } {
  const [failures, setFailures] = useState(0);
  const onKeep = useCallback(() => {
    way?.make().catch(() => {
      setFailures((count) => count + 1);
    });
  }, [way]);
  return { failures, onKeep };
}

type Fresh = {
  sync: ChatsSeal['sync'];
  onSync: (isHere: boolean) => void;
  starting: Starting;
};

/** When starting over goes by itself, where it was pressed in another place's hour. */
function startsAtOf(device: DeviceNow | undefined): string | null {
  const from = device?.freshFrom ?? null;
  return from === null ? null : new Date(from * SECOND_MS).toISOString();
}

/** What stands in the place of the chats: the way to open them here, or to begin them. */
function useLocked({
  way,
  person,
  device,
  isKept,
  fresh: { sync, onSync, starting },
}: {
  way: ChatsPasskey | null;
  person: string | null;
  device: DeviceNow | undefined;
  /** Whether the server lets passkeys open chats now. */
  isKept: boolean;
  fresh: Fresh;
}): { locked: LockedChats | null; onLed: () => void } {
  const { hasPasskey } = usePasskeyStanding(way);
  const { state, isAsked, onOpen, onNotNow, onArrived } = useOpening(way, person, isKept);
  const [led, setLed] = useState(0);
  // While the chats are on their way the server may know this place before its own list does.
  const without = withoutChats(device);
  const isElsewhere = without === 'elsewhere';
  const isLocked = isElsewhere && hasPasskey === true;
  const isFirst = without === 'first';
  const startsAt = startsAtOf(device);
  const wantsSignIn = device?.wantsSignIn === true;
  useEffect(() => {
    if (!isElsewhere && state === 'opening') onArrived();
  }, [isElsewhere, onArrived, state]);
  const onLed = useCallback(() => {
    setLed((count) => count + 1);
  }, []);
  const locked = useMemo<LockedChats | null>(
    () =>
      isFirst
        ? {
            isFirst: true,
            state: starting.state,
            onOpen: starting.onStart,
            scan: null,
            startOver: null,
            led,
          }
        : !isLocked
          ? null
          : {
              state,
              onOpen,
              onNotNow: isAsked
                ? () => {
                    onNotNow();
                    // The button that stands there then takes the focus.
                    onLed();
                  }
                : null,
              // The code for another device comes with connecting two of them.
              scan: null,
              // Waiting is enough then: nobody gives their chats up for it.
              startOver:
                state === 'paused' && startsAt === null
                  ? null
                  : {
                      isAsking: sync?.open === true,
                      startsAt,
                      isBusy: sync?.isBusy === true,
                      isFailed: sync?.isBroken === true,
                      onAsk: () => {
                        // The question was answered before the hour; now the server wants to see who it is.
                        if (wantsSignIn) starting.onStart();
                        else onSync(false);
                      },
                      onCancel: () => sync?.onClose(),
                      onConfirm: () => sync?.onFresh(),
                    },
              led,
            },
    [
      isAsked,
      isFirst,
      isLocked,
      led,
      onLed,
      onNotNow,
      onOpen,
      onSync,
      starting,
      startsAt,
      state,
      sync,
      wantsSignIn,
    ],
  );
  return { locked, onLed };
}

/** The inbox with what this device holds of the private chats. `way`: the passkey that keeps them. */
export function useSealedInboxViewModel(
  input: InboxRouteInput,
  open: OpenChats,
  fresh: Fresh,
  way: ChatsPasskey | null = null,
): { vm: InboxViewModel; stillYours: StillYours | null } {
  const { sync, onSync, starting } = fresh;
  const vm = useInboxViewModel(input);
  useSealedNews(open);
  const held = useSealedList(open).data;
  const list = held ?? NO_CHATS;
  const device: DeviceNow | undefined = useSealedDevice(open).data;
  const state = device?.state ?? null;
  const isElsewhere = withoutChats(device) === 'elsewhere';
  const startsAt = startsAtOf(device);
  const wantsSignIn = device?.wantsSignIn === true;
  const router = useRouter();
  const { me } = useMe();
  const person = me?.id ?? null;
  const { hasPasskey, canMake } = usePasskeyStanding(way);
  const { locked, onLed } = useLocked({
    ...{ way, person, device, fresh },
    isKept: passkeysKeepChats(me),
  });
  const { stillYours, added } = useOtherPlaces(way, person, state === 'active');
  const asking = useAskingBrowsers(person, open.place === 'here' && state === 'active');
  const missing = useMissing(way, person);
  const away = useAway(way, person);
  const { failures, onKeep } = useKeep(way);
  const { isBusy, onAgain } = useAgain(open);
  const [isClosed, setIsClosed] = useState(false);
  const [toldOf, setToldOf] = useState(() => storage.get('privateChats.listSeen'));
  const hasTwoLists = device?.isListForged === true;
  const listChangedAt =
    device?.listChangedAt == null ? null : new Date(device.listChangedAt * SECOND_MS).toISOString();
  const startedFresh = open.startedFresh ?? null;
  // It is told once for each time it happened, and only when it is over.
  const isNews =
    (startedFresh !== null && state !== 'active') ||
    (state === 'active' && listChangedAt !== null && (toldOf === null || toldOf < listChangedAt));
  const onGo = useCallback(() => {
    const path: string = ACCOUNT_PATH;
    assertRouterPath(path);
    router.push(path);
  }, [router]);
  const onClose = useCallback(() => {
    setIsClosed(true);
  }, []);
  const onTold = useCallback(() => {
    startedFresh?.onTold();
    if (listChangedAt === null) return;
    storage.set('privateChats.listSeen', listChangedAt);
    setToldOf(listChangedAt);
  }, [listChangedAt, startedFresh]);
  // Whoever has private messages and no passkey is reminded of it here, and not beside an open chat.
  const isUnkept =
    hasPasskey === false && canMake && state === 'active' && list.some(({ last }) => last !== null);
  // Nothing stands before it is known whether the one for the chats comes first.
  const isKnown =
    state !== null &&
    held !== undefined &&
    (way === null || hasPasskey !== null) &&
    locked === null;
  const isAsked = isKnown && input.selectedKind === null && away === null;
  const needsEmail = useNeedsEmail();
  const due = useMemo<ReminderKind[]>(() => {
    if (!isAsked) return [];
    return [...(isUnkept ? (['chats'] as const) : []), ...(needsEmail ? (['email'] as const) : [])];
  }, [isAsked, isUnkept, needsEmail]);
  const reminder = useReminder(person, due);
  const seal = useMemo<ChatsSeal>(() => {
    const onStartOver = (): void => {
      if (wantsSignIn) starting.onStart();
      else onSync(true);
    };
    const onBegin = (): void => {
      if (wantsSignIn) starting.onStart();
      else onSync(false);
    };
    const lasting: ChatsCard | null =
      startsAt !== null
        ? null
        : state === 'replaced'
          ? { kind: 'replaced', isBusy, onGo: onAgain, onStartOver, onClose }
          : hasTwoLists
            ? { kind: 'twoLists', isBusy: false, onGo, onStartOver, onClose }
            : isElsewhere && locked === null
              ? {
                  kind: 'sync',
                  onGo: onBegin,
                  onClose,
                }
              : null;
    // Starting over takes whoever began them off the list. Where this place is on it, there is nobody to take off.
    const mayStartOver = startsAt === null && locked === null;
    const news: ChatsCard | null = isNews
      ? {
          ...{ kind: 'wasReplaced', isBusy: false, onGo, onClose: onTold },
          onStartOver: !mayStartOver
            ? null
            : isElsewhere
              ? onBegin
              : state === 'replaced'
                ? onStartOver
                : null,
        }
      : null;
    const reminding: ChatsCard | null =
      reminder === null
        ? null
        : {
            kind: reminder.kind,
            onGo: () => {
              reminder.onDone();
              if (reminder.kind === 'email') onGo();
              else onKeep();
            },
            onClose: reminder.onDone,
          };
    const other: ChatsCard | null =
      asking !== null
        ? { kind: 'asks', ...asking }
        : added === null
          ? null
          : { kind: 'added', ...added };
    // What may have been somebody else comes before the way on.
    const first = news ?? (isClosed ? null : lasting) ?? other;
    const card = first ?? reminding;
    const isAlone = first === null && state === 'active' && startsAt === null && locked === null;
    // The locked part holds the question before starting over itself.
    return {
      arriving: state === 'waiting',
      locked,
      missing: missing ?? (isAlone ? away : null),
      card,
      startsAt: locked === null ? startsAt : null,
      sync: locked === null ? sync : null,
    };
  }, [
    state,
    hasTwoLists,
    isElsewhere,
    isNews,
    isClosed,
    reminder,
    onKeep,
    isBusy,
    onAgain,
    onGo,
    onTold,
    onSync,
    starting,
    startsAt,
    wantsSignIn,
    onClose,
    sync,
    locked,
    missing,
    away,
    added,
    asking,
  ]);

  const rows = vm.status === 'ready' ? vm.data.chats.list.items : NO_CHATS;
  const askers = vm.status === 'ready' ? vm.data.askers : NO_CHATS;
  const filter = vm.status === 'ready' ? vm.data.chats.filter : 'all';
  const isHere = open.place === 'here';
  // A reload forgets whom the person pressed on. The device has their name.
  const named = useNamesHere(open, unnamedIn(list, recipientFor)).data;
  const isLocked = locked !== null;
  const items = useMemo(() => {
    // Their place is taken by the way to open them; the discussions stand under it.
    if (isLocked) return rows.filter(({ thread }) => thread.kind !== 'dm');
    if (!isHere) return asSilent(rows);
    const personOf = (id: string) => recipientFor(id) ?? named?.[id] ?? null;
    const takesDms = filter === 'all' || filter === 'dm';
    return asSilent(withAskingNear(withSealedRows(rows, list, { takesDms, personOf })));
  }, [rows, list, filter, isHere, isLocked, named]);
  useSeenNames(open, askers, null);
  const onFilter = vm.status === 'ready' ? vm.data.chats.onFilter : null;
  useEffect(() => {
    if (!isLocked) return undefined;
    return lockedChats.set(() => {
      onFilter?.('all');
      onLed();
    });
  }, [isLocked, onFilter, onLed]);
  if (vm.status !== 'ready') return { vm, stillYours };
  const { data } = vm;
  return {
    stillYours,
    vm: {
      ...vm,
      data: {
        ...data,
        chats: { ...data.chats, list: { ...data.chats.list, items } },
        seal,
        toast: failures === 0 ? data.toast : { seq: -failures, code: 'internal' },
      },
    },
  };
}
