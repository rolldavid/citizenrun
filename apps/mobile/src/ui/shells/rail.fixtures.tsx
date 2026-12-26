import type { InteractionPreviewState } from '@/ui/components/pressable';
import type { ColorToken } from '@/ui/tokens';

import type { RailProps } from './rail';
import {
  ACCOUNT,
  ACCOUNT_LOADING,
  ACCOUNT_LONG_NAME,
  UNKNOWN_VIEWER,
  VISITOR,
} from './viewer.fixtures';

export const STATES = {
  iconsHome: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  iconsUnread: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 3, activity: 12 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledHome: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledUnread: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 3, activity: 12 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // On a settings page the row at the foot is the active one, not the tab it was opened from.
  labeledInSettings: {
    variant: 'labeled',
    active: 'profile',
    unread: { messages: 0, activity: 0 },
    viewer: { ...ACCOUNT, inSettings: true },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // A route that belongs to no item of the rail.
  labeledNoActive: {
    variant: 'labeled',
    active: null,
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Signed in, while the person's own record still loads.
  labeledLoading: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT_LOADING,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // A name and a handle too long for one line of the foot.
  labeledLongName: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT_LONG_NAME,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // A visitor: what works without an account, and the one prompt.
  labeledVisitor: {
    variant: 'labeled',
    active: 'explore',
    unread: { messages: 0, activity: 0 },
    viewer: VISITOR,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledVisitorMethod: {
    variant: 'labeled',
    active: null,
    unread: { messages: 0, activity: 0 },
    viewer: { ...VISITOR, onMethodPage: true },
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  iconsVisitor: {
    variant: 'icons',
    active: 'explore',
    unread: { messages: 0, activity: 0 },
    viewer: VISITOR,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Until it is known who is here: the mark alone.
  labeledUnknown: {
    variant: 'labeled',
    active: null,
    unread: { messages: 0, activity: 0 },
    viewer: UNKNOWN_VIEWER,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Unread activity and no unread message: one badge.
  iconsActivityOnly: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 0, activity: 7 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // Above the largest count a badge writes out.
  labeledActivityOverflow: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 250 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledActivityActive: {
    variant: 'labeled',
    active: 'activity',
    unread: { messages: 0, activity: 2 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // More unread messages than a badge writes out, on the icon's corner and at the row's end.
  iconsMessagesOverflow: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 100, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledMessagesOverflow: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 100, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  // The items under a pointer, under a press and with the keyboard's focus, in each form.
  labeledHovered: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledPressed: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  labeledFocused: {
    variant: 'labeled',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  iconsHovered: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  iconsPressed: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
  iconsFocused: {
    variant: 'icons',
    active: 'home',
    unread: { messages: 0, activity: 0 },
    viewer: ACCOUNT,
    onNavigate: () => undefined,
    onReselect: () => undefined,
  },
} as const satisfies Readonly<Record<string, RailProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  labeledHovered: { hovered: true },
  labeledPressed: { pressed: true },
  labeledFocused: { focused: true },
  iconsHovered: { hovered: true },
  iconsPressed: { pressed: true },
  iconsFocused: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
