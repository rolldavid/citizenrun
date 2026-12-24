import { routeClassOf } from '@citizenrun/shared';
import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { appBarReserveSlot, closeAppBar, isAppBarShowing, noteAppBarPath } from '../data/app-bar';
import { GET_APP_BAR } from '../data/get-app-bar.config';
import { openGetApp } from '../data/registry';

import type { GetAppBarViewModel } from './get-app-bar.types';
import { useQrPopover } from './use-qr-popover';
import { useVisitValue } from './use-visit-value';

/** The announcement bar: its state is read from storage at render, so its 14-day return follows the clock. */
export function useGetAppBar(): GetAppBarViewModel {
  const pathname = usePathname();
  const showing = useVisitValue(isAppBarShowing);
  const reserveSlot = useVisitValue(() => appBarReserveSlot(pathname));
  // An array, so the typed t takes the config's namespaced keys.
  const { t } = useTranslation(['nudges']);
  const { state: qr, open } = useQrPopover();

  useEffect(() => {
    noteAppBarPath(pathname);
  }, [pathname]);

  return {
    showing,
    text: t(GET_APP_BAR.textKey),
    shortText: t(GET_APP_BAR.shortTextKey),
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
    reserveSlot,
  };
}
