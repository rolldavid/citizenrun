import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space, textScale } from '@/ui/tokens';

import { Link } from './link';

/** The official page a figure or a line was read from, worded, and its address. */
export type SourceLineProps = {
  text: string;
  url: string;
  /** `url` is a page of the app, which opens in place; else the link leaves the app. */
  inApp?: true;
  testID: string;
};

// The line keeps a target's height, and gives back what that leaves empty under its words. At large
// text the words fill it, so the room over and under them is the line's own.
const ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const LINE = { role: 'caption', tone: 'secondary' } as const;
const SNUG: ViewStyle = { marginTop: space.x1, marginBottom: -space.x2 };
const LARGE: ViewStyle = { marginTop: space.x3, marginBottom: space.x1 };

/** The link to the page behind a line, underlined, on a line of its own. Internal to the design system. */
export function SourceLine({ text, url, inApp, testID }: SourceLineProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const large = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View style={large ? LARGE : SNUG}>
      <Link external={inApp !== true} href={url} row={ROW} line={LINE} testID={testID}>
        {text}
      </Link>
    </View>
  );
}
