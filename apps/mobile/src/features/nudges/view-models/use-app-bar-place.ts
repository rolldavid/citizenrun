import { usePathname } from 'expo-router';
import { useEffect, useLayoutEffect } from 'react';

import { firstView } from '@/platform/first-view';

import {
  appBarReserveSlot,
  closeAppBarOnView,
  isAppBarShowing,
  noteAppBarPath,
} from '../data/app-bar';

import type { GetAppBarViewModel } from './get-app-bar.types';
import { useVisitValue } from './use-visit-value';

/**
 * Whether the announcement bar stands over the page: all the first frame needs of it, so that nothing
 * moves when its drawing comes. What it says and does comes with the drawing.
 */
export function useAppBarPlace(): Pick<GetAppBarViewModel, 'showing' | 'reserveSlot'> {
  const pathname = usePathname();
  const showing = useVisitValue(isAppBarShowing);
  const reserveSlot = useVisitValue(() => appBarReserveSlot(pathname));
  useEffect(() => {
    noteAppBarPath(pathname);
  }, [pathname]);
  // Before the first paint with the bar, so one that was closed on the server's view is never seen again.
  useLayoutEffect(
    () => (showing ? firstView.onBarClosed(closeAppBarOnView) : undefined),
    [showing],
  );
  return { showing, reserveSlot };
}
