import type { JSX } from 'react';

import { EncryptedLayer, StillYoursLayer } from '@/features/sealed';
import type { ChatsSeal, EncryptedAsk, KeepCard, LockedChats, StillYours } from '@/features/sealed';

import type { InboxViewModel } from '../view-models/inbox.types';

import { InboxScreenView } from './inbox-screen';

// The way into private chats as the screen registry draws it, over and in the list of chats. No
// route uses this file.

/** The list of chats with what private chats add to it, and the rows that stand under that. */
function withSeal(
  list: InboxViewModel,
  seal: Pick<ChatsSeal, 'locked' | 'card'>,
  kinds: 'all' | 'discussion',
): InboxViewModel {
  if (list.status !== 'ready') return list;
  const { chats } = list.data;
  const items = chats.list.items.filter(({ thread }) => kinds === 'all' || thread.kind === kinds);
  return {
    ...list,
    data: {
      ...list.data,
      chats: { ...chats, list: { ...chats.list, items } },
      seal: { arriving: false, sync: null, ...seal },
    },
  };
}

/** The sheet at the first private chat, over the list. */
export function EncryptedAskPreview({
  vm,
  list,
}: {
  vm: EncryptedAsk;
  list: InboxViewModel;
}): JSX.Element {
  return (
    <>
      <InboxScreenView vm={list} />
      <EncryptedLayer vm={vm} />
    </>
  );
}

/** The question which of the other places are still theirs, over the list. */
export function StillYoursPreview({
  vm,
  list,
}: {
  vm: StillYours;
  list: InboxViewModel;
}): JSX.Element {
  return (
    <>
      <InboxScreenView vm={list} />
      <StillYoursLayer vm={vm} />
    </>
  );
}

/** The locked private chats in their place, with the discussions under them. */
export function LockedChatsPreview({
  vm,
  list,
}: {
  vm: LockedChats;
  list: InboxViewModel;
}): JSX.Element {
  return <InboxScreenView vm={withSeal(list, { locked: vm, card: null }, 'discussion')} />;
}

/** The quiet card over the chats. */
export function KeepCardPreview({ vm, list }: { vm: KeepCard; list: InboxViewModel }): JSX.Element {
  return <InboxScreenView vm={withSeal(list, { card: vm }, 'all')} />;
}
