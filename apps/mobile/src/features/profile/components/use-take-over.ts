import { useLayoutEffect, useRef } from 'react';

import type { PublicPageChrome } from '@/features/nudges';
import { useWindowReady } from '@/lib/server-view';

/**
 * Tells a public page's chrome that the screen has drawn the page in place of the server's
 * #os-hero, once: in the layout effect of the first commit that draws it, so the hero leaves
 * before the browser paints and both change in one frame (PM-links-handoff). A plain effect or an
 * animation frame would let the page be painted under the hero first. With no chrome (a signed-in
 * visitor, the phone apps) it does nothing. `screen` names the page where it is the one the
 * server drew, so what was pressed on that view is carried out on it.
 */
export function useTakeOver(
  chrome: PublicPageChrome | null,
  drawn: boolean,
  screen?: string,
): void {
  const told = useRef(false);
  // What stands round the page on a wide window comes with it, as the server's view drew both.
  const isWindowReady = useWindowReady();
  useLayoutEffect(() => {
    if (!drawn || !isWindowReady || told.current) {
      return;
    }
    told.current = true;
    chrome?.onReady(screen);
  }, [drawn, isWindowReady, chrome, screen]);
}
