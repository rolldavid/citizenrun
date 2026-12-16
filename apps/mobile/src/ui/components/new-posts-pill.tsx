import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { motion, useRise } from '@/ui/motion';
import { space, z } from '@/ui/tokens';

import { Button } from './button';

export type NewPostsPillProps = {
  /** Translated: "New posts". Never a count. */
  label: string;
  onPress: () => void;
  visible: boolean;
  testID: string;
};

// Across the top of what holds it, with the button at the middle: the row itself takes no press.
const PLACE: ViewStyle = {
  position: 'absolute',
  top: space.x2,
  left: 0,
  right: 0,
  alignItems: 'center',
  zIndex: z.sticky,
};

function ShownPill({ label, onPress, testID }: Omit<NewPostsPillProps, 'visible'>): JSX.Element {
  // The pill is drawn at its start first, so the rise has somewhere to come from.
  const [risen, setRisen] = useState(false);
  const rise = useRise(risen, motion.distance.riseIncoming, motion.duration.fade);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setRisen(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <View
      style={PLACE}
      pointerEvents="box-none"
      role="status"
      aria-live="polite"
      accessibilityLiveRegion="polite"
    >
      <Animated.View style={rise}>
        <Button
          variant="primary"
          size="sm"
          icon="send"
          label={label}
          onPress={onPress}
          testID={testID}
        />
      </Animated.View>
    </View>
  );
}

/**
 * C-NewPostsPill: tells a reader the feed has newer items without moving it under them. One small
 * brand button with the upward arrow, at the middle of the top of what holds it, over the feed. It
 * rises in once when it appears, as every arrival does, and a screen reader hears its label then.
 * The screen places it under the app bar, decides when it shows and what a press does; the pill
 * never shows a count and never moves the feed by itself.
 */
export function NewPostsPill({
  label,
  onPress,
  visible,
  testID,
}: NewPostsPillProps): JSX.Element | null {
  return visible ? <ShownPill label={label} onPress={onPress} testID={testID} /> : null;
}
