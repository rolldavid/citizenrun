import type { JSX } from 'react';

import { Nudge } from '@/ui/components/nudge';

import type { KeepCard } from '../view-models/unlock.types';

import { useUnlockT } from './use-unlock-t';

/** The quiet card over the list of chats: one sentence, one button, and a way to close it. */
export function KeepCardRow({ card }: { card: KeepCard }): JSX.Element {
  const t = useUnlockT();
  const isChats = card.kind === 'chats';
  return (
    <Nudge
      text={isChats ? t('unlock:keep') : t('unlock:email')}
      buttonLabel={isChats ? t('unlock:keepThem') : t('unlock:addEmail')}
      onPress={card.onGo}
      onDismiss={card.onClose}
      testID="unlock.card"
    />
  );
}
