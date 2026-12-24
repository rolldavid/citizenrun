import { useContext } from 'react';
import type { JSX } from 'react';

import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';

import { useInboxT } from './inbox-t';
import { NewMessageContext } from './new-message';

/** The right pane with no conversation open: what to do next, in the middle of the pane. */
export function MessagesPaneEmpty(): JSX.Element {
  const { t } = useInboxT();
  const onNewMessage = useContext(NewMessageContext);
  return (
    <Screen width="center" appBar={null} testID="messages.pane-empty">
      <EmptyState
        title={t('messages:pane.empty')}
        body={t('messages:pane.body')}
        {...(onNewMessage === null
          ? {}
          : {
              action: {
                label: t('messages:new'),
                onPress: onNewMessage,
                variant: 'primary' as const,
                testID: 'messages.pane-new',
              },
            })}
      />
    </Screen>
  );
}
