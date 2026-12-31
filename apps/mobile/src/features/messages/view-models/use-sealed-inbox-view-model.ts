import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import type { ChatsCard, ChatsSeal } from '@/features/sealed';
import type { OpenChats } from '@/lib/protected-chats';
import { assertRouterPath } from '@/lib/router-path';
import { recipientFor } from '@/lib/share-handoff';
import { storage } from '@/platform/storage';

import {
  useNamesHere,
  useSealedDevice,
  useSealedList,
  useSealedNews,
  useSeenNames,
} from '../data/use-sealed-chats';

import type { InboxRouteInput, InboxViewModel } from './inbox.types';
import {
  asElsewhere,
  asSilent,
  unnamedIn,
  withSealedRequests,
  withSealedRows,
} from './sealed-inbox.build';
import { useInboxViewModel } from './use-inbox-view-model';

const ACCOUNT_PATH = '/settings/account';
const NO_CHATS = [] as const;
const SECOND_MS = 1_000;

/** The inbox and Requests with what this device holds of the private chats. */
export function useSealedInboxViewModel(
  input: InboxRouteInput,
  open: OpenChats,
  { sync, onSync }: { sync: ChatsSeal['sync']; onSync: (isHere: boolean) => void },
): InboxViewModel {
  const vm = useInboxViewModel(input);
  useSealedNews(open);
  const list = useSealedList(open).data ?? NO_CHATS;
  const device = useSealedDevice(open).data;
  const state = device?.state ?? null;
  const isElsewhere = state === 'new' && device?.hasOthers === true;
  const router = useRouter();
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
    const card = isClosed || lasting === null ? news : lasting;
    return { arriving: state === 'waiting', card, sync, toast: null };
  }, [state, hasTwoLists, isElsewhere, isNews, isClosed, onGo, onTold, onSync, onClose, sync]);

  const rows = vm.status === 'ready' ? vm.data.chats.list.items : NO_CHATS;
  const requests = vm.status === 'ready' ? vm.data.conversations.items : NO_CHATS;
  const filter = vm.status === 'ready' ? vm.data.chats.filter : 'all';
  const isHere = open.place === 'here';
  // A reload forgets whom the person pressed on. The device has their name.
  const named = useNamesHere(open, unnamedIn(list, recipientFor)).data;
  const items = useMemo(() => {
    if (!isHere) return asElsewhere(rows);
    const personOf = (id: string) => recipientFor(id) ?? named?.[id] ?? null;
    const takesDms = filter === 'all' || filter === 'dm';
    return asSilent(withSealedRows(rows, list, { takesDms, personOf }));
  }, [rows, list, filter, isHere, named]);
  const askers = useMemo(() => requests.map(({ conversation }) => conversation.other), [requests]);
  useSeenNames(open, askers, null);
  const asked = useMemo(
    () => (isHere ? asSilent(withSealedRequests(requests, list)) : asElsewhere(requests)),
    [requests, list, isHere],
  );
  if (vm.status !== 'ready') return vm;
  const { data } = vm;
  return {
    ...vm,
    data: {
      ...data,
      chats: { ...data.chats, list: { ...data.chats.list, items } },
      conversations: { ...data.conversations, items: asked },
      seal,
    },
  };
}
