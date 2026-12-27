import type { JSX, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { motion } from '@/ui/motion';

/** A press this soon after a window of a run opens is still the press that opened it. */
export const DEAF_MS = motion.duration.sheet + motion.duration.fade;

/** False while `open` is false and for a moment after it turns true, so a double click counts once. */
export function useHears(open: boolean): boolean {
  const [hears, setHears] = useState(false);
  if (!open && hears) {
    setHears(false);
  }
  useEffect(() => {
    if (!open) return undefined;
    const listens = setTimeout(() => {
      setHears(true);
    }, DEAF_MS);
    return () => {
      clearTimeout(listens);
    };
  }, [open]);
  return hears;
}

/**
 * Lets no key that is held down press a button inside. The key that pressed Run is often still down
 * when the focus is on the yes, and a browser presses a button again for each repeat.
 */
export function NoHeldKey({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View
      onKeyDownCapture={(event) => {
        // Tab goes on through the page while it is held.
        if (event.nativeEvent.repeat === true && event.nativeEvent.key !== 'Tab') {
          event.preventDefault();
        }
      }}
    >
      {children}
    </View>
  );
}
