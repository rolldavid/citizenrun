import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { motion, useStamp } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { rule, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Text } from './text';

/**
 * The style that stamps a control's content when `done` turns on (MO-follow): from the done scale
 * onto the stamp spring, once for each change from false to true. A control that mounts done plays
 * nothing, and turning off cuts back. Under reduced motion the new content fades in.
 */
export function useDoneStamp(done: boolean): AnimatedStyle {
  const [seen, setSeen] = useState(done);
  const [playKey, setPlayKey] = useState<number | null>(null);
  // Counted while rendering, so the stamp starts in the frame the done state is first drawn in.
  if (seen !== done) {
    setSeen(done);
    if (done) setPlayKey((playKey ?? 0) + 1);
  }
  return useStamp(playKey, { scale: motion.scale.done });
}

export type WidthLockProps = {
  /** What the button draws in its other state: its label, and the check of a done state. */
  twin: { label: string; done: boolean };
  /** The size of the button it holds; default 'md', whose side room the large button shares. */
  size?: 'md' | 'sm';
  /** The button, at the full width of the lock. */
  children: ReactNode;
};

// The twin takes no height and is never seen: only its width counts.
const TWIN: ViewStyle = { height: 0, overflow: 'hidden' };
// The room a button keeps at each side of its label, with its outline.
const TWIN_BOX: ViewStyle = {
  flexDirection: 'row',
  alignSelf: 'flex-start',
  gap: space.x2,
  paddingHorizontal: space.x4 + rule.hairline,
};
const TWIN_BOX_SMALL: ViewStyle = { ...TWIN_BOX, paddingHorizontal: space.x3 + rule.hairline };

/**
 * Keeps a two-state button as wide as the wider of its two states, from the first frame: under the
 * button stands a copy of what its other state draws, with no height, so the box takes the larger
 * width of the two. A done state then never moves a neighbour.
 */
export function WidthLock({ twin, size: sizeName = 'md', children }: WidthLockProps): JSX.Element {
  const small = sizeName === 'sm';
  return (
    <View>
      {children}
      <View
        style={TWIN}
        pointerEvents="none"
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <View style={small ? TWIN_BOX_SMALL : TWIN_BOX}>
          {twin.done ? <Icon name="check" size="medium" /> : null}
          <Text role={small ? 'label' : 'bodyStrong'} numberOfLines={1}>
            {twin.label}
          </Text>
        </View>
      </View>
    </View>
  );
}
