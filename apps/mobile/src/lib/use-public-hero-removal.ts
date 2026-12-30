import { useLayoutEffect, useRef } from 'react';

import { links } from '@/platform/links';
import { useWindowReady } from '@/platform/links/side-navigation';

/**
 * Removes the server's #os-hero in the layout effect of the first commit whose screen is 'ready', when the screen
 * took the page's data and no public-page chrome will remove it (a signed-in visitor). Does nothing otherwise.
 */
export function usePublicHeroRemoval(input: {
  tookPageData: boolean;
  chromeShown: boolean;
  ready: boolean;
  /** The test id of the screen's list, for the focus a link of the hero had. */
  list?: string;
}): void {
  const { list } = input;
  const removed = useRef(false);
  const isWindowReady = useWindowReady();
  const due = input.tookPageData && !input.chromeShown && input.ready && isWindowReady;
  // A layout effect runs before the browser paints, in the same commit as the view's first 'ready'
  // render (PM-links-handoff); a plain effect or an animation frame would let the app paint under
  // the hero first.
  useLayoutEffect(() => {
    if (!due || removed.current) {
      return;
    }
    removed.current = true;
    links.removePublicHero(list);
  }, [due, list]);
}
