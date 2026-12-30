import { useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useTheme } from '@/ui/theme';

type Navigator = { setOptions(options: { statusBarStyle: 'light' | 'dark' }): void };

/** The page's two gradient grounds: the hero down to `heroEnd`, and the last one from `closeTop`. */
export type Grounds = { heroEnd: number; closeTop: number | null };

/**
 * The style of a phone's status bar over the page: light on the two grounds, and the theme's between
 * them. The stack draws the bar from the options of the page in front, so the style is written there
 * too. `onScrolled` runs with each scroll; `setGrounds` is told where the grounds are.
 */
export function useStatusBar(): {
  style: 'light' | 'dark';
  onScrolled: (offset: number) => void;
  setGrounds: (grounds: Grounds) => void;
} {
  const theme = useTheme();
  const navigation = useNavigation<Navigator>();
  // The bar's own middle is what a ground has to reach.
  const middle = useSafeAreaInsets().top / 2;
  const grounds = useSharedValue<Grounds | null>(null);
  const isOn = useSharedValue(true);
  const [isOnGround, setOnGround] = useState(true);
  const onScrolled = useCallback(
    (offset: number) => {
      'worklet';
      const known = grounds.get();
      if (known === null) return;
      const at = offset + middle;
      const now = at < known.heroEnd || (known.closeTop !== null && at > known.closeTop);
      if (now === isOn.get()) return;
      isOn.set(now);
      scheduleOnRN(setOnGround, now);
    },
    [grounds, isOn, middle],
  );
  const setGrounds = useCallback(
    (next: Grounds) => {
      grounds.set(next);
    },
    [grounds],
  );
  const style = isOnGround || theme.name === 'dark' ? 'light' : 'dark';
  useLayoutEffect(() => {
    navigation.setOptions({ statusBarStyle: style });
  }, [navigation, style]);
  return { style, onScrolled, setGrounds };
}
