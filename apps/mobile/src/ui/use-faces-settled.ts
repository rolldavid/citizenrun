import { useEffect, useState } from 'react';

import { useFontsReady } from './fonts';

/** How long a drawn page waits for the app's faces: past this they are not coming, and the app counts. */
export const FACES_WAIT_MS = 3_000;

/**
 * Whether a page that is `drawn` stands in the app's own faces, or has waited long enough for them.
 * Nobody is left with a view that the app does not replace because a face did not load.
 */
export function useFacesSettled(drawn: boolean): boolean {
  const hasFaces = useFontsReady();
  const [waited, setWaited] = useState(false);
  const waits = drawn && !hasFaces && !waited;
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => {
      setWaited(true);
    }, FACES_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waits]);
  return drawn && (hasFaces || waited);
}
