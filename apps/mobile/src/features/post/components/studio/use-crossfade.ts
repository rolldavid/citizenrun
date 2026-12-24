import { useEffect, useState } from 'react';

import { useFade } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';

/**
 * The style of what is drawn anew when `key` changes: it fades in, where what stood there before was
 * cut (MO-tools, MO-studio-stage). The first drawing is there at once.
 */
export function useCrossfade(key: string): AnimatedStyle {
  const [shown, setShown] = useState({ key, settled: true });
  if (shown.key !== key) setShown({ key, settled: false });
  const { settled } = shown;
  const fade = useFade(settled);
  useEffect(() => {
    if (settled) return undefined;
    const frame = requestAnimationFrame(() => {
      setShown((before) => ({ ...before, settled: true }));
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [settled, key]);
  // Off at once, so that the new drawing has nothing to come from but clear.
  return settled ? fade : { opacity: 0 };
}
