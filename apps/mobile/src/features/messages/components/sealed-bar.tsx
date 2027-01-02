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
  return (
    <ClosedBar
      text={
        shut.reason === 'outdated'
          ? t('sealed:shut.outdated')
          : shut.reason === 'paused'
            ? t('sealed:shut.paused')
            : shut.reason === 'unsure'
              ? t('sealed:shut.unsure')
              : shut.reason === 'replaced'
                ? t('sealed:shut.replaced')
                : shut.reason === 'notInChat'
                  ? t('sealed:shut.notInChat')
                  : otherName === null
                    ? t('sealed:shut.stoppedGroup')
                    : t('sealed:shut.stopped', { name: otherName })
      }
      testID="messages.composer-closed"
    />
  );
}
