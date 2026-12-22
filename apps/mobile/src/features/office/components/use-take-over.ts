import { useLayoutEffect, useRef } from 'react';

import type { PublicPageChrome } from '@/features/nudges';

/**
 * Tells a public page's chrome that the screen has drawn its office in place of the server's
 * #os-hero, once: in the layout effect of the first commit that draws it, so the hero leaves
 * before the browser paints and both change in one frame (PM-links-handoff). A plain effect or an
 * animation frame would let the page be painted under the hero first. With no chrome (a signed-in
 * visitor, the phone apps) it does nothing.
 */
export function useTakeOver(chrome: PublicPageChrome | null, drawn: boolean): void {
  const told = useRef(false);
  useLayoutEffect(() => {
    if (!drawn || told.current) {
      return;
    }
    told.current = true;
    chrome?.onReady();
  }, [drawn, chrome]);
}
