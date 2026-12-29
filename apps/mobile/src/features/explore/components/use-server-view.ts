import { useEffect, useState } from 'react';

import { publicPageDataRoute } from '@/lib/public-page-data';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { useFontsReady } from '@/ui/fonts';

import { EXPLORE_TEST_IDS } from './explore-test-ids';

/** How long a drawn grid waits for the app's faces: past this they are not coming, and the app counts. */
export const FACES_WAIT_MS = 3_000;

/**
 * Takes the first view the server wrote off the page once the app draws the same. With a list in it
 * that is when the grid is `drawn`, in the app's own faces; the frame alone goes at once, since the
 * loading blocks stand where its empty tiles stood. Nobody is left with a page that does not answer
 * because a face did not load.
 */
export function useServerView(drawn: boolean): void {
  const hasFaces = useFontsReady();
  const [waited, setWaited] = useState(false);
  const waits = drawn && !hasFaces && !waited;
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => {
      setWaited(true);
    }, FACES_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waits]);
  usePublicHeroRemoval({
    tookPageData: true,
    chromeShown: false,
    list: EXPLORE_TEST_IDS.grid,
    ready: publicPageDataRoute() !== 'explore' || (drawn && (hasFaces || waited)),
  });
}
