import type { JSX } from 'react';

import { StickyFooter } from '@/ui/components/sticky-footer';

import type { ThreadReady } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';

/**
 * What stands in the composer's place in a request someone sent: the question, Accept and
 * Decline. While one answer is on its way neither can be pressed again, and without a connection
 * Accept says so in its label.
 */
export function RequestFooter({
  composer,
  stale,
}: {
  composer: ThreadReady['composer'];
  stale: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  const held = stale || composer.answering !== null;
  return (
    <StickyFooter
      info={{ line: t('messages:request.question') }}
      primary={{
        label: stale ? t('common:states.offlineAction') : t('messages:request.accept'),
        onPress: composer.onAccept,
        busy: composer.answering === 'accept',
        disabled: held,
        testID: 'messages.request-accept',
      }}
      secondary={{
        label: t('messages:request.decline'),
        onPress: () => {
          if (!held) composer.onDecline();
        },
        variant: 'quiet',
        testID: 'messages.request-decline',
      }}
    />
  );
}
