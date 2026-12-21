import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { TabsProps } from './tabs';

const change = (): void => undefined;

export const STATES = {
  // The own profile before it has posts.
  ownProfile: {
    tabs: [
      { id: 'running', label: 'Running' },
      { id: 'bookmarks', label: 'Bookmarks' },
    ],
    active: 'running',
    onChange: change,
    label: 'Profile sections',
    testID: 'gallery.tabs-own-profile',
  },
  withPosts: {
    tabs: [
      { id: 'posts', label: 'Posts' },
      { id: 'running', label: 'Running' },
      { id: 'bookmarks', label: 'Bookmarks' },
    ],
    active: 'bookmarks',
    onChange: change,
    label: 'Profile sections',
    testID: 'gallery.tabs-with-posts',
  },
  withCount: {
    tabs: [
      { id: 'inbox', label: 'Inbox' },
      { id: 'requests', label: 'Requests', count: 3 },
    ],
    active: 'inbox',
    onChange: change,
    label: 'Messages',
    testID: 'gallery.tabs-with-count',
  },
  // More tabs than a phone holds: the row scrolls sideways and opens on the active one.
  overflow: {
    tabs: [
      { id: 'reports', label: 'Reports' },
      { id: 'flags', label: 'Flags' },
      { id: 'removals', label: 'Removals' },
      { id: 'claims', label: 'Claims' },
      { id: 'filings', label: 'Filings' },
      { id: 'links', label: 'Links' },
    ],
    active: 'filings',
    onChange: change,
    label: 'Queues',
    testID: 'gallery.tabs-overflow',
  },
  // A tab that takes a test id of its own in place of the one derived from the row's.
  partIds: {
    tabs: [
      { id: 'inbox', label: 'Inbox' },
      { id: 'requests', label: 'Requests', count: 2 },
    ],
    active: 'inbox',
    onChange: change,
    label: 'Message boxes',
    testID: 'gallery.tabs-part-ids',
    partTestIDs: { requests: 'gallery.tabs-part-ids-own' },
  },
  // A count past the most that is written out.
  countOverflow: {
    tabs: [
      { id: 'inbox', label: 'Inbox' },
      { id: 'requests', label: 'Requests', count: 100 },
    ],
    active: 'requests',
    onChange: change,
    label: 'Message boxes',
    testID: 'gallery.tabs-count-overflow',
  },
  longLabels: {
    tabs: [
      { id: 'helpers', label: 'People who offered to help you' },
      { id: 'saved', label: 'Offices saved to read later on' },
    ],
    active: 'helpers',
    onChange: change,
    label: 'Profile sections',
    testID: 'gallery.tabs-long-labels',
  },
} as const satisfies Readonly<Record<string, TabsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
