import { useSyncExternalStore } from 'react';

import { isWide, listenToSide, readSide } from './side-code.web';

/**
 * Whether what stands around every page is here, so that the server's view, which has its own drawing
 * of the side navigation, can go without a gap. Code that does not come holds nothing up.
 */
export function useWindowReady(): boolean {
  const { Rail, failed } = useSyncExternalStore(listenToSide, readSide);
  return Rail !== null || failed || !isWide();
}
