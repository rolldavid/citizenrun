import { publicPageDataRoute } from '@/lib/public-page-data';
import { useFacesSettled } from '@/ui/use-faces-settled';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';

import { EXPLORE_TEST_IDS } from './explore-test-ids';

export { FACES_WAIT_MS } from '@/ui/use-faces-settled';

/**
 * Takes the first view the server wrote off the page once the app draws the same. With a list in it
 * that is when the grid is `drawn`, in the app's own faces; the frame alone goes at once, since the
 * loading blocks stand where its empty tiles stood.
 */
export function useServerView(drawn: boolean): void {
  const settled = useFacesSettled(drawn);
  usePublicHeroRemoval({
    tookPageData: true,
    chromeShown: false,
    list: EXPLORE_TEST_IDS.grid,
    ready: publicPageDataRoute() !== 'explore' || settled,
  });
}
