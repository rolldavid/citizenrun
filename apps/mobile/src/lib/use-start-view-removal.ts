import { START_PATH } from '@citizenrun/shared';
import { useState } from 'react';

import { usePublicHeroRemoval } from './use-public-hero-removal';

/**
 * Takes the first view the server wrote for Explore off the page when Explore is not what the person
 * gets: a system screen covers it, or the app went on to another page before Explore was drawn. Where
 * Explore is drawn, Explore takes it off itself.
 */
export function useStartViewRemoval(path: string, covered: boolean): void {
  const [first] = useState(path);
  usePublicHeroRemoval({
    tookPageData: first === START_PATH,
    chromeShown: false,
    ready: covered || path !== START_PATH,
  });
}
