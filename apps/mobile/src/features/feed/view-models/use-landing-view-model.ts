import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import type { PublicPageChrome, QrPopoverState } from '@/features/nudges';
import { getAppEnv } from '@/lib/env';
import { askForAccount } from '@/lib/pending-action';
import { takePublicPageData } from '@/lib/public-page-data';
import { links } from '@/platform/links';

import { buildLanding } from './landing.build';
import type { LandingViewModel } from './landing.types';

function openStore(url: string): void {
  void links.openExternal(url);
}

/**
 * The public footer's chrome, kept the same object while what it shows is the same: the chrome hook
 * answers new callbacks on every render, and the sample's cards should not redraw for them.
 */
function useSteadyChrome(chrome: PublicPageChrome): PublicPageChrome {
  const latest = useRef(chrome);
  useEffect(() => {
    latest.current = chrome;
  });
  const onOpenInApp = useCallback((): void => {
    latest.current.onOpenInApp();
  }, []);
  const onReady = useCallback((): void => {
    latest.current.onReady();
  }, []);
  const { signUpHref, qr } = chrome;
  const { open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose } = qr;
  const steadyQr = useMemo<QrPopoverState>(
    () => ({ open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose }),
    [open, matrix, appStoreUrl, playStoreUrl, onOpenStore, onClose],
  );
  return useMemo(
    () => ({ signUpHref, onOpenInApp, qr: steadyQr, onReady }),
    [signUpHref, onOpenInApp, steadyQr, onReady],
  );
}

/** SCR-landing's view-model. `next` is the route's raw query parameter. It makes no /v1 request. */
export function useLandingViewModel(next: string | null): LandingViewModel {
  // PC6B-33: the landing answer is kept for the page load; read it once per mount.
  const [page] = useState(() => takePublicPageData('landing', {}));
  const publicPage = useSteadyChrome(usePublicPageChrome('/'));
  const { appStoreUrl, playStoreUrl } = getAppEnv();
  const data = page?.data ?? null;
  return useMemo(
    () =>
      buildLanding({
        data,
        next,
        appStoreUrl,
        playStoreUrl,
        publicPage,
        askForAccount,
        openStore,
      }),
    [data, next, appStoreUrl, playStoreUrl, publicPage],
  );
}
