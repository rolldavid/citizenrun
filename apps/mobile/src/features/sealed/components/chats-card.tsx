import type { JSX } from 'react';

import { SEALED_OPEN } from '@/lib/protected-chats';
import { Nudge } from '@/ui/components/nudge';

import type { ChatsCard, ChatsSeal } from '../view-models/sealed.types';

import { KeepCard } from './keep-card';
import { SyncLayer } from './layers';
import { deviceText } from './present-sealed';
import { useSealedT } from './use-sealed-t';
import { useSealedToast } from './use-sealed-toast';

type LineCard = Exclude<ChatsCard, { kind: 'keep' }>;

function wordsOf(card: LineCard, t: ReturnType<typeof useSealedT>['t']): [string, string] {
  switch (card.kind) {
    case 'sync':
      return SEALED_OPEN
        ? [t('sealed:card.sync'), t('sealed:sync')]
        : [t('sealed:card.notHere'), t('sealed:link.freshConfirm')];
    case 'added':
      return [t('sealed:card.added', { device: deviceText(card.device, t) }), t('sealed:card.see')];
    case 'replaced':
      return [t('sealed:card.replaced'), t('sealed:link.freshConfirm')];
    case 'twoLists':
      return [t('sealed:card.twoLists'), t('sealed:link.freshConfirm')];
    case 'wasReplaced':
      return [t('sealed:card.wasReplaced'), t('sealed:card.account')];
    case 'recovery':
      return [t('sealed:card.recovery'), t('sealed:card.protect')];
  }
}

/** The one line over the chats that private chats may add: what it says and one thing to do. */
export function ChatsCardRow({ card }: { card: ChatsCard }): JSX.Element {
  return card.kind === 'keep' ? <KeepCard card={card} /> : <CardLine card={card} />;
}

function CardLine({ card }: { card: LineCard }): JSX.Element {
  const { t } = useSealedT();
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

/** What stands over the list: the sheet of a new device, and the word on recovery. */
export function ChatsSealLayer({ seal }: { seal: ChatsSeal }): JSX.Element | null {
  useSealedToast(seal.toast);
  return seal.sync === null ? null : <SyncLayer vm={seal.sync} />;
}
