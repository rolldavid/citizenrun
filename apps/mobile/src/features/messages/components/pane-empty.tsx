import { useContext } from 'react';
import type { JSX } from 'react';

import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';

import { CAMPAIGNS_PATH } from '../view-models/chat-paths';
import { NewChatContext } from '../view-models/new-chat-start';

import { EmptyButtons } from './empty-buttons';
import { useInboxT } from './inbox-t';

/** The right pane with no conversation open: what to do next, in the middle of the pane. */
export function MessagesPaneEmpty(): JSX.Element {
  const { t } = useInboxT();
  const startNewChat = useContext(NewChatContext);
  return (
    <Screen width="center" appBar={null} testID="messages.pane-empty">
      <EmptyState art="none" title={t('messages:pane.empty')} body={t('messages:pane.body')} />
      <EmptyButtons>
        {startNewChat === null ? null : (
          <Button
            variant="primary"
            label={t('messages:new')}
            onPress={() => {
              startNewChat();
            }}
            testID="messages.pane-new"
          />
        )}
        <Button
          variant="secondary"
          label={t('messages:pane.campaigns')}
          href={CAMPAIGNS_PATH}
          testID="messages.pane-campaigns"
        />
      </EmptyButtons>
    </Screen>
  );
}
