import type { RefObject } from 'react';
import type { HostInstance } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import type { MenuProps } from './menu';
import type { InteractionPreviewState } from './pressable';

const close = (): void => undefined;
const select = (): void => undefined;

/** No control: whoever draws a state gives it the control that opens it. */
const NO_ANCHOR: RefObject<HostInstance | null> = { current: null };

const MENU = { open: true, onClose: close, anchor: NO_ANCHOR, label: 'Post actions' } as const;

export const STATES = {
  // Someone else's post: the destructive action comes last, in the danger color.
  otherPost: {
    ...MENU,
    items: [
      { id: 'share', label: 'Share', icon: 'share', onSelect: select },
      { id: 'report', label: 'Report', icon: 'report', onSelect: select },
      { id: 'block', label: 'Block', icon: 'block', destructive: true, onSelect: select },
    ],
    testID: 'gallery.menu-other-post',
  },
  ownPost: {
    ...MENU,
    items: [
      { id: 'share', label: 'Share', icon: 'share', onSelect: select },
      { id: 'delete', label: 'Delete', icon: 'trash', destructive: true, onSelect: select },
    ],
    testID: 'gallery.menu-own-post',
  },
  noIcons: {
    ...MENU,
    items: [
      { id: 'share', label: 'Share', onSelect: select },
      { id: 'report', label: 'Report', onSelect: select },
      { id: 'block', label: 'Block', destructive: true, onSelect: select },
    ],
    testID: 'gallery.menu-no-icons',
  },
  // The most actions a menu holds.
  sevenItems: {
    ...MENU,
    items: [
      { id: 'share', label: 'Share', icon: 'share', onSelect: select },
      { id: 'copy', label: 'Copy link', icon: 'link', onSelect: select },
      { id: 'edit', label: 'Edit caption', icon: 'edit', onSelect: select },
      { id: 'pin', label: 'Pin to profile', icon: 'pin', onSelect: select },
      { id: 'mute', label: 'Mute', icon: 'mute', onSelect: select },
      { id: 'report', label: 'Report', icon: 'report', onSelect: select },
      { id: 'block', label: 'Block', icon: 'block', destructive: true, onSelect: select },
    ],
    testID: 'gallery.menu-seven-items',
  },
  // A label of 60 characters wraps inside its row.
  longLabel: {
    ...MENU,
    items: [
      { id: 'share', label: 'Share', icon: 'share', onSelect: select },
      {
        id: 'report',
        label: 'Report this post to the people who review the content policy',
        icon: 'report',
        onSelect: select,
      },
    ],
    testID: 'gallery.menu-long-label',
  },
  // The account menu's form: round rows in a margin, and a choice named at the end of its row.
  panel: {
    ...MENU,
    label: 'Account',
    form: 'panel',
    items: [
      { id: 'profile', label: 'Profile', icon: 'profile', onSelect: select },
      {
        id: 'appearance',
        label: 'Appearance',
        icon: 'moon',
        value: 'Match my device',
        onSelect: select,
      },
      { id: 'log-out', label: 'Log out', icon: 'logOut', onSelect: select },
    ],
    testID: 'gallery.menu-panel',
  },
} as const satisfies Readonly<Record<string, MenuProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
