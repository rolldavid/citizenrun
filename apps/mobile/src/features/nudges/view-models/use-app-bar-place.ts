import { usePathname } from 'expo-router';
import { useEffect } from 'react';

import { appBarReserveSlot, isAppBarShowing, noteAppBarPath } from '../data/app-bar';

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
  return { showing, reserveSlot };
}
