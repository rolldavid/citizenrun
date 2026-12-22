import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { StoreBadgesProps } from './store-badges';

const open = (): void => undefined;

const APPLE_URL = 'https://store.example.test/apple-app';
const GOOGLE_URL = 'https://store.example.test/google-app';

const BOTH = {
  appStoreUrl: APPLE_URL,
  playStoreUrl: GOOGLE_URL,
  onOpen: open,
  appleLabel: 'Download on the App Store',
  googleLabel: 'Get it on Google Play',
  testIDs: { apple: 'gallery.store-apple', google: 'gallery.store-google' },
} as const;

export const STATES = {
  // Side by side, as the landing page draws them.
  row: { ...BOTH, layout: 'row' },
  // One above the other, as the QR popover draws them.
  stack: { ...BOTH, layout: 'stack' },
  // The app is in one store only: the other badge is not drawn.
  appleOnly: { ...BOTH, playStoreUrl: null, layout: 'row' },
  // In neither store yet: nothing is drawn.
  none: { ...BOTH, appStoreUrl: null, playStoreUrl: null, layout: 'row' },
} as const satisfies Readonly<Record<string, StoreBadgesProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
