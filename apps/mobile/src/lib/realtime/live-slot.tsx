import { useEffect, useState } from 'react';
import type { ComponentType, JSX } from 'react';

import { useFramePresence } from '@/lib/session-state';

import { loadLiveUpdates } from './live-code';

/** How long until the code is asked for again where it did not come. */
export const LIVE_CODE_RETRY_MS = 10_000;

/**
 * The root layout's place for the live connection. A visitor has none, so its code comes only where
 * somebody is signed in, or the page was written for an account; the connection itself still waits
 * for Me. It stays once it is here: it ends and starts with the sessions by itself.
 */
export function LiveSlot(): JSX.Element | null {
  const [Live, setLive] = useState<ComponentType | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wanted = useFramePresence() === 'present';
  useEffect(() => {
    if (!wanted || Live !== null) return undefined;
    let isMounted = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    loadLiveUpdates().then(
      ({ LiveUpdates }) => {
        if (isMounted) setLive(() => LiveUpdates);
      },
      () => {
        if (!isMounted) return;
        again = setTimeout(() => {
          setAttempt((count) => count + 1);
        }, LIVE_CODE_RETRY_MS);
      },
    );
    return () => {
      isMounted = false;
      clearTimeout(again);
    };
  }, [wanted, Live, attempt]);
  return Live === null ? null : <Live />;
}
