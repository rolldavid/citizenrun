import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { useUnlockT } from './use-unlock-t';

const WORDS: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x4,
};

/** The way on without the old chats, which stands quietly under the one that keeps them. */
export function StartOverPress({
  isHeld,
  onPress,
}: {
  /** While the way over it is being tried. */
  isHeld: boolean;
  onPress: () => void;
}): JSX.Element {
  const label = useUnlockT()('unlock:startOver');
  return (
    <Pressable
      role="button"
      label={label}
      feedback="fill"
      hover="fill"
      onPress={() => {
        if (!isHeld) onPress();
      }}
      testID="unlock.start-over"
    >
      <View style={WORDS}>
        <Text role="label" tone="secondary" align="center">
          {label}
        </Text>
      </View>
    </Pressable>
  );
}
