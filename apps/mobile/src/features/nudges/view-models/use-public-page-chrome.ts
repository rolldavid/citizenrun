import { useSyncExternalStore } from 'react';

import { safeInternalPath, signInHref } from '@/lib/navigation';
import { links } from '@/platform/links';

import { openGetApp } from '../data/registry';
import { subscribeVisit, visitVersion } from '../data/visit-state';

import type { PublicPageChrome } from './public-page.types';
import { useQrPopover } from './use-qr-popover';

/** The public footer and its popover for a visitor with no session on the web. */
export function usePublicPageChrome(path: string): PublicPageChrome {
  useSyncExternalStore(subscribeVisit, visitVersion, visitVersion);
  const { state: qr, open } = useQrPopover();
  return {
    signUpHref: signInHref(safeInternalPath(path)),
    onOpenInApp: links.appOffered
      ? () => {
          const target = openGetApp('public_page', path);
          if (target?.kind === 'qr') open(target);
        }
      : null,
    qr,
    onReady: (screen) => {
      links.removePublicHero(screen);
    },
  };
}
