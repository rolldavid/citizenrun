import type { ColorToken } from '@/ui/tokens';

import type { AccountMenuProps } from './account-menu';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

const MENU = {
  themeChoice: 'system',
  onProfile: press,
  onSettings: press,
  onAppearance: press,
  onLogOut: press,
} as const;

export const STATES = {
  labeled: {
    ...MENU,
    variant: 'labeled',
    account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
    testID: 'gallery.account-menu-labeled',
  },
  labeledHovered: {
    ...MENU,
    variant: 'labeled',
    account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
    testID: 'gallery.account-menu-labeled-hovered',
  },
  // Before the handle is chosen.
  noHandle: {
    ...MENU,
    variant: 'labeled',
    account: { name: 'Dana Okafor', handle: null, image: null },
    testID: 'gallery.account-menu-no-handle',
  },
  // No display name: the handle takes its line.
  handleOnly: {
    ...MENU,
    variant: 'labeled',
    account: { name: null, handle: 'dana_okafor', image: null },
    testID: 'gallery.account-menu-handle-only',
  },
  // Longer than the rail: each line is cut at the room before the arrow.
  longName: {
    ...MENU,
    variant: 'labeled',
    account: {
      name: 'Bartholomew Featherstonehaugh-Whitcombe',
      handle: 'bartholomew_featherstone',
      image: null,
    },
    testID: 'gallery.account-menu-long-name',
  },
  icon: {
    ...MENU,
    variant: 'icon',
    account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
    testID: 'gallery.account-menu-icon',
  },
} as const satisfies Readonly<Record<string, AccountMenuProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  labeledHovered: { hovered: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
