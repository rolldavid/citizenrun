import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { haptics } from '@/platform/haptics';

/**
 * Whether a screen reader is on. Only a phone says so: a browser never tells a page, and React Native
 * for Web answers that one always is, so on the web this is false.
 */
export function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  // The haptics module is supported on phones only.
  const known = haptics.supported;
  useEffect(() => {
    if (!known) return undefined;
    let heard = false;
    let gone = false;
    const change = AccessibilityInfo.addEventListener('screenReaderChanged', (now) => {
      heard = true;
      setOn(now);
    });
    AccessibilityInfo.isScreenReaderEnabled().then(
      (now) => {
        // What was said since the question is newer than its answer.
        if (!gone && !heard) setOn(now);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      change.remove();
    };
  }, [known]);
  return known && on;
}
