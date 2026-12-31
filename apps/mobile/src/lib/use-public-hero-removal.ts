import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { links } from '@/platform/links';
import type { PageFontFace } from '@/platform/links';
import { useWindowReady } from '@/platform/links/window-ready';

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
  /**
   * Faces that are all the page still waits for. The browser is asked for them itself: the app's own answer
   * comes with a drawing of everything, and the page is not held back for that.
   */
  readyWith?: readonly PageFontFace[] | null;
}): void {
  const { list, readyWith = null } = input;
  const removed = useRef(false);
  const isWindowReady = useWindowReady();
  const isOurs = input.tookPageData && !input.chromeShown && isWindowReady;
  const due = isOurs && input.ready;
  const remove = useCallback(() => {
    if (removed.current) return;
    removed.current = true;
    links.removePublicHero(list);
  }, [list]);
  // A layout effect runs before the browser paints, in the same commit as the view's first 'ready'
  // render (PM-links-handoff); a plain effect or an animation frame would let the app paint under
  // the hero first.
  useLayoutEffect(() => {
    if (due) remove();
  }, [due, remove]);
  const faces = isOurs && !due ? readyWith : null;
  useEffect(() => {
    if (faces === null) return undefined;
    let live = true;
    void links.fontsReady(faces).then((areHere) => {
      if (live && areHere) remove();
    });
    return () => {
      live = false;
    };
  }, [faces, remove]);
}
