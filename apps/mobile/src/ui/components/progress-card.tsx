import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, space, textScale } from '@/ui/tokens';

import { GradientFill } from './gradient-fill';
import { Text } from './text';

export type ProgressCardProps = {
  /** A C-ProgressRing or a C-DeadlineRing. */
  ring: ReactElement;
  /** The count beside the ring; null leaves the ring and the words alone. */
  figure: string | null;
  /** "days until filing closes". */
  words: string;
  /** The date the count runs to; a day count never stands without it. */
  date: string | null;
  testID?: string;
};

const CARD: ViewStyle = { borderRadius: radius.card };
// The gradient is cut to the card's corners; the card itself is not, so its shadow shows.
const GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.card,
  overflow: 'hidden',
};
const INSIDE: ViewStyle = { padding: space.cardPadding };
const BESIDE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
const STACKED: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const DATE: ViewStyle = { marginTop: space.x1 };

type FrameProps = {
  ring: ReactElement;
  children: ReactNode;
  /** What stands under the ring and its words, across the card. */
  foot?: ReactNode;
  testID?: string;
};

/**
 * The frame of a progress card: the soft gradient card with a ring at its left and what is said
 * about it beside the ring. At large text the ring stands above the words.
 */
export function ProgressCardFrame({
  ring,
  children,
  foot = null,
  testID,
}: FrameProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
      testID={testID}
    >
      <View style={GROUND}>
        <GradientFill gradient="progressCard" />
      </View>
      <View style={INSIDE}>
        <View style={stacked ? STACKED : BESIDE}>
          {ring}
          <View style={stacked ? null : WORDS}>{children}</View>
        </View>
        {foot}
      </View>
    </View>
  );
}

/**
 * C-ProgressCard: the card behind a ring: a run plan's progress, an office's filing section. The
 * ring carries its own name; the figure, the words and the date are read in order. It is not a
 * gradient surface and does not count as one.
 */
export function ProgressCard({
  ring,
  figure,
  words,
  date,
  testID,
}: ProgressCardProps): JSX.Element {
  if (__DEV__ && figure !== null && date === null) {
    throw new Error('A count on a progress card needs its date.');
  }
  return (
    <ProgressCardFrame ring={ring} {...(testID === undefined ? {} : { testID })}>
      {figure === null ? null : (
        <Text role="numeralHero" tabular>
          {figure}
        </Text>
      )}
      <Text role="body">{words}</Text>
      {date === null ? null : (
        <View style={DATE}>
          <Text role="caption">{date}</Text>
        </View>
      )}
    </ProgressCardFrame>
  );
}
