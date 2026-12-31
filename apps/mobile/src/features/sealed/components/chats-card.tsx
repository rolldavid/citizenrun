import type { JSX } from 'react';

import { Nudge } from '@/ui/components/nudge';

import type { ChatsCard, ChatsSeal } from '../view-models/sealed.types';
import type { KeepCard } from '../view-models/unlock.types';

import { KeepCardRow } from './keep-card';
import { FreshLayer } from './layers';
import { NewPlaceCard } from './new-place-card';
import { useSealedT } from './use-sealed-t';

type Line = Exclude<ChatsCard, { kind: 'added' | KeepCard['kind'] }>;

function wordsOf(card: Line, t: ReturnType<typeof useSealedT>['t']): [string, string] {
  switch (card.kind) {
    case 'sync':
      return [t('sealed:card.notHere'), t('sealed:link.freshConfirm')];
    case 'replaced':
      return [t('sealed:card.replaced'), t('sealed:link.freshConfirm')];
    case 'twoLists':
      return [t('sealed:card.twoLists'), t('sealed:link.freshConfirm')];
    case 'wasReplaced':
      return [t('sealed:card.wasReplaced'), t('sealed:card.account')];
  }
}

/** The one card over the chats that private chats may add: what it says and one thing to do. */
export function ChatsCardRow({ card }: { card: ChatsCard }): JSX.Element {
  const { t } = useSealedT();
  if (card.kind === 'added') return <NewPlaceCard card={card} />;
  if (card.kind === 'chats' || card.kind === 'email') return <KeepCardRow card={card} />;
  const [text, label] = wordsOf(card, t);
  return (
    <Nudge
      text={text}
      buttonLabel={label}
      onPress={card.onGo}
      onDismiss={card.onClose}
      testID="sealed.card"
    />
  );
}

/** What stands over the list: the question before somebody begins again. */
export function ChatsSealLayer({ seal }: { seal: ChatsSeal }): JSX.Element | null {
  return seal.sync === null ? null : <FreshLayer vm={seal.sync} />;
}
