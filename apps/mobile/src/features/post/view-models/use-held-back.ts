import { useEffect, useRef } from 'react';

import { useScreenFocused } from '@/lib/navigation';
import { links } from '@/platform/links';

/**
 * While `held` and the screen is in front, the system's Back (Android's, and a browser's) runs `onBack`
 * in place of leaving the screen.
 */
export function useHeldBack(held: boolean, onBack: () => void): void {
  const focused = useScreenFocused();
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  const holds = held && focused;
  useEffect(
    () =>
      holds
        ? links.holdBack(() => {
            latest.current();
          })
        : undefined,
    [holds],
  );
}
