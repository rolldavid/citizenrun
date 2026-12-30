import { useLayoutEffect, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import type { HostInstance, LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { heightOfHost } from '@/ui/host-height';
import type { AnimatedStyle } from '@/ui/motion';

/**
 * A row that says how high it is: before its first paint where the platform can tell, so what is laid
 * out by it stands right from the start, and at every change after that.
 */
export function MeasuredRow({
  onHeight,
  style,
  moved = null,
  onFocus,
  testID,
  children,
}: {
  onHeight: (height: number) => void;
  style: ViewStyle | null;
  /** The move it makes with the rest of the top. */
  moved?: AnimatedStyle;
  onFocus?: () => void;
  testID: string;
  children: ReactNode;
}): JSX.Element {
  const row = useRef<HostInstance>(null);
  const say = useRef(onHeight);
  useLayoutEffect(() => {
    say.current = onHeight;
  }, [onHeight]);
  useLayoutEffect(() => {
    const height = heightOfHost(row.current);
    if (height !== null) say.current(height);
  }, []);
  return (
    <Animated.View
      ref={row}
      style={[style, moved]}
      pointerEvents="box-none"
      testID={testID}
      onLayout={(event: LayoutChangeEvent) => {
        // Under another page the web takes the whole screen out of the layout: it keeps its height.
        const { height } = event.nativeEvent.layout;
        if (height > 0) onHeight(height);
      }}
      {...(onFocus === undefined ? {} : { onFocus })}
    >
      {children}
    </Animated.View>
  );
}
