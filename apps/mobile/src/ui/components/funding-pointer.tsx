import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { Link } from './link';

export type FundingPointerProps = {
  /** The one funding line, the same for every person on a page. */
  text: string;
  /** The link's name for a screen reader, which begins with `text`; without it, `text`. */
  said?: string;
  /** The person's funding page. */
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
 * C-FundingPointer: the one funding line under a person's row on an office page. A link in the
 * secondary caption, underlined line by line as it wraps. It carries the words it is given and
 * nothing else: no amount, no committee and no count.
 */
export function FundingPointer({
  text,
  said,
  href,
  underFigures = false,
  testID,
}: FundingPointerProps): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={underFigures && compact ? ROW_AT_EDGE : ROW}>
      <Link
        href={href}
        row={TARGET}
        line={LINE}
        testID={testID}
        {...(said === undefined ? {} : { label: said })}
      >
        {text}
      </Link>
    </View>
  );
}
