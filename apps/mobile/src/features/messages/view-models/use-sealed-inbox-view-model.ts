import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { useNeedsEmail } from '@/features/auth';
import type { ChatsCard, ChatsSeal, Keeping } from '@/features/sealed';
import { useMe } from '@/features/system';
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
import { useInboxViewModel } from './use-inbox-view-model';

const ACCOUNT_PATH = '/settings/account';
const NO_CHATS = [] as const;
const SECOND_MS = 1_000;

/** The inbox with what this device holds of the private chats. */
export function useSealedInboxViewModel(
  input: InboxRouteInput,
  open: OpenChats,
  { sync, onSync }: { sync: ChatsSeal['sync']; onSync: (isHere: boolean) => void },
  keeping: Keeping | null = null,
): InboxViewModel {
  const vm = useInboxViewModel(input);
  useSealedNews(open);
  const held = useSealedList(open).data;
  const list = held ?? NO_CHATS;
  const device = useSealedDevice(open).data;
  const state = device?.state ?? null;
  const isElsewhere = state === 'new' && device?.hasOthers === true;
  const router = useRouter();
  const { me } = useMe();
  const [isClosed, setIsClosed] = useState(false);
  const [toldOf, setToldOf] = useState(() => storage.get('privateChats.listSeen'));
  const hasTwoLists = device?.isListForged === true;
  const listChangedAt =
    device?.listChangedAt == null ? null : new Date(device.listChangedAt * SECOND_MS).toISOString();
  // It is told once for each time it happened, and only when it is over.
  const isNews =
    state === 'active' && listChangedAt !== null && (toldOf === null || toldOf < listChangedAt);
  const onGo = useCallback(() => {
    const path: string = ACCOUNT_PATH;
    assertRouterPath(path);
    router.push(path);
  }, [router]);
  const onClose = useCallback(() => {
    setIsClosed(true);
  }, []);
  const onTold = useCallback(() => {
    if (listChangedAt === null) return;
    storage.set('privateChats.listSeen', listChangedAt);
    setToldOf(listChangedAt);
  }, [listChangedAt]);
  // Whoever has private messages and no passkey is reminded of it here, and not beside an open chat.
  const isUnkept =
    keeping?.hasPasskey === false && state === 'active' && list.some(({ last }) => last !== null);
  // Nothing stands before it is known whether the one for the chats comes first.
  const isKnown = state !== null && held !== undefined && keeping?.hasPasskey !== null;
  const isAsked = isKnown && input.selectedKind === null;
  const needsEmail = useNeedsEmail();
  const due = useMemo<ReminderKind[]>(() => {
    if (!isAsked) return [];
    return [...(isUnkept ? (['chats'] as const) : []), ...(needsEmail ? (['email'] as const) : [])];
  }, [isAsked, isUnkept, needsEmail]);
  const reminder = useReminder(me?.id ?? null, due);
  const onKeep = keeping?.onKeep;
  const seal = useMemo<ChatsSeal>(() => {
    const goFresh = (isHere: boolean) => ({
      onGo: () => {
        onSync(isHere);
      },
      onClose,
    });
    const lasting: ChatsCard | null =
      state === 'replaced'
        ? { kind: 'replaced', ...goFresh(true) }
        : hasTwoLists
          ? { kind: 'twoLists', ...goFresh(true) }
          : isElsewhere
            ? { kind: 'sync', ...goFresh(false) }
            : null;
    const news: ChatsCard | null = isNews ? { kind: 'wasReplaced', onGo, onClose: onTold } : null;
    const reminding: ChatsCard | null =
      reminder === null
        ? null
        : {
            kind: reminder.kind,
            onGo: () => {
              reminder.onDone();
              if (reminder.kind === 'email') onGo();
              else onKeep?.();
            },
            onClose: reminder.onDone,
          };
    const card = (isClosed ? null : lasting) ?? news ?? reminding;
    return { arriving: state === 'waiting', card, sync };
  }, [
    state,
    hasTwoLists,
    isElsewhere,
    isNews,
    isClosed,
    reminder,
    onKeep,
    onGo,
    onTold,
    onSync,
    onClose,
    sync,
  ]);

  const rows = vm.status === 'ready' ? vm.data.chats.list.items : NO_CHATS;
  const askers = vm.status === 'ready' ? vm.data.askers : NO_CHATS;
  const filter = vm.status === 'ready' ? vm.data.chats.filter : 'all';
  const isHere = open.place === 'here';
  // A reload forgets whom the person pressed on. The device has their name.
  const named = useNamesHere(open, unnamedIn(list, recipientFor)).data;
  const items = useMemo(() => {
    if (!isHere) return asSilent(rows);
    const personOf = (id: string) => recipientFor(id) ?? named?.[id] ?? null;
    const takesDms = filter === 'all' || filter === 'dm';
    return asSilent(withAskingNear(withSealedRows(rows, list, { takesDms, personOf })));
  }, [rows, list, filter, isHere, named]);
  useSeenNames(open, askers, null);
  if (vm.status !== 'ready') return vm;
  const { data } = vm;
  return {
    ...vm,
    data: {
      ...data,
      chats: { ...data.chats, list: { ...data.chats.list, items } },
      seal,
    },
  };
}
