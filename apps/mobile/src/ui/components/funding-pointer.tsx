import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

export type FundingPointerProps = {
  /** The one funding line, the same for every person on a page. */
  text: string;
  /** The person's funding page. */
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
 * C-FundingPointer: the one funding line under a person's row on an office page. A link in the
 * secondary caption, underlined line by line as it wraps. It carries the words it is given and
 * nothing else: no amount, no committee and no count.
 */
export function FundingPointer({ text, href, testID }: FundingPointerProps): JSX.Element {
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
