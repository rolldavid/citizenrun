import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { Link } from './link';

export type RecordPointerProps = {
  /** The one voting-record line, the same words for equal counts. */
  text: string;
  /** The person's record page. */
  href: string;
  /** The line follows a track record, whose figures start at the row's own edge on a phone. */
  underFigures?: boolean;
  testID: string;
};

// Under a person's row and in from its edge to where the row's words start: past the row's own
// padding, its small avatar and the room after it. The line keeps a target's height to itself, so
// nothing else that can be pressed stands within it.
const TARGET: ViewStyle = { minHeight: size.target };
const LINE = { role: 'caption', tone: 'secondary' } as const;
const ROW: ViewStyle = {
  marginTop: space.x2,
  marginBottom: space.x2,
  paddingLeft: space.rowPadding + size.avatar.sm + space.x3,
  paddingRight: space.rowPadding,
};
const ROW_AT_EDGE: ViewStyle = { ...ROW, paddingLeft: space.rowPadding };

/**
 * C-RecordPointer: the one voting-record line under a person's row on an office page. A link in
 * the secondary caption, underlined line by line as it wraps. It carries the words it is given and
 * nothing else: no category, no direction and no topic's name.
 */
export function RecordPointer({
  text,
  href,
  underFigures = false,
  testID,
}: RecordPointerProps): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={underFigures && compact ? ROW_AT_EDGE : ROW}>
      <Link href={href} row={TARGET} line={LINE} testID={testID}>
        {text}
      </Link>
    </View>
  );
}
