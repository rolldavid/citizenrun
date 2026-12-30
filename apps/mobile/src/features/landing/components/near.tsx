import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

/** Says once a press on what it holds is near: a pointer over it, a finger on it, a keyboard's focus. */
export function Near({
  onNear,
  style,
  children,
}: {
  onNear: () => void;
  style?: ViewStyle;
  children: ReactNode;
}): JSX.Element {
  return (
    <View onPointerEnter={onNear} onTouchStart={onNear} onFocus={onNear} style={style}>
      {children}
    </View>
  );
}
