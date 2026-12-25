import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';

/**
 * Closes an open overlay of a page when another page opens. On a phone a link or a notification
 * puts its page in front of the screen, which stays mounted, and an overlay stands in a window over
 * both. One that is not `ofPage` stays.
 */
export function usePageOverlay(open: boolean, close: () => void, ofPage: boolean): void {
  const pathname = usePathname();
  const seen = useRef(pathname);
  const latest = useRef(close);

  useEffect(() => {
    latest.current = close;
  }, [close]);

  useEffect(() => {
    if (seen.current === pathname) return;
    seen.current = pathname;
    if (open && ofPage) latest.current();
  }, [pathname, open, ofPage]);
}
