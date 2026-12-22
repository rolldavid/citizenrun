import { routeClassOf } from '@citizenrun/shared';
import { usePathname } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { appBarReserveSlot, closeAppBar, isAppBarShowing, noteAppBarPath } from '../data/app-bar';
import { GET_APP_BAR } from '../data/get-app-bar.config';
import { openGetApp } from '../data/registry';
import { subscribeVisit, visitVersion } from '../data/visit-state';

import type { GetAppBarViewModel } from './get-app-bar.types';
import { useQrPopover } from './use-qr-popover';

/** The announcement bar: its state is read from storage at render, so its 14-day return follows the clock. */
export function useGetAppBar(): GetAppBarViewModel {
  useSyncExternalStore(subscribeVisit, visitVersion, visitVersion);
  const pathname = usePathname();
  // An array, so the typed t takes the config's namespaced keys.
  const { t } = useTranslation(['nudges']);
  const { state: qr, open } = useQrPopover();

  useEffect(() => {
    noteAppBarPath(pathname);
  }, [pathname]);

  return {
    showing: isAppBarShowing(),
    text: t(GET_APP_BAR.textKey),
    buttonLabel: t(GET_APP_BAR.buttonKey),
    onGetApp: () => {
      const routeClass = routeClassOf(pathname);
      const path = routeClass === 'public' || routeClass === 'session' ? pathname : '/';
      const target = openGetApp('bar', path);
      if (target?.kind === 'qr') open(target);
    },
    onClose: () => {
      qr.onClose();
      closeAppBar();
    },
    qr,
    reserveSlot: appBarReserveSlot(pathname),
  };
}
