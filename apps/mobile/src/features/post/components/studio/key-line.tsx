import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { fixed, rule } from '@/ui/tokens';

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The keyboard's focus on a picture of the studio, which cuts what is outside it: the line stands
 * inside its edge, in two tones, so it is seen on every picture. `corner` is the picture's own.
 */
export function KeyLine({ corner, testID }: { corner: number; testID?: string }): JSX.Element {
  const outer = Math.max(corner - rule.focusGap, 0);
  return (
    <View
      style={[
        COVER,
        {
          borderRadius: outer,
          borderWidth: rule.focus,
          borderColor: fixed.studioLineKey,
          margin: rule.focusGap,
        },
      ]}
      pointerEvents="none"
      testID={testID}
    >
      <View
        style={[
          COVER,
          {
            borderRadius: Math.max(outer - rule.focus, 0),
            borderWidth: rule.hairline,
            borderColor: fixed.studioLine,
          },
        ]}
        pointerEvents="none"
      />
    </View>
  );
}
