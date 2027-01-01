import { lazy, Suspense } from 'react';
import type { JSX, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostInstance } from 'react-native';

import { QrPopover } from '@/ui/components/qr-popover';
import { Skeleton } from '@/ui/components/skeleton';
import { StoreBadges } from '@/ui/components/store-badges';
import { size } from '@/ui/tokens';

import type { QrPopoverState } from '../view-models/public-page.types';

// The code's drawing loads with the first open popover, never with a route (D-164).
const LazyQrCode = lazy(() =>
  import('@/ui/components/qr-code').then((m) => ({ default: m.QrCode })),
);

export type GetAppQrPopoverProps = {
  state: QrPopoverState;
  /** The button that opened it. */
  anchor: RefObject<HostInstance | null>;
  testID: string;
};

/** The block that stands for the code until it is drawn: the code's own square. */
function CodeSkeleton(): JSX.Element {
  return <Skeleton shape="block" width={size.qrCode} height={size.qrCode} />;
}

/**
 * The QR popover a desktop browser opens from "Get the app" or "Open in app": the code, the two
 * store badges and one line. Closed it draws nothing and mounts nothing, so the code's drawing is
 * asked for only after a press.
 */
export function GetAppQrPopover({
  state,
  anchor,
  testID,
}: GetAppQrPopoverProps): JSX.Element | null {
  const { t } = useTranslation('nudges');
  if (!state.open) {
    return null;
  }
  return (
    <QrPopover
      open={true}
      onClose={state.onClose}
      anchor={anchor}
      testID={testID}
      label={t('qr.text')}
      qr={
        state.matrix === null ? (
          <CodeSkeleton />
        ) : (
          <Suspense fallback={<CodeSkeleton />}>
            <LazyQrCode matrix={state.matrix} label={t('qr.label')} />
          </Suspense>
        )
      }
      badges={
        <StoreBadges
          layout="stack"
          appStoreUrl={state.appStoreUrl}
          playStoreUrl={state.playStoreUrl}
          onOpen={state.onOpenStore}
          appleLabel={t('storeBadges.apple')}
          googleLabel={t('storeBadges.google')}
          testIDs={{ apple: `${testID}-apple`, google: `${testID}-google` }}
        />
      }
    />
  );
}
