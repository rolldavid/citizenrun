import { LANDING_PATH, START_PATH } from '@citizenrun/shared';
import { useState } from 'react';

import { usePublicHeroRemoval } from './use-public-hero-removal';

/**
 * Takes the first view the server wrote for the landing or for Explore off the page when that page is
 * not what the person gets: a system screen covers it, or the app went on to another page before it
 * was drawn. Where it is drawn, the page takes the view off itself.
 */
export function useStartViewRemoval(path: string, covered: boolean): void {
  const [first] = useState(path);
  usePublicHeroRemoval({
    tookPageData: first === LANDING_PATH || first === START_PATH,
    chromeShown: false,
    ready: covered || path !== first,
  });
}
