import type { JSX } from 'react';
import type { ViewStyle } from 'react-native';

import { replaceWith } from '@/lib/navigation';
import { Tabs } from '@/ui/components/tabs';
import { space } from '@/ui/tokens';

import { useInboxT } from './inbox-t';

/** The two lists of conversations. */
export type Box = 'inbox' | 'requests';

/** The room over the tabs, in every state of the list. */
export const TABS: ViewStyle = { paddingTop: space.x2 };
// The pane is narrow, so its rows stand closer to its edges than a screen's.
export const PANE_GUTTER = space.x4;

/** The two boxes as tabs. Choosing one replaces the route, so Back never walks between boxes. */
export function BoxTabs({
  box,
  requests,
  inboxHref,
  requestsHref,
}: {
  box: Box;
  /** The requests waiting; none while the count is not known. */
  requests: number;
  inboxHref: string;
  requestsHref: string;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Tabs
      tabs={[
        { id: 'inbox', label: t('messages:tabs.inbox') },
        { id: 'requests', label: t('messages:tabs.requests'), count: requests },
      ]}
      active={box}
      onChange={(id) => {
        replaceWith(id === 'inbox' ? inboxHref : requestsHref);
      }}
      label={t('messages:tabs.label')}
      testID="messages.tabs"
      partTestIDs={{ requests: 'messages.requests-tab' }}
    />
  );
}
