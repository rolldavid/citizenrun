import { useEffect, useRef } from 'react';

import type { PublicPageChrome } from '../view-models/public-page.types';

/**
 * Tells the public page's chrome that the screen has drawn its content, once. On this page there
 * is nothing to take away when that happens, so the call changes nothing a reader sees.
 */
export function usePublicPageReady(publicPage: PublicPageChrome | null): void {
  const told = useRef(false);
  useEffect(() => {
    if (publicPage === null || told.current) return;
    told.current = true;
    publicPage.onReady();
  }, [publicPage]);
}
