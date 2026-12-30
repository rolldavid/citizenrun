import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useExploreT } from './use-explore-t';

export type TopicsNoticeProps = {
  /** What went wrong with the topics, in a sentence; null where nothing did. */
  text: string | null;
  onRetry: () => void;
  testID: string;
};

const LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
};
const WORDS: ViewStyle = { flexShrink: 1 };

/** One quiet line with the way to try again: a heart that was put back, or topics that did not load. */
export function TopicsNotice({ text, onRetry, testID }: TopicsNoticeProps): JSX.Element {
  const { t } = useExploreT();
  return (
    // Drawn empty first: a live region says only what comes into it.
    <View role="status" aria-live="polite" accessibilityLiveRegion="polite" testID={testID}>
      {text === null ? null : (
        <View style={LINE}>
          <View style={WORDS}>
            <Text role="caption" tone="secondary">
              {text}
            </Text>
          </View>
          <Button
            variant="quiet"
            size="sm"
            label={t('common:ui.retry')}
            onPress={onRetry}
            testID={`${testID}-retry`}
          />
        </View>
      )}
    </View>
  );
}
