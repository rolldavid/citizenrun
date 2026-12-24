import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { rule } from '@/ui/tokens';

const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/**
 * Says a short sentence to a screen reader, after a change that only shows. A phone's reader is
 * told directly; the web's hears the live region this gives back, which is drawn once and stays.
 */
export function useAnnouncer(testID: string): {
  announce: (text: string) => void;
  region: JSX.Element;
} {
  const [said, setSaid] = useState({ text: '', turn: 0 });
  const announce = useCallback((text: string): void => {
    AccessibilityInfo.announceForAccessibility(text);
    setSaid((before) => ({ text, turn: before.turn + 1 }));
  }, []);
  const region = (
    <View
      style={UNSEEN}
      role="status"
      aria-live="polite"
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      testID={testID}
    >
      {/* A new element for each sentence, so the same one is read again. */}
      <Text key={said.turn} role="caption">
        {said.text}
      </Text>
    </View>
  );
  return { announce, region };
}
