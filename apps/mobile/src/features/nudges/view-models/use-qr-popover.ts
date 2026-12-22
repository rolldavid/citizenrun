import { usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { links } from '@/platform/links';

import type { GetAppTarget } from '../data/get-app-target';

import type { QrPopoverState } from './public-page.types';

type QrTarget = Extract<GetAppTarget, { kind: 'qr' }>;

type PopoverData = {
  open: boolean;
  matrix: readonly (readonly boolean[])[] | null;
  appStoreUrl: string | null;
  playStoreUrl: string | null;
};

const CLOSED: PopoverData = { open: false, matrix: null, appStoreUrl: null, playStoreUrl: null };

/** The QR popover of one button: opens on a desktop target, loads the encoder lazily, closes on a route change. */
export function useQrPopover(): { state: QrPopoverState; open: (target: QrTarget) => void } {
  const pathname = usePathname();
  const [data, setData] = useState<PopoverData>(CLOSED);
  // Each open or close starts a new generation; a matrix that arrives for an older one is ignored.
  const generation = useRef(0);
  const lastPath = useRef(pathname);

  const close = useCallback((): void => {
    generation.current += 1;
    setData((current) => (current.open ? CLOSED : current));
  }, []);

  const open = useCallback(
    (target: QrTarget): void => {
      generation.current += 1;
      const mine = generation.current;
      setData({
        open: true,
        matrix: null,
        appStoreUrl: target.appStoreUrl,
        playStoreUrl: target.playStoreUrl,
      });
      // D-164: the encoder loads with the popover, never with the route.
      import('../data/qr-matrix').then(
        ({ matrixFor }) => {
          if (generation.current !== mine) return;
          let matrix: boolean[][];
          try {
            matrix = matrixFor(target.qrValue);
          } catch (error) {
            if (error instanceof RangeError) {
              close();
              return;
            }
            throw error;
          }
          setData((current) => (current.open ? { ...current, matrix } : current));
        },
        () => {
          // A chunk that failed to load (D-163).
          if (generation.current !== mine) return;
          if (!links.reloadOnce('chunk_error')) close();
        },
      );
    },
    [close],
  );

  // The popover closes when the route changes.
  useEffect(() => {
    if (pathname !== lastPath.current) {
      lastPath.current = pathname;
      close();
    }
  }, [pathname, close]);

  const onOpenStore = useCallback(
    (store: 'apple' | 'google'): void => {
      const url = store === 'apple' ? data.appStoreUrl : data.playStoreUrl;
      if (url !== null) {
        void links.openExternal(url);
      }
    },
    [data.appStoreUrl, data.playStoreUrl],
  );

  return { state: { ...data, onOpenStore, onClose: close }, open };
}
