import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { Link } from './link';
import { Text } from './text';

export type OwnWordsProps = {
  /** The person's quoted words and their day, as the line was sent. */
  line: string;
  /** The page the words were published on. */
  source: { label: string; url: string };
  /** Opens the earlier statements on the topic. */
  history: { label: string; onPress: () => void } | null;
  testID: string;
};

// The source keeps a target's height to itself.
const SOURCE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SOURCE_LINE = { role: 'caption' } as const;
// A quiet button's words stand on the text's edge.
const CONTROL: ViewStyle = { alignItems: 'flex-start', marginLeft: -space.x2 };

/**
 * C-OwnWords: a person's own quoted words on a topic: the line as it was sent, the whole statement
 * as a link that opens outside the app, and the way to earlier statements. No word stands before or
 * after the quote, and nothing says what the person supports or believes.
 */
export function OwnWords({ line, source, history, testID }: OwnWordsProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="caption" tone="secondary" selectable={true}>
        {line}
      </Text>
      <Link
        external={true}
        href={source.url}
        row={SOURCE}
        line={SOURCE_LINE}
        testID={`${testID}-source`}
      >
        {source.label}
      </Link>
      {history === null ? null : (
        <View style={CONTROL}>
          <Button
            variant="quiet"
            size="sm"
            label={history.label}
            onPress={history.onPress}
            testID={`${testID}-history`}
          />
        </View>
      )}
    </View>
  );
}
