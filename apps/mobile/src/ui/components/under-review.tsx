import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Notice } from './notice';
import { Text } from './text';

export type UnderReviewProps = {
  /** The line sent for the held item. */
  text: string;
  /** What stays visible with it: a vote row's measure, date and motion. */
  context?: string;
  testID?: string;
};

const CONTEXT: ViewStyle = { marginBottom: space.x2 };

/**
 * C-UnderReview: the one form of "Under review". It stands where the held item stood and keeps that
 * place: the context that stays visible, then an information notice with the line. It shows nothing
 * of the held item, gives no reason, reporter or date, and is no press target. The notice is the
 * status a screen reader hears.
 */
export function UnderReview({ text, context, testID }: UnderReviewProps): JSX.Element {
  return (
    <View testID={testID}>
      {context === undefined ? null : (
        <View style={CONTEXT}>
          <Text role="caption" tone="secondary">
            {context}
          </Text>
        </View>
      )}
      <Notice kind="info" text={text} />
    </View>
  );
}
