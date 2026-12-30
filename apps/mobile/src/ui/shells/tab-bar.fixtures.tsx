import type { InteractionPreviewState } from '@/ui/components/pressable';
import type { ColorToken } from '@/ui/tokens';

import type { TabBarProps } from './tab-bar';

export const STATES = {
  exploreActive: {
    active: 'explore',
    unread: { chats: 0, activity: 0 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  campaignsActive: {
    active: 'campaigns',
    unread: { chats: 0, activity: 0 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  chatsActive: {
    active: 'chats',
    unread: { chats: 0, activity: 0 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  activityActive: {
    active: 'activity',
    unread: { chats: 0, activity: 0 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  profileActive: {
    active: 'profile',
    unread: { chats: 0, activity: 0 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  activityUnread: {
    active: 'explore',
    unread: { chats: 0, activity: 3 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Above the largest count a badge writes out.
  activityUnreadOverflow: {
    active: 'explore',
    unread: { chats: 0, activity: 120 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  activityUnreadOne: {
    active: 'explore',
    unread: { chats: 0, activity: 1 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  activityActiveUnread: {
    active: 'activity',
    unread: { chats: 0, activity: 5 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // The most the server counts: the badge stops at its overflow form, the name says the count.
  activityUnreadMax: {
    active: 'explore',
    unread: { chats: 0, activity: 1000 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Two counts side by side: they are never added up.
  bothUnread: {
    active: 'campaigns',
    unread: { chats: 2, activity: 3 },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
} as const satisfies Readonly<Record<string, TabBarProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
