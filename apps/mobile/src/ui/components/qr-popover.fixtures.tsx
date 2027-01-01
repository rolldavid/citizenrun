import { encodeQr } from '@citizenrun/shared/qr';
import type { JSX, RefObject } from 'react';
import type { HostInstance } from 'react-native';

import { size } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import { QrCode } from './qr-code';
import type { QrPopoverProps } from './qr-popover';
import { Skeleton } from './skeleton';
import { StoreBadges } from './store-badges';

const close = (): void => undefined;
const open = (): void => undefined;

/** No control: whoever draws a state gives it the control that opens it. */
const NO_ANCHOR: RefObject<HostInstance | null> = { current: null };

const LABEL = 'Scan with your phone’s camera.';

/** The two badges, one above the other, as the popover holds them. */
function badges(state: string): JSX.Element {
  return (
    <StoreBadges
      appStoreUrl="https://store.example.test/apple-app"
      playStoreUrl="https://store.example.test/google-app"
      onOpen={open}
      appleLabel="Download on the App Store"
      googleLabel="Get it on Google Play"
      layout="stack"
      testIDs={{
        apple: `gallery.qr-popover-${state}-apple`,
        google: `gallery.qr-popover-${state}-google`,
      }}
    />
  );
}

export const STATES = {
  open: {
    open: true,
    onClose: close,
    anchor: NO_ANCHOR,
    qr: (
      <QrCode
        matrix={encodeQr('https://go.example.test/')}
        label="QR code that opens the app on your phone"
      />
    ),
    badges: badges('open'),
    label: LABEL,
    testID: 'gallery.qr-popover-open',
  },
  // The code is drawn by a part that loads when the popover first opens: a block stands for it.
  loading: {
    open: true,
    onClose: close,
    anchor: NO_ANCHOR,
    qr: <Skeleton shape="block" width={size.qrCode} height={size.qrCode} />,
    badges: badges('loading'),
    label: LABEL,
    testID: 'gallery.qr-popover-loading',
  },
} as const satisfies Readonly<Record<string, QrPopoverProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
