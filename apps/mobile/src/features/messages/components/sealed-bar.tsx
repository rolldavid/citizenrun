import type { JSX } from 'react';

import type { ChatSeal } from '@/features/sealed';
import { SEALED_OPEN } from '@/lib/protected-chats';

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
        text={SEALED_OPEN ? t('sealed:shut.notLinked') : t('sealed:card.notHere')}
        action={{
          label: SEALED_OPEN ? t('sealed:sync') : t('sealed:link.freshConfirm'),
          onPress: shut.onSync,
          busy: false,
          testID: 'messages.sync',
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
