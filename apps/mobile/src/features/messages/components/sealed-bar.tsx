import type { JSX } from 'react';

import type { ChatSeal } from '@/features/sealed';

import { useInboxT } from './inbox-t';
import { ClosedBar } from './message-bar';

/** The foot of a private chat this device cannot take part in: one line, and the way in where there is one. */
export function SealedBar({
  shut,
  otherName,
  hasMessages = false,
}: {
  shut: NonNullable<ChatSeal['shut']>;
  /** Null in a group. */
  otherName: string | null;
  /** Whether there is something to read over it. */
  hasMessages?: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  if (shut.reason === 'notLinked') {
    return (
      <ClosedBar
        text={t('sealed:card.notHere')}
        action={{
          label: t('unlock:startOver'),
          onPress: shut.onSync,
          busy: false,
          testID: 'messages.sync',
        }}
        testID="messages.composer-closed"
      />
    );
  }
  if (shut.reason === 'locked') {
    return (
      <ClosedBar
        // Not that they are locked, under some that can be read.
        text={
          shut.state === 'failed'
            ? t('errors:generic')
            : shut.state === 'paused'
              ? t('unlock:notNowHere')
              : hasMessages || shut.isFirst === true
                ? ''
                : t('unlock:locked')
        }
        action={{
          label:
            shut.isFirst === true
              ? t('unlock:start')
              : shut.state === 'paused'
                ? t('common:device.tryAgain')
                : t('unlock:open'),
          onPress: shut.onOpen,
          busy: shut.state === 'busy' || shut.state === 'opening',
          testID: 'messages.unlock',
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
    joining: t('sealed:shut.joining'),
    waiting: t('sealed:shut.waiting'),
    noRoom: t('sealed:shut.noRoom'),
    left: t('sealed:shut.left'),
    removed: t('sealed:shut.removed'),
    outside: t('messages:thread.noAccess'),
    stopped:
      otherName === null
        ? t('sealed:shut.stoppedGroup')
        : t('sealed:shut.stopped', { name: otherName }),
  } as const;
  return <ClosedBar text={words[shut.reason]} testID="messages.composer-closed" />;
}
