import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Dimensions } from 'react-native';
import type { HostInstance } from 'react-native';

/** How often a block that is still far away looks where it stands. */
const LOOK_MS = 250;

/**
 * Whether a block has come near what is seen: within half a window over or under it. It stays true
 * from then on, so what a block started for it is not started again by scrolling. While `wanted` is
 * false nothing is measured. The view of `ref` needs `collapsable={false}`, which keeps it measurable.
 */
export function useNearView(wanted: boolean): {
  ref: RefObject<HostInstance | null>;
  near: boolean;
} {
  const ref = useRef<HostInstance>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!wanted || near) return;
    let watching = true;
    const look = (): void => {
      ref.current?.measureInWindow((_x, y, _width, height) => {
        const seen = Dimensions.get('window').height;
        const reach = seen / 2;
        if (watching && y < seen + reach && y + height > -reach) setNear(true);
      });
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => {
      watching = false;
      clearInterval(timer);
    };
  }, [wanted, near]);
  return { ref, near };
}
