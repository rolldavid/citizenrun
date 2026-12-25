import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space, textScale } from '@/ui/tokens';

import { Link } from './link';
import { Text } from './text';

/** The official page a figure or a line was read from, worded, and its address. */
export type SourceLineProps = { text: string; url: string; testID: string };

// The line keeps a target's height, and gives back what that leaves empty under its words. At large
// text the words fill it, so the room over and under them is the line's own.
const ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const ROW_SNUG: ViewStyle = { ...ROW, marginTop: space.x1, marginBottom: -space.x2 };
const ROW_LARGE: ViewStyle = { ...ROW, marginTop: space.x3, marginBottom: space.x1 };

/** The outside link to an official page, underlined, on a line of its own. Internal to the design system. */
export function SourceLine({ text, url, testID }: SourceLineProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const large = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View style={large ? ROW_LARGE : ROW_SNUG}>
      <Text role="caption" tone="secondary">
        <Link external={true} href={url} testID={testID}>
          {text}
        </Link>
      </Text>
    </View>
  );
}
