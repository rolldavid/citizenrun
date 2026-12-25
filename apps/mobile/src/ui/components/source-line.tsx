import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

/** The official page a figure or a line was read from, worded, and its address. */
export type SourceLineProps = { text: string; url: string; testID: string };

// The line keeps a target's height, and gives back what that leaves empty around its words.
const ROW: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  marginBottom: -space.x2,
};

/** The outside link to an official page, underlined, on a line of its own. Internal to the design system. */
export function SourceLine({ text, url, testID }: SourceLineProps): JSX.Element {
  return (
    <View style={ROW}>
      <Text role="caption" tone="secondary">
        <Link external={true} href={url} testID={testID}>
          {text}
        </Link>
      </Text>
    </View>
  );
}
