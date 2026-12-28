import { useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useSettleValue } from '@/ui/motion';
import { z } from '@/ui/tokens';

import type { SlidePlace } from './studio-layout';
import { useDrawn } from './use-drawn';

// While it is under way the picture is over what stands round it.
const OVER: ViewStyle = { zIndex: z.sticky };

/**
 * The picture on its way from the place it had on the stage before to the one it has on this one, so
 * what was made is seen to become the preview. With nowhere to come from it is there at once.
 */
export function Travel({
  from,
  to,
  children,
}: {
  from: SlidePlace | null;
  to: SlidePlace;
  children: ReactNode;
}): JSX.Element {
  // Where it came from as it was put in place: the window may change its size later.
  const [start] = useState(() => {
    if (from === null || from.width === 0 || to.width === 0) return null;
    const x = from.x + from.width / 2 - to.x - to.width / 2;
    const y = from.y + from.height / 2 - to.y - to.height / 2;
    const scale = from.width / to.width;
    return x === 0 && y === 0 && scale === 1 ? null : { x, y, scale };
  });
  const { value, settle } = useSettleValue(start === null ? 0 : 1);
  useEffect(() => {
    if (start !== null) settle(0, 'standard');
  }, [settle, start]);
  const style = useDrawn(() => {
    'worklet';
    if (start === null) return {};
    const left = value.get();
    return {
      transform: [
        { translateX: start.x * left },
        { translateY: start.y * left },
        { scale: 1 + (start.scale - 1) * left },
      ],
    };
  }, [start, value]);
  return <Animated.View style={[OVER, style]}>{children}</Animated.View>;
}
