import { useEffect, useState, useSyncExternalStore } from 'react';
import type { JSX } from 'react';

import type { RailProps } from '@/ui/shells/rail';
import { RailRoom } from '@/ui/shells/rail-room';

import { askForSide, isWide, listenToSide, readSide } from './side-code.web';

/** How long until the code is asked for again where it did not come. */
export const SIDE_NAVIGATION_RETRY_MS = 5_000;

/**
 * The navigation at the side of a wide window, and its place kept free until its code is here. A
 * phone's window never shows it, so the code is no part of the app's first file (D-1194).
 */
export function SideNavigation(props: RailProps): JSX.Element {
  const { Rail, failed } = useSyncExternalStore(listenToSide, readSide);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (Rail !== null) return undefined;
    if (!failed || attempt > 0) askForSide();
    const again = setTimeout(() => {
      setAttempt((count) => count + 1);
    }, SIDE_NAVIGATION_RETRY_MS);
    return () => {
      clearTimeout(again);
    };
  }, [Rail, failed, attempt]);
  return Rail === null ? <RailRoom variant={props.variant} /> : <Rail {...props} />;
}

/**
 * Whether what stands around every page is here, so that the server's view, which has its own drawing
 * of the side navigation, can go without a gap. Code that does not come holds nothing up.
 */
export function useWindowReady(): boolean {
  const { Rail, failed } = useSyncExternalStore(listenToSide, readSide);
  return Rail !== null || failed || !isWide();
}
