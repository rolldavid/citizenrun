import type { RefObject } from 'react';
import type { HostInstance } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import type { LeavePopoverProps } from './leave-popover';
import type { InteractionPreviewState } from './pressable';

/** No control: whoever draws a state gives it the button that opens it. */
const NO_ANCHOR: RefObject<HostInstance | null> = { current: null };

const DONATE = {
  open: true,
  onClose: () => undefined,
  anchor: NO_ANCHOR,
  title: "This opens the campaign's own page",
  href: 'https://give.example.test/okafor?ref=site',
  domain: 'give.example.test',
  openLabel: 'Open',
} as const;

export const STATES = {
  donate: {
    ...DONATE,
    testID: 'gallery.leave-popover-donate',
    linkTestID: 'gallery.leave-popover-donate-link',
    domainTestID: 'gallery.leave-popover-donate-domain',
  },
  // A long domain is printed whole: it is what the sentence is about.
  longDomain: {
    ...DONATE,
    href: 'https://volunteer.dana-okafor-for-fixture-wren-county-treasurer.example/',
    domain: 'volunteer.dana-okafor-for-fixture-wren-county-treasurer.example',
    testID: 'gallery.leave-popover-long-domain',
    linkTestID: 'gallery.leave-popover-long-domain-link',
    domainTestID: 'gallery.leave-popover-long-domain-domain',
  },
} as const satisfies Readonly<Record<string, LeavePopoverProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
