import type { JSX } from 'react';

import type { ChatSeal } from '@/features/sealed';

import { useInboxT } from './inbox-t';
import { ClosedBar } from './message-bar';

/** The foot of a private chat this device cannot take part in: one line, and the way in where there is one. */
export function SealedBar({
  shut,
  otherName,
}: {
  shut: NonNullable<ChatSeal['shut']>;
  /** Null in a group. */
  otherName: string | null;
}): JSX.Element {
  const { t } = useInboxT();
  if (shut.reason === 'notLinked') {
    return (
      <ClosedBar
        text={t('sealed:shut.notLinked')}
        action={{
          label: t('sealed:sync'),
          onPress: shut.onSync,
          busy: false,
          testID: 'messages.sync',
        }}
        testID="messages.composer-closed"
      />
    );
  }
  if (shut.reason === 'undecided') {
    return (
      <ClosedBar
        text={t('sealed:ask.waits')}
        action={{
          label: t('sealed:ask.answer'),
          onPress: shut.onAsk,
          busy: false,
          testID: 'messages.answer',
        }}
        testID="messages.composer-closed"
      />
    );
  }
  const words = {
    outdated: t('sealed:shut.outdated'),
    paused: t('sealed:shut.paused'),
    unsure: t('sealed:shut.unsure'),
    replaced: t('sealed:shut.replaced'),
    notInChat: t('sealed:shut.notInChat'),
    leaving: t('sealed:shut.leaving'),
    noRoom: t('sealed:shut.noRoom'),
    stopped:
      otherName === null
        ? t('sealed:shut.stoppedGroup')
        : t('sealed:shut.stopped', { name: otherName }),
  } as const;
  return <ClosedBar text={words[shut.reason]} testID="messages.composer-closed" />;
}
