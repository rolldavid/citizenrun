import type { JSX } from 'react';
import type { ViewStyle } from 'react-native';

import { Tabs } from '@/ui/components/tabs';
import { space } from '@/ui/tokens';

import type { ChatsFilter } from '../view-models/inbox.types';

import { useInboxT } from './inbox-t';

/** The two lists: every chat, and what waits for an answer. */
export type Box = 'inbox' | 'requests';

/** The room over the filters, in every state of the list. */
export const TABS: ViewStyle = { paddingTop: space.x2 };
// The pane is narrow, so its rows stand closer to its edges than a screen's.
export const PANE_GUTTER = space.x4;

/** The kinds of chats, one shown at a time. They stay over the list while it scrolls. */
export function ChatFilters({
  filter,
  onFilter,
}: {
  filter: ChatsFilter;
  onFilter: (filter: ChatsFilter) => void;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Tabs
      tabs={[
        { id: 'all', label: t('messages:filters.all') },
        { id: 'dm', label: t('messages:filters.dm') },
        { id: 'group', label: t('messages:filters.group') },
        { id: 'discussion', label: t('messages:filters.discussion') },
      ]}
      active={filter}
      onChange={(id) => {
        onFilter(id as ChatsFilter); // the ids are the ones above
      }}
      label={t('messages:filters.label')}
      testID="messages.filter"
      partTestIDs={{
        all: 'messages.filter-all',
        dm: 'messages.filter-dm',
        group: 'messages.filter-group',
        discussion: 'messages.filter-discussion',
      }}
    />
  );
}
