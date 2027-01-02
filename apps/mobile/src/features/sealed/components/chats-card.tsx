import type { JSX } from 'react';

import { Nudge } from '@/ui/components/nudge';

import type { ChatsCard, ChatsSeal, StandingCard } from '../view-models/sealed.types';

import { AskingCard } from './asking-card';
import { KeepCardRow } from './keep-card';
import { FreshLayer } from './layers';
import { NewPlaceCard } from './new-place-card';
import { StartOverCard } from './start-over-card';
import { useSealedT } from './use-sealed-t';

const STANDING: readonly StandingCard['kind'][] = ['replaced', 'twoLists', 'wasReplaced'];
const isStanding = (card: ChatsCard): card is StandingCard =>
  STANDING.some((kind) => kind === card.kind);

/** The one card over the chats that private chats may add: what it says and one thing to do. */
export function ChatsCardRow({ card }: { card: ChatsCard }): JSX.Element {
  const { t } = useSealedT();
  if (card.kind === 'added') return <NewPlaceCard card={card} />;
  if (card.kind === 'asks') return <AskingCard card={card} />;
  if (isStanding(card)) return <StartOverCard card={card} />;
  if (card.kind === 'chats' || card.kind === 'email') return <KeepCardRow card={card} />;
  return (
    <Nudge
      text={t('sealed:card.notHere')}
      buttonLabel={t('unlock:startOver')}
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
