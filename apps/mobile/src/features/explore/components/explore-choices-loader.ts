import { useEffect } from 'react';

import { onDemand } from '@/lib/on-demand';

import type * as ExploreChoicesModule from './explore-choices';

/** The filters, the menu of orders and the results of a search. */
export type ExploreChoices = typeof ExploreChoicesModule;

/**
 * Loads what stands behind a press in Explore, so that the first load holds the buttons alone. The
 * code comes once the page is quiet, or with the press where that is sooner.
 */
export const {
  load: loadExploreChoices,
  useParts: useExploreChoices,
  useAhead: useExploreChoicesAhead,
} = onDemand<ExploreChoices>(() => import('./explore-choices'));

/** The parts for a panel that `open` asks for. Where they do not come it closes, so a press asks again. */
export function useExplorePanel(open: boolean, close: () => void): ExploreChoices | null {
  const { parts, failed, retry } = useExploreChoices(open);
  useEffect(() => {
    if (!open || !failed) return;
    close();
    retry();
  }, [open, failed, close, retry]);
  return parts;
}
