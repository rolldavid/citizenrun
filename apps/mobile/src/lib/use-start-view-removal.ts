import { LANDING_PATH, START_PATH } from '@citizenrun/shared';
import { useState } from 'react';

import { usePublicHeroRemoval } from './use-public-hero-removal';

/** The pages whose first view the server writes and whose screen takes it off by itself. */
const FIRST_VIEWS: ReadonlySet<string> = new Set([
  LANDING_PATH,
  START_PATH,
  '/campaigns',
  '/chats',
  '/sign-in',
  '/welcome',
]);

/**
 * Takes the first view the server wrote for the landing, for Explore, Campaigns, Chats or sign-in off the page when
 * that page is not what the person gets: a system screen covers it, or the app went on to another page
 * before it was drawn. Where it is drawn, the page takes the view off itself.
 */
export function useStartViewRemoval(path: string, covered: boolean): void {
  const [first] = useState(path);
  usePublicHeroRemoval({
    tookPageData: FIRST_VIEWS.has(first),
    chromeShown: false,
    ready: covered || path !== first,
  });
}
