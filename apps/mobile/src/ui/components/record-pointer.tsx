import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

export type RecordPointerProps = {
  /** The one voting-record line, the same words for equal counts. */
  text: string;
  /** The person's record page. */
  href: string;
  testID: string;
};

// Under a person's row and in from its edge to where the row's words start: past the row's own
// padding, its small avatar and the room after it. The line keeps a target's height to itself, so
// nothing else that can be pressed stands within it.
const ROW: ViewStyle = {
  minHeight: size.target,
  marginTop: space.x1,
  paddingLeft: space.rowPadding + size.avatar.sm + space.x3,
  paddingRight: space.rowPadding,
};

/**
 * C-RecordPointer: the one voting-record line under a person's row on an office page. A link in
 * the secondary caption, underlined line by line as it wraps. It carries the words it is given and
 * nothing else: no category, no direction and no topic's name.
 */
export function RecordPointer({ text, href, testID }: RecordPointerProps): JSX.Element {
  return (
    <View style={ROW}>
      <Text role="caption" tone="secondary">
        <Link href={href} testID={testID}>
          {text}
        </Link>
      </Text>
    </View>
  );
}
