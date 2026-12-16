import type { JSX } from 'react';
import { View } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { FeedRule } from './feed-rule';
import { Text } from './text';

export type FeedEndProps = {
  /** Translated: "You are caught up". */
  text: string;
};

/**
 * C-FeedEnd: the end of the feed. One quiet line at the gutter between two feed gaps, with room
 * above and below it. It takes no press, and it holds no rule about when it shows: the screen
 * passes it to the list only when there is nothing more to load.
 */
export function FeedEnd({ text }: FeedEndProps): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View>
      <FeedRule />
      <View style={{ paddingVertical: space.x6, paddingHorizontal: layout.gutter }}>
        <Text role="caption" tone="secondary">
          {text}
        </Text>
      </View>
      <FeedRule />
    </View>
  );
}
